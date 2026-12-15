type Sticker={file:string;width_mm?:number;height_mm?:number};

export async function addBoxLabelCaption(sticker:Sticker,caption:string):Promise<Sticker>{
 const image=new Image();
 image.src='data:image/png;base64,'+sticker.file;
 await image.decode();
 const canvas=document.createElement('canvas');
 const width=image.naturalWidth,height=image.naturalHeight;
 canvas.width=width;canvas.height=height;
 const ctx=canvas.getContext('2d',{willReadFrequently:true});
 if(!ctx||!width||!height)throw Error('Не удалось подготовить подпись этикетки.');
 ctx.fillStyle='#fff';ctx.fillRect(0,0,width,height);ctx.drawImage(image,0,0);
 const pixels=ctx.getImageData(0,0,width,height).data;
 let right=0;
 for(let y=0;y<height;y++)for(let x=width-1;x>=right;x--){
  const i=(y*width+x)*4;
  if(pixels[i]<250||pixels[i+1]<250||pixels[i+2]<250){right=x+1;break;}
 }
 const gap=Math.ceil(width*0.02);
 const font=Math.min(Math.round(width*0.05),width-right-gap*2);
 if(font<12)throw Error('На этикетке WB нет свободного поля для подписи.');
 // The printer turns the label clockwise. Rotate only the caption in the opposite direction.
 ctx.translate((right+width)/2,height/2);
 ctx.rotate(-Math.PI/2);
 ctx.font='bold '+font+'px Arial, sans-serif';
 ctx.textAlign='center';ctx.textBaseline='middle';ctx.fillStyle='#000';
 ctx.fillText(caption,0,0,height-2*gap);
 return {...sticker,file:canvas.toDataURL('image/png').split(',')[1]};
}
