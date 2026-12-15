import type {ReactNode} from 'react';
import { useEffect, useState, useId } from "react";
import { Package, ScanLine, Boxes, Warehouse } from "lucide-react";
import "./live-dashboard.css";

type WarehouseSummary = {
  // Ozon uses per-posting deadlines rather than the WB 13-hour target.
  shipping?:{ozon?:{waiting:number;nearestCount:number;schedule:{deadline:string;count:number;overdue:boolean}[];nearestAt:string|null;nearestId:string|null;remainingHours:number|null;pastRecommended:number;overdue:number;unknownRecommended:number;unknownDeadline:number;dailyOrders:{date:string;orders:number;onTimeCount:number|null}[];overdueOrders:{id:string;article:string;deadline:string|null}[]};dailyOrders?:{date:string;orders:number;onTimeCount:number|null}[];daily?:{date:string;count:number;averageHours:number|null}[];targetHours:number;periodDays:number;waiting:number;unknownWaiting:number;oldestHours:number|null;overdue:number;averageHours:number|null;onTimePercent:number|null;sampleCount:number;unknownShipped:number;lastShipmentAt:string|null;lastShipmentOrders:number;overdueOrders:{id:string;article:string;created:string;hours:number}[]};
  marketplace?: string;ozon_ready?:number;ozon_total?:number;
  store_id: string;
  warehouse_id: string;
  warehouse_name: string;
  store_name: string;
  fulfillments: string[];
  last_synced: string | null;
  new_orders: number;
  assembly_orders: number;
  ready_orders: number;
  supplies_count: number;
};
function duration(hours:number|null){if(hours===null)return '—';const minutes=Math.floor(hours*60);return minutes<1?'Менее минуты':minutes<60?`${minutes} мин`:`${Math.floor(minutes/60)} ч${minutes%60?' '+minutes%60+' мин':''}`;}
function ShippingChart({days,ozon=false}:{days:{date:string;orders:number;onTimeCount:number|null}[];ozon?:boolean}){
 const [hovered,setHovered]=useState<number|null>(null),tooltipId=useId();
 const selected=hovered===null?null:days[hovered];
 if(!days.some(d=>d.orders>0))return <div className="shipping-chart-empty">За последние 7 дней нет заказов для графика</div>;
 const maximum=Math.max(1,...days.map(d=>d.orders)),y=(n:number)=>105-n/maximum*80;
 return <div className="shipping-chart"><div className="shipping-chart-heading"><div className="shipping-chart-legend"><span><i className="is-orders"/>Поступило</span><span><i className="is-timely"/>{ozon?'Передано Ozon':'Отгружено за 13 ч'}</span></div></div><div className="shipping-chart-plot" onMouseLeave={()=>setHovered(null)}><svg viewBox="0 0 460 133" role="img" aria-label={ozon?'Поступившие и переданные Ozon отправления по дате поступления':'Количество поступивших заказов и отгруженных в течение 13 часов по дате поступления'}>
  <defs><linearGradient id={tooltipId+"-fill"} x1="0" y1="1" x2="0" y2="0"><stop offset="0%" stopColor="var(--portal-primary, #272df5)"/><stop offset="100%" stopColor="var(--portal-primary, #272df5)"/></linearGradient></defs>
  {days.map((d,i)=>{const x=45+i*61,label=d.date.slice(8)+'.'+d.date.slice(5,7);return <g key={d.date} tabIndex={0} onMouseEnter={()=>setHovered(i)} onFocus={()=>setHovered(i)} onBlur={()=>setHovered(null)} onClick={()=>setHovered(i)} onKeyDown={e=>{if(e.key==='Escape')setHovered(null);}} aria-describedby={hovered===i?tooltipId:undefined} aria-label={`${label}: поступило ${d.orders}, ${ozon?'передано Ozon':'отгружено за 13 часов'} ${d.onTimeCount===null?'нет точных данных':d.onTimeCount}`}>
   <rect x={x-8.5} y={d.orders?y(d.orders):103} width="17" height={d.orders?105-y(d.orders):2} rx="2" className="shipping-chart-bar is-orders"/>
   {d.onTimeCount!==null&&<rect x={x-8.5} y={y(d.onTimeCount)} width="17" height={105-y(d.onTimeCount)} rx="2" style={{fill:`url(#${tooltipId}-fill)`}} className="shipping-chart-bar is-timely"/>}
   <rect x={x-27} y="15" width="54" height="98" fill="transparent" className="shipping-chart-hit"/>
   <text x={x} y="127" textAnchor="middle" className="shipping-chart-label">{label}</text>
  </g>;})}
 </svg>{selected&&<div id={tooltipId} role="tooltip" className="shipping-chart-tooltip" style={{left:Math.min(78,Math.max(22,(45+(hovered||0)*61)/460*100))+'%'}}><strong>{selected.date.slice(8)+'.'+selected.date.slice(5,7)}</strong><div><span><i className="is-orders"/>Поступило</span><b>{selected.orders}</b></div><div><span><i className="is-timely"/>{ozon?'Передано Ozon':'За 13 часов'}</span><b>{selected.onTimeCount===null?'Нет данных':selected.onTimeCount}</b></div></div>}</div></div>;
}
function postingCount(n:number){const m=n%100;return `${n} ${m>=11&&m<=14?'отправлений':n%10===1?'отправление':n%10>=2&&n%10<=4?'отправления':'отправлений'}`;}
function ozonDate(value:string|null){return value?new Date(value).toLocaleString('ru-RU',{timeZone:'Europe/Moscow',day:'numeric',month:'short',hour:'2-digit',minute:'2-digit'}):'—';}
function OzonShipping({shipping:s}:{shipping:NonNullable<WarehouseSummary['shipping']>['ozon']}){
 if(!s)return <section className="dashboard-speed"><header><h3>Отгрузка Ozon</h3></header><p className="dashboard-speed-note">Загружаем сроки отправлений из Ozon.</p></section>;
 const passed=s.remainingHours!==null&&s.remainingHours<0;
 return <section className="dashboard-speed" aria-label="Сроки отгрузки Ozon">
  <header><h3>Отгрузка Ozon</h3></header>
  <div className="dashboard-speed-top ozon-deadline-top"><div className={passed?'is-late':''}><span>{passed?'Срок отгрузки истёк':'Отгрузить до'}</span><strong>{s.nearestAt?ozonDate(s.nearestAt):s.waiting?'Срок не получен':'Нет ожидающих'}</strong><small>{s.nearestAt?`${postingCount(s.nearestCount)} · МСК · ${passed?'просрочено на':'осталось'} ${duration(Math.abs(s.remainingHours??0))}`:s.waiting?'Ожидаем крайний срок из Ozon':'Все отправления переданы'}</small></div><div className={s.overdue?'is-late':''}><span>Просрочено</span><strong>{s.unknownDeadline===s.waiting&&s.waiting?'—':s.overdue}</strong><small>{s.unknownDeadline?`Для ${s.unknownDeadline} срок неизвестен`:'По крайнему сроку Ozon'}</small></div></div>
  <ShippingChart days={s.dailyOrders} ozon/>
  {s.schedule.length>0&&<div className="ozon-deadline-schedule"><span>Сроки передачи Ozon</span>{s.schedule.map(group=><div key={group.deadline} className={group.overdue?'is-late':''}><span>{ozonDate(group.deadline)} <small>МСК</small></span><strong>{postingCount(group.count)}</strong></div>)}</div>}
  {!!s.unknownDeadline&&<p className="dashboard-speed-note">Для {s.unknownDeadline} ожидающих отправлений Ozon пока не передал крайний срок.</p>}
  {s.overdue>0&&<details className="dashboard-speed-orders"><summary>Отправления с истёкшим сроком</summary><ul>{s.overdueOrders.map(o=><li key={o.id}><div><strong>{o.article}</strong><small>№ {o.id}</small></div><span>{ozonDate(o.deadline)} · МСК</span></li>)}</ul></details>}
 </section>;
}
function ShippingSpeed({warehouse}:{warehouse:WarehouseSummary}){
 const s=warehouse.shipping;if(!s)return null;
 if(warehouse.marketplace==='ozon')return <OzonShipping shipping={s.ozon}/>;
 const tone=s.oldestHours!==null&&s.oldestHours>13?'is-late':s.oldestHours!==null&&s.oldestHours>=10?'is-near':'';
 return <section className="dashboard-speed" aria-label="Скорость отгрузки">
  <header><h3>Скорость отгрузки</h3></header>
  <div className="dashboard-speed-top"><div><span>Отгружено за 13 часов</span><strong>{s.onTimePercent===null?'—':s.onTimePercent+'%'}</strong><small>{s.sampleCount?`${s.sampleCount} заказов · за 7 дней`:'Недостаточно данных'}</small></div><div><span>Среднее до отгрузки</span><strong>{duration(s.averageHours)}</strong><small>По отгруженным за 7 дней</small></div></div>
  <ShippingChart days={s.dailyOrders||[]}/>
  <div className="dashboard-speed-wait"><div className={tone}><span>Дольше всех ждёт отгрузки</span><strong>{s.waiting?duration(s.oldestHours):'Нет ожидающих'}</strong><small>{!s.waiting?'По загруженным данным':tone==='is-late'?'Ориентир превышен':tone==='is-near'?'Приближается срок':'Ожидает отгрузки'}</small></div><div className={s.overdue?'is-late':''}><span>Ждут больше 13 часов</span><strong>{s.overdue}</strong><small>Из {s.waiting} ожидающих заказов</small></div></div>
  {s.overdue>0&&<details className="dashboard-speed-orders"><summary>Показать заказы старше 13 часов</summary><ul>{s.overdueOrders.map(o=><li key={o.id}><div><strong>{o.article}</strong><small>№ {o.id}</small></div><span>{duration(o.hours)}</span></li>)}</ul>{s.overdue>s.overdueOrders.length&&<small>Показаны {s.overdueOrders.length} из {s.overdue} заказов.</small>}</details>}
  {!!s.unknownWaiting&&<p className="dashboard-speed-note">Для {s.unknownWaiting} ожидающих заказов нет достоверной даты поступления. Они не включены в расчёт времени.</p>}
  {!!s.unknownShipped&&<p className="dashboard-speed-note">В расчёт не вошли {s.unknownShipped} отгрузок без корректной даты поступления заказа.</p>}
  {warehouse.marketplace==='ozon'&&s.sampleCount===0&&<p className="dashboard-speed-note">Для Ozon пока нет точного времени передачи. Время получения статуса не используем для расчёта скорости.</p>}
  {s.lastShipmentAt&&<p className="dashboard-speed-last">Последняя передача · {new Date(s.lastShipmentAt).toLocaleString('ru-RU',{timeZone:'Europe/Moscow',day:'numeric',month:'short',hour:'2-digit',minute:'2-digit'})} · {s.lastShipmentOrders} заказов</p>}
 </section>;
}

export function LiveDashboard({intro}:{intro?:ReactNode}) {
  const [warehouses, setWarehouses] = useState<WarehouseSummary[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  useEffect(() => {
    let active = true;
    async function load() {
      try {
        const response = await fetch("/api/dashboard", { credentials: "same-origin" });
        if (!response.ok) throw Error("Не удалось загрузить обзор складов.");
        const data = await response.json();
        if (active) { setWarehouses(data.warehouses); setError(""); }
      } catch (e) { if (active) setError((e as Error).message); }
      finally { if (active) setLoading(false); }
    }
    void load();
    const timer = setInterval(() => { if (!document.hidden) void load(); }, 10000);
    return () => { active = false; clearInterval(timer); };
  }, []);
  return <div className="live-dashboard">
    <h1>Обзор</h1>
    <p className="live-subtitle">Подключённые склады</p>
    {intro}
    {error && <p className="live-error" role="alert">{error}</p>}
    {loading ? <p role="status">Загружаем склады…</p> : warehouses.length === 0 ? (
      <section className="live-card dashboard-empty"><Warehouse size={28} aria-hidden="true" /><h2>Нет подключённых складов</h2></section>
    ) : <div className="dashboard-warehouses">{warehouses.map(warehouse => {
      const fulfillments = warehouse.fulfillments.map(name => name.trim()).filter(Boolean);
      return (
      <section className="live-card dashboard-warehouse" key={warehouse.store_id+":"+warehouse.warehouse_id}>
        <div className="dashboard-warehouse-heading"><Warehouse size={20} aria-hidden="true" /><div><h2>{warehouse.store_name}</h2><p>{warehouse.marketplace==='ozon'?'Ozon · ':''}{warehouse.warehouse_name}</p></div></div>
        {fulfillments.length > 0 && <p className="dashboard-fulfillments">Фулфилмент: {fulfillments.join(", ")}</p>}
        <dl className="dashboard-metrics">
          <div><dt><Package size={16} aria-hidden="true" />{warehouse.marketplace==='ozon'?'К сборке':'Новые заказы'}</dt><dd>{warehouse.new_orders}</dd></div>
          <div><dt><ScanLine size={16} aria-hidden="true" />{warehouse.marketplace==='ozon'?'К отгрузке':'На сборке'}</dt><dd>{warehouse.marketplace==='ozon'?warehouse.ozon_ready:warehouse.assembly_orders}</dd>{warehouse.marketplace!=='ozon'&&<small>Готово {warehouse.ready_orders} из {warehouse.assembly_orders}</small>}</div>
          <div><dt><Boxes size={16} aria-hidden="true" />{warehouse.marketplace==='ozon'?'Отправлений':'Количество поставок'}</dt><dd>{warehouse.marketplace==='ozon'?warehouse.ozon_total:warehouse.supplies_count}</dd></div>
        </dl>
        <ShippingSpeed warehouse={warehouse}/>
        <footer>{warehouse.last_synced ? `Обновлено ${new Date(warehouse.last_synced).toLocaleString("ru-RU")}` : "Ожидаем загрузку данных"}</footer>
      </section>
    );})}</div>}
  </div>;
}
