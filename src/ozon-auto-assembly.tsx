import {useEffect,useRef,useState} from 'react';import {Button} from './components/ui/button';import {OzonPrintButton} from './ozon-print';
export function OzonAutoAssembly({wake,storeId,warehouse,combineFor,paused,onChanged}:{wake:{current:()=>void};storeId:string;warehouse:string;combineFor:string;paused:boolean;onChanged:()=>void}){
 const [splitIssue,setSplitIssue]=useState('');
 const [printing,setPrinting]=useState<string[]>([]),[error,setError]=useState(''),[working,setWorking]=useState('');
 const labels=useRef(new Map<string,{name:string;mark?:string}>());
 const busy=useRef(false),finishing=useRef(false),completed=useRef(new Set<string>()),blocked=useRef(new Set<string>()),state=useRef({paused,printing,onChanged,combineFor});state.current={paused,printing,onChanged,combineFor};
 useEffect(()=>{let live=true;setPrinting([]);state.current.printing=[];setError('');setSplitIssue('');blocked.current.clear();completed.current.clear();labels.current.clear();const base='/api/stores/'+encodeURIComponent(storeId)+'/ozon/assembly';
 async function read(path:string,body?:unknown){const r=await fetch(base+path,{method:body===undefined?'GET':'POST',headers:body===undefined?{}:{'Content-Type':'application/json','X-Supplyo-Client':'web'},body:body===undefined?undefined:JSON.stringify(body),cache:'no-store'});const d=await r.json();if(!r.ok)throw Error(d.error||'Не удалось завершить сборку Ozon');return d}
 let rerun=false,fastUntil=0;
 async function run(){if(!live||document.hidden)return;if(busy.current){rerun=true;return;}busy.current=true;try{
 const d=await read('/auto-candidates?'+new URLSearchParams({warehouse}));if(!live)return;
 const splitError=(d.splitIssues||[]).find((row:any)=>row.state==='error');setSplitIssue(splitError?splitError.posting_number+': '+splitError.error:'');
 const rows=(d.rows||[]).filter((r:any)=>!blocked.current.has(r.posting_number));
 for(const row of rows)if(row.label_name)labels.current.set(row.posting_number,{name:row.label_name,mark:row.mark_hint});
 const printable=rows.filter((r:any)=>(r.status==='awaiting_deliver'||r.finish==='done')&&!completed.current.has(r.posting_number)&&!state.current.printing.includes(r.posting_number)).slice(0,Math.max(0,4-state.current.printing.length)).map((r:any)=>r.posting_number);
 if(printable.length){const next=[...state.current.printing,...printable];state.current.printing=next;setPrinting(next);}

 // Finish ready postings even while a different label is being prepared/printed.
 // Each posting retains its own immutable print job and acknowledgement.
 // Finishing an Ozon posting may take a long time. Keep polling ready
 // labels while that request is in flight instead of blocking the print queue.
 const readyToFinish=rows.find((r:any)=>r.status==='awaiting_packaging'&&r.finish!=='checking'&&r.finish!=='done'&&r.quantity>0&&r.quantity===r.ready);
 if(readyToFinish&&!finishing.current){
  const posting=readyToFinish.posting_number;finishing.current=true;setWorking('Передаём сборку '+posting+' в Ozon…');
  void read('/finish',{posting,...(state.current.combineFor===posting?{combineConfirmed:true}:{})}).then(()=>{if(live)state.current.onChanged()}).catch(e=>{if(live){blocked.current.add(posting);setError(posting+': '+(e as Error).message);}}).finally(()=>{finishing.current=false;if(live){fastUntil=Date.now()+4000;void run();}});
 }

 if(live){const waiting=rows.filter((r:any)=>r.finish==='checking').length+(d.splitIssues||[]).filter((row:any)=>row.state==='checking').length;if(waiting)setWorking('Ozon подтверждает отправлений: '+waiting+'. Печать продолжится автоматически.');else if(!finishing.current)setWorking('');}
 }catch(e){if(live){setError((e as Error).message);setWorking('');}}finally{busy.current=false;if(live&&rerun){rerun=false;void run()}}}

 wake.current=()=>{fastUntil=Date.now()+4000;void run()};void run();let next=0;const timer=setInterval(()=>{const now=Date.now();if(now<fastUntil||now>=next){next=now+1000;void run()}},250);return()=>{live=false;wake.current=()=>{};clearInterval(timer)};
 },[storeId,warehouse]);
 return <div className="ozon-auto-assembly"><p>После сканирования товаров и проверки КИЗ готовые отправления передаются в Ozon. Этикетки печатаются автоматически по мере готовности.</p>{working&&<p role="status">{working}</p>}{splitIssue&&<div role="alert">{splitIssue}</div>}{error&&<div role="alert">{error} <Button variant="secondary" onClick={()=>{blocked.current.clear();setError('')}}>Повторить</Button></div>}{printing.map(number=><div className="fulfillment-toolbar" key={storeId+number}><span>Этикетка {number}{labels.current.get(number)?.name&&` · ${labels.current.get(number)?.name}`}{labels.current.get(number)?.mark&&` · КИЗ …${labels.current.get(number)?.mark}`}</span><OzonPrintButton storeId={storeId} posting={number} autoStart onPrinted={()=>{completed.current.add(number);state.current.printing=state.current.printing.filter(n=>n!==number);setPrinting(state.current.printing);state.current.onChanged()}} onError={message=>{blocked.current.add(number);setError(number+': '+message);state.current.printing=state.current.printing.filter(n=>n!==number);setPrinting(state.current.printing)}}/></div>)}</div>
}
