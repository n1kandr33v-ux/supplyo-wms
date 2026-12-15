import {useEffect,useState} from 'react';
import {Button} from './components/ui/button';
import {Dialog,DialogContent,DialogHeader,DialogTitle,DialogDescription} from './components/ui/dialog';
import {UsersRound,ChevronRight} from 'lucide-react';
import './warehouse-assignments.css';
type Binding={storeId:string;warehouseId:string};
type Warehouse={id:string;name:string;wmsScopes?:Binding[];[key:string]:any};
type Option=Binding&{label:string;defaultAssigned?:boolean;unavailable?:boolean};
type Snapshot={data:Warehouse[];version:number};
const key=(b:Binding)=>JSON.stringify([b.storeId,b.warehouseId]);
async function request(path:string,body?:unknown){const r=await fetch('/api/workspace'+path,{method:body===undefined?'GET':'POST',credentials:'same-origin',headers:{'Content-Type':'application/json','X-Supplyo-Client':'web'},body:body===undefined?undefined:JSON.stringify(body)});const d=await r.json();if(!r.ok)throw Error(d.error||'Не удалось загрузить привязки.');return d;}
export function StoreWarehouseAccess({storeId,storeName,ready,onCreate,onSaved}:{storeId:string;storeName:string;ready:boolean;onCreate:()=>void;onSaved:()=>void}){
 const [open,setOpen]=useState(false),[needsSetup,setNeedsSetup]=useState(false),[revision,setRevision]=useState(0);
 useEffect(()=>{let active=true;if(!ready)return;void request('').then(d=>{if(active)setNeedsSetup(d.warehouses.data.some((w:Warehouse)=>Array.isArray(w.staff)&&w.staff.length>0)&&!d.warehouses.data.some((w:Warehouse)=>w.wmsScopes?.some(b=>b.storeId===storeId)))}).catch(()=>{});return()=>{active=false}},[ready,storeId,revision,open]);
 return <div className="store-warehouse-access"><Button variant="ghost" onClick={()=>setOpen(true)}><UsersRound size={16}/><span>{needsSetup?'Настроить доступ сотрудников':'Доступ сотрудников'}</span><ChevronRight size={15}/></Button>{needsSetup&&<p className="store-access-hint">Выберите склад, чтобы сотрудники увидели магазин.</p>}<Dialog open={open} onOpenChange={setOpen}><DialogContent className="store-access-dialog"><DialogHeader><DialogTitle>Доступ сотрудников</DialogTitle><DialogDescription>{storeName}</DialogDescription></DialogHeader>{open&&<WarehouseAssignments storeId={storeId} onCreate={()=>{setOpen(false);onCreate()}} onSaved={()=>{setRevision(n=>n+1);onSaved()}}/>}</DialogContent></Dialog></div>;
}
export function WarehouseAssignments({storeId,onCreate,onSaved}:{storeId:string;onCreate:()=>void;onSaved:()=>void}){
 const [snapshot,setSnapshot]=useState<Snapshot|null>(null),[options,setOptions]=useState<Option[]>([]),[selected,setSelected]=useState<Record<string,string>>({}),[original,setOriginal]=useState(''),[error,setError]=useState(''),[saving,setSaving]=useState(false),[notice,setNotice]=useState(''),[reload,setReload]=useState(0);
 useEffect(()=>{let alive=true;setSnapshot(null);setError('');void Promise.all([request(''),request('/bindings')]).then(([data,list])=>{
  if(!alive)return;const warehouses:Warehouse[]=data.warehouses.data,rows:Option[]=[...list.options];
  for(const w of warehouses)for(const b of w.wmsScopes||[])if(!rows.some(o=>key(o)===key(b)))rows.push({...b,label:'Кабинет больше недоступен',unavailable:true});
  const initial:Record<string,string>={};for(const o of rows)initial[key(o)]=warehouses.find(w=>w.wmsScopes?.some(b=>key(b)===key(o)))?.id||(warehouses.length===1&&warehouses[0].wmsScopes===undefined&&o.defaultAssigned?warehouses[0].id:'');
  setOptions(rows);setSelected(initial);setOriginal(JSON.stringify(initial));setSnapshot(data.warehouses);
 }).catch(e=>{if(alive)setError(e.message);});return()=>{alive=false;};},[reload]);
 const ownOptions=options.filter(o=>!o.defaultAssigned&&o.storeId===storeId);
 const changed=JSON.stringify(selected)!==original;
 async function save(){if(!snapshot||saving)return;setSaving(true);setError('');setNotice('');try{
  const data=snapshot.data.map(w=>({...w,wmsScopes:options.filter(o=>selected[key(o)]===w.id).map(({storeId,warehouseId})=>({storeId,warehouseId}))}));
  const result=await request('/warehouses',{version:snapshot.version,data});setSnapshot({data,version:result.version});setOriginal(JSON.stringify(selected));setNotice('Привязки сохранены. Доступ сотрудников обновится автоматически.');onSaved();
 }catch(e){setError((e as Error).message);}finally{setSaving(false);}}
 return <div className="warehouse-assignments warehouse-assignments-modal"><p className="assignment-explanation">Укажите, какой склад обрабатывает заказы магазина. Доступ получат его сотрудники с учётом назначенных прав.</p>
 {error&&<p role="alert" className="live-error">{error} <Button variant="ghost" onClick={()=>setReload(n=>n+1)}>Обновить</Button></p>}
 {!snapshot?!error&&<p role="status">Загружаем кабинеты…</p>:!snapshot.data.length?<section><h2>Сначала создайте склад</h2><p>Затем выберите, с какими кабинетами работают его сотрудники.</p><Button onClick={onCreate}>Создать склад</Button></section>:<section className="assignment-card">
 <div className="assignment-card-heading"><Button variant="ghost" disabled={saving} onClick={()=>setReload(n=>n+1)}>Обновить список</Button><span>{ownOptions.filter(o=>!selected[key(o)]).length} не назначено</span></div>
 {!ownOptions.length?<p>Склады появятся после проверки API-ключа. Можно обновить список.</p>:<div className="assignment-rows">{ownOptions.map(o=><div className="assignment-row" key={key(o)}><div><strong>{o.label.split(' · ').at(-1)}</strong><small>{o.unavailable?'Удалите недоступную привязку':selected[key(o)]?'Доступ предоставлен':'Доступ не предоставлен'}</small></div><select aria-label={'Склад фулфилмента для '+o.label} disabled={saving} value={selected[key(o)]||''} onChange={e=>{setSelected({...selected,[key(o)]:e.target.value});setNotice('');}}><option value="">Не назначен</option>{snapshot.data.map(w=><option key={w.id} value={w.id} disabled={o.unavailable}>{w.name}</option>)}</select></div>)}</div>}
 {notice&&<p role="status" className="assignment-success">{notice}</p>}<div className="assignment-footer"><Button disabled={!changed||saving} onClick={()=>void save()}>{saving?'Сохраняем…':'Сохранить'}</Button><Button variant="ghost" onClick={onCreate}>Склады и сотрудники</Button></div></section>}
 </div>;
}
