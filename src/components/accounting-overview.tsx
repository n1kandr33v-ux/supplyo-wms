import {useState} from 'react';
import {ArrowDownLeft,ArrowUpRight,ChevronRight,Plus,Upload} from 'lucide-react';
import type {AccountingEntry} from './accounting';
import {expenseBreakdown,cashSeries,chartMaximum,operationCategory} from '../lib/accounting-overview';
import {Button} from './ui/button';

const money=(n:number)=>n.toLocaleString('ru-RU',{style:'currency',currency:'RUB',maximumFractionDigits:2});
const shortMoney=(n:number)=>n.toLocaleString('ru-RU',{notation:'compact',maximumFractionDigits:1});
const date=(value:string)=>value.split('-').reverse().join('.');
const operations=(count:number)=>`${count} ${new Intl.PluralRules('ru-RU').select(count)==='one'?'операция':new Intl.PluralRules('ru-RU').select(count)==='few'?'операции':'операций'}`;
type Props={budgetLeft:number|null;budgetStart:number;onBudget:()=>void;rows:AccountingEntry[];balances:AccountingEntry[];from:string;to:string;onInvoices:()=>void;onEmployees:()=>void;onMoney:()=>void;onCategory:(name:string)=>void;onAddIncome:()=>void;onAddExpense:()=>void;onImportInvoices:()=>void;onConfirmInvoice:(invoice:AccountingEntry)=>void};

export function AccountingOverview({budgetLeft,budgetStart,onBudget,rows,balances,from,to,onInvoices,onEmployees,onMoney,onCategory,onAddIncome,onAddExpense,onImportInvoices,onConfirmInvoice}:Props){
 const [hovered,setHovered]=useState<{key:string;index:number}|null>(null);
 const cash=rows.filter(r=>r.kind==='income'||r.kind==='expense');
 const income=cash.filter(r=>r.kind==='income').reduce((n,r)=>n+Math.round(r.amount*100),0)/100,expense=cash.filter(r=>r.kind==='expense').reduce((n,r)=>n+Math.round(r.amount*100),0)/100;
 const invoices=balances.filter(r=>r.kind==='invoice'&&!r.paid).sort((a,b)=>(a.due||'9999').localeCompare(b.due||'9999'));
 const byPerson=new Map<string,{key:string;name:string;amount:number}>();
 for(const row of balances.filter(r=>r.kind==='work'&&!r.paid)){const key=row.employeeEmail||row.person,old=byPerson.get(key)||{key,name:row.person,amount:0};old.amount+=row.amount;byPerson.set(key,old);}
 const payroll=[...byPerson.values()].sort((a,b)=>b.amount-a.amount),today=new Date(Date.now()+10800000).toISOString().slice(0,10),cutoff=to&&to<today?to:today;
 const overdue=invoices.filter(r=>r.due&&r.due<cutoff),categories=expenseBreakdown(rows),series=cashSeries(rows,from,to);
 const maximum=chartMaximum(Math.max(0,...series.buckets.flatMap(b=>[b.income,b.expense]))),seriesKey=from+'|'+to;
 const latest=series.buckets.findLastIndex(b=>b.income||b.expense),selected=series.buckets[hovered?.key===seriesKey?hovered.index:latest];
 const invoiceTotal=invoices.reduce((n,r)=>n+r.amount,0),payrollTotal=payroll.reduce((n,r)=>n+r.amount,0);
 const recent=[...cash].sort((a,b)=>b.date.localeCompare(a.date)||(b.recordedAt||'').localeCompare(a.recordedAt||'')).slice(0,5);
 return <div className="accounting-overview">
  <section className="accounting-finance-summary accounting-panel" aria-label="Итоги за период">
   <div className="accounting-finance-heading"><span>Финансы за выбранный период</span><div><Button variant="secondary" onClick={onAddExpense}><Plus size={14}/>Расход</Button><Button onClick={onAddIncome}><Plus size={14}/>Доход</Button></div></div>
   <div className="accounting-overview-metrics">
    <button type="button" className="accounting-net" onClick={onMoney}><span>Доходы минус расходы</span><strong>{money(Math.round((income-expense)*100)/100)}</strong><small>Изменение денег за период</small></button>
    <button type="button" onClick={onMoney}><span><ArrowDownLeft size={15}/>Поступило</span><strong>{money(income)}</strong><small>{operations(cash.filter(r=>r.kind==='income').length)}</small></button>
    <button type="button" onClick={onMoney}><span><ArrowUpRight size={15}/>Потрачено</span><strong>{money(expense)}</strong><small>{operations(cash.filter(r=>r.kind==='expense').length)}</small></button>
   </div>
   <div className="accounting-budget-summary"><div><strong>Касса</strong>{budgetLeft===null?<span>Укажите, сколько денег было на дату начала учёта.</span>:<><span>Начальный остаток: {money(budgetStart)}</span><span>Сейчас: <strong>{money(budgetLeft)}</strong></span></>}</div><Button variant="secondary" onClick={onBudget}>{budgetLeft===null?'Указать начальный остаток':'Изменить начальный остаток'}</Button></div>
  </section>
  <div className="accounting-analysis-grid">
   <section className="accounting-panel accounting-spending" aria-labelledby="accounting-spending-title">
    <header><div><h2 id="accounting-spending-title">На что уходят деньги</h2><p>Расходы по категориям · {money(expense)}</p></div></header>
    {categories.length?<div className="accounting-category-chart">{categories.map(c=><button type="button" className="accounting-category-row" key={c.name} onClick={()=>onCategory(c.name)} aria-label={`${c.name}: ${money(c.amount)}, ${c.percent.toLocaleString('ru-RU',{maximumFractionDigits:1})}% расходов. Показать операции`}>
     <span className="accounting-category-name">{c.name}<ChevronRight size={13}/></span><strong>{money(c.amount)}</strong><span className="accounting-category-share">{c.percent.toLocaleString('ru-RU',{maximumFractionDigits:1})}%</span><span className="accounting-category-track" aria-hidden="true"><i style={{width:c.percent+'%'}}/></span>
    </button>)}</div>:<div className="accounting-chart-empty"><p>За этот период расходов нет</p><span>После добавления расходов здесь будет видно, сколько ушло на аренду, зарплату, материалы и другие статьи.</span><Button variant="secondary" onClick={onAddExpense}>Добавить расход</Button></div>}
    {!!categories.length&&<p className="accounting-chart-note">Нажмите на категорию, чтобы посмотреть операции.</p>}
   </section>
   <section className="accounting-panel accounting-cashflow" aria-labelledby="accounting-cashflow-title">
    <header><div><h2 id="accounting-cashflow-title">Доходы и расходы</h2>{series.buckets.length>0&&<p>{series.group} · суммы в рублях</p>}</div></header>
    {series.buckets.length?<>
     <div className="accounting-chart-legend"><span>Поступления</span><span>Расходы</span></div>
     <div className="accounting-cash-chart" role="group" aria-label="Движение денег по датам">
      <div className="accounting-chart-axis" aria-hidden="true"><span>{shortMoney(maximum)}</span><span>{shortMoney(maximum/2)}</span><span>0</span></div>
      <div className="accounting-chart-plot"><div className="accounting-chart-grid" aria-hidden="true"><i/><i/><i/></div><div className="accounting-chart-columns">{series.buckets.map((bucket,i)=>{
       const caption=`${date(bucket.from)}${bucket.to!==bucket.from?' — '+date(bucket.to):''}`;
       return <button type="button" key={bucket.from} className="accounting-chart-column" data-active={bucket===selected||undefined} onMouseEnter={()=>setHovered({key:seriesKey,index:i})} onFocus={()=>setHovered({key:seriesKey,index:i})} onClick={()=>setHovered({key:seriesKey,index:i})} aria-label={`${caption}: поступления ${money(bucket.income)}, расходы ${money(bucket.expense)}`}><span className="accounting-income-bar" style={{height:(bucket.income/maximum*100)+'%',minHeight:bucket.income?2:0}}/><span className="accounting-expense-bar" style={{height:(bucket.expense/maximum*100)+'%',minHeight:bucket.expense?2:0}}/></button>;
      })}</div></div>
     </div>
     <div className="accounting-chart-dates" aria-hidden="true"><span>{date(series.buckets[0].from).slice(0,5)}</span><span>{date(series.buckets[Math.floor(series.buckets.length/2)].from).slice(0,5)}</span><span>{date(series.buckets.at(-1)!.to).slice(0,5)}</span></div>
     <div className="accounting-chart-detail" aria-live="polite">{selected&&<><span>{date(selected.from)}{selected.to!==selected.from?' — '+date(selected.to):''}</span><div><span>Поступления <strong>{money(selected.income)}</strong></span><span>Расходы <strong>{money(selected.expense)}</strong></span></div></>}</div>
    </>:<div className="accounting-chart-empty"><p>Движения денег пока нет</p><span>Добавьте доход или расход либо подтвердите оплату счёта.</span></div>}
   </section>
  </div>
  <div className="accounting-settlements-grid">
   <section className="accounting-panel accounting-invoices-summary"><header><div><h2>Ожидаем оплату <span className="accounting-count">{invoices.length}</span></h2><p>Неоплаченные счета</p></div><strong className="accounting-settlement-total">{money(invoiceTotal)}</strong></header>
    {overdue.length>0&&<div className="accounting-overdue-note">Просрочено: {overdue.length} · {money(overdue.reduce((sum,r)=>sum+r.amount,0))}</div>}
    <div className="accounting-overview-list">{invoices.slice(0,3).map(r=><div className="accounting-settlement-row" key={r.id}><button className="accounting-settlement-name" onClick={onInvoices}><strong>{r.person}</strong><small>{r.number||'Без номера'}{r.due?' · до '+date(r.due):''}</small></button><strong>{money(r.amount)}</strong><Button variant="secondary" size="sm" onClick={()=>onConfirmInvoice(r)}>Оплата</Button></div>)}{!invoices.length&&<p className="accounting-compact-empty">Неоплаченных счетов нет</p>}</div>
    <footer><Button variant="ghost" onClick={onInvoices}>К неоплаченным<ChevronRight size={14}/></Button><Button variant="secondary" onClick={onImportInvoices}><Upload size={14}/>Загрузить счета</Button></footer>
   </section>
   <section className="accounting-panel accounting-payroll-summary"><header><div><h2>К выплате сотрудникам <span className="accounting-count">{payroll.length}</span></h2><p>Начислено, но ещё не выплачено</p></div><strong className="accounting-settlement-total">{money(payrollTotal)}</strong></header>
    <div className="accounting-overview-list">{payroll.slice(0,3).map(p=><button className="accounting-payroll-row" key={p.key} onClick={onEmployees}><span>{p.name}</span><strong>{money(p.amount)}</strong><ChevronRight size={14}/></button>)}{!payroll.length&&<p className="accounting-compact-empty">Невыплаченных начислений нет</p>}</div>
    <footer><Button variant="ghost" onClick={onEmployees}>Сотрудники и зарплата<ChevronRight size={14}/></Button></footer>
   </section>
  </div>
  <p className="accounting-settlements-note">Счета и зарплата — текущая задолженность по записям до конца выбранного периода.</p>
  {recent.length>0&&<section className="accounting-panel accounting-recent"><header><h2>Последние операции за период</h2><Button variant="ghost" onClick={onMoney}>Все операции<ChevronRight size={14}/></Button></header><div>{recent.map(r=><button key={r.id} onClick={onMoney}><span className="accounting-recent-date">{date(r.date)}</span><span className="accounting-recent-name"><strong>{r.title}</strong><small>{r.person}</small></span><span className="accounting-recent-category">{operationCategory(r)}</span><strong>{r.kind==='income'?'+':'−'}{money(r.amount)}</strong></button>)}</div></section>}
 </div>;
}
