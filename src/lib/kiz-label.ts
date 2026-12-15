import {BarcodeFormat, EncodeHintType, QRCodeWriter} from '@zxing/library';
import {code128, datamatrix, ean13} from 'bwip-js/browser';

export const extras=['text1','text2','text3','text4'] as const;
export type LabelField=typeof extras[number]|'matrix'|'name'|'article'|'barcode';
export type LabelBox={x:number;y:number;width:number;height:number};
export type LabelLayout=Record<LabelField,LabelBox>;
export type LabelData=Record<typeof extras[number],string>&{code:string;name:string;article:string;barcode:string};

export const defaultLayout:LabelLayout={
 text1:{x:44,y:8,width:52,height:11},
 text2:{x:44,y:21,width:52,height:11},
 text3:{x:44,y:35,width:52,height:11},
 text4:{x:44,y:48,width:52,height:11},
 matrix:{x:4,y:7,width:36,height:54},
 name:{x:44,y:8,width:52,height:24},
 article:{x:44,y:35,width:52,height:21},
 barcode:{x:4,y:64,width:92,height:30},
};
const pixelsPerMm=300/25.4;
const overlaps=(a:LabelBox,b:LabelBox)=>a.x<b.x+b.width&&b.x<a.x+a.width&&a.y<b.y+b.height&&b.y<a.y+a.height;
const frame:LabelBox={x:1,y:1,width:98,height:98};

function freeSpace(spaces:LabelBox[],occupied:LabelBox){
 const gap=1;
 const block={x:occupied.x-gap,y:occupied.y-gap,width:occupied.width+gap*2,height:occupied.height+gap*2};
 return spaces.flatMap(space=>{
  if(!overlaps(space,block))return [space];
  const right=space.x+space.width,bottom=space.y+space.height;
  return [
   {...space,width:block.x-space.x},
   {...space,x:block.x+block.width,width:right-block.x-block.width},
   {...space,height:block.y-space.y},
   {...space,y:block.y+block.height,height:bottom-block.y-block.height},
  ].filter(box=>box.width>0&&box.height>0);
 });
}
function makeBarcode(canvas:HTMLCanvasElement,value:string){
 const useEan=/^\d{13}$/.test(value)&&[...value].reduce((sum,d,i)=>sum+Number(d)*(i%2?3:1),0)%10===0;
 (useEan?ean13:code128)(canvas,{bcid:useEan?'ean13':'code128',text:value,scale:1,height:6,paddingwidth:10});
}

function matrixCanvas(code:string){
  const symbol=document.createElement('canvas');
  // Only the header is FNC1. Preserve ASCII GS and escape literal carets for parsefnc.
  const text='^FNC1'+code.replaceAll('^','^^');
  const options={bcid:"datamatrix",text,scale:1,format:"square",parsefnc:true,padding:2};
  datamatrix(symbol,options);
  return symbol;
}
export function minimumMatrix(code:string){
 if(!code)return 16;
 const canvas=matrixCanvas(code);
 return Math.max(12,Math.ceil((Math.max(canvas.width,canvas.height)*2+1)/pixelsPerMm*10)/10);
}
export function fitLabelLayout(layout:LabelLayout,w:number,h:number,data:LabelData):LabelLayout{
 const requested=layout.matrix;
 const minimum=Math.min(minimumMatrix(data.code),.98*w,.98*h);
 const size=Math.max(minimum,Math.min(requested.width*w/100,requested.height*h/100));
 const matrix={width:size/w*100,height:size/h*100,x:Math.max(1,Math.min(requested.x,99-size/w*100)),y:Math.max(1,Math.min(requested.y,99-size/h*100))};
 layout={...layout,matrix};
 const order=(['barcode','name','article',...extras] as const).filter(key=>data[key]);
 const boxes=[matrix,...order.map(key=>layout[key])];
 if(!boxes.some((box,i)=>boxes.slice(i+1).some(other=>overlaps(box,other))))return layout;

 const barcode=document.createElement('canvas'),ctx=barcode.getContext('2d')!;
 if(data.barcode&&/^[\x21-\x7e]{1,32}$/.test(data.barcode)){
  try{makeBarcode(barcode,data.barcode);}catch{return layout;}
 }
 ctx.font='600 19px Arial, sans-serif';
 const minima:Record<string,{width:number;height:number}>={
  barcode:{width:(barcode.width*2+2)/pixelsPerMm/w*100,height:54/pixelsPerMm/h*100},
  name:{width:Math.max(20,...data.name.split(/\s+/).map(word=>ctx.measureText(word).width+2))/pixelsPerMm/w*100,height:24/pixelsPerMm/h*100},
  article:{width:Math.max(20,...data.article.split(/\s+/).map(word=>ctx.measureText(word).width+2))/pixelsPerMm/w*100,height:24/pixelsPerMm/h*100},
 };
 for(const key of extras)minima[key]={width:Math.max(20,...data[key].split(/\s+/).map(word=>ctx.measureText(word).width+2))/pixelsPerMm/w*100,height:24/pixelsPerMm/h*100};
 const matrixSide=matrix.width*w/100;
 for(let side=matrixSide;side>=Math.min(matrixSide,minimum);side-=.5){
  const next={...layout,matrix:{...matrix,width:side/w*100,height:side/h*100}};
  let available=freeSpace([frame],next.matrix),complete=true;
  for(const key of order){
   const preferred=layout[key],min=minima[key];
   const options=available.filter(space=>space.width>=min.width&&space.height>=min.height).map(space=>{
    const width=Math.min(space.width,Math.max(preferred.width,min.width)),height=Math.min(space.height,Math.max(preferred.height,min.height));
    const x=Math.max(space.x,Math.min(preferred.x,space.x+space.width-width));
    const y=Math.max(space.y,Math.min(preferred.y,space.y+space.height-height));
    return {box:{x,y,width,height},score:(width/preferred.width+height/preferred.height)*20-Math.hypot(x-preferred.x,y-preferred.y)/2};
   }).sort((a,b)=>b.score-a.score);
   if(!options.length){complete=false;break;}
   next[key]=options[0].box;available=freeSpace(available,next[key]);
  }
  if(complete)return next;
 }
 return layout;
}

function paintMatrix(ctx:CanvasRenderingContext2D,matrix:ReturnType<QRCodeWriter['encode']>,box:LabelBox,quiet:number){
 const columns=matrix.getWidth(),rows=matrix.getHeight();
 const scale=Math.floor(Math.min(box.width/(columns+quiet*2),box.height/(rows+quiet*2)));
 if(scale<4)throw Error('Увеличьте область кода, чтобы его можно было считать.');
 const left=Math.round(box.x+(box.width-columns*scale)/2),top=Math.round(box.y+(box.height-rows*scale)/2);
 for(let y=0;y<rows;y++)for(let x=0;x<columns;x++)if(matrix.get(x,y))ctx.fillRect(left+x*scale,top+y*scale,scale,scale);
}

export function paintPairQr(canvas:HTMLCanvasElement,url:string){
 canvas.width=canvas.height=240;
 const ctx=canvas.getContext('2d')!;
 ctx.fillStyle='white';ctx.fillRect(0,0,240,240);ctx.fillStyle='black';
 const qr=new QRCodeWriter().encode(url,BarcodeFormat.QR_CODE,0,0,new Map([[EncodeHintType.MARGIN,4]]));
 paintMatrix(ctx,qr,{x:0,y:0,width:240,height:240},0);
}

function paintText(ctx:CanvasRenderingContext2D,text:string,box:LabelBox){
 const words=text.match(/\S+/g)||[];
 if(!words.length)return;
 for(let size=Math.min(43,Math.floor(box.height/1.26));size>=19;size--){
  ctx.font=`600 ${size}px Arial, sans-serif`;
  const lines:string[]=[];
  let line='';
  for(const word of words){
   const next=line?line+' '+word:word;
   if(line&&ctx.measureText(next).width>box.width){lines.push(line);line=word;}else line=next;
  }
  if(line)lines.push(line);
  if(lines.length*size*1.22>box.height||lines.some(value=>ctx.measureText(value).width>box.width))continue;
  ctx.textBaseline='top';
  lines.forEach((value,i)=>ctx.fillText(value,box.x,box.y+i*size*1.22));
  return;
 }
 throw Error('Текст не помещается. Сократите его или увеличьте область.');
}

export function paintLabel(canvas:HTMLCanvasElement,width:number,height:number,layout:LabelLayout,data:LabelData){
 canvas.width=Math.round(width*pixelsPerMm);
 canvas.height=Math.round(height*pixelsPerMm);
 const ctx=canvas.getContext('2d')!;
 ctx.fillStyle='#fff';ctx.fillRect(0,0,canvas.width,canvas.height);ctx.fillStyle='#000';
 const box=(key:LabelField)=>{
  const b=layout[key];
  return {x:b.x*canvas.width/100,y:b.y*canvas.height/100,width:b.width*canvas.width/100,height:b.height*canvas.height/100};
 };
 const active:LabelField[]=['matrix','name','article','barcode',...extras].filter(key=>data[key==='matrix'?'code':key as keyof LabelData]) as LabelField[];
 const overlapping=active.some((key,i)=>active.slice(i+1).some(other=>{
  const a=layout[key],b=layout[other];
  return a.x<b.x+b.width&&b.x<a.x+a.width&&a.y<b.y+b.height&&b.y<a.y+a.height;
 }));
 if(data.code){
  const symbol=matrixCanvas(data.code),b=box('matrix');
  const scale=Math.floor(Math.min(b.width/symbol.width,b.height/symbol.height));
  if(scale<2)throw Error('Увеличьте квадрат КИЗ или выберите этикетку большего размера.');
  const w=symbol.width*scale,h=symbol.height*scale;
  ctx.imageSmoothingEnabled=false;
  ctx.drawImage(symbol,Math.round(b.x+(b.width-w)/2),Math.round(b.y+(b.height-h)/2),w,h);
 }
 if(data.barcode){
  if(!/^[\x21-\x7e]{1,32}$/.test(data.barcode))throw Error('Баркод должен содержать до 32 латинских символов или цифр.');
  const b=box('barcode'),linear=document.createElement('canvas');
  makeBarcode(linear,data.barcode);
  const sx=Math.floor(b.width/linear.width);
  const textSpace=25,barHeight=Math.floor(b.height-textSpace);
  if(sx<2||barHeight<28)throw Error('Увеличьте ширину или высоту области баркода.');
  ctx.imageSmoothingEnabled=false;
  const w=linear.width*sx;
  ctx.drawImage(linear,Math.round(b.x+(b.width-w)/2),Math.round(b.y),w,barHeight);
  ctx.font='23px Arial, sans-serif';ctx.textAlign='center';ctx.textBaseline='top';
  ctx.fillText(data.barcode,b.x+b.width/2,b.y+barHeight+1,b.width);
  ctx.textAlign='left';
 }
 if(data.name)paintText(ctx,data.name,box('name'));
 if(data.article)paintText(ctx,'Арт. '+data.article,box('article'));
 for(const key of extras)if(data[key])paintText(ctx,data[key],box(key));
 if(overlapping)throw Error('Поля перекрывают друг друга. Разведите их перед печатью.');
}

export async function saveLabelPdf(images:string|string[],width:number,height:number){
 const {default:pdfMake}=await import('pdfmake/build/pdfmake');
 const size={width:width*72/25.4,height:height*72/25.4};
 const pages=typeof images==="string"?[images]:images;
 await pdfMake.createPdf({pageSize:size,pageMargins:[0,0,0,0],content:pages.map((image,i)=>({image,...size,...(i?{pageBreak:'before' as const}:{}),absolutePosition:{x:0,y:0}}))}).download('supply-КИЗ.pdf');
}
