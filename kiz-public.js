import {validateMarking} from './src/lib/marking.ts'
const $=id=>document.getElementById(id)
const tool=$('tools').dataset.tool
const say=text=>$('result').textContent=text
if($('check')){
 const check=()=>{
 const r=validateMarking($('raw').value)
 say(r.valid?'GTIN '+r.identity.slice(2,16)+' · Серийный номер '+r.identity.slice(18)+(r.code===r.identity?' · Нет блока проверки':' · Формат распознан'):'Не удалось распознать формат. Проверьте, что скопировали весь код без переноса строк.')
 }
 $('check').onclick=check
 $('raw').onkeydown=e=>{if(e.key==='Enter')check()}
 $('raw').oninput=()=>say('')
 let active=false,controls
 function stop(){active=false;controls?.stop();$('camera').hidden=true;$('scan').textContent='Включить камеру'}
 window.addEventListener('pagehide',stop)
 $('scan').onclick=async()=>{
 if(active){stop();return}
 active=true;$('scan').textContent='Остановить';say('Ожидаем камеру…')
 try{
 const [{BrowserDatamatrixCodeReader}]=await Promise.all([import('@zxing/browser')])
 if(!active)return
 $('camera').hidden=false
 controls=await new BrowserDatamatrixCodeReader().decodeFromConstraints({video:{facingMode:{ideal:'environment'},width:{ideal:1280}}},$('camera'),r=>{
 if(r&&active){$('raw').value=r.getText();stop();check()}
 })
 if(!active)controls.stop()
 else say('Поместите Data Matrix в центр кадра')
 }catch{stop();say('Камера недоступна. Разрешите доступ или вставьте код.')}
 }
}
