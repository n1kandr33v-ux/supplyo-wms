import bw from 'bwip-js'
const $=id=>document.getElementById(id)
const form=$('options'), out=$('output'), ctx=out.getContext('2d'), raw=document.createElement('canvas')
const buttons=[...document.querySelectorAll('.actions button')], presets=[...form.querySelectorAll('[data-size]')]
const key='supply:studio:1:'+location.pathname
const inputs=[...form.querySelectorAll('input,select')]
const notice=$('notice').textContent
const sheet=document.createElement('style')
document.head.append(sheet)
let positions={},boxes=[],drag=null
try{
 const saved=JSON.parse(localStorage.getItem(key))
 if(saved){
 for(const el of inputs)if(el.id in saved)el[el.type==='checkbox'?'checked':'value']=saved[el.id]
 
 }
}catch{}
function save(){
 const data={layouts,extra}
 for(const el of inputs)if(el.id!=='value'||$('type'))data[el.id]=el.type==='checkbox'?el.checked:el.value
 try{localStorage.setItem(key,JSON.stringify(data))}catch{}
}
const clamp=(n,min,max)=>Math.max(min,Math.min(max,n))
const demo=$('studio').dataset.demo==='true'
const board=$('board'), layers=$('layers')
const axes=[...$('coords').querySelectorAll('input')]
const test=document.createElement('canvas')
if(demo)bw.toCanvas(test,{bcid:'datamatrix',text:'SUPPLY-TEST-ONLY',scale:2})
let active=demo?'matrix':'bars',extra=[],layouts={}
try{
 const saved=JSON.parse(localStorage.getItem(key))
 layouts=saved?.layouts||{}
 extra=saved?.extra||[]
}catch{}
function drawExtras(){
 $('extras').replaceChildren()
 for(const item of extra){
 const row=document.createElement('div'),input=document.createElement('input'),del=document.createElement('button')
 input.value=item.value;input.maxLength=60;input.placeholder='Текст этикетки'
 input.setAttribute('aria-label','Текст этикетки')
 input.oninput=()=>{item.value=input.value;active=item.id;render();save()}
 input.onfocus=()=>{active=item.id;select()}
 del.textContent='×';del.title='Убрать текст'
 del.onclick=()=>{extra=extra.filter(v=>v!==item);drawExtras();render();save()}
 row.append(input,del);$('extras').append(row)
 }
}
drawExtras()
$('extra').onclick=()=>{
 const id='extra'+Date.now()
 const layoutKey=$('width').value+'x'+$('height').value
 const rects=boxes.map(b=>b.rect)
 const W=out.width,H=out.height
 const tw=Math.round(W*.38),th=Math.round(H*.12)
 let found=false
 for(let y=12;y+th<H&&!found;y+=12)for(let x=12;x+tw<W;x+=12){
 if(rects.every(([l,t,w,h])=>x+tw<=l||x>=l+w||y+th<=t||y>=t+h)){
 const layout=layouts[layoutKey]??={}
 for(const b of boxes)layout[b.id]=b.rect
 layout[id]=[x,y,tw,th];found=true;break
 }
 }
 if(!found&&Object.keys(positions).length) {
 const answer=confirm('Свободного места мало. Расставить поля заново для этого размера?')
 if(!answer)return
 delete layouts[layoutKey]
 }
 extra.push({id,value:'Мой текст'})
 active=id;drawExtras();render();save()
 $('extras').lastChild.firstChild.select()
}
$('arrange').onclick=()=>{delete layouts[$('width').value+'x'+$('height').value];render();save()}
function select(){
 if(!boxes.length)return
 const b=boxes.find(v=>v.id===active)||boxes[0]
 active=b.id
 for(const el of layers.children)el.classList.toggle('active',el.dataset.id===active)
 for(const el of $('fields').children)el.setAttribute('aria-pressed',String(el.dataset.id===active))
 axes.forEach((el,i)=>{
 el.value=Number((b.rect[i]/24).toFixed(1))
 el.disabled=b.square&&i===3
 })
}
function update(b,rect){
 const [x,y,w,h]=rect
 const W=out.width,H=out.height
 const width=clamp(w,b.minW,Math.min(W-x,b.square?H-y:W))
 const height=b.square?width:clamp(h,b.minH,H-y)
 positions[b.id]=[clamp(x,0,W-width),clamp(y,0,H-height),width,height].map(Math.round)
 render()
}
axes.forEach((el,i)=>el.onchange=()=>{
 const b=boxes.find(v=>v.id===active)
 if(!b||el.value==='')return select()
 const r=b.rect.slice()
 r[i]=+el.value*24
 if(i<2)r[i]=clamp(r[i],0,(i?out.height:out.width)-r[i+2])
 update(b,r);save()
})
layers.onpointerdown=e=>{
 const element=e.target.closest('[data-id]')
 if(!element||drag)return
 e.preventDefault()
 active=element.dataset.id
 const b=boxes.find(v=>v.id===active)
 drag={b,x:e.clientX,y:e.clientY,resize:e.target.tagName==='I',pointer:e.pointerId}
 layers.setPointerCapture(e.pointerId)
 select()
}
layers.onpointermove=e=>{
 if(!drag||drag.pointer!==e.pointerId)return
 const {b,x,y,resize}=drag
 const scale=out.width/board.getBoundingClientRect().width
 const dx=(e.clientX-x)*scale,dy=(e.clientY-y)*scale
 const [l,t,w,h]=b.rect
 update(b,resize?[l,t,w+(b.square&&Math.abs(dy)>Math.abs(dx)?dy:dx),h+dy]:[clamp(l+dx,0,out.width-w),clamp(t+dy,0,out.height-h),w,h])
}
layers.onlostpointercapture=()=>{drag=null;save()}
function showLayers(){
 const ids=boxes.map(b=>b.id).join(',')
 if(layers.dataset.ids!==ids){
 layers.dataset.ids=ids
 layers.replaceChildren();$('fields').replaceChildren()
 for(const b of boxes){
 const el=document.createElement('div'),button=document.createElement('button')
 el.dataset.id=button.dataset.id=b.id
 el.title=button.textContent=b.name
 el.append(document.createElement('i'))
 button.onclick=()=>{active=b.id;select()}
 layers.append(el);$('fields').append(button)
 }
 }
 boxes.forEach(({rect:[x,y,w,h]},i)=>Object.assign(layers.children[i].style,{left:x/out.width*100+'%',top:y/out.height*100+'%',width:w/out.width*100+'%',height:h/out.height*100+'%'}))
 select()
}
function render(){
 const w=+$('width').value,h=+$('height').value,fmt=$('type')?.value||'datamatrix',dm=fmt==='datamatrix'
 const size=w+'×'+h
 for(const b of presets)b.setAttribute('aria-pressed',String(b.dataset.size===size))
 $('dims').textContent=w+' × '+h+' мм'
 $('notice').textContent=notice
 $('hint').textContent=dm?'Для внутренних кодов. Для маркировки используйте «Печать КИЗ».':fmt==='code128'?'Цифры, латинские буквы и знаки':'Последнюю цифру можно не вводить'
 function fail(message){board.hidden=true;$('issue').textContent=message;buttons.forEach(b=>b.disabled=true)}
 if(!form.checkValidity())return fail('Введите ширину и высоту от 15 до 150 мм целыми числами.')
 let text=$('value').value
 if(!text.trim())return fail('Введите значение для генерации кода.')
 if(!/^[\x20-\x7e]+$/.test(text))return fail('Используйте цифры, латинские буквы и знаки.')
 if(dm&&/01\d{14}21/.test(text.replace(/\D/g,'')))return fail('Для печати КИЗ с товара откройте «Печать КИЗ».')
 if(fmt.startsWith('ean')){
 const n=fmt==='ean13'?13:8
 if(!/^\d+$/.test(text)||![n,n-1].includes(text.length))return fail('Введите '+(n-1)+' или '+n+' цифр.')
 const sum=[...text.slice(0,n-1)].reverse().reduce((s,c,i)=>s+Number(c)*(i%2?1:3),0)
 const digit=(10-sum%10)%10
 if(text.length===n&&Number(text.at(-1))!==digit)return fail('Неверная контрольная цифра. Ожидается '+digit+'.')
 if(text.length===n-1)text+=digit
 $('hint').textContent='Контрольная цифра '+digit+' · '+text
 }
 try{bw.toCanvas(raw,{bcid:fmt,text,scale:2,...(dm?{}:{height:10}),includetext:false})}
 catch{return fail('Не удалось создать код. Проверьте формат и длину значения.')}
 const W=w*24,H=h*24
 if(out.width!==W)out.width=W
 if(out.height!==H)out.height=H
 board.hidden=false
 board.style.setProperty('--ratio',W/H)
 positions=layouts[w+'x'+h]??={}
 boxes=[]
 ctx.fillStyle='white';ctx.fillRect(0,0,W,H);ctx.fillStyle='black';ctx.imageSmoothingEnabled=false
 ctx.textBaseline='middle'
 let issue=''
 function box(id,name,initial,minW=96,minH=55,square=false){
 const r=positions[id]||initial
 const width=Math.min(W,square?H:W,Math.max(minW,Math.round(r[2])))
 const height=square?width:Math.min(H,Math.max(minH,Math.round(r[3])))
 const rect=[clamp(Math.round(r[0]),0,W-width),clamp(Math.round(r[1]),0,H-height),width,height]
 boxes.push({id,name,rect,minW,minH,square})
 return rect
 }
 function caption(value,[x,y,width,height],weight){
 ctx.font=weight+' 100px Arial'
 const font=Math.floor(Math.min(height*.76,(width-8)*100/ctx.measureText(value).width))
 if(font<24)issue='Увеличьте поле с текстом или сократите подпись.'
 ctx.font=weight+' '+Math.max(1,font)+'px Arial'
 ctx.textAlign='center'
 ctx.fillText(value,x+width/2,y+height/2,width-6)
 }
 const human=$('human').checked
 const side=Math.min(W*.42,H*.51)
 if(demo){
 const [x,y,s]=box('matrix','Data Matrix',[W*.025,H*.025,side,side],240,240,true)
 const modules=test.width/2
 const edge=Math.floor(s/(modules+4))*modules
 ctx.drawImage(test,Math.round(x+(s-edge)/2),Math.round(y+(s-edge)/2),edge,edge)
 }
 const left=demo?side+W*.05:W*.045
 const entries=[['product','Название',$('product')?.value.trim()],['sku','Артикул',$('sku')?.value.trim()],...extra.map((item,i)=>[item.id,'Текст '+(i+1),item.value.trim()])].filter(v=>v[2])
 const top=demo?.55:entries.length?Math.min(.6,.11+.15*entries.length):.06
 const step=(top-.04)*H/Math.max(1,entries.length)
 entries.forEach(([id,name,value],i)=>{
 const rect=box(id,name,[left,H*.03+step*i,W-left-W*.045,Math.min(step*.93,145)])
 caption(id==='sku'?'Арт. '+value:value,rect,id==='product'?700:400)
 })
 const modules=raw.width/2
 const initial=dm?[(W-Math.min(W*.8,H*(.96-top)))/2,top*H,Math.min(W*.8,H*(.96-top)),H*(.96-top)]:entries.length||demo?[W*.025,H*top,W*.95,H*(.985-top)]:[W*.075,H*.18,W*.85,H*.64]
 const [x,y,width,height]=box('bars',dm?'Data Matrix':'Штрихкод',initial,(modules+(dm?4:22))*5,dm?150:120)
 const bottom=human?Math.min(96,height*.25):0
 const unit=Math.floor(Math.min(width/(modules+(dm?4:22)),dm?(height-bottom)/(raw.height/2+4):Infinity))
 if(unit<5)issue='Код слишком плотный. Увеличьте размер этикетки или сократите значение.'
 const cw=unit*modules,ch=dm?unit*raw.height/2:Math.floor(height-bottom-32)
 const barY=Math.round(y+(height-bottom-ch)/2)
 if(unit>0)ctx.drawImage(raw,Math.round(x+(width-cw)/2),barY,cw,ch)
 if(human)caption(text,[x,barY+ch+6,width,bottom-5],400)
 const overlap=boxes.some(({rect:[x,y,w,h]},i)=>boxes.slice(i+1).some(({rect:[l,t,a,b]})=>x<l+a&&l<x+w&&y<t+b&&t<y+h))
 if(overlap)issue='Поля пересекаются. Раздвиньте их или сбросьте размещение.'
 $('issue').textContent=''
 $('notice').textContent=issue||notice
 $('notice').classList.toggle('warn',!!issue)
 buttons.forEach(el=>el.disabled=!!issue)
 showLayers()
 sheet.textContent='@media print{@page{size:'+w+'mm '+h+'mm;margin:0}#printout{width:'+w+'mm;height:'+h+'mm}}'
}
form.oninput=e=>{if(['product','sku'].includes(e.target.id))active=e.target.id;render();save()}
form.onsubmit=e=>e.preventDefault()
form.onreset=()=>{layouts={};extra=[];drawExtras();setTimeout(()=>{render();save()},0)}
for(const b of presets)b.onclick=()=>{[$('width').value,$('height').value]=b.dataset.size.split('×');render();save()}
function download(blob,ext){
 const a=document.createElement('a')
 a.href=URL.createObjectURL(blob);a.download='supply-'+out.width/24+'x'+out.height/24+'.'+ext;a.click()
 setTimeout(()=>URL.revokeObjectURL(a.href),30000)
}
$('png').onclick=()=>out.toBlob(b=>download(b,'png'))
$('pdf').onclick=async()=>{
 const png=out.toDataURL(),w=out.width/24*72/25.4,h=out.height/24*72/25.4
 try{
 const {PDFDocument}=await import('pdf-lib')
 const pdf=await PDFDocument.create()
 const img=await pdf.embedPng(png)
 pdf.addPage([w,h]).drawImage(img,{x:0,y:0,width:w,height:h})
 download(new Blob([await pdf.save()],{type:'application/pdf'}),'pdf')
 }catch{$('notice').textContent='Не удалось создать PDF. Попробуйте сохранить через окно печати.'}
}
const printout=document.createElement('canvas')
printout.id='printout'
window.onbeforeprint=()=>{
 if($('print').disabled)return
 printout.width=out.width;printout.height=out.height
 printout.getContext('2d').drawImage(out,0,0)
 document.body.append(printout)
}
window.onafterprint=()=>printout.remove()
$('print').onclick=()=>window.print()
render()