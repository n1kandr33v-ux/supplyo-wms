import {Children,isValidElement,useEffect,useRef,useState,type ReactNode} from 'react';
import {Dialog} from 'radix-ui';
import {History, X} from 'lucide-react';
import {Button} from './components/ui/button';
import {toast} from 'sonner';
import './live-stocks.css';
export async function stockApi(path:string,body?:unknown){const r=await fetch('/api'+path,{method:body===undefined?'GET':'POST',headers:body===undefined?{}:{'Content-Type':'application/json','X-Supplyo-Client':'web'},body:body===undefined?undefined:JSON.stringify(body)});const d=await r.json();if(!r.ok)throw Error(d.error||'Не удалось сохранить остаток.');return d;}
export function StockModal({children,label,onClose,busy=false,fixedHeader=false,subtitle}:{children:ReactNode;label:string;onClose:()=>void;busy?:boolean;fixedHeader?:boolean;subtitle?:string}){const nodes=Children.toArray(children),close=(node:ReactNode)=>isValidElement<{className?:string}>(node)&&node.props.className?.split(" ").includes("internal-close");return <Dialog.Root open onOpenChange={open=>{if(!open&&!busy)onClose()}}><Dialog.Portal><Dialog.Overlay className="internal-modal-backdrop"/><Dialog.Content className="internal-dialog internal-modal-content" aria-describedby={undefined} onInteractOutside={e=>e.preventDefault()}>{fixedHeader?<header className="internal-modal-header"><Dialog.Title asChild><h2>{label}</h2></Dialog.Title>{subtitle&&<p>{subtitle}</p>}</header>:<Dialog.Title className="sr-only">{label}</Dialog.Title>}{nodes.filter(close)}<div className="internal-modal-body">{nodes.filter(node=>!close(node))}</div></Dialog.Content></Dialog.Portal></Dialog.Root>;}
export function useStockConfirmation(){
 const [message,setMessage]=useState('');
 const pending=useRef<((accepted:boolean)=>void)|null>(null);
 useEffect(()=>()=>{pending.current?.(false);pending.current=null},[]);
 const confirm=(text:string)=>new Promise<boolean>(resolve=>{
  if(pending.current){resolve(false);return}
  pending.current=resolve;
  setMessage(text);
 });
 function finish(accepted:boolean){
  const resolve=pending.current;
  pending.current=null;
  setMessage('');
  resolve?.(accepted);
 }
 const dialog=message?<StockModal label="Подтвердите изменение остатков" onClose={()=>finish(false)}>
  <h2>Подтвердите действие</h2>
  <p>{message}</p>
  <div className="stock-pages">
   <Button type="button" variant="secondary" autoFocus onClick={()=>finish(false)}>Отмена</Button>
   <Button type="button" onClick={()=>finish(true)}>Подтвердить</Button>
  </div>
 </StockModal>:null;
 return {confirm,dialog};
}
type InternalItem={id:string;title:string;article:string;barcodes:string[];cell:string;address:string;quantity:number;version:number};
export function InternalQuantity({item,context,source,onSaved,disabled=false}:{item:InternalItem|null;context:string;source?:{id:string;title:string};onSaved:()=>Promise<void>;disabled?:boolean}){
 const [edit,setEdit]=useState(false),[edited,setEdited]=useState<InternalItem|null>(null),[quantity,setQuantity]=useState(''),[reason,setReason]=useState(''),[busy,setBusy]=useState(false),[error,setError]=useState(''),[history,setHistory]=useState<any[]|null>(null);
 const confirmation=useStockConfirmation();
 const open=()=>{setEdited(item);setQuantity(String(item?.quantity??''));setReason('');setError('');setEdit(true)};
 async function save(e:React.FormEvent){e.preventDefault();if(!/^\d{1,7}$/.test(quantity)||Number(quantity)>1000000){setError('Введите целое число от 0 до 1000000.');return}if(busy||!await confirmation.confirm(`Сохранить остаток на складе для «${edited?.title||source?.title}»: ${edited?.quantity??'не задан'} → ${Number(quantity)} шт.?`))return;setBusy(true);setError('');try{if(edited)await stockApi('/internal-stock/'+edited.id+context,{version:edited.version,quantity:Number(quantity),reason});else await stockApi('/internal-stock'+context,{source:source!.id,title:source!.title,quantity:Number(quantity)});await onSaved();setEdit(false);toast.success('Внутренний остаток сохранён')}catch(e){setError((e as Error).message)}finally{setBusy(false)}}
 return <>{confirmation.dialog}<div className="internal-quantity"><button className={'internal-value'+(item&&item.quantity<0?' internal-deficit':'')} disabled={disabled} onClick={open} title="Изменить количество на складе">{item?item.quantity:'Не задано'}</button>{item&&<button className="internal-history" aria-label={'История: '+item.title} onClick={()=>void stockApi('/internal-stock/'+item.id+'/history'+context).then(d=>setHistory(d.movements)).catch(e=>toast.error(e.message))}><History size={15}/></button>}</div>
 {edit&&<StockModal label="Количество на складе" busy={busy} onClose={()=>setEdit(false)}><button aria-label="Закрыть" disabled={busy} className="internal-close" onClick={()=>setEdit(false)}><X size={18}/></button><h2>На складе</h2><p>{item?.title||source?.title}</p><form onSubmit={save}><label>Количество<input autoFocus inputMode="numeric" value={quantity} onChange={e=>setQuantity(e.target.value)}/></label>{item&&<label>Причина изменения<input value={reason} maxLength={300} required onChange={e=>setReason(e.target.value)} placeholder="Приёмка, пересчёт, списание…"/></label>}{error&&<p role="alert">{error}</p>}<Button disabled={busy||!!item&&!reason.trim()} type="submit">{busy?'Сохраняем…':'Сохранить'}</Button></form></StockModal>}
 {history&&<StockModal label="История остатка" fixedHeader subtitle={item?.title} onClose={()=>setHistory(null)}><button className="internal-close" aria-label="Закрыть" onClick={()=>setHistory(null)}><X size={18}/></button>{history.map((m,i)=><div className="internal-movement" key={i}><div><strong>{m.delta===0?<>Остаток подтверждён: {m.balance} шт.</>:<>{m.delta>0?'+':''}{m.delta} шт. → {m.balance} шт.</>}</strong><small>{m.reference}</small></div><time>{new Date(m.created_at).toLocaleString('ru-RU')}</time></div>)}{!history.length&&<p>Движений пока нет</p>}</StockModal>}</>;
}
export {OzonStocks as OzonInternalStocks} from './ozon-stocks';
