import {useState} from 'react';
import {Plus,Trash2} from 'lucide-react';
import {Button} from './ui/button';
import {Input} from './ui/input';
import {Dialog,DialogContent,DialogHeader,DialogTitle,DialogFooter} from './ui/dialog';
import {invoiceLine,invoiceTotal,type PriceService,type InvoiceItem} from '../lib/invoice';
import './invoice-services.css';
const money=(n:number)=>n.toLocaleString('ru-RU',{style:'currency',currency:'RUB'});
function InvoiceNumberInput({label,value,onChange}:{label:string;value:number;onChange:(value:number)=>void}){
 return <Input aria-label={label} type="text" inputMode="numeric" value={value?String(value):''} placeholder="0" onChange={event=>{
  const input=event.currentTarget.value;
  if(/^\d*$/.test(input)&&Number(input)<=1e9)onChange(Number(input));
 }}/>;
}
export function InvoiceServices({items,onChange,prices=[]}:{items:InvoiceItem[];onChange:(items:InvoiceItem[])=>void;prices?:PriceService[]}){
 const [search,setSearch]=useState('');
 const key=(item:InvoiceItem)=>item.lineId||item.serviceId;
 const update=(item:InvoiceItem,patch:Partial<InvoiceItem>)=>onChange(items.map(row=>key(row)===key(item)?{...row,...patch}:row));
 function add(price?:PriceService){
  const lineId=crypto.randomUUID();
  onChange([...items,price?{serviceId:price.id,lineId,title:price.title,unit:price.unit,rate:price.rate,quantity:1}:{serviceId:lineId,lineId,custom:true,title:'',unit:'шт.',rate:0,quantity:1}]);
 }
 return <div className="invoice-services">
  <div className="invoice-service-heading"><strong>Услуги и работы</strong><span>Суммы рассчитываются по количеству и цене</span></div>
  {items.length>8&&<Input aria-label="Найти услугу" placeholder="Найти услугу" value={search} onChange={e=>setSearch(e.target.value)}/>}
  {!!items.length&&<div className="invoice-services-scroll"><table><thead><tr><th>Услуга</th><th>Цена, ₽</th><th>Количество</th><th>Сумма</th><th/></tr></thead><tbody>
   {items.filter(i=>i.title.toLowerCase().includes(search.toLowerCase())).map(item=><tr key={key(item)}>
    <td>{item.custom?<div className="invoice-custom-fields"><Input required maxLength={500} aria-label="Наименование услуги" placeholder="Наименование услуги" value={item.title} onChange={e=>update(item,{title:e.target.value})}/><Input required maxLength={30} aria-label="Единица измерения" value={item.unit} onChange={e=>update(item,{unit:e.target.value})}/></div>:<><strong>{item.title}</strong><small>за {item.unit}</small></>}
     <details className="invoice-line-details"><summary>Этап и примечание</summary><Input aria-label="Этап" placeholder="Этап, например упаковка" maxLength={100} value={item.stage||''} onChange={e=>update(item,{stage:e.target.value})}/><Input aria-label="Примечание к услуге" placeholder="Примечание" maxLength={500} value={item.note||''} onChange={e=>update(item,{note:e.target.value})}/></details></td>
    <td>{item.custom?<InvoiceNumberInput label="Цена услуги" value={item.rate} onChange={rate=>update(item,{rate})}/>:money(item.rate)}</td>
    <td><InvoiceNumberInput label={'Количество: '+item.title} value={item.quantity} onChange={quantity=>update(item,{quantity})}/></td>
    <td>{money(invoiceLine(item))}</td><td><Button type="button" variant="ghost" size="icon" aria-label={'Убрать услугу: '+item.title} onClick={()=>onChange(items.filter(row=>key(row)!==key(item)))}><Trash2 size={16}/></Button></td>
   </tr>)}
  </tbody></table></div>}
  <div className="invoice-add-lines">{prices.length>0&&<select aria-label="Добавить услугу из прайса" disabled={items.length>=500} value="" onChange={e=>{const price=prices.find(p=>p.id===e.target.value);if(price)add(price)}}><option value="">Добавить услугу из прайса</option>{([['fbs','ФБС'],['fbo','ФБО'],[undefined,'Общий прайс']] as const).map(([mode,label])=>{
 const group=prices.filter(price=>price.mode===mode);
 return group.length?<optgroup key={label} label={label}>{group.map(price=><option key={price.id} value={price.id}>{price.title}</option>)}</optgroup>:null;
})}</select>}<Button type="button" variant="outline" disabled={items.length>=500} onClick={()=>add()}><Plus size={16}/>Добавить свою услугу</Button></div>
  <div className="invoice-service-total"><span>Итого к оплате</span><strong>{money(invoiceTotal(items))}</strong></div>
 </div>;
}
export function PriceEditor({prices,onSave,onClose}:{prices:PriceService[];onSave:(prices:PriceService[])=>Promise<boolean>;onClose:()=>void}){
 const [items,setItems]=useState(()=>prices.map(p=>({...p,rateInput:String(p.rate)}))),[busy,setBusy]=useState(false),[error,setError]=useState('');
 const update=(id:string,patch:Partial<PriceService & {rateInput:string}>)=>setItems(rows=>rows.map(r=>r.id===id?{...r,...patch}:r));
 async function save(e:React.FormEvent){e.preventDefault();if(items.some(i=>!i.title.trim()||!i.unit.trim()||!Number.isFinite(i.rate)||i.rate<0||i.rate>1e9||Math.abs(i.rate*100-Math.round(i.rate*100))>0.00001)){setError('Заполните название, единицу и цену каждой услуги.');return}setBusy(true);setError('');try{if(await onSave(items.map(({rateInput:_,...i})=>({...i,title:i.title.trim(),unit:i.unit.trim()}))))onClose();else setError('Не удалось сохранить прайс. Проверьте сообщение раздела.')}catch{setError('Не удалось сохранить прайс.')}finally{setBusy(false)}}
 return <Dialog open onOpenChange={v=>{if(!v&&!busy)onClose()}}><DialogContent className="invoice-price-dialog" showCloseButton={!busy}><form onSubmit={save}><DialogHeader><DialogTitle>Прайс фулфилмента</DialogTitle></DialogHeader><p className="invoice-price-intro">Сохраните услуги и цены один раз. Они будут подставляться в новые счета. Старые счета сохранят свои цены.</p><div className="invoice-services-scroll"><table><thead><tr><th>Услуга</th><th>Ед. изм.</th><th>Цена, ₽</th><th/></tr></thead><tbody>{items.map(i=><tr key={i.id}><td><Input disabled={busy} required maxLength={500} aria-label="Название услуги" placeholder="Название услуги" value={i.title} onChange={e=>update(i.id,{title:e.target.value})}/></td><td><Input disabled={busy} required maxLength={30} aria-label={'Единица: '+i.title} placeholder="шт." value={i.unit} onChange={e=>update(i.id,{unit:e.target.value})}/></td><td><Input disabled={busy} required aria-label={'Цена: '+i.title} type="number" min="0" max="1000000000" step="0.01" value={i.rateInput} onChange={e=>update(i.id,{rate:Number(e.target.value),rateInput:e.target.value})}/></td><td><Button type="button" variant="ghost" size="icon" disabled={busy} aria-label={'Удалить услугу: '+i.title} onClick={()=>setItems(rows=>rows.filter(r=>r.id!==i.id))}><Trash2 size={15}/></Button></td></tr>)}</tbody></table>{!items.length&&<div className="invoice-price-empty">Прайс пока не заполнен. Добавьте услуги фулфилмента.</div>}</div><Button type="button" variant="outline" disabled={items.length>=500||busy} onClick={()=>setItems(rows=>[...rows,{id:crypto.randomUUID(),title:'',unit:'шт.',rate:0,rateInput:''}])}><Plus size={16}/>Добавить услугу</Button>{error&&<p role="alert" className="invoice-price-error">{error}</p>}<DialogFooter><Button type="button" variant="outline" disabled={busy} onClick={onClose}>Отменить</Button><Button type="submit" disabled={busy}>{busy?'Сохраняем…':'Сохранить прайс'}</Button></DialogFooter></form></DialogContent></Dialog>;
}
