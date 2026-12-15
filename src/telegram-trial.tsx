import {useEffect,useState} from 'react';
import {Gift,Check,ArrowUpRight,Copy} from 'lucide-react';
import {Dialog,DialogContent,DialogHeader,DialogTitle,DialogDescription} from './components/ui/dialog';
import {Button} from './components/ui/button';
import './telegram-trial.css';
type Status={enabled:boolean;used:boolean;expires:number|null;botUsername:string;channelUrl:string};
type Link={token:string;appUrl:string;webUrl:string;command:string};
async function api(path='',body?:unknown){
 const response=await fetch('/api/subscription/telegram-trial'+path,{method:body===undefined?'GET':'POST',credentials:'same-origin',headers:body===undefined?{}:{'Content-Type':'application/json','X-Supplyo-Client':'web'},body:body===undefined?undefined:JSON.stringify(body),signal:AbortSignal.timeout(20000)});
 const data=await response.json();if(!response.ok)throw Object.assign(Error(data.error||'Не удалось проверить подписку.'),{retryAfter:data.retryAfter??0});return data;
}
export function TelegramTrial({active=false}:{active?:boolean}){
 const [status,setStatus]=useState<Status|null>(null),[error,setError]=useState(''),[busy,setBusy]=useState(false),[success,setSuccess]=useState(false),[open,setOpen]=useState(false);
 const [link,setLink]=useState<Link|null>(null),[connected,setConnected]=useState(false),[copied,setCopied]=useState(false),[cooldown,setCooldown]=useState(0),[linkAttempt,setLinkAttempt]=useState(0);
 useEffect(()=>{void api().then(setStatus).catch(()=>{});},[]);
 useEffect(()=>{if(!cooldown)return;const timer=setInterval(()=>setCooldown(n=>Math.max(0,n-1)),1000);return()=>clearInterval(timer);},[cooldown>0]);
 useEffect(()=>{
  if(!open||success)return;let cancelled=false;setLink(null);setConnected(false);setError('');
  void api('/bot-link',{}).then(data=>{if(!cancelled)setLink(data);}).catch(e=>{if(!cancelled)setError(e.message);});
  return()=>{cancelled=true;};
 },[open,success,linkAttempt]);
 useEffect(()=>{
  if(!open||!link||success)return;let cancelled=false,running=false;
  const poll=async()=>{if(running||document.hidden)return;running=true;try{const data=await api('/bot-status',{token:link.token});if(cancelled)return;setConnected(data.connected);if(data.activated){setSuccess(true);setError('');}}catch(e){if(!cancelled)setError((e as Error).message);}finally{running=false;}};
  void poll();const timer=setInterval(()=>void poll(),3000);return()=>{cancelled=true;clearInterval(timer);};
 },[open,link,success]);
 if(!status?.enabled||(status.used||active)&&!success)return null;
 return <>
 <section className="live-card telegram-trial"><div className="telegram-trial-icon" aria-hidden="true">{success?<Check size={24}/>:<Gift size={24}/>}</div><div className="telegram-trial-copy"><h2>{success?'Пробный период активирован':'30 дней бесплатно'}</h2><p>{success?'Тариф «Старт» активен. Дата окончания указана в разделе «Подписка».':'Тариф «Старт» · до 5 кабинетов за подписку на наш Telegram'}</p><span>Без карты и автосписаний</span></div>{!success&&<Button className="telegram-trial-start" onClick={()=>setOpen(true)}>Попробовать бесплатно</Button>}</section>
 <Dialog open={open} onOpenChange={value=>{if(!busy)setOpen(value);}}><DialogContent className="telegram-trial-dialog">
  <DialogHeader><DialogTitle>{success?'Всё готово':'Попробуйте supply бесплатно'}</DialogTitle><DialogDescription>{success?'Тариф «Старт» активирован на 30 дней.':'30 дней тарифа «Старт» — до 5 кабинетов. Подтвердите подписку через нашего бота.'}</DialogDescription></DialogHeader>
  {success?<div className="telegram-trial-done"><span><Check size={28}/></span><h3>Можно приступать к работе</h3><p>Подключайте магазины и собирайте заказы.</p><Button onClick={()=>setOpen(false)}>Отлично</Button></div>:<>
   <div className="telegram-trial-steps"><div className="telegram-trial-step"><span className={'telegram-trial-number'+(connected?' is-complete':'')}>{connected?<Check size={16}/>:1}</span><div><h3>Откройте бота в Telegram</h3><p>Нажмите «Запустить», чтобы связать аккаунт supply.</p>{link?<><a className="telegram-trial-channel telegram-trial-open-app" href={link.appUrl}>Открыть Telegram <ArrowUpRight size={15}/></a><details className="telegram-trial-manual"><summary>Если приложение не открылось</summary><p>Откройте Telegram вручную, найдите @{status.botUsername} и отправьте команду.</p><Button variant="secondary" onClick={async()=>{try{await navigator.clipboard.writeText(link.command);setCopied(true);}catch{setError('Не удалось скопировать команду. Используйте ссылку ниже.');}}}><Copy size={14}/>{copied?'Команда скопирована':'Скопировать команду'}</Button><a href={link.webUrl} target="_blank" rel="noopener noreferrer">Открыть в браузере ↗</a></details></>:!error?<p role="status">Подготавливаем ссылку…</p>:<Button variant="secondary" onClick={()=>setLinkAttempt(n=>n+1)}>Получить новую ссылку</Button>}</div></div>
   <div className="telegram-trial-step"><span className="telegram-trial-number">2</span><div><h3>Подпишитесь и подтвердите</h3><p>В боте откройте наш канал, подпишитесь и нажмите «Проверить подписку». Триал активируется, а это окно обновится автоматически.</p>{connected&&<span className="telegram-trial-verified"><Check size={15}/> Telegram связан с аккаунтом</span>}</div></div></div>
   {error&&<p role="alert" className="telegram-trial-error">{error}</p>}
   <div className="telegram-trial-bottom"><Button className="telegram-trial-activate" disabled={!connected||busy||cooldown>0} onClick={async()=>{if(!link)return;setBusy(true);setError('');try{await api('/bot-activate',{token:link.token});setSuccess(true);}catch(e){const err=e as Error&{retryAfter?:number};setError(err.message);setCooldown(err.retryAfter??0);}finally{setBusy(false);}}}>{busy?'Проверяем подписку…':cooldown?`Повторная проверка через ${cooldown} с`:'Проверить подписку на сайте'}</Button><p>Один раз для аккаунта supply и Telegram.<br/>30 дней с момента активации. Без карты и автосписаний.</p></div>
  </>}
 </DialogContent></Dialog></>;
}
