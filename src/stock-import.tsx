import {useState} from 'react';
import {readImportTable} from './lib/read-import-table';
import './live-stocks.css';
import {Button} from './components/ui/button';
import {StockModal,stockApi,useStockConfirmation} from './internal-stocks';
export function StockImport({context,onSaved}:{context:string;onSaved:(id?:string)=>Promise<void>}){
 type Preview={id:string;count:number;quantity:number;duplicate:{filename:string;createdAt:string}|null;items:{title:string;article:string;barcode:string;quantity:number;before:number;after:number}[]};
 const [allowDuplicate,setAllowDuplicate]=useState(false);
 const [preview,setPreview]=useState<Preview|null>(null),[busy,setBusy]=useState(false),[error,setError]=useState('');
 const confirmation=useStockConfirmation();
 async function read(file:File){setBusy(true);setError('');try{
 const rows=await readImportTable(file);
 const normalize=(v:string)=>v.normalize('NFKC').toLocaleLowerCase('ru-RU').replace(/[^a-zа-яё0-9]/g,'');
 const barcodeHeaders=['баркод','штрихкод','barcode'],quantityHeaders=['количество','колво','колвошт','количествошт','quantity'];
 const headerIndex=rows.slice(0,30).findIndex(row=>row.some(v=>barcodeHeaders.includes(normalize(v)))&&row.some(v=>quantityHeaders.includes(normalize(v))));
 if(headerIndex<0)throw Error('Не найдены столбцы «Баркод» и «Количество». Проверьте названия на первом листе.');
 const header=rows[headerIndex].map(normalize),barCol=header.findIndex(v=>barcodeHeaders.includes(v)),qtyCol=header.findIndex(v=>quantityHeaders.includes(v));
 if(header.filter(v=>barcodeHeaders.includes(v)).length!==1||header.filter(v=>quantityHeaders.includes(v)).length!==1)throw Error('Оставьте по одному столбцу для баркода и количества.');
 const payload=rows.slice(headerIndex+1).map((cells,i)=>({barcode:(cells[barCol]||'').trim(),raw:(cells[qtyCol]||'').trim(),row:headerIndex+i+2})).filter(row=>row.barcode||row.raw).map(row=>{
  const quantity=Number(row.raw.replace(/\s/g,'').replace(',','.'));
  if(!/^\d{6,30}$/.test(row.barcode)||!/^\d+(?:[.,]0+)?$/.test(row.raw.replace(/\s/g,''))||!Number.isInteger(quantity)||quantity<1||quantity>1000000)throw Error('Проверьте баркод и положительное целое количество. Строка '+row.row+'.');
  return {barcode:row.barcode,quantity};
 });
 if(!payload.length)throw Error('Заполните баркоды и количество в шаблоне.');
 setAllowDuplicate(false);setPreview(await stockApi('/internal-stock/import-preview'+context,{rows:payload,filename:file.name}));
 }catch(e){setError((e as Error).message)}finally{setBusy(false)}}
 async function confirm(){if(!preview||busy||preview.duplicate&&!allowDuplicate||!await confirmation.confirm(`Добавить ${preview.quantity} шт. к текущим остаткам по ${preview.count} позициям?`))return;setBusy(true);setError('');try{await stockApi('/internal-stock/import-confirm'+context,{id:preview.id,allowDuplicate});setPreview(null);await onSaved(preview.id)}catch(e){setError((e as Error).message)}finally{setBusy(false)}}
 return <>{confirmation.dialog}<a className="stock-export" href="/downloads/stocks-template.xlsx" download>Шаблон Excel</a><label><input type="file" accept=".xlsx" disabled={busy} style={{display:'none'}} onChange={e=>{const f=e.target.files?.[0];e.target.value='';if(f)void read(f)}}/><span className="stock-export">{busy?'Загружаем…':'Добавить остатки из Excel'}</span></label>{!preview&&error&&<p role="alert">{error}</p>}{preview&&<StockModal label="Приёмка из Excel" busy={busy} onClose={()=>setPreview(null)}><h2>Добавить остатки из Excel?</h2><p>К текущему остатку на складе прибавится {preview.quantity} шт. для {preview.count} товаров. Остатки WB не меняются.</p>{preview.duplicate&&<div className="stock-import-duplicate" role="status"><p>Такие же товары и количества уже добавляли на этот склад {new Date(preview.duplicate.createdAt).toLocaleString('ru-RU')}. Файл: {preview.duplicate.filename}.</p><label><input type="checkbox" checked={allowDuplicate} disabled={busy} onChange={e=>setAllowDuplicate(e.target.checked)}/> Это отдельная приёмка, добавить ещё раз</label></div>}<div className="stock-import-preview"><table><thead><tr><th>Товар</th><th>Было</th><th>Добавим</th><th>Станет</th></tr></thead><tbody>{preview.items.map((row,i)=><tr key={i}><td>{row.title}<small>{[row.article,row.barcode].filter(Boolean).join(' · ')}</small></td><td>{row.before}</td><td>+{row.quantity}</td><td>{row.after}</td></tr>)}</tbody></table></div>{error&&<p role="alert">{error}</p>}<Button disabled={busy||!!preview.duplicate&&!allowDuplicate} onClick={()=>void confirm()}>Подтвердить добавление</Button><Button disabled={busy} variant="secondary" onClick={()=>setPreview(null)}>Отмена</Button></StockModal>}</>;
}
