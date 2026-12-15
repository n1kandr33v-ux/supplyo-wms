import {X,Undo2,History,Smartphone} from 'lucide-react';
import {validateMarking} from './lib/marking';
import {createPortal,flushSync} from 'react-dom';
import {useEffect,useMemo,useRef,useState,type PointerEvent,type ReactNode} from 'react';
import {Button} from './components/ui/button';
import {Input} from './components/ui/input';
import {BarcodeFormat,DecodeHintType} from '@zxing/library';
import {BarcodeCamera} from './barcode-camera';
import {scannerKey,insertScanText} from './lib/scanner-input';
import {defaultLayout,minimumMatrix,fitLabelLayout,paintLabel,paintPairQr,type LabelBox,type LabelData,type LabelField,type LabelLayout} from './lib/kiz-label';
import './mobile.css';
import './kiz-tool.css';

const fields:Record<LabelField,string>={matrix:'КИЗ',name:'Название товара',article:'Артикул',barcode:'Баркод',text1:'Текст 1',text2:'Текст 2',text3:'Текст 3',text4:'Текст 4'};
const formats=[[40,30],[58,40],[58,60],[70,50],[100,60]] as const;
const axis={x:'Слева',y:'Сверху',width:'Ширина',height:'Высота'} as const;
const allKeys=Object.keys(fields) as LabelField[];
const clamp=(value:number,min:number,max:number)=>Math.min(max,Math.max(min,value));
async function api<T>(path:string,body?:object):Promise<T>{
 const controller=new AbortController();
 const timeout=setTimeout(()=>controller.abort(),8000);
 try{
 const response=await fetch('/api/kiz-tool/'+path,{cache:'no-store',signal:controller.signal,...(body?{method:'POST',headers:{'Content-Type':'application/json','X-Supplyo-Client':'web'},body:JSON.stringify(body)}:{})});
 const data=await response.json();
 if(!response.ok)throw Object.assign(Error(data.error||'Не удалось выполнить запрос.'),{status:response.status});
 return data;
 }catch(error){
  if(controller.signal.aborted)throw Error('Сервер не ответил. Закройте камеру и повторите сканирование.');
  throw error;
 }finally{clearTimeout(timeout);}
}

export function KizPhone({token}:{token:string}){
 const [camera,setCamera]=useState(false),[busy,setBusy]=useState(false),[status,setStatus]=useState(''),[error,setError]=useState('');
 useEffect(()=>{
  let active=true;
  void api('connect',{token}).catch(e=>{if(active)setError(e.message);});
  return()=>{active=false;};
 },[token]);
 const phonePending=useRef(Promise.resolve());
 const audio=useRef<AudioContext|null>(null);
 useEffect(()=>()=>{void audio.current?.close();audio.current=null;},[]);
 function enableSound(){
  try{
   audio.current??=new AudioContext();
   if(audio.current.state!=='running')void audio.current.resume().catch(()=>{});
  }catch{/* Visual feedback is available without audio. */}
 }
 function signal(success:boolean){
  const context=audio.current;
  if(!context||context.state!=='running')return;
  const tone=context.createOscillator(), volume=context.createGain();
  const start=context.currentTime;
  tone.frequency.setValueAtTime(success?880:330,start);
  tone.frequency.setValueAtTime(success?1175:220,start+0.07);
  volume.gain.setValueAtTime(0.18,start);
  volume.gain.exponentialRampToValueAtTime(0.001,start+0.18);
  tone.connect(volume).connect(context.destination);
  tone.start(start);tone.stop(start+0.18);
 }

 const sent=useRef(0);
 const resetTimer=useRef<ReturnType<typeof setTimeout>|undefined>(undefined);
 useEffect(()=>()=>clearTimeout(resetTimer.current),[]);
 async function send(code:string){
  clearTimeout(resetTimer.current);
  setError('');
  {
   setBusy(true);
   setStatus('КИЗ считан · отправляем…');
   try{
    const result=await api<{code:string}>('scan',{token,code,variants:true});
    sent.current++;
    const suffix=result.code.split('\x1d')[0].slice(-6);
    setStatus('✓ Передан №'+sent.current+' · …'+suffix);
    signal(true);
    navigator.vibrate?.(55);
   }catch(e){
    setStatus('');
    setError((e as Error).message);
    signal(false);
   }finally{setBusy(false);}
  }
  resetTimer.current=setTimeout(()=>{setStatus('');setError('');},2500);
 }
 async function scanPhoto(file:File){
  setBusy(true);setError('');setStatus('');
  const url=URL.createObjectURL(file);
  try{
   const {BrowserMultiFormatReader}=await import('@zxing/browser');
   const hints=new Map<DecodeHintType,unknown>([[DecodeHintType.POSSIBLE_FORMATS,[BarcodeFormat.DATA_MATRIX]],[DecodeHintType.TRY_HARDER,true]]);
   const code=await new BrowserMultiFormatReader(hints).decodeFromImageUrl(url);
   await send(code.getText());
  }catch{setError('КИЗ на фото не распознан. Поднесите телефон ближе и снимите код целиком без бликов.');}
  finally{URL.revokeObjectURL(url);setBusy(false);}
 }
 return <main className="kiz-phone live-card"><h1>Сканер КИЗ</h1><p>Отсканируйте Data Matrix. Этикетка появится в редакторе на компьютере.</p>
  <Button disabled={busy} onClick={()=>{enableSound();setStatus('');setError('');setCamera(true);}}>Открыть камеру</Button>
  <label>Сфотографировать КИЗ
   <Input type="file" accept="image/*" capture="environment" disabled={busy} onChange={event=>{
    const file=event.target.files?.[0];event.target.value='';if(file)void scanPhoto(file);
   }}/>
  </label>
  <label>Выбрать готовое фото
   <Input type="file" accept="image/*" disabled={busy} onChange={event=>{
    const file=event.target.files?.[0];event.target.value='';if(file)void scanPhoto(file);
   }}/>
  </label>
  {status&&<p role="status">{status}</p>}{error&&<p role="alert" className="live-error">{error}</p>}
  {camera&&<BarcodeCamera marking continuous feedback={error?{text:error,error:true}:status?{text:status,success:!busy}:{text:'Жду КИЗ · передано '+sent.current}} onCode={value=>{
   phonePending.current=phonePending.current.then(()=>send(value));
  }} onClose={()=>setCamera(false)}/>}
 </main>;
}

type PhonePair={token:string;expires:number;cursor?:number};
function savedPair(pairKey:string):PhonePair|null{
 try{
  const pair=JSON.parse(sessionStorage.getItem(pairKey)||'null');
  return pair?.expires>Date.now() && /^[a-f0-9]{32}$/.test(pair.token)?pair:null;
 }catch{return null;}
}

const retentionMs=7*24*60*60*1000;
type Snapshot={w:number;h:number;layout:LabelLayout;raw:LabelLayout;keys:LabelField[];data:LabelData};
type PhoneScan={code:string;createdAt:number;id:string;snap?:Snapshot};
function variant(s:Snapshot){
 return JSON.stringify([s.w,s.h,...allKeys.filter(k=>s.keys.includes(k)).map(k=>[k,k==='matrix'?'':s.data[k],Object.keys(axis).map(a=>Number(s.layout[k][a as keyof LabelBox].toFixed(5)))])]);
}
function recentScans(list:unknown,now:number):PhoneScan[]{
 if(!Array.isArray(list))return [];
 return list.flatMap(item=>{
  const entry=typeof item==='string'?{code:item,createdAt:now}:item;
  if(typeof entry?.code!=='string'||!validateMarking(entry.code).valid||!Number.isFinite(entry.createdAt)||entry.createdAt+retentionMs<=now)return [];
  return [{...entry,id:entry.id||crypto.randomUUID()}];
 });
}

async function saveVariants(items:Snapshot[],render:(item:Snapshot)=>string){
 const {PDFDocument}=await import('pdf-lib');
 const pdf=await PDFDocument.create();
 for(const item of items){
  const image=await pdf.embedPng(render(item));
  const width=item.w*72/25.4,height=item.h*72/25.4;
  pdf.addPage([width,height]).drawImage(image,{x:0,y:0,width,height});
 }
 return new Blob([new Uint8Array(await pdf.save())],{type:'application/pdf'});
}

function loadTemplate(key:string){
 const data:LabelData={code:'',text1:'',text2:'',text3:'',text4:'',name:'',article:'',barcode:''};
 const defaults={width:'58',height:'40',layout:defaultLayout,visible:allKeys.slice(0,4)};
 try{
  const t=JSON.parse(localStorage.getItem(key)||'null');
  for(const field of allKeys){
   if(field==='matrix')continue;
   const value=t?.data?.[field];
   if(typeof value==='string')data[field]=value.slice(0,field==='barcode'?32:100);
  }
  const now=Date.now();
  const savedAt=Number(t?.scanAt);
  const scan=typeof t?.scan==='string'&&savedAt<=now&&savedAt+retentionMs>now?t.scan.slice(0,256):'';
  if(scan&&scan===t?.data?.code&&validateMarking(scan).valid)data.code=scan;
  const copies=/^(?:[1-9]|1[0-9]|20)$/.test(t?.copies)?String(t.copies):'1';
  const values={data,scan,scanAt:scan?savedAt:0,copies};
  if(t && t.width>=20&&t.width<=220&&t.height>=20&&t.height<=220&&Array.isArray(t.visible)&&t.visible.includes('matrix')&&
    allKeys.every(k=>['x','y','width','height'].every(a=>Number.isFinite(t.layout?.[k]?.[a])&&t.layout[k][a]>0&&t.layout[k][a]<=100))){
   return {...values,width:String(t.width),height:String(t.height),layout:t.layout as LabelLayout,visible:allKeys.filter(k=>t.visible.includes(k))};
  }
  return {...defaults,...values};
 }catch{return {...defaults,data,scan:'',scanAt:0,copies:'1'};}
}

type Balance={remaining:number|null;unlimited:boolean;price:number;enabled:boolean;pending:null|{id:string;amount:number;url:string|null}};
export function KizTool({email,page='editor',openEditor,printerSettings,quotaSlot}:{quotaSlot?:HTMLDivElement|null;printerSettings?:ReactNode;email:string;page?:'layout'|'editor'|'history'|'phone'|'printer';openEditor?:()=>void}){
 const suffix=email.toLowerCase()==='eleg1doqwer@gmail.com'?'':'.'+email.toLowerCase();
 const historyKey='supply.kiz-tool.owner.phone-history.v1'+suffix;
const pairKey='supply.kiz-tool.phone-pair.v1'+suffix;


 const templateKey='supply.kiz.layout.v2.'+email.toLowerCase();
 const [initial]=useState(()=>loadTemplate(templateKey));
 const [keys,setKeys]=useState(initial.visible);
 const [removed,setRemoved]=useState<{key:Exclude<LabelField,'matrix'>;value:string;index:number}[]>([]);
 const lastRemoved=removed.at(-1);
 const [checked,setChecked]=useState<Set<string>>(new Set());
 const [saveError,setSaveError]=useState(false);
 const [data,setData]=useState<LabelData>(initial.data);
 const [scan,setScan]=useState(initial.scan),[rawLayout,setLayout]=useState<LabelLayout>(initial.layout);
 const [markDraft,setMarkDraft]=useState('');
 const scanInput=useRef<HTMLInputElement>(null),scanPending=useRef(Promise.resolve()),scanVersion=useRef(0),submittedVersion=useRef(-1);
 function focusScanner(){
  const input=scanInput.current;
  if(!input||!input.getClientRects().length||document.querySelector('dialog[open],[role="dialog"]')||!document.hasFocus())return;
  const active=document.activeElement;
  if(active===input||active?.matches('input,textarea,select,[contenteditable=true]'))return;
  input.focus({preventScroll:true});input.select();
 }
 useEffect(()=>{
  const id=requestAnimationFrame(focusScanner);
  window.addEventListener('focus',focusScanner);
  return ()=>{cancelAnimationFrame(id);window.removeEventListener('focus',focusScanner);};
 },[]);
 const [selected,setSelected]=useState<LabelField>('matrix'),[editing,setEditing]=useState<LabelField|null>(null);
 const [width,setWidth]=useState(initial.width),[height,setHeight]=useState(initial.height),[copies,setCopies]=useState(initial.copies);
 const [autoPrint,setAutoPrint]=useState(false),[printQueue,setPrintQueue]=useState<Snapshot[]>([]);
 const phoneSeen=useRef(0),autoPrintRef=useRef(false),runningAuto=useRef(false);
 const [pair,setPair]=useState<PhonePair|null>(()=>savedPair(pairKey));
 const [scans,setScans]=useState<PhoneScan[]>([]);
 const cache=useRef<PhoneScan[]>([]);
 const [phoneError,setPhoneError]=useState('');
 const [storageError,setStorageError]=useState('');

 const [connected,setConnected]=useState<boolean|null>(pair?null:false);
 const restoredPair=useRef(pair);
 useEffect(()=>{
  try{
   if(pair)sessionStorage.setItem(pairKey,JSON.stringify(pair));
   else sessionStorage.removeItem(pairKey);
  }catch{setStorageError('Браузер не сохраняет подключение телефона.');}
 },[pair]);
 function refreshHistory(received:Snapshot[]=[]){
  let raw:string|null=null,history=cache.current;
  try{
   raw=localStorage.getItem(historyKey);
   history=recentScans(JSON.parse(raw||'[]'),Date.now());
  }catch{setStorageError('Ошибка чтения истории.');}
  const added:Snapshot[]=[];
  for(const snap of received){
   const code=snap.data.code;
   const existing=history.find(e=>e.code===code&&e.snap&&variant(e.snap)===variant(snap));
   if(existing)continue;
   history.push({id:crypto.randomUUID(),code,snap,createdAt:Date.now()});added.push(snap);
  }
  cache.current=history;setScans(history);
  try{
   const serialized=JSON.stringify(history);
   if(!history.length&&raw)localStorage.removeItem(historyKey);
   else if(history.length&&raw!==serialized)localStorage.setItem(historyKey,serialized);
   setStorageError('');
  }catch{setStorageError('Не удалось сохранить историю в браузере.');}
  return added;
 }
 useEffect(()=>{
  function syncHistory(event:StorageEvent){
   if(event.key===historyKey||event.key===null)refreshHistory();
  }
  const refresh=()=>refreshHistory();
  refresh();
  const timer=setInterval(refresh,60000);
  window.addEventListener('storage',syncHistory);
  window.addEventListener('focus',refresh);
  return ()=>{
   clearInterval(timer);
   window.removeEventListener('storage',syncHistory);
   window.removeEventListener('focus',refresh);
  };
 },[]);
 const [error,setError]=useState(''),[renderError,setRenderError]=useState(''),[status,setStatus]=useState(''),[busy,setBusy]=useState(false);
 useEffect(()=>{
  if(!busy&&!editing){
   const id=requestAnimationFrame(focusScanner);
   return ()=>cancelAnimationFrame(id);
  }
 },[busy,editing,page]);
 const cleanPreview=useRef<HTMLCanvasElement>(null);
 const layoutOpen=page==='layout';
 const editingLayout=useRef(layoutOpen);
 editingLayout.current=layoutOpen;
 useEffect(()=>{if(!layoutOpen){setEditing(null);dragging.current=null;}},[layoutOpen]);

 const preview=useRef<HTMLCanvasElement>(null),qr=useRef<HTMLCanvasElement>(null),sheet=useRef<HTMLDivElement>(null);
 const printRetry=useRef<{signature:string;body:string}|null>(null);
 const dragging=useRef<{key:LabelField;left:number;top:number;box:LabelBox;width:number;height:number;moved:boolean;resize?:boolean}|null>(null);
 const w=Number(width),h=Number(height),count=Number(copies);
 const validSize=w>=20&&w<=220&&h>=20&&h<=220;
 const savedScan=useRef({value:initial.scan,at:initial.scanAt});
 const draft=editing==='matrix'?markDraft:scan;
 useEffect(()=>{
  if(!validSize)return;
  if(savedScan.current.value!==draft)savedScan.current={value:draft,at:Date.now()};
  const scanAt=savedScan.current.at;
  const value=scanAt+retentionMs>Date.now()?draft:'';
  try{
   localStorage.setItem(templateKey,JSON.stringify({
    width,height,layout:rawLayout,visible:keys,copies,scan:value,scanAt,
    data:{...data,code:data.code===value?value:''}
   }));
   setSaveError(false);
  }catch{setSaveError(true);}
 },[width,height,rawLayout,keys,validSize,templateKey,data,draft,copies]);
 const paperW=validSize?w:58,paperH=validSize?h:40;
 const matrix=rawLayout.matrix;
 const minSide=useMemo(()=>minimumMatrix(data.code),[data.code]);
 const side=Math.min(matrix.width*paperW/100,matrix.height*paperH/100);
 const square={...matrix,width:side*100/paperW,height:side*100/paperH};
 square.x=clamp(square.x,1,99-square.width);square.y=clamp(square.y,1,99-square.height);
 const layout=useMemo(()=>fitLabelLayout({...rawLayout,matrix:square},paperW,paperH,data),[rawLayout,paperW,paperH,data]);
 const snapshot:Snapshot={w,h,layout,raw:rawLayout,keys,data};
 const latest=useRef(snapshot);latest.current=snapshot;
 function withCode(base:Snapshot,code:string){
  const next={...base.data,code};
  return {...base,layout:fitLabelLayout(base.raw,base.w,base.h,next),data:next};
 }
 function restore(snap:Snapshot){
  setWidth(String(snap.w));setHeight(String(snap.h));setKeys(snap.keys);setLayout(snap.raw);
  setData(snap.data);setScan(snap.data.code);setSelected('matrix');setEditing(null);setRemoved([]);
 }
 const validCopies=Number.isInteger(count)&&count>=1&&count<=20;
 const phoneUrl=pair?location.origin+'/#kiz-camera='+pair.token:'';

 useEffect(()=>{
  if(!preview.current)return;
  try{paintLabel(preview.current,validSize?w:58,validSize?h:40,layout,data);setRenderError('');}
  catch(e){setRenderError((e as Error).message);}
  const clean=cleanPreview.current;
  if(clean){
   clean.width=preview.current.width;clean.height=preview.current.height;
   clean.getContext('2d')?.drawImage(preview.current,0,0);
  }
 },[data,rawLayout,w,h,validSize]);
 useEffect(()=>{if(qr.current&&phoneUrl)paintPairQr(qr.current,phoneUrl);},[phoneUrl,connected]);
 useEffect(()=>{
  if(!pair)return;
  if(restoredPair.current===pair)phoneSeen.current=pair.cursor||0;
  let active=true,delay=400,timer:ReturnType<typeof setTimeout>;
  const poll=async()=>{
   if(editingLayout.current){timer=setTimeout(poll,400);return;}
   try{
    const next=await api<{scans:string[];connected:boolean}>('pair?token='+pair.token+'&after='+phoneSeen.current);
    if(!active)return;
    if(editingLayout.current){timer=setTimeout(poll,400);return;}
    setConnected(next.connected);delay=next.connected?400:900;setPhoneError('');
    const restoring=restoredPair.current===pair;
    restoredPair.current=null;
    const received=next.scans;
    phoneSeen.current+=received.length;
    if(received.length){
     try{sessionStorage.setItem(pairKey,JSON.stringify({...pair,cursor:phoneSeen.current}));}catch{/* History is stored separately. */}
    }
    if(received.length&&(!restoring||pair.cursor!==undefined)){
     const added=refreshHistory(received.map(code=>withCode(latest.current,code)));
     if(!restoring&&autoPrintRef.current&&added.length)setPrintQueue(current=>[...current,...added]);
     const newest=received.at(-1)!;
     scanVersion.current++;setData(current=>({...current,code:newest}));setScan(newest);requestAnimationFrame(()=>{if(document.activeElement===scanInput.current)scanInput.current?.select();else focusScanner();});
     setStatus(added.length?'Добавлено в историю: '+added.length:'Этот КИЗ с таким макетом уже есть в истории.');
    }
   }catch(e){if(!active)return;setPhoneError((e as Error).message);delay=2500;if((e as {status?:number}).status===410||Date.now()>=pair.expires){setPair(null);setConnected(false);return;}}
   if(active)timer=setTimeout(poll,document.hidden&&!autoPrintRef.current?2500:delay);
  };
  void poll();return()=>{active=false;clearTimeout(timer);};
 },[pair]);

 function update(key:LabelField, values:Partial<LabelBox>){
  setLayout(current=>{
   const box={...layout[key],...values};
   if(key==='matrix'){
    const requested=values.height!==undefined?box.height*paperH/100:box.width*paperW/100;
    const limit=values.width!==undefined||values.height!==undefined
     ?Math.min((99-box.x)*paperW/100,(99-box.y)*paperH/100):Math.min(paperW,paperH)*.98;
    const size=clamp(requested,Math.min(minSide,limit),limit);
    box.width=size*100/paperW;box.height=size*100/paperH;
   }else{box.width=clamp(box.width,8,98);box.height=clamp(box.height,6,98);}
   box.x=clamp(box.x,1,99-box.width);box.y=clamp(box.y,1,99-box.height);
   return {...current,[key]:box};
  });
 }
 function startDrag(event:PointerEvent<HTMLButtonElement>,key:LabelField,resize=false){
  const rect=sheet.current!.getBoundingClientRect();
  event.currentTarget.setPointerCapture(event.pointerId);
  dragging.current={key,left:event.clientX,top:event.clientY,box:layout[key],width:rect.width,height:rect.height,moved:false,resize};
  setSelected(key);setEditing(null);
 }
 function moveDrag(event:PointerEvent<HTMLButtonElement>){
  const move=dragging.current;if(!move)return;
  if(!move.moved&&Math.hypot(event.clientX-move.left,event.clientY-move.top)<4)return;
  move.moved=true;
  const dx=(event.clientX-move.left)*100/move.width,dy=(event.clientY-move.top)*100/move.height;
  if(move.resize){
   if(move.key==='matrix'){
    const change=Math.abs(dx*paperW)>=Math.abs(dy*paperH)?dx:dy*paperH/paperW;
    update(move.key,{width:move.box.width+change});
   }else update(move.key,{width:move.box.width+dx,height:move.box.height+dy});
  }else update(move.key,{x:move.box.x+dx,y:move.box.y+dy});
 }
 async function run(action:()=>Promise<void>){
  setBusy(true);setError('');setStatus('');
  try{await action();}catch(e){setError((e as Error).message);}finally{setBusy(false);}
 }
 function readMark(value:string,printOnScan=true){
  if(!value.trim())return;
  const version=scanVersion.current;
  if(printOnScan&&autoPrintRef.current&&submittedVersion.current===version)return;
  submittedVersion.current=version;
  const shouldPrint=printOnScan&&autoPrintRef.current;
  scanInput.current?.focus({preventScroll:true});scanInput.current?.select();
  setError('');setStatus('');
  scanPending.current=scanPending.current.then(async()=>{
   try{
    const result=await api<{code:string}>('scan',{code:value});
    const entry=withCode(snapshot,result.code);
    const added=refreshHistory([entry]);
    if(scanVersion.current===version){
     flushSync(()=>{setData(current=>({...current,code:result.code}));setScan(result.code);});
     if(document.activeElement===scanInput.current)scanInput.current?.select();
     setStatus(added.length?'КИЗ добавлен в историю.':'Этот КИЗ с таким макетом уже есть в истории.');
    }
    if(shouldPrint&&added.length)setPrintQueue(current=>[...current,entry]);
   }catch(e){if(scanVersion.current===version)setError((e as Error).message);}
  });
 }
 function editField(key:LabelField){
  if(key==='matrix')setMarkDraft(data.code||scan);
  setEditing(key);
 }
 function saveMarkEdit(){
  setEditing(null);
  if(markDraft===(data.code||scan))return;
  scanVersion.current++;setScan(markDraft);
  if(!markDraft.trim()){setData(prev=>({...prev,code:''}));return;}
  readMark(markDraft,false);
 }
 function addField(key:LabelField){
  if(!key||keys.includes(key))return;
  setRemoved(prev=>prev.filter(item=>item.key!==key));
  setKeys(prev=>[...prev,key]);setSelected(key);setEditing(key);
  if(key.startsWith('text')){
   const remaining=[...keys.filter(k=>k!=='matrix'&&k!=='barcode'),key];
   const start=Math.min(72,square.x+square.width+2);
   const bottom=keys.includes('barcode')?Math.max(40,layout.barcode.y-2):98;
   const step=(bottom-4)/remaining.length;
   setLayout(current=>{
    const next={...current};
    remaining.forEach((k,i)=>{next[k]={x:start,y:4+i*step,width:98-start,height:step-1};});
    return next;
   });
  }
 }
 function removeField(key:Exclude<LabelField,'matrix'>){
  setRemoved(prev=>[...prev,{key,value:data[key],index:keys.indexOf(key)}]);
  setKeys(prev=>prev.filter(k=>k!==key));
  setData(prev=>({...prev,[key]:''}));
  if(selected===key){setEditing(null);setSelected('matrix');}
 }
 function undoRemoval(){
  if(!lastRemoved)return;
  const {key,index,value}=lastRemoved;
  setRemoved(prev=>prev.slice(0,-1));
  setKeys(prev=>[...prev.slice(0,index),key,...prev.slice(index)]);
  setData(prev=>({...prev,[key]:value}));
  setEditing(null);setSelected(key);
 }
 const exportImage=({w,h,layout,data:label}=snapshot)=>{
  if(!(w>=20&&w<=220&&h>=20&&h<=220))throw Error('Проверьте размер этикетки.');
  const canvas=document.createElement('canvas');
  paintLabel(canvas,w,h,layout,label);
  return canvas.toDataURL('image/png');
 };
 const [balance,setBalance]=useState<Balance|null>(null);
 const [balanceError,setBalanceError]=useState('');
 const [amount,setAmount]=useState('100'),[consent,setConsent]=useState(false),[paying,setPaying]=useState(false);
 const topupDialog=useRef<HTMLDialogElement>(null);
 const [payments,setPayments]=useState<{items:{id:string;created:number;amount:number;labels:number;state:string;refund:number}[];more:boolean}>();
 const [paymentOffset,setPaymentOffset]=useState(0);
 const [historyFailed,setHistoryFailed]=useState(false);
 const requestSeq=useRef(0);
 async function loadPayments(offset:number){
  const seq=++requestSeq.current;
  setPaymentOffset(offset);setPayments(undefined);setHistoryFailed(false);
  try{
   const data=await api<NonNullable<typeof payments>>('topups?offset='+offset);
   if(seq===requestSeq.current)setPayments(data);
  }catch{if(seq===requestSeq.current)setHistoryFailed(true);}
 }
 const checkoutDialog=useRef<HTMLDialogElement>(null);
 const validAmount=Number.isInteger(Number(amount))&&Number(amount)>=100&&Number(amount)<=100000;
 async function refreshBalance(){
  try{const state=await api<Balance>('balance');setBalance(state);setBalanceError('');}
  catch{setBalanceError('Не удалось обновить остаток этикеток.');}
 }
 useEffect(()=>{
  void refreshBalance();
  const refresh=()=>void refreshBalance();
  window.addEventListener('focus',refresh);
  const timer=setInterval(()=>{if(!document.hidden)refresh();},balance?.pending?10000:60000);
  return ()=>{window.removeEventListener('focus',refresh);clearInterval(timer);};
 },[!!balance?.pending]);
 async function checkout(){
  if(!validAmount||!consent||paying)return;
  setPaying(true);setBalanceError('');
  try{
   const response=await fetch('/api/billing/checkout',{method:'POST',headers:{'Content-Type':'application/json','X-Supplyo-Client':'web'},body:JSON.stringify({plan:'kiz',amount:Number(amount),consent}),signal:AbortSignal.timeout(35000)});
   const result=await response.json();
   if(!response.ok)throw Error(result.error||'Не удалось создать платёж.');
   if(result.payment?.paymentUrl)location.assign(result.payment.paymentUrl);
   else{await refreshBalance();setBalanceError('Банк готовит платёж. Проверьте статус через минуту.');}
  }catch(e){setBalanceError((e as Error).message);}
  finally{setPaying(false);}
 }
 async function reserve(items:Snapshot[]){
  const hashes=await Promise.all(items.map(async item=>{
   const mark=validateMarking(item.data.code);
   if(!mark.valid||!mark.code.includes('\x1d'))throw Error('Для печати нужен полный КИЗ.');
   const bytes=new TextEncoder().encode(JSON.stringify([mark.code,variant(item)]));
   return Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',bytes)),v=>v.toString(16).padStart(2,'0')).join('');
  }));
  const r=await api<{batch:string|null;remaining:number|null}>('reserve',{items:hashes});
  setBalance(old=>old&&({...old,remaining:r.remaining}));
  return r.batch;
 }
 async function finish(batch:string|null,success:boolean){
  if(!batch)return;
  const r=await api<{remaining:number}>('finish',{batch,success}).catch(()=>api<{remaining:number}>('finish',{batch,success}));
  setBalance(old=>old&&({...old,remaining:r.remaining}));
 }
 async function downloadLabels(items:Snapshot[]){
  const pdf=await saveVariants(items,exportImage);
  const batch=await reserve(items);
  await finish(batch,true);
  const url=URL.createObjectURL(pdf);
  const link=document.createElement('a');link.href=url;link.download='supply-КИЗ.pdf';link.click();
  setTimeout(()=>URL.revokeObjectURL(url),60000);
 }
 const trialDialog=useRef<HTMLDialogElement>(null);
 const [trial,setTrial]=useState<{label:Snapshot;image:string}|null>(null);
 function showTrial(){
  setStatus('');setError('');
  try{
   const examples:LabelData={
    code:'TEST-SUPPLY-'+ '0123456789ABCDEF'.repeat(4),
    name:'Футболка',article:'А-123',barcode:'2000000000015',
    text1:'Размер M',text2:'Белый',text3:'Хлопок',text4:'Тест 4'
   };
   const sample=withCode(snapshot,examples.code);
   for(const key of allKeys){
    if(key==='matrix')continue;
    sample.data[key]=keys.includes(key)?(data[key].trim()?data[key]:examples[key]):'';
   }
   sample.layout=fitLabelLayout({...rawLayout,matrix:square},w,h,sample.data);
   const image=exportImage(sample);
   setTrial({label:sample,image});
   trialDialog.current?.showModal();
  }catch(e){setError((e as Error).message);}
 }
 const print=async(label:Snapshot,count=Number(copies),trialMode=false)=>{
  const {w,h}=label;
  const image=exportImage(label);
  const agent='http://127.0.0.1:17891';
  let health:{ok?:boolean;mediaSizes?:boolean;deviceId?:string};
  try{const response=await fetch(agent+'/health?quick=1',{signal:AbortSignal.timeout(5000)});health=await response.json();if(!response.ok||!health.ok)throw Error();}
  catch{throw Error('Нет связи с печатным агентом. Откройте агент supply и проверьте настройки печати.');}
  if(!health.mediaSizes)throw Error('Для выбора размера этикетки обновите печатный агент supply.');
  const printer=localStorage.getItem('supplyo-printer')||undefined;
  const signature=JSON.stringify([image,w,h,count,printer,health.deviceId]);
  let body=printRetry.current?.signature===signature?printRetry.current.body:undefined;
  if(!body){
   if(printRetry.current)throw Error('Предыдущее задание не подтверждено. Проверьте принтер и сбросьте это задание перед новой печатью.');
   body=JSON.stringify({job_id:crypto.randomUUID(),device_id:health.deviceId,printer,stickers:Array.from({length:count},()=>({file:image,width_mm:w,height_mm:h}))});

  }
  const batch=trialMode?null:await reserve([label]);
  printRetry.current={signature,body};
  let duplicate=false;
  try{
  let response:Response;
  try{response=await fetch(agent+'/print-batch',{method:'POST',headers:{'Content-Type':'application/json','X-WMS-Print-Agent':'Supplyo'},body,signal:AbortSignal.timeout(120000)});}
  catch{throw Error('Печать не подтверждена. Проверьте принтер и повторите то же задание.');}
  const result=await response.json();
  duplicate=!!result.duplicate;
  if(!response.ok||!result.ok)throw Error(result.error||'Агент не подтвердил печать. Проверьте принтер.');
  }catch(e){await finish(batch,false);throw e;}
  await finish(batch,true);
  printRetry.current=null;setStatus(duplicate?'Агент уже принял это задание.':'Этикетки переданы принтеру.');
 };
 function toggleAuto(enabled:boolean){
  autoPrintRef.current=enabled;
  setAutoPrint(enabled);
 }
 useEffect(()=>{
  if(layoutOpen||!autoPrint||busy||runningAuto.current||!printQueue.length)return;
  if(!validSize||!validCopies){toggleAuto(false);setError('Автопечать остановлена. Проверьте размер этикетки и число копий.');return;}
  runningAuto.current=true;setBusy(true);setError('');setStatus('');
  const queued=printQueue[0];
  void print(queued).then(()=>setPrintQueue(queue=>queue.slice(1))).catch(e=>{
   toggleAuto(false);restore(queued);
   setError('Автопечать остановлена. '+(e as Error).message);
  }).finally(()=>{runningAuto.current=false;setBusy(false);});
 },[layoutOpen,autoPrint,busy,printQueue,w,h,count,validSize,validCopies,data,rawLayout]);
 const nextText=allKeys.find(k=>k.startsWith('text')&&!keys.includes(k));
 const chosen=scans.filter(row=>checked.has(row.id)).reverse();
 const rowSnapshot=(row:PhoneScan)=>withCode(row.snap||snapshot,row.code);
 const canOutput=!!data.code&&scan===data.code&&validSize&&!renderError&&!busy;

 return <section className="live-card kiz-tool" data-page={page}>
   {error&&printRetry.current&&<Button variant="outline" disabled={busy} onClick={()=>{if(confirm('Сбросить задание? Сначала проверьте, вышла ли этикетка из принтера.')){printRetry.current=null;setError('');}}}>Сбросить задание печати</Button>}
  {quotaSlot&&createPortal(<div className="kiz-quota">
   <div role="status" title={balance?.unlimited?'Безлимит':balance?'Доступно этикеток: '+balance.remaining:'Проверяем доступ'}>
    <span>Доступно этикеток</span>
    <strong>{balance?.unlimited?<><span>Безлимит</span><b>∞</b></>:balance?.remaining??'…'}</strong>
   </div>
   {balance&&!balance.unlimited&&<Button aria-label="Пополнить" title="Пополнить" onClick={()=>{setConsent(false);checkoutDialog.current?.showModal();}}><b>+</b><span>Пополнить</span></Button>}
   <Button variant="ghost" className="kiz-pay-link" title="История пополнений" aria-label="История пополнений" onClick={()=>{topupDialog.current?.showModal();void loadPayments(0);}}><History size={16}/><span>История пополнений</span></Button>
  </div>,quotaSlot)}
  <dialog className="kiz-trial kiz-payments" ref={topupDialog} aria-label="История пополнений">
   <div className="kiz-heading"><h2>История пополнений</h2><Button variant="ghost" aria-label="Закрыть" onClick={()=>topupDialog.current?.close()}><X size={18}/></Button></div>
   {historyFailed?<p role="alert">Не удалось загрузить историю. <Button onClick={()=>void loadPayments(paymentOffset)}>Повторить</Button></p>:
    !payments?<p role="status">Загружаем платежи…</p>:!payments.items.length?<p>Пополнений пока нет.</p>:<>
    <div className="kiz-pay-grid"><table><thead><tr><th>Дата и время</th><th>Сумма</th><th>Этикетки</th><th>Статус</th></tr></thead>
    <tbody>{payments.items.map(row=><tr key={row.id}>
     <td>{new Date(row.created).toLocaleString('ru-RU',{dateStyle:'short',timeStyle:'short'})}</td>
     <td>{row.amount.toLocaleString('ru-RU')} ₽{row.refund>0&&<small>Возврат {(row.refund/100).toLocaleString('ru-RU')} ₽</small>}</td>
     <td>{row.labels?'+'+row.labels.toLocaleString('ru-RU'):'—'}</td><td>{row.state}</td>
    </tr>)}</tbody></table></div></>}
   {(paymentOffset>0||payments?.more)&&<div className="kiz-actions">
    <Button variant="outline" disabled={!paymentOffset} onClick={()=>void loadPayments(paymentOffset-20)}>Назад</Button>
    <Button variant="outline" disabled={!payments?.more} onClick={()=>void loadPayments(paymentOffset+20)}>Далее</Button>
   </div>}
  </dialog>
  {balance?.pending&&<p role="status">Ожидаем подтверждения оплаты {balance.pending.amount} ₽.</p>}
  {balance&&!balance.unlimited&&(
    <dialog className="kiz-trial kiz-topup" ref={checkoutDialog} onClose={focusScanner} aria-label="Пополнить">
     <h2>Пополнить</h2>
     <p>Первые 100 этикеток бесплатно. Один КИЗ с одним макетом учитывается один раз. Повторная и пробная печать бесплатны.</p>
     {balance.pending?<><p>Ожидаем подтверждения от банка · {balance.pending.amount} ₽</p>
      {balance.pending.url&&<Button onClick={()=>location.assign(balance.pending!.url!)}>Продолжить оплату</Button>}
      <Button variant="outline" onClick={()=>void refreshBalance()}>Обновить статус</Button></>:<>
     <label>Сумма, ₽<Input type="text" inputMode="numeric" value={amount} onChange={e=>setAmount(e.target.value.replace(/\D/g,'').slice(0,6))}/></label>
     <div className="kiz-actions">{[100,250,500,1000].map(n=><Button variant="outline" key={n} onClick={()=>setAmount(String(n))}>{n} ₽</Button>)}</div>
     <p>От 100 ₽ · {(balance.price/100).toFixed(2).replace('.',',')} ₽ за этикетку</p>
     {validAmount?<strong>Добавится этикеток: {Math.floor(Number(amount)*100/balance.price)}</strong>:<p>Введите от 100 до 100 000 ₽.</p>}
     <label className="kiz-consent"><input type="checkbox" checked={consent} onChange={e=>setConsent(e.target.checked)}/><span>Принимаю <a href="/legal/offer.html" target="_blank" rel="noreferrer">оферту</a> и <a href="/legal/data-processing.html" target="_blank" rel="noreferrer">поручение на обработку данных</a>, ознакомлен с <a href="/legal/payments.html" target="_blank" rel="noreferrer">условиями оплаты и возврата</a>. Первая печать или выгрузка PDF для каждой пары КИЗ и макета расходует одну этикетку.</span></label>
     {!balance.enabled&&<p>Оплата временно недоступна.</p>}
     <Button disabled={!balance.enabled||!validAmount||!consent||paying} onClick={()=>void checkout()}>{paying?'Создаём платёж…':'Оплатить '+amount+' ₽'}</Button></>}
     <Button variant="ghost" onClick={()=>checkoutDialog.current?.close()}>Закрыть</Button>
     {balanceError&&<p role="alert">{balanceError}</p>}
    </dialog>
  )}
  {balanceError&&<p role="alert">{balanceError}</p>}
  {layoutOpen?<div className="kiz-heading"><h1>Редактирование макета</h1><div className="kiz-actions"><Button variant="outline" type="button" disabled={busy||!validSize} onClick={showTrial}>Пробная печать</Button><Button type="button" onClick={openEditor}>Готово</Button></div></div>:<>
  <div className="kiz-heading"><h1>{{editor:'Дубль КИЗ',history:'История КИЗ',phone:'Сканер телефона',printer:'Настройки печати'}[page]}</h1>   <Button className="kiz-auto" variant="outline" aria-pressed={autoPrint} onClick={()=>{toggleAuto(!autoPrint);scanInput.current?.focus({preventScroll:true});scanInput.current?.select();}}>Автопечать<span aria-hidden="true"/></Button></div>
  {page!=='editor'&&<>
   {error&&<p role="alert" className="live-error">{error}</p>}
   {status&&<p role="status">{status}</p>}
   {autoPrint&&<p>Автопечать включена. Новые сканы печатаются с макетом из редактора.</p>}
   {page==='history'&&<label className="kiz-history-copies">Копий для печати<Input type="number" min="1" max="20" value={copies} onChange={e=>setCopies(e.target.value)}/></label>}
   {page==='phone'&&<p>Подключите телефон для сканирования Data Matrix. Полученные КИЗ появятся в редакторе и истории.</p>}
  </>}
  </>}
  {printerSettings}
  <div className="kiz-editor">
   <div className="kiz-controls"><h2>Ввод КИЗ</h2>
    <form onSubmit={event=>{event.preventDefault();readMark(scan);}}>
     <label htmlFor="kiz-original">Сканер или ручной ввод</label>
     <Input id="kiz-original" ref={scanInput} value={scan} onChange={event=>{scanVersion.current++;setScan(event.target.value);}} maxLength={256} placeholder="Отсканируйте Data Matrix"
      onKeyDown={event=>{
       if(autoPrintRef.current&&(event.key==='Enter'||event.key==='Tab'&&!event.shiftKey)&&scanVersion.current!==submittedVersion.current&&event.currentTarget.value){
        event.preventDefault();readMark(event.currentTarget.value);return;
       }
       const value=scannerKey(event.nativeEvent);
       if(value===null||value===event.key)return;
       const input=event.currentTarget;
       event.preventDefault();scanVersion.current++;
       const position=(input.selectionStart??input.value.length)+value.length;
       const next=insertScanText(input.value,input.selectionStart,input.selectionEnd,value).slice(0,256);
       flushSync(()=>setScan(next));
       input.setSelectionRange(position,position);
      }}/>
     <Button type="submit" disabled={!scan}>Добавить КИЗ</Button>
    </form>
    <div className={pair&&connected?"kiz-phone-controls kiz-linked":"kiz-phone-controls"}>
     {!pair?<Button variant="outline" disabled={busy} onClick={()=>void run(async()=>{const created=await api<PhonePair>('pair',{});phoneSeen.current=0;setConnected(false);setPhoneError('');setPair({...created,cursor:0});})}>Подключить телефон</Button>:<>
      {connected===null?<p>Проверяем подключение…</p>:connected?<div className="kiz-device" role="status">
       <Smartphone size={19} aria-hidden="true"/>
       <div><strong>Телефон подключён</strong>
        <span>До {new Date(pair.expires).toLocaleTimeString("ru-RU",{hour:"2-digit",minute:"2-digit"})}</span>
       </div>
      </div>:<div className="kiz-pair"><canvas ref={qr} aria-label="QR для подключения телефона"/>
      <div><p>Наведите камеру телефона на QR и войдите в тот же аккаунт. Подключение на 12 часов.</p>
      <a href={phoneUrl} target="_blank" rel="noreferrer">Открыть сканер</a>
      <Button variant="outline" onClick={()=>void run(async()=>{
       await navigator.clipboard.writeText(phoneUrl);setStatus('Ссылка скопирована. Откройте её на телефоне.');
      })}>Скопировать ссылку</Button>
      </div></div>}
      <Button variant="outline" disabled={busy} onClick={()=>void run(async()=>{await api('disconnect',{token:pair.token});setPair(null);setPhoneError('');})}>Отключить</Button>
     </>}
     {phoneError&&<p role="alert">{phoneError}</p>}
     {storageError&&<p role="alert">{storageError}</p>}

    </div>
  {renderError&&<p role="alert" className="live-error">{renderError}</p>}
  {error&&<p role="alert" className="live-error">{error}</p>}{status&&<p role="status">{status}</p>}
  <div className="kiz-output">

   <div className="kiz-print-row"><label>Копий <Input aria-label="Копий для печати" type="number" min="1" max="20" value={copies} onChange={event=>setCopies(event.target.value)}/></label>
   <Button disabled={!canOutput||!validCopies||autoPrint} onClick={()=>void run(async()=>{
    await print(snapshot);
    setPrintQueue(queue=>queue[0]?.data.code===data.code&&variant(queue[0])===variant(snapshot)?queue.slice(1):queue);
   })}>Печатать</Button>
   <Button variant="outline" disabled={!canOutput} onClick={()=>void run(()=>downloadLabels([snapshot]))}>Скачать PDF</Button>
   </div>

   {autoPrint&&<span>Новые сканы печатаются с текущим макетом, пока открыт редактор.</span>}
   {printQueue.length>0&&<span role="status">В очереди: {printQueue.length}</span>}
   {!autoPrint&&printQueue.length>0&&<Button variant="ghost" disabled={busy} onClick={()=>setPrintQueue([])}>Очистить очередь</Button>}

  </div>
   </div>
   <div className="kiz-preview-panel">
    <div className="kiz-heading">
     <h2>Предпросмотр {validSize&&`· ${w} × ${h} мм`}</h2>
    </div>
    <div className="kiz-clean">
     <canvas ref={cleanPreview} aria-label="Предпросмотр этикетки" hidden={!data.code&&!keys.some(k=>k!=='matrix'&&data[k])}/>
     {!data.code&&!keys.some(k=>k!=='matrix'&&data[k])&&<p>Отсканируйте КИЗ, чтобы увидеть этикетку</p>}
    </div>
   </div>
  </div>
  <div className="kiz-layout-page" hidden={!layoutOpen}>
   <dialog className="kiz-trial" aria-label="Пробная печать" ref={trialDialog} onClose={()=>{setTrial(null);focusScanner();}}>
    {trial&&<>
     <h2>Пробная этикетка · {trial.label.w} × {trial.label.h} мм</h2>
     <img src={trial.image} alt="Макет пробной этикетки"/>
     <p>КИЗ тестовый. Пустые поля заполнены примерами только для этой пробы.</p>
     <div className="kiz-actions">
      <Button variant="outline" onClick={()=>trialDialog.current?.close()}>Отмена</Button>
      <Button disabled={busy} onClick={()=>{
       trialDialog.current?.close();
       void run(()=>print(trial.label,1,true));
      }}>Напечатать 1 пробную</Button>
     </div>
    </>}
   </dialog>
   {status&&<p role="status">{status}</p>}
     <p>Нажмите на поле для редактирования. Перетащите поле или потяните за угол.</p>
     {pair&&<p>Сканы с телефона будут обработаны после выхода из редактора.</p>}
     <div className="kiz-workbench">
      <div className="kiz-controls">
    <div className="kiz-paper" ref={sheet} style={{width:`min(100%, ${validSize?Math.min(780,600*w/h):464}px)`}}>
     <canvas ref={preview} aria-label="Макет этикетки"/>
     {keys.map(key=>{const b=layout[key],style={left:b.x+'%',top:b.y+'%',width:b.width+'%',height:b.height+'%'};return editing===key&&key==='matrix'?
      <textarea key={key} className="kiz-inline" style={style} autoFocus aria-label="Редактировать КИЗ" value={markDraft} maxLength={256} onChange={event=>setMarkDraft(event.target.value)} onBlur={saveMarkEdit} onKeyDown={event=>{if(event.key==='Enter'){event.preventDefault();event.currentTarget.blur();}if(event.key==='Escape')setEditing(null);}}/>:
      editing===key&&key!=='matrix'?
      <Input key={key} autoFocus className="kiz-inline" style={style} aria-label={fields[key]} value={data[key]} maxLength={key==='barcode'?32:100} onChange={event=>setData({...data,[key]:event.target.value})} onBlur={()=>setEditing(null)} onKeyDown={event=>{if(event.key==='Enter'||event.key==='Escape')setEditing(null);}}/>:
      <div key={key}><button type="button" aria-label={fields[key]} aria-pressed={selected===key} className="kiz-region" style={style} onFocus={()=>setSelected(key)}
       onPointerDown={event=>startDrag(event,key)} onPointerMove={moveDrag} onPointerUp={()=>{const move=dragging.current;dragging.current=null;if(move&&!move.moved)editField(key);}} onPointerCancel={()=>{dragging.current=null;}}
       onKeyDown={event=>{if(event.key==='Enter'||event.key===' '){event.preventDefault();editField(key);}}}>
       {!(key==='matrix'?data.code:data[key])&&fields[key]}
      </button>{selected===key&&<button type="button" className="kiz-resize" aria-label={'Изменить размер: '+fields[key]} style={{left:(b.x+b.width)+'%',top:(b.y+b.height)+'%'}}
       onPointerDown={event=>startDrag(event,key,true)} onPointerMove={moveDrag} onPointerUp={()=>{dragging.current=null;}} onPointerCancel={()=>{dragging.current=null;}}/>}</div>;})}
    </div>
    <fieldset><legend>Размер этикетки</legend><div className="kiz-presets">{formats.map(([x,y])=><Button type="button" size="sm" key={x+'x'+y} variant={w===x&&h===y?'default':'outline'} aria-pressed={w===x&&h===y} onClick={()=>{setWidth(String(x));setHeight(String(y));}}>{x} × {y}</Button>)}</div>
     <div className="kiz-numbers"><label>Ширина, мм<Input type="number" min="20" max="220" step="1" value={width} onChange={e=>setWidth(e.target.value)}/></label>
     <label>Высота, мм<Input type="number" min="20" max="220" step="1" value={height} onChange={e=>setHeight(e.target.value)}/></label></div>
     {!validSize&&<p role="alert">Укажите размер от 20 до 220 мм.</p>}
    </fieldset>
    <p>{saveError?'Не удалось сохранить макет.':validSize?'Макет, значения полей и число копий сохраняются в этом браузере. Последний КИЗ хранится 7 дней.':''}</p>
      </div>
    <div className="kiz-field-controls">
     <div className="kiz-field-list">
      <strong>Поля этикетки</strong>
      <div className="kiz-actions">{keys.map(k=>
       <span key={k} className="kiz-chip" data-selected={selected===k}>
        <button type="button" aria-pressed={selected===k} onClick={()=>{setEditing(null);setSelected(k);}}>{k==='name'?'Название':fields[k]}</button>
        {k!=='matrix'&&<button type="button" className="kiz-chip-close" title={'Убрать с этикетки · '+fields[k]} aria-label={'Убрать с этикетки · '+fields[k]} onClick={()=>removeField(k)}><X size={14} aria-hidden="true"/></button>}
       </span>
      )}</div>
      {lastRemoved&&<button type="button" className="kiz-undo" onClick={undoRemoval}><Undo2 size={14} aria-hidden="true"/>Вернуть «{fields[lastRemoved.key]}»</button>}
      <div className="kiz-actions">
       {nextText&&<Button size="sm" type="button" variant="outline" onClick={()=>addField(nextText)}>+ Текст</Button>}
       {allKeys.slice(1,4).filter(k=>!keys.includes(k)).map(k=><Button key={k} size="sm" type="button" variant="outline" onClick={()=>addField(k)}>+ {k==='name'?'Название':fields[k]}</Button>)}
      </div>
     </div>
     {selected!=='matrix'&&<label>{fields[selected]}<Input value={data[selected]} maxLength={selected==='barcode'?32:100} onChange={event=>setData({...data,[selected]:event.target.value})}/></label>}
     <div className="kiz-numbers">{(Object.keys(axis) as (keyof LabelBox)[]).filter(property=>selected!=='matrix'||property!=='height').map(property=><label key={property}>{axis[property]}<input aria-label={axis[property]} type="range" min={property==='width'&&selected==='matrix'?minSide*100/paperW:property==='width'?8:property==='height'?6:1} max={property==='x'?99-layout[selected].width:property==='y'?99-layout[selected].height:selected==='matrix'?Math.min(99-layout.matrix.x,(99-layout.matrix.y)*paperH/paperW):98} value={layout[selected][property]} onChange={event=>update(selected,{[property]:Number(event.target.value)})}/></label>)}</div>
     <div className="kiz-actions">
      <Button size="sm" variant="ghost" onClick={()=>{setLayout(defaultLayout);setEditing(null);}}>Сбросить размещение</Button>
     </div>

    </div></div>
    {renderError&&<p role="alert" className="live-error">{renderError}</p>}
    {error&&<p role="alert" className="live-error">{error}</p>}
  </div>
  {page==='history'&&!scans.length&&<div><p>Здесь появятся отсканированные КИЗ. История хранится на этом устройстве 7 дней.</p><Button variant="outline" onClick={openEditor}>К сканированию</Button></div>}
  {scans.length>0&&<section className="kiz-history" aria-label="История КИЗ">
   <div className="kiz-heading">
    <h2>{page==='history'?'Всего':'История КИЗ'} · {scans.length}</h2>
    <div className="kiz-actions">
     <Button disabled={!chosen.length||!validSize||busy} onClick={()=>void run(async()=>{
      await downloadLabels(chosen.map(rowSnapshot));
     })}>Скачать выбранные · {chosen.length}</Button>
    </div>
   </div>
   <p>Нажмите на строку для предпросмотра. Каждый вариант хранит свой макет. Для старых сканов используется текущий. История хранится 7 дней.</p>
   <div className="kiz-phone-scans">
    <table aria-label="История КИЗ">
     <thead><tr><th scope="col"><label><input type="checkbox" aria-label="Выбрать все КИЗ" checked={chosen.length===scans.length} ref={el=>{if(el)el.indeterminate=chosen.length>0&&chosen.length<scans.length;}} onChange={e=>setChecked(new Set(e.target.checked?scans.map(row=>row.id):[]))}/>№</label></th><th scope="col">GTIN</th><th scope="col">Серийный номер</th><th scope="col">Макет</th><th scope="col">Действия</th></tr></thead>
     <tbody>{scans.slice().reverse().map((row,index)=>{
      const {id,code}=row,snap=row.snap||{...snapshot,data:{...data,code}};
      const number=scans.length-index;
      const serial=code.split('\x1d')[0].slice(18);
      return <tr key={id} aria-current={data.code===code&&variant(snapshot)===variant(snap)} onClick={()=>{
       scanVersion.current++;restore(rowSnapshot(row));if(page==='history')openEditor?.();
      }}>
       <td onClick={e=>e.stopPropagation()}><label><input type="checkbox" aria-label={'Выбрать скан №'+number} checked={checked.has(id)} onChange={()=>setChecked(prev=>{
        const next=new Set(prev);if(next.has(id))next.delete(id);else next.add(id);return next;
       })}/>{number}</label></td>
       <td>{code.slice(2,16)}</td>
       <td><button type="button" aria-label={'Открыть скан №'+number+' '+serial}>{serial}</button></td>
       <td>{row.snap?snap.w+' × '+snap.h+' мм':'Текущий'}{row.snap&&<div>{[snap.data.article,snap.data.name,snap.data.barcode,snap.data.text1,snap.data.text2,snap.data.text3,snap.data.text4].filter(Boolean).join(' · ').slice(0,40)}</div>}</td>
       <td onClick={e=>e.stopPropagation()}><div className="kiz-actions">
        <Button size="sm" variant="outline" disabled={busy||!validSize} onClick={()=>void run(()=>downloadLabels([rowSnapshot(row)]))}>Скачать PDF</Button>
        <Button size="sm" disabled={busy||!validSize||!validCopies||autoPrint} title={autoPrint?'Для ручной печати отключите автопечать':undefined} onClick={()=>void run(async()=>{
         await print(rowSnapshot(row));setPrintQueue(queue=>queue[0]?.data.code===code&&variant(queue[0])===variant(snap)?queue.slice(1):queue);
        })}>Печатать</Button>
       </div></td>
      </tr>;
     })}</tbody>
    </table>
   </div>
  </section>}
 </section>;
}
