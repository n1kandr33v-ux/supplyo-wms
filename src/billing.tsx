import {useCallback,useEffect,useState} from 'react';
import {Button} from './components/ui/button';
import {Dialog,DialogContent,DialogHeader,DialogTitle,DialogDescription,DialogFooter} from './components/ui/dialog';
import './billing.css';
import {CreditCard,ChevronRight,X} from 'lucide-react';

type Payment={id:string;plan:string;amount:number;paymentUrl:string|null;status:string;created:number;applied:boolean;canCancel?:boolean;canCheck?:boolean;refundedAmount?:number|null;refundedPeriodRemoved?:boolean;lastCheckedAt?:number|null;cancelledAt?:number|null};
type Plan={name:string;amount:number;limit:number};
async function api(path:string,body?:unknown){
 const response=await fetch('/api/billing'+path,{method:body===undefined?'GET':'POST',credentials:'same-origin',headers:body===undefined?{}:{'Content-Type':'application/json','X-Supplyo-Client':'web'},body:body===undefined?undefined:JSON.stringify(body),signal:AbortSignal.timeout(35000)});
 const data=await response.json();if(!response.ok)throw Error(data.error||'Не удалось связаться с банком. Повторите проверку позже.');return data;
}
const money=(n:number)=>n.toLocaleString('ru-RU')+' ₽';
const labels:Record<string,string>={CANCELLED_LOCAL:'Отменён на сайте',FAILED:'Не удалось создать',CREATING:'Создаётся',UNKNOWN:'Проверяется банком',CREATED:'Ожидает оплаты',AUTHORIZED:'Подтверждается банком',WAIT_FULL_PAYMENT:'Ожидает доплаты',APPROVED:'Оплачен',EXPIRED:'Срок истёк',REFUNDED:'Возвращён',REFUNDED_PARTIALLY:'Частично возвращён','ON-REFUND':'Возврат в обработке'};
const pending=(p:Payment)=>['CREATING','UNKNOWN','CREATED','AUTHORIZED','WAIT_FULL_PAYMENT'].includes(p.status);
export function Billing({plan,onClose,show,onReturn}:{plan:string|null;onClose:()=>void;show:boolean;onReturn:()=>void}){
 const [plans,setPlans]=useState<Record<string,Plan>>({}),[payments,setPayments]=useState<Payment[]>([]),[consent,setConsent]=useState(false),[busy,setBusy]=useState(false),[error,setError]=useState(''),[checking,setChecking]=useState('');
 const [cancelId,setCancelId]=useState<string|null>(null),[cancelling,setCancelling]=useState(false),[cancelError,setCancelError]=useState('');
 const [copied,setCopied]=useState(''),[filter,setFilter]=useState<'all'|'pending'|'paid'>('all'),[detailId,setDetailId]=useState<string|null>(null);
 const load=useCallback(async()=>{const data=await api('');setPlans(data.plans);setPayments(data.payments);return data.payments as Payment[];},[]);
 useEffect(()=>{void load().catch(e=>setError(e.message));},[load]);
 useEffect(()=>{setConsent(false);setError('');},[plan]);
 useEffect(()=>{if(location.hash.startsWith('#payment='))onReturn();},[]);
 const active=payments.find(pending);
 const check=useCallback(async(id:string)=>{
  setChecking(id);
  try{await api('/payments/'+encodeURIComponent(id)+'/check',{});await load();setError('');}catch(e){setError((e as Error).message);}finally{setChecking('');}
 },[load]);
 useEffect(()=>{
  if(!active)return;
  void check(active.id);
  const timer=setInterval(()=>{if(!document.hidden)void check(active.id);},10000);
  return()=>clearInterval(timer);
 },[active?.id,check]);
 const historyNeedsRefresh=payments.some(p=>p.status==='CANCELLED_LOCAL'||p.canCheck);
 useEffect(()=>{if(!historyNeedsRefresh)return;const timer=setInterval(()=>{if(!document.hidden)void load().catch(()=>{});},30000);return()=>clearInterval(timer);},[historyNeedsRefresh,load]);
 const chosen=plan?plans[plan]:undefined;
 const detail=payments.find(p=>p.id===detailId);
 const rows=payments.filter(p=>filter==='all'||filter==='pending'&&pending(p)||filter==='paid'&&p.status==='APPROVED');
 const date=(p:Payment)=>new Date(p.created).toLocaleString('ru-RU',{timeZone:'Europe/Moscow',day:'numeric',month:'short',year:'numeric',hour:'2-digit',minute:'2-digit'});
 const status=(p:Payment)=><span className={'billing-payment-status '+(p.status==='APPROVED'?'is-paid':pending(p)?'is-pending':'is-ended')} role="status"><span aria-hidden="true"/>{labels[p.status]||'Проверяется'}</span>;
 return <>
  <Dialog open={plan!==null} onOpenChange={open=>{if(!open&&!busy)onClose();}}><DialogContent>
   <DialogHeader><DialogTitle>Оплата подписки{chosen?` «${chosen.name}»`:''}</DialogTitle><DialogDescription>Доступ на 30 дней. Разовая оплата картой или через СБП на защищённой странице Точки.</DialogDescription></DialogHeader>
   {chosen&&<p className="text-xl font-semibold">{money(chosen.amount)} <span className="text-sm font-normal text-muted-foreground">за 30 дней · до {chosen.limit} {chosen.limit===1?'кабинета':'кабинетов'}</span></p>}
   <p className="auth-privacy-note">Автосписаний нет. При продлении того же платного тарифа 30 дней добавятся к текущему сроку. Электронный чек направляется на почту аккаунта.</p>
   <label className="flex items-start gap-3 text-sm leading-relaxed"><input className="mt-1 accent-blue-600" type="checkbox" checked={consent} onChange={e=>setConsent(e.target.checked)}/><span>Принимаю <a className="underline" href="/legal/offer.html" target="_blank" rel="noopener noreferrer">оферту</a> и <a className="underline" href="/legal/data-processing.html" target="_blank" rel="noopener noreferrer">поручение на обработку данных</a>, ознакомлен с <a className="underline" href="/legal/payments.html" target="_blank" rel="noopener noreferrer">условиями оплаты и возврата</a>.</span></label>
   {error&&<p className="live-error" role="alert">{error}</p>}
   <DialogFooter><Button variant="secondary" disabled={busy} onClick={onClose}>Отмена</Button><Button disabled={busy||!chosen||!consent} onClick={async()=>{
    if(!plan||busy||!consent)return;setBusy(true);setError('');
    try{const data=await api('/checkout',{plan,consent:true});await load();if(data.payment.paymentUrl){window.location.assign(data.payment.paymentUrl);}else{onClose();onReturn();}}catch(e){setError((e as Error).message);}finally{setBusy(false);}
   }}>{busy?'Создаём платёж…':chosen?`Перейти к оплате · ${money(chosen.amount)}`:'Загрузка…'}</Button></DialogFooter>
  </DialogContent></Dialog>
  <Dialog open={!!cancelId} onOpenChange={open=>{if(!open&&!cancelling)setCancelId(null);}}><DialogContent>
   <DialogHeader><DialogTitle>Отменить заказ на оплату?</DialogTitle><DialogDescription>Вы сможете выбрать другой тариф. Заказ останется в истории со статусом «Отменён на сайте».</DialogDescription></DialogHeader>
   <p className="billing-detail-note">Это отмена заказа в supply, она не отзывает платёжную ссылку банка. Старая ссылка может ещё действовать. Не оплачивайте её. Если деньги всё же поступят, мы учтём оплату — она не потеряется.</p>
   {cancelError&&<p className="live-error" role="alert">{cancelError}</p>}
   <DialogFooter><Button variant="secondary" disabled={cancelling} onClick={()=>setCancelId(null)}>Оставить заказ</Button><Button disabled={cancelling} onClick={async()=>{
    if(!cancelId||cancelling)return;setCancelling(true);setCancelError('');
    try{await api('/payments/'+encodeURIComponent(cancelId)+'/cancel',{confirm:true});await load();setCancelId(null);}catch(e){setCancelError((e as Error).message);await load().catch(()=>{});}finally{setCancelling(false);}
   }}>{cancelling?'Проверяем и отменяем…':'Отменить заказ'}</Button></DialogFooter>
  </DialogContent></Dialog>
  <Dialog open={!!detail} onOpenChange={open=>{if(!open)setDetailId(null);}}><DialogContent className="billing-detail-dialog">
   <DialogHeader><DialogTitle>Платёж</DialogTitle><DialogDescription className="sr-only">Подробности оплаты подписки</DialogDescription></DialogHeader>
   {detail&&<><div className="billing-detail-amount">{money(detail.amount)}</div>{status(detail)}
    <dl className="billing-detail-facts"><div><dt>Тариф</dt><dd>{detail.plan==='kiz'?'Дубль КИЗ':plans[detail.plan]?.name||detail.plan}</dd></div><div><dt>{detail.plan==='kiz'?'Этикеток':'Период доступа'}</dt><dd>{detail.plan==='kiz'?detail.amount*2:'30 дней'}</dd></div><div><dt>Создан</dt><dd>{date(detail)}</dd></div><div><dt>Оплата</dt><dd>Картой или через СБП</dd></div></dl>
    {(detail.status==='REFUNDED'||detail.status==='REFUNDED_PARTIALLY')&&<p className="billing-detail-note">Возвращено: {detail.refundedAmount==null?'сумма уточняется банком':money(detail.refundedAmount)}</p>}
    <div className="billing-detail-number"><div><span>Номер платежа</span><button onClick={async()=>{try{await navigator.clipboard.writeText(detail.id);setCopied(detail.id);}catch{setError('Не удалось скопировать номер платежа.');}}}>{copied===detail.id?'Скопировано':'Копировать'}</button></div><code>{detail.id}</code></div>
    <p className="billing-detail-note">{detail.plan==='kiz'?'Пополнение для печати и скачивания этикеток. Баланс обновляется после подтверждения банка.':detail.status==='REFUNDED'?(detail.refundedPeriodRemoved?'Полный возврат подтверждён банком. Неиспользованная часть периода этого платежа снята. Другие оплаченные периоды сохранены.':'Полный возврат подтверждён банком.'):detail.status==='REFUNDED_PARTIALLY'?'Частичный возврат подтверждён банком. Срок подписки автоматически не менялся.':detail.status==='ON-REFUND'?'Банк обрабатывает возврат. До подтверждения полного возврата срок подписки не меняется.':detail.applied?'Оплата подтверждена. Подписка активирована.':detail.status==='CANCELLED_LOCAL'?'Заказ отменён в supply. Не оплачивайте старую ссылку банка: она может ещё действовать. Если банк подтвердит оплату, она будет учтена.':detail.status==='FAILED'?'Платёж не создан, деньги не списаны.':detail.status==='EXPIRED'?'Срок действия ссылки закончился. Для новой оплаты выберите тариф.':pending(detail)?'Подписка включится после подтверждения банка. Если уже оплатили, проверьте статус.':'По вопросам этого платежа обратитесь в поддержку.'}</p>
    {error&&<p className="live-error" role="alert">{error}</p>}
    {detail.canCancel&&<Button className="billing-cancel-action" variant="ghost" onClick={()=>{setDetailId(null);setCancelError('');setCancelId(detail.id);}}>Отменить оплату</Button>}
    <DialogFooter>{pending(detail)?<>{detail.paymentUrl&&<Button onClick={()=>window.location.assign(detail.paymentUrl!)}>Оплатить {money(detail.amount)}</Button>}<Button variant="secondary" disabled={checking===detail.id} onClick={()=>void check(detail.id)}>{checking===detail.id?'Проверяем…':'Проверить оплату'}</Button></>:<>{detail.canCheck&&<Button variant="secondary" disabled={checking===detail.id} onClick={()=>void check(detail.id)}>{checking===detail.id?'Проверяем…':'Проверить статус'}</Button>}<Button variant="secondary" onClick={()=>setDetailId(null)}>Закрыть</Button></>}</DialogFooter>
   </>}
  </DialogContent></Dialog>
  {show&&<section className="live-card billing-history" aria-label="История платежей">
   <div className="billing-history-heading"><h2>История платежей</h2><div className="billing-tabs" role="group" aria-label="Фильтр платежей">{([['all','Все'],['pending','Ожидают оплаты'],['paid','Оплаченные']] as const).map(([id,label])=><button key={id} aria-pressed={filter===id} onClick={()=>setFilter(id)}>{label}</button>)}</div></div>
   {error&&!plan&&!detail&&<p className="live-error" role="alert">{error}</p>}
   <div className="billing-history-table">
    {payments.length>0&&<div className="billing-history-columns" aria-hidden="true"><span>Тариф</span><span className="billing-date">Дата создания</span><span>Сумма</span><span>Статус</span><span/></div>}
    {!rows.length&&<p className="billing-history-empty">{payments.length?'В этой категории платежей пока нет.':'Платежей пока нет. Здесь появится информация после выбора тарифа.'}</p>}
    {rows.map(p=><article key={p.id} className="billing-payment"><div className="billing-payment-row">
     <div className="billing-payment-product"><span className="billing-product-icon"><CreditCard size={16}/></span><div><strong>{p.plan==='kiz'?'Дубль КИЗ':plans[p.plan]?.name||p.plan}</strong><small>{p.plan==='kiz'?'Этикеток: '+p.amount*2:'Доступ на 30 дней'}</small></div></div>
     <time className="billing-date" dateTime={new Date(p.created).toISOString()}>{date(p)}</time><strong className="billing-payment-amount">{money(p.amount)}</strong>{status(p)}
     <div className="billing-payment-actions">{pending(p)&&p.paymentUrl&&<Button onClick={()=>window.location.assign(p.paymentUrl!)}>Оплатить</Button>}{p.canCancel&&<button className="billing-details-button" title="Отменить оплату" aria-label="Отменить оплату" onClick={()=>{setCancelError('');setCancelId(p.id);}}><X size={15}/></button>}<button className="billing-details-button" aria-label={'Подробности платежа: '+(p.plan==='kiz'?'Дубль КИЗ':plans[p.plan]?.name||p.plan)} onClick={()=>{setCopied('');setDetailId(p.id);}}><ChevronRight size={16}/></button></div>
    </div></article>)}
   </div>
   <div className="billing-history-help"><span>Оплата и подробности — в строке платежа.</span><a href="mailto:IT-MP@MAIL.RU">Помощь с оплатой ↗</a></div>
  </section>}
 </>;
}
