import {validateMarking} from './lib/marking';
import {BarcodeFormat,DecodeHintType} from '@zxing/library';
import {useEffect,useRef,useState} from 'react';
import {Dialog} from 'radix-ui';
import {X,Flashlight} from 'lucide-react';
export function BarcodeCamera({onCode,onClose,marking=false,continuous=false,feedback}:{onCode:(value:string)=>void;onClose:()=>void;marking?:boolean;continuous?:boolean;feedback?:{text:string;error?:boolean;success?:boolean}}){
 const [video,setVideo]=useState<HTMLVideoElement|null>(null),[error,setError]=useState(''),[needsPlay,setNeedsPlay]=useState(false),[playing,setPlaying]=useState(false),[retry,setRetry]=useState(0);
 const callbacks=useRef({onCode,onClose});callbacks.current={onCode,onClose};
 const activeTrack=useRef<MediaStreamTrack|null>(null),cameraLock=useRef(false),focusTimer=useRef<ReturnType<typeof setTimeout>|undefined>(undefined);
 const [torchAvailable,setTorchAvailable]=useState(false),[torch,setTorch]=useState(false),[cameraBusy,setCameraBusy]=useState(false),[cameraStatus,setCameraStatus]=useState(''),[focusPoint,setFocusPoint]=useState<{x:number;y:number}|null>(null);
 useEffect(()=>{
  // Wait for the actual video node: Radix portal content mounts after its parent effect.
  if(!video)return;
  let cancelled=false,found=false,decoding=false,stream:MediaStream|undefined,controls:{stop:()=>void}|undefined,nativeTimer:ReturnType<typeof setTimeout>|undefined;
  cameraLock.current=false;setCameraBusy(false);setError('');setPlaying(false);setNeedsPlay(false);setTorchAvailable(false);setTorch(false);setCameraStatus('');setFocusPoint(null);
  function stop(){clearTimeout(nativeTimer);clearTimeout(focusTimer.current);activeTrack.current=null;controls?.stop();stream?.getTracks().forEach(track=>track.stop());video!.srcObject=null;}
  const hidden=()=>{if(document.hidden){stop();callbacks.current.onClose()}};document.addEventListener('visibilitychange',hidden);
  let begin:()=>void=()=>{};
  const onPlaying=()=>{if(cancelled)return;setPlaying(true);setNeedsPlay(false);begin();};video.addEventListener('playing',onPlaying);
  void (async()=>{try{
   if(!navigator.mediaDevices?.getUserMedia)throw Error('Камера недоступна. Откройте supply по HTTPS в браузере или установите новую версию приложения.');
   const {BrowserMultiFormatReader}=await import('@zxing/browser');if(cancelled)return;
   const hints=new Map();hints.set(DecodeHintType.TRY_HARDER,true);hints.set(DecodeHintType.POSSIBLE_FORMATS,marking?[BarcodeFormat.DATA_MATRIX]:[BarcodeFormat.EAN_13,BarcodeFormat.EAN_8,BarcodeFormat.CODE_128,BarcodeFormat.CODE_39,BarcodeFormat.ITF,BarcodeFormat.UPC_A,BarcodeFormat.UPC_E]);const reader=new BrowserMultiFormatReader(hints,{delayBetweenScanAttempts:80,delayBetweenScanSuccess:150});
   let lastCode="", lastSeen=0;
   const accept=(value:string)=>{
    if(cancelled||found||!value)return;
    const identity=value.replace(/^\]d2|^\x1d/,'');
    if(continuous){
     const now=Date.now();
     const held=identity===lastCode && now-lastSeen<850;
     lastCode=identity;
     lastSeen=now;
     if(held)return;
    }else{found=true;stop();}
    callbacks.current.onCode(value);
   };
   const Native=(window as any).BarcodeDetector;let detector:any;try{if(Native&&(!marking||continuous))detector=new Native({formats:marking?['data_matrix']:['ean_13','ean_8','code_128','code_39','itf','upc_a','upc_e']})}catch{}
   async function nativeScan(){if(cancelled||found||!detector)return;try{const results=await detector.detect(video);if(results.length)accept(results[0].rawValue)}catch{}if(!cancelled&&!found)nativeTimer=setTimeout(nativeScan,100)}
   const centerScan = marking && continuous;
   const canvas = centerScan ? document.createElement('canvas') : null;
   const context = canvas?.getContext('2d', {willReadFrequently:true});
   let frame=0,nativeBusy=false;
   const scanMarkingFrame = () => {
    if(cancelled || found || !canvas || !context)return;
    const width=video.videoWidth, height=video.videoHeight;
    if(width && height && video.readyState>=2){
     const side=Math.round(Math.min(width,height)*[0.72,0.46,0.94,0.65][frame++%4]);
     const size=frame%4===0?Math.max(512,Math.min(side,960)):512;
     if(canvas.width!==size || canvas.height!==size){canvas.width=size;canvas.height=size;}
     try{context.drawImage(video,(width-side)/2,(height-side)/2,side,side,0,0,size,size);
     if(detector&&!nativeBusy&&frame%2===1){
      nativeBusy=true;
      detector.detect(canvas).then((results:{rawValue:string}[])=>{
       if(cancelled||results.length!==1)return;
       const mark=validateMarking(results[0].rawValue);
       if(mark.valid&&mark.code.includes('\x1d'))accept(mark.code);
      }).catch(()=>{detector=undefined;}).finally(()=>{nativeBusy=false;});
     }else{
      const raw=reader.decodeFromCanvas(canvas).getText();
      const mark=validateMarking(raw);
      accept(mark.valid?mark.code:raw);
     }}catch{/* Try the next frame. */}
    }
    nativeTimer=setTimeout(scanMarkingFrame,48);
   };
   begin=()=>{if(cancelled||decoding)return;decoding=true;
   if(centerScan && context){scanMarkingFrame();return;}
   void nativeScan();void reader.decodeFromVideoElement(video,result=>{
    if(!result||cancelled||found)return;accept(result.getText());
   }).then(started=>{controls=started;if(cancelled||found)stop();}).catch(()=>{if(!cancelled){setError('Не удалось запустить распознавание. Попробуйте открыть камеру ещё раз.');stop();}});};
   stream=await navigator.mediaDevices.getUserMedia({audio:false,video:{facingMode:{ideal:'environment'},width:{ideal:1920},height:{ideal:1080}}});
   if(cancelled){stream.getTracks().forEach(track=>track.stop());return;}
   const track=stream.getVideoTracks()[0];activeTrack.current=track;try{const caps=track.getCapabilities() as any;setTorchAvailable(caps.torch===true);const advanced:any={};if(caps.focusMode?.includes('continuous'))advanced.focusMode='continuous';if(caps.exposureMode?.includes('continuous'))advanced.exposureMode='continuous';if(Object.keys(advanced).length)await track.applyConstraints({advanced:[advanced]});}catch{}
   if(cancelled){stream.getTracks().forEach(track=>track.stop());return;}
   video.muted=true;video.playsInline=true;video.srcObject=stream;
   try{await video.play();if(!cancelled)onPlaying();}catch{if(!cancelled)setNeedsPlay(true);}
  }catch(e){if(cancelled)return;const err=e as Error;setError(err.name==='NotAllowedError'?'Нет доступа к камере. Разрешите камеру для supply в настройках приложения или браузера.':err.name==='NotFoundError'?'Камера не найдена. Введите баркод вручную.':err.name==='NotReadableError'?'Камера занята другим приложением. Закройте его и повторите.':err.message||'Не удалось открыть камеру.');stop();}})();
  return()=>{cancelled=true;document.removeEventListener('visibilitychange',hidden);video.removeEventListener('playing',onPlaying);stop();};
 },[video,retry,marking,continuous]);
 async function resume(){if(!video)return;try{await video.play();setNeedsPlay(false);}catch{setError('Не удалось запустить видео. Закройте камеру и проверьте разрешение для приложения supply.');}}
 async function toggleTorch(){const track=activeTrack.current;if(!track||cameraLock.current)return;cameraLock.current=true;setCameraBusy(true);try{const next=!torch;await track.applyConstraints({advanced:[{torch:next} as MediaTrackConstraintSet]});if(activeTrack.current===track){const actual=(track.getSettings() as any).torch;if(typeof actual==='boolean'&&actual!==next)throw Error();setTorch(next);setCameraStatus('');}}catch{if(activeTrack.current===track)setCameraStatus('Не удалось переключить фонарик.');}finally{if(activeTrack.current===track){cameraLock.current=false;setCameraBusy(false);}}}
 async function focusAt(clientX:number,clientY:number){const track=activeTrack.current;if(!video||!track||!playing||cameraLock.current)return;const rect=video.getBoundingClientRect();const x=Math.max(0,Math.min(1,(clientX-rect.left)/rect.width)),y=Math.max(0,Math.min(1,(clientY-rect.top)/rect.height));cameraLock.current=true;setFocusPoint({x:x*100,y:y*100});clearTimeout(focusTimer.current);try{const caps=track.getCapabilities() as any;const mode=caps.focusMode?.includes('single-shot')?'single-shot':caps.focusMode?.includes('continuous')?'continuous':null;if(!mode){setCameraStatus('Камера не поддерживает управление фокусом.');return;}const scale=Math.max(rect.width/video.videoWidth,rect.height/video.videoHeight);const advanced:any={focusMode:mode};if(caps.pointsOfInterest)advanced.pointsOfInterest=[{x:(x*rect.width+(video.videoWidth*scale-rect.width)/2)/(video.videoWidth*scale),y:(y*rect.height+(video.videoHeight*scale-rect.height)/2)/(video.videoHeight*scale)}];if(torchAvailable)advanced.torch=torch;await track.applyConstraints({advanced:[advanced]});if(activeTrack.current===track)setCameraStatus(caps.pointsOfInterest?'Фокусировка…':'Автофокус обновлён');}catch{if(activeTrack.current===track)setCameraStatus('Не удалось обновить фокус. Попробуйте ещё раз.');}finally{if(activeTrack.current===track){cameraLock.current=false;focusTimer.current=setTimeout(()=>setFocusPoint(null),1000);}}}
 return <Dialog.Root open onOpenChange={open=>{if(!open)onClose()}}><Dialog.Portal><Dialog.Overlay className="m-notes-overlay"/><Dialog.Content className={continuous&&marking?"m-camera kiz-camera":"m-camera"}><div className="m-title-row"><Dialog.Title>{marking?"Сканировать КИЗ":"Сканировать баркод"}</Dialog.Title><Dialog.Close className="m-icon" aria-label="Закрыть камеру"><X size={22}/></Dialog.Close></div><Dialog.Description>Наведите заднюю камеру на {marking?"Data Matrix":"штрихкод товара"}. {continuous?"Поместите код в рамку. Галочка — можно сканировать следующий.":"После распознавания камера закроется."}</Dialog.Description><div className="m-camera-preview">{feedback&&<p data-state={feedback.error?"error":feedback.success?"success":"waiting"} role={feedback.error?"alert":"status"} className={feedback.error?"m-camera-feedback m-error":feedback.success?"m-camera-feedback m-camera-success":"m-camera-feedback"}>{feedback.text}</p>}<video ref={setVideo} muted playsInline autoPlay aria-label="Камера сканера" onClick={e=>void focusAt(e.clientX,e.clientY)}/>{marking&&continuous&&playing&&<span aria-hidden="true" className="m-camera-code-guide"/>}{focusPoint&&<span className="m-camera-focus" aria-hidden="true" style={{left:focusPoint.x+'%',top:focusPoint.y+'%'}}/>}</div><div className="m-camera-tools"><button type="button" className="m-secondary" disabled={!playing||cameraBusy||!torchAvailable} aria-pressed={torch} onClick={()=>void toggleTorch()}><Flashlight size={18}/>{torch?'Выключить фонарик':'Включить фонарик'}</button><p>Нажмите на изображение для фокусировки</p>{playing&&!torchAvailable&&<p>Фонарик недоступен на этой камере</p>}</div>{cameraStatus&&<p role="status">{cameraStatus}</p>}{!playing&&!error&&!needsPlay&&<p role="status">Подключаем камеру…</p>}{needsPlay&&!error&&<button className="m-primary" onClick={()=>void resume()}>Запустить камеру</button>}{error&&<><p role="alert" className="m-error">{error}</p><button className="m-secondary" onClick={()=>setRetry(n=>n+1)}>Повторить</button></>}<button className="m-secondary" onClick={onClose}>Ввести вручную</button></Dialog.Content></Dialog.Portal></Dialog.Root>;
}
