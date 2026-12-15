import { readSupplySnapshot, type SupplySnapshot, type SupplyReadOptions } from "./supply-sync.ts";
import { z } from "zod";
// WB int64 pagination cursors can exceed JS safe integers. Keep their raw JSON
// digits; converting an already parsed Number back to text loses page positions.
export function parseWbJson(text:string):unknown {
  const parse=JSON.parse as (text:string,reviver:(key:string,value:any,context?:{source?:string})=>any)=>unknown;
  return parse(text,(key,value,context)=>{
    if(key==='next'&&typeof value==='number'&&!Number.isSafeInteger(value)){
      if(!context?.source||!/^\d+$/.test(context.source))throw Error('WB returned an invalid pagination cursor');
      return context.source;
    }
    return value;
  });
}
import {orderSchema,WbError,type WbOrder} from "./wb-model.ts";
export {orderSchema,WbError,type WbOrder} from "./wb-model.ts";
export interface WbClient {
  seller(token: string): Promise<{ sid: string; name: string }>;
  orders(token: string): Promise<WbOrder[]>;
  supplies?: (token:string, known:WbOrder[], options?:SupplyReadOptions) => Promise<SupplySnapshot>;
  marketplace?: typeof marketplace;
  content?: typeof marketplace;
}
export const wbClient: WbClient = {
  supplies: (token, known, options) => readSupplySnapshot(token, known, marketplace, Date.now(), options),
  async seller(token) {
    const seller = z
      .object({ sid: z.string(), name: z.string().min(1) })
      .parse(
        await queuedRequest("https://common-api.wildberries.ru",token,"/api/v1/seller-info","GET"),
      );
    return seller;
  },
  async orders(token) {
    return z
      .object({ orders: z.array(orderSchema) })
      .parse(await marketplace(token, "/api/v3/orders/new")).orders;
  },
};

const tails = new Map<string, Promise<unknown>>();
export function marketplace(
  token: string,
  path: string,
  method = "GET",
  body?: unknown,
  queuedSignal?: AbortSignal,
): Promise<unknown> {
  return queuedRequest("https://marketplace-api.wildberries.ru", token, path, method, body, queuedSignal);
}
export function content(token: string, path: string, method = "POST", body?: unknown): Promise<unknown> {
  return queuedRequest("https://content-api.wildberries.ru", token, path, method, body);
}
const readPostEndpoints = new Set([
  "/content/v2/get/cards/list",
  "/api/v3/orders/status",
  "/api/marketplace/v3/orders/status/info",
]);
const wait = (ms: number) => new Promise<void>(resolve => setTimeout(resolve, ms));
function secondsFromHeader(value: string | null): number | undefined {
  if (!value?.trim()) return undefined;
  const seconds = Number(value);
  return Number.isFinite(seconds) && seconds >= 0 ? seconds : undefined;
}
function queuedRequest(host: string, token: string, path: string, method: string, body?: unknown, queuedSignal?: AbortSignal): Promise<unknown> {
  const endpoint = path.split("?")[0];
  const stockRequest = /^\/api\/v3\/stocks\/[^/]+$/.test(endpoint);
  const lane = token + "\n" + host + (stockRequest ? "/stocks" : "");
  const readOnly = method === "GET" || (method === "POST" && (stockRequest || readPostEndpoints.has(endpoint)));
  const previous = tails.get(lane) ?? Promise.resolve();
  const interval = /^\/api\/marketplace\/v3\/supplies\/[^/]+\/order-ids$/.test(endpoint) ? 250 : 1000;
  let nextDelay = interval;
  let waited = 0;
  const next = previous.then(async () => {
    for (let attempt = 0; ; attempt++) {
      queuedSignal?.throwIfAborted();
      const response = await fetch(host + path, {
        method,
        headers: { Authorization: token, "Content-Type": "application/json" },
        body: body === undefined ? undefined : JSON.stringify(body),
        signal: AbortSignal.timeout(20000),
        redirect: "error",
      });
      if (response.status === 429) {
        const retry = Math.max(1,
          secondsFromHeader(response.headers.get("X-Ratelimit-Retry")) ??
          secondsFromHeader(response.headers.get("Retry-After")) ?? 60);
        nextDelay = retry * 1000;
        await response.body?.cancel();
        // Keep the same request body/cursor. Mutating requests are never replayed here.
        if (readOnly && attempt < 2 && waited + nextDelay <= 45000) {
          waited += nextDelay;
          await wait(nextDelay);
          nextDelay = interval;
          continue;
        }
        throw new WbError(429, retry);
      }
      if (!response.ok) {
        await response.body?.cancel();
        throw new WbError(response.status);
      }
      if (response.headers.get("X-Ratelimit-Remaining") === "0") {
        const reset = secondsFromHeader(response.headers.get("X-Ratelimit-Reset"));
        nextDelay = Math.max(1000, (reset ?? (stockRequest ? 20 : 1)) * 1000);
      }
      return response.status === 204 ? {} : parseWbJson(await response.text());
    }
  });
  const settled = next.then(() => wait(nextDelay), () => wait(nextDelay));
  tails.set(lane, settled);
  void settled.then(() => {
    if (tails.get(lane) === settled) tails.delete(lane);
  });
  return next;
}
