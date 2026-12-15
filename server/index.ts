import { mkdir, readFile, writeFile } from "node:fs/promises";
import { randomBytes } from "node:crypto";
import { gzipSync } from "node:zlib";
import { resolve, extname, sep } from "node:path";
import { createApp } from "./app.ts";
const directory = resolve(process.env.DATA_DIR ?? ".local-data");
await mkdir(directory, { recursive: true });
const keyPath = resolve(directory, "encryption.key");
try {
  await writeFile(keyPath, randomBytes(32), { flag: "wx", mode: 0o600 });
} catch (error) {
  if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
}
const key = await readFile(keyPath);
if (key.length !== 32) throw new Error("Invalid encryption key");
const { app } = await createApp({
  dataDir: resolve(directory, "postgres"),
  databaseUrl: process.env.DATABASE_URL,
  key,
  billing:process.env.TOCHKA_ENABLED==='1'?{
    token:required('TOCHKA_JWT'),customerCode:required('TOCHKA_CUSTOMER_CODE'),merchantId:required('TOCHKA_MERCHANT_ID'),
    origin:required('TOCHKA_PUBLIC_ORIGIN'),taxSystemCode:'usn_income',vatType:'none',
  }:undefined,
  telegramTrial:process.env.TELEGRAM_TRIAL_ENABLED==='1'?{token:required('TELEGRAM_BOT_TOKEN'),botUsername:'supplyteambot',channel:'@supplyteamo',fallbackIPv4:process.env.TELEGRAM_API_FALLBACK_IPV4,webhookSecret:process.env.TELEGRAM_WEBHOOK_SECRET}:undefined,
  trustedProxies: process.env.TRUSTED_PROXIES?.split(",").map(value=>value.trim()).filter(Boolean),
  adminEmail:process.env.PLATFORM_ADMIN_EMAIL,
  emailVerification: process.env.EMAIL_VERIFICATION === '1',
  testPurchases: process.argv.includes("--test-purchases") || process.env.TEST_PURCHASES === "1",
  origins: process.env.PUBLIC_ORIGIN ? process.env.PUBLIC_ORIGIN.split(',').map(s=>s.trim()) : process.argv.includes("--serve-web") ? [`http://127.0.0.1:${process.env.PORT ?? 3040}`, `http://localhost:${process.env.PORT ?? 3040}`] : undefined,
});
function required(name:string){const value=process.env[name]?.trim();if(!value)throw new Error('Missing '+name);return value;}
if (process.argv.includes("--serve-web")) {
  const webRoot = resolve("dist");
  const mime: Record<string, string> = { ".html": "text/html; charset=utf-8", ".js": "application/javascript", ".css": "text/css", ".svg": "image/svg+xml", ".png": "image/png", ".woff2": "font/woff2", ".ico": "image/x-icon", ".apk": "application/vnd.android.package-archive" };
  app.get("/*", async (req, reply) => {
    if (req.url.startsWith("/api/")) return reply.code(404).send({error: "Не найдено"});
    let path: string;
    try { path = resolve(webRoot, "." + decodeURIComponent(req.url.split("?")[0])); }
    catch { return reply.code(400).send(); }
    if (path !== webRoot && !path.startsWith(webRoot + sep)) return reply.code(404).send();
    try {
      const relative = path.slice(webRoot.length + 1);
      const landingPage = /^(wildberries|ozon|skladskoy-uchet|dubl-kiz|fulfillment|skaner-kiz|proverka-kiz|generator-etiketok|pechat-datamatrix|generator-shtrihkodov|blog\/kak-sdelat-dubl-kiz|blog\/kiz-s-telefona)$/.test(relative);
      const filePath = path === webRoot ? resolve(webRoot, "index.html") : landingPage ? path + ".html" : path;
      const extension = extname(filePath);
      const contentType = mime[extension] ?? "application/octet-stream";
      const body = await readFile(filePath);
      if(extension==='.apk')reply.header('Content-Disposition','attachment; filename="'+path.split(sep).pop()+'"');
      if (body.length > 1024 && /\bgzip\b/.test(req.headers["accept-encoding"] ?? "")) {
        reply.header("Content-Encoding", "gzip").header("Vary", "Accept-Encoding");
        return reply.type(contentType).send(gzipSync(body));
      }
      return reply.type(contentType).send(body);
    } catch { return reply.code(404).send(); }
  });
}
await app.listen({ host: "127.0.0.1", port: Number(process.env.PORT ?? 3040) });
console.log(`supply API: http://127.0.0.1:${process.env.PORT ?? 3040}`);
for (const signal of ["SIGTERM", "SIGINT"] as const)
  process.on(signal, () => {
    void app.close().then(() => process.exit(0));
  });
