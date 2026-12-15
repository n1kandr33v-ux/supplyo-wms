export type CashOperation={id:string;kind:string;date:string;title:string;amount:number;category?:string};
export const operationCategories=['Оплата материалов','Зарплата','Аренда','Услуги фулфилмента','Хранение','Доставка','Оборудование','Коммунальные услуги','Другое'];
export function operationCategory(entry:Pick<CashOperation,'id'|'kind'|'title'|'category'>):string{
 if(entry.category)return entry.category;
 if(entry.kind==='work'||entry.id.startsWith('salary-'))return 'Зарплата';
 const title=entry.title.toLowerCase();
 if(title.includes('аренд'))return 'Аренда';if(title.includes('хранени'))return 'Хранение';
 if(title.includes('короба и упаковочные')||title.includes('материал'))return 'Оплата материалов';
 if(title.includes('доставк'))return 'Доставка';if(title.includes('оборудован'))return 'Оборудование';
 if(title.includes('сборка')||title.includes('фулфилмент')||title.includes('упаковка'))return 'Услуги фулфилмента';
 return 'Другое';
}
const iso=(date:Date)=>date.toISOString().slice(0,10);
const utc=(date:string)=>new Date(date+'T12:00:00Z');
export function accountingPeriods(today:string){
 const date=utc(today),year=date.getUTCFullYear(),month=date.getUTCMonth();
 const back=(days:number)=>iso(new Date(+date-days*86400000));
 return [
  {label:'7 дней',from:back(6),to:today},
  {label:'30 дней',from:back(29),to:today},
  {label:'Этот месяц',from:iso(new Date(Date.UTC(year,month,1,12))),to:iso(new Date(Date.UTC(year,month+1,0,12)))},
  {label:'Прошлый месяц',from:iso(new Date(Date.UTC(year,month-1,1,12))),to:iso(new Date(Date.UTC(year,month,0,12)))},
 ];
}
export function expenseBreakdown(rows:CashOperation[]){
 const categories=new Map<string,number>();
 for(const row of rows)if(row.kind==='expense'){const name=operationCategory(row);categories.set(name,(categories.get(name)||0)+Math.round(row.amount*100));}
 const total=[...categories.values()].reduce((sum,n)=>sum+n,0);
 return [...categories].map(([name,kopecks])=>({name,amount:kopecks/100,percent:total?kopecks/total*100:0})).sort((a,b)=>b.amount-a.amount||a.name.localeCompare(b.name));
}
export function cashSeries(rows:CashOperation[],from:string,to:string){
 const cash=rows.filter(r=>(r.kind==='income'||r.kind==='expense')&&(!from||r.date>=from)&&(!to||r.date<=to));
 const dates=cash.map(r=>r.date).sort(),start=from||dates[0],end=to||dates.at(-1);
 if(!cash.length||!start||!end)return {buckets:[],group:'По дням'};
 const span=(+utc(end)-+utc(start))/86400000+1,group=span<=45?'По дням':span<=210?'По 7 дней':span<=730?'По месяцам':'По годам';
 const buckets:{from:string;to:string;income:number;expense:number}[]=[];
 let cursor=utc(start);const limit=utc(end);
 while(cursor<=limit){
  let next:Date;
  if(span<=45)next=new Date(+cursor+86400000);
  else if(span<=210)next=new Date(+cursor+7*86400000);
  else if(span<=730)next=new Date(Date.UTC(cursor.getUTCFullYear(),cursor.getUTCMonth()+1,1,12));
  else next=new Date(Date.UTC(cursor.getUTCFullYear()+1,0,1,12));
  buckets.push({from:iso(cursor),to:iso(new Date(Math.min(+next-86400000,+limit))),income:0,expense:0});cursor=next;
 }
 let index=0;
 for(const row of [...cash].sort((a,b)=>a.date.localeCompare(b.date))){
  while(index<buckets.length-1&&row.date>buckets[index].to)index++;
  const bucket=buckets[index];if(row.kind==='income')bucket.income+=Math.round(row.amount*100);else bucket.expense+=Math.round(row.amount*100);
 }
 return {group,buckets:buckets.map(b=>({...b,income:b.income/100,expense:b.expense/100}))};
}
export function chartMaximum(value:number){
 if(value<=0)return 1;const unit=10**Math.floor(Math.log10(value)),scaled=value/unit;
 return (scaled<=1?1:scaled<=2?2:scaled<=5?5:10)*unit;
}
