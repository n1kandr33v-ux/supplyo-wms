import {invoiceTotal} from './invoice.ts';
import type {PriceService,InvoiceItem,PriceMode} from './invoice.ts';
export type Grid=string[][];
export const normalizeHeader=(value:string)=>value.normalize('NFKC').toLocaleLowerCase('ru-RU').replace(/[\s\u200b\ufeff.,:₽()/_–—-]+/g,'');
export function parseCsv(text:string):Grid{
 const sample=text.split(/\r?\n/).slice(0,30).join('\n');let semicolons=0,commas=0,inQuotes=false;
 for(let i=0;i<sample.length;i++){if(sample[i]==='"'){if(inQuotes&&sample[i+1]==='"'){i++;continue;}inQuotes=!inQuotes;}else if(!inQuotes){if(sample[i]===';')semicolons++;if(sample[i]===',')commas++;}}
 const delimiter=semicolons>commas?';':',';
 const rows:Grid=[];let row:string[]=[],cell='',quoted=false;
 for(let i=0;i<text.length;i++){const c=text[i];if(c==='"'){if(quoted&&text[i+1]==='"'){cell+='"';i++;}else quoted=!quoted;}else if(!quoted&&c===delimiter){row.push(cell);cell='';}else if(!quoted&&(c==='\n'||c==='\r')){if(c==='\r'&&text[i+1]==='\n')i++;row.push(cell);if(row.some(v=>v.trim()))rows.push(row);row=[];cell='';}else cell+=c;}
 if(quoted)throw Error('В таблице не закрыта кавычка.');row.push(cell);if(row.some(v=>v.trim()))rows.push(row);return rows;
}
export function tableNumber(value:string,label:string){
 const raw=value.trim().replace(/[\s\u00a0₽]/g,'').replace(/^(?:р|руб)\./i,'').replace(/(?:р|руб)\.?$/i,'').replace(',','.');
 if(!/^-?\d+(?:\.\d+)?$/.test(raw))throw Error(`Некорректное число: ${label}.`);
 const n=Number(raw);if(!Number.isFinite(n)||n<0||n>1e9)throw Error(`Проверьте значение: ${label}.`);return n;
}
export function tableDate(value:string,fallback:string){
 const v=value.trim();if(!v)return fallback;
 let date=v;if(/^\d{5}(?:\.\d+)?$/.test(v))date=new Date((Math.floor(Number(v))-25569)*86400000).toISOString().slice(0,10);
 else {const m=v.match(/^(\d{1,2})\.(\d{1,2})\.(\d{4})$/);if(m)date=`${m[3]}-${m[2].padStart(2,'0')}-${m[1].padStart(2,'0')}`;}
 if(!/^\d{4}-\d{2}-\d{2}$/.test(date)||new Date(date+'T12:00:00Z').toISOString().slice(0,10)!==date)throw Error('Проверьте дату: '+value);return date;
}
export type ColumnMap=Record<string,number>;
export const importColumns={stage:['этап'],service:['услуга','наименование','названиеуслуги','наименованиеуслуги','работа','описание','товар'],unit:['едизм','единица','единицаизмерения','ед'],rate:['цена','тариф','ставка','ценаруб','ценазаединицу','ценар','ценазаед','ценазаедруб'],quantity:['количество','колво','количествошт','общееколво','общееколичество'],amount:['сумма','итого','суммаруб','стоимость','суммар','коплате'],number:['no','счет','номер','номерсчета','номерсчёта','№счета','№'],person:['клиент','контрагент','заказчик','плательщик'],date:['дата','датасчета','датасчёта'],due:['срокоплаты','оплатитьдо']} as const;
export function guessColumns(grid:Grid){
 let index=0,best=-1,map:ColumnMap={};
 for(let i=0;i<Math.min(30,grid.length);i++){const next:ColumnMap={};for(const [key,aliases] of Object.entries(importColumns)){const at=grid[i].findIndex(c=>(aliases as readonly string[]).includes(normalizeHeader(c)));if(at>=0)next[key]=at;}const score=Object.keys(next).length;if(score>best){best=score;index=i;map=next;}}
 return {index,map};
}
export function importPrices(grid:Grid,header:number,map:ColumnMap,existing:PriceService[],mode?:PriceMode):PriceService[]{
 if(map.service===undefined||map.rate===undefined)throw Error('Выберите столбцы «Услуга» и «Цена».');
 const next=[...existing],seen=new Set<string>();
 for(const [i,row] of grid.slice(header+1).entries()){
  const title=(row[map.service]||'').trim();if(!title||/^(итого|всего)/i.test(title))continue;
  const unit=(row[map.unit]||'шт.').trim()||'шт.',key=normalizeHeader(title)+'|'+normalizeHeader(unit);
  if(seen.has(key))throw Error(`Услуга повторяется: ${title}.`);seen.add(key);
  const rate=tableNumber(row[map.rate]||'',`цена, строка ${header+i+2}`);if(Math.abs(rate*100-Math.round(rate*100))>0.00001)throw Error('В цене допустимо два знака после запятой.');
  const at=next.findIndex(p=>p.mode===mode&&normalizeHeader(p.title)+'|'+normalizeHeader(p.unit)===key),value={id:at<0?crypto.randomUUID():next[at].id,title,unit,rate,...(mode?{mode}:{})};if(at<0)next.push(value);else next[at]=value;
 }
 if(!seen.size)throw Error('В таблице нет услуг с ценами.');if(next.length>500)throw Error('В прайсе может быть до 500 услуг.');return next;
}
export type ImportedInvoice={number:string;person:string;date:string;due:string;title:string;amount:number;invoiceItems?:InvoiceItem[]};
export function importInvoices(grid:Grid,header:number,map:ColumnMap,defaults:{number:string;person:string;date:string;due:string},mode:'register'|'services'):ImportedInvoice[]{
 if(mode==='services'){
  if(map.service===undefined||map.quantity===undefined||map.rate===undefined)throw Error('Выберите столбцы услуги, количества и цены.');
  if(!defaults.person.trim()||!defaults.number.trim())throw Error('Укажите клиента и номер счёта.');
  const items:InvoiceItem[]=[];
  let previousTitle='',previousStage='';
  for(const [i,row] of grid.slice(header+1).entries()){
   const titleCell=(row[map.service]||'').trim(),stageCell=(row[map.stage]||'').trim();
   if(row.some(cell=>/^(?:итого|всего|к оплате)\s*:?$/i.test(cell.trim()))){previousTitle='';previousStage='';continue;}
   if(stageCell&&stageCell!==previousStage){previousTitle='';previousStage=stageCell;}
   if(titleCell)previousTitle=titleCell;
   const hasQuantity=Boolean(row[map.quantity]?.trim()),hasRate=Boolean(row[map.rate]?.trim());
   if(!hasQuantity&&!hasRate)continue;
   const title=previousTitle||stageCell;
   if(!title)throw Error('Не указана услуга в строке '+(header+i+2));
   const quantity=tableNumber(row[map.quantity]||'',`количество, строка ${header+i+2}`),rate=tableNumber(row[map.rate]||'',`цена, строка ${header+i+2}`);const declared=(row[map.amount]||'').trim();
   if(declared&&Math.round(tableNumber(declared,'сумма, строка '+(header+i+2))*100)!==Math.round(quantity*rate*100))throw Error('Сумма расходится с количеством и ценой в строке '+(header+i+2));
   if(!quantity)continue;
   if(Math.abs(quantity*1000-Math.round(quantity*1000))>0.00001||Math.abs(rate*100-Math.round(rate*100))>0.00001)throw Error('Количество — до 3 знаков после запятой, цена — до 2.');
   const stage=previousStage;
   items.push({serviceId:crypto.randomUUID(),title,...(stage?{stage}:{}),unit:(row[map.unit]||'шт.').trim()||'шт.',quantity,rate});
  }
  if(!items.length||items.length>500)throw Error('В счёте должно быть от 1 до 500 услуг.');
  // Rounded per line to kopecks, matching the invoice calculation.
  const amount=invoiceTotal(items);
  if(amount<=0)throw Error('Сумма счёта должна быть больше нуля.');return [{...defaults,title:'Услуги фулфилмента',amount,invoiceItems:items}];
 }
 if(map.person===undefined||map.amount===undefined)throw Error('Выберите столбцы «Клиент» и «Сумма».');
 const result:ImportedInvoice[]=[];const keys=new Set<string>();
 for(const [i,row] of grid.slice(header+1).entries()){
  const person=(row[map.person]||'').trim(),raw=(row[map.amount]||'').trim();if(!person&&!raw)continue;if(/^(итого|всего)/i.test(person))continue;
  if(!person)throw Error('Не указан клиент в строке '+(header+i+2));
  const number=(row[map.number]||'').trim()||defaults.number+'-'+(result.length+1),date=tableDate(row[map.date]||'',defaults.date),due=tableDate(row[map.due]||'',defaults.due),amount=tableNumber(raw,'сумма в строке '+(header+i+2));
  if(amount<=0||Math.abs(amount*100-Math.round(amount*100))>0.00001)throw Error('Сумма должна быть положительной, до двух знаков после запятой.');
  const key=normalizeHeader(person)+'|'+number;if(keys.has(key))throw Error('Повторяется счёт '+number+' для '+person);keys.add(key);
  result.push({number,person,date,due,title:(row[map.service]||'Услуги фулфилмента').trim(),amount});
 }
 if(!result.length||result.length>1000)throw Error('В таблице должно быть от 1 до 1000 счетов.');return result;
}
