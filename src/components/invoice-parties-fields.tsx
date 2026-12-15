import {Input} from './ui/input';
import {emptyParty,type InvoiceParty,type InvoiceParties} from '../lib/invoice-parties';

const fields:Record<keyof InvoiceParty,string>={name:'Наименование',inn:'ИНН',kpp:'КПП',address:'Юридический адрес',bank:'Наименование банка',bik:'БИК',account:'Расчётный счёт',correspondent:'Корреспондентский счёт'};

export function InvoicePartiesFields({value,client,onChange}:{value?:InvoiceParties;client:string;onChange:(value:InvoiceParties)=>void}){
 const parties=value||{seller:emptyParty,buyer:{...emptyParty,name:client},tax:''};
 const render=(side:'seller'|'buyer')=>{
  const data=parties[side];
  const keys=(side==='seller'?Object.keys(fields):['name','inn','kpp','address','bank','bik','account','correspondent']) as (keyof InvoiceParty)[];
  return <div className="invoice-party-fields">{keys.map(key=><label key={key} className={['name','address','bank'].includes(key)?'invoice-party-wide':undefined}>{fields[key]}<Input value={data[key]||''} maxLength={key==='bank'?45:key==='name'?160:key==='address'?500:key==='inn'?12:key==='bik'||key==='kpp'?9:20} inputMode={['inn','kpp','bik','account','correspondent'].includes(key)?'numeric':undefined} onChange={event=>onChange({...parties,[side]:{...data,[key]:event.target.value}})}/></label>)}</div>;
 };
 return <div className="invoice-document-fields">
  <details><summary>Мои реквизиты {parties.seller.name&&'· '+parties.seller.name}</summary>{render('seller')}<label>НДС<Input value={parties.tax} maxLength={80} placeholder="Укажите, например «Без НДС»" onChange={event=>onChange({...parties,tax:event.target.value})}/></label></details>
  <details><summary>Реквизиты клиента {parties.buyer.inn&&'· ИНН '+parties.buyer.inn}</summary>{render('buyer')}</details>
  <small>При сохранении счёта ВМС запомнит реквизиты получателя и выбранного клиента.</small>
 </div>;
}
