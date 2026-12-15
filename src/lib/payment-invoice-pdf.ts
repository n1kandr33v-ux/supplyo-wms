import pdfMake from 'pdfmake/build/pdfmake';
import fonts from 'pdfmake/build/vfs_fonts';
import type {Content,TableCell,TDocumentDefinitions} from 'pdfmake/interfaces';
import {invoiceLine} from './invoice';
import type {InvoiceExport} from './invoice-xlsx';
import {partyError,type InvoiceParties,type InvoiceParty} from './invoice-parties';

const blue='#272df5',ink='#161616',muted='#595963',border='#dedee5';
const money=(value:number)=>value.toLocaleString('ru-RU',{minimumFractionDigits:2,maximumFractionDigits:2})+' ₽';
const date=(value:string)=>value.split('-').reverse().join('.');
const safeQrValue=(value:string)=>value.replace(/[|\r\n]+/g,' ').trim();
const bankDetails=(p:InvoiceParty)=>[p.bank&&'Банк: '+p.bank,p.bik&&'БИК '+p.bik,p.account&&'Р/с '+p.account,p.correspondent&&'К/с '+p.correspondent].filter(Boolean).join(' · ');
const identity=(p:InvoiceParty)=>[p.name,'ИНН '+p.inn,p.kpp&&'КПП '+p.kpp,p.address].filter(Boolean).join(' · ');

export function paymentInvoiceDefinition(invoice:InvoiceExport,parties:InvoiceParties,logo:string,example=false):TDocumentDefinitions {
 const {seller,buyer,tax}=parties;
 const heading=`Счёт № ${invoice.number} от ${date(invoice.date)}`;
 const purpose=`Оплата по счёту № ${invoice.number} от ${date(invoice.date)}. ${tax}`;
 const qrPurpose=purpose.slice(0,210);
 const qr='ST00012|'+Object.entries({Name:seller.name,PersonalAcc:seller.account,BankName:seller.bank,BIC:seller.bik,CorrespAcc:seller.correspondent,PayeeINN:seller.inn,KPP:seller.kpp,Sum:String(Math.round(invoice.amount*100)),Purpose:qrPurpose}).filter(([,v])=>v).map(([name,value])=>name+'='+safeQrValue(value!)).join('|');
 const items=invoice.invoiceItems?.length?invoice.invoiceItems:[{title:invoice.title,unit:'услуга',quantity:1,rate:invoice.amount}];
 const caption=(text:string):Content=>({text,style:'caption'});
 const header=['№','Товар или услуга','Кол-во','Ед.','Цена','Сумма'];
 const body:TableCell[][]=[header.map((text,i)=>({text,bold:true,color:'#fff',fillColor:ink,alignment:i>=2?'right':'left'})),...items.map((item,i):TableCell[]=>[
  {text:String(i+1),color:muted},{text:item.title},{text:item.quantity.toLocaleString('ru-RU',{maximumFractionDigits:3}),alignment:'right'},{text:item.unit,alignment:'right'},{text:money(item.rate),alignment:'right'},{text:money(invoiceLine(item)),alignment:'right',bold:true},
 ])];
 const layout={hLineWidth:()=>0.5,vLineWidth:()=>0,hLineColor:()=>border,paddingTop:()=>5,paddingBottom:()=>5,paddingLeft:()=>7,paddingRight:()=>7};
 return {
  pageSize:'A4',pageMargins:[34,32,34,40],defaultStyle:{font:'Roboto',fontSize:9,color:ink,lineHeight:1.11},info:{title:heading,creator:'supply'},
  styles:{caption:{fontSize:8,color:blue,bold:true,margin:[0,0,0,4]}},
  footer:(current,total)=>({columns:[{text:'Счёт № '+invoice.number,color:muted},{text:current+' / '+total,alignment:'right',color:muted}],fontSize:8,margin:[34,12,34,0]}),
  content:[
   {columns:[{width:'*',stack:[{image:logo,width:112}]},{stack:[{text:money(invoice.amount),fontSize:17,bold:true},{text:tax,color:muted,margin:[0,4,0,0]}],alignment:'right',width:'auto'}],columnGap:16,margin:[0,0,0,16]},
   ...(example?[{text:'ДЕМОНСТРАЦИОННЫЙ СЧЁТ',bold:true,color:blue,margin:[0,0,0,8] as [number,number,number,number]}]:[]),
   {columns:[{width:'*',table:{widths:[70,'*'],body:[
    [{text:'Получатель',color:muted},{text:seller.name,bold:true}],
    [{text:'ИНН / КПП',color:muted},{text:[seller.inn,seller.kpp].filter(Boolean).join(' / ')}],
    [{text:'Банк',color:muted},{text:seller.bank||''}],
    [{text:'БИК',color:muted},{text:seller.bik||''}],
    [{text:'Расчётный счёт',color:muted},{text:seller.account||''}],
    [{text:'Корр. счёт',color:muted},{text:seller.correspondent||''}],
   ]},layout}, {width:106,stack:[{qr:example?'supply demo invoice — not a payment request':qr,fit:96,eccLevel:'M',alignment:'center',margin:[0,4,0,0]},{text:example?'Пример QR':'QR для оплаты',alignment:'center',fontSize:8,color:muted,margin:[0,8,0,0]}]}],columnGap:14,margin:[0,0,0,20]},
   {text:heading,fontSize:23,bold:true,margin:[0,0,0,6]},
   {text:invoice.title,color:muted,margin:[0,0,0,14]},
   {stack:[caption('ПОЛУЧАТЕЛЬ'),{text:identity(seller)}],margin:[0,0,0,9]},
   {stack:[caption('ПЛАТЕЛЬЩИК'),{text:identity(buyer)},...(bankDetails(buyer)?[{text:bankDetails(buyer),color:muted}]:[])],margin:[0,0,0,15]},
   {table:{headerRows:1,dontBreakRows:true,widths:[17,'*',40,36,64,78],body},layout:{...layout,fillColor:(row)=>row>0&&row%2===0?'#f4f4f8':null}},
   {unbreakable:true,margin:[0,13,0,0],stack:[
    {table:{widths:['*','auto'],body:[[{text:'Итого к оплате',color:'#fff',bold:true,fillColor:blue},{text:money(invoice.amount),color:'#fff',bold:true,fontSize:14,fillColor:blue}]]},layout:{...layout,hLineWidth:()=>0,paddingTop:()=>9,paddingBottom:()=>9,paddingLeft:()=>10,paddingRight:()=>10}},
    {text:tax,alignment:'right',color:muted,margin:[0,6,0,0]},
    ...(invoice.due?[{text:'Оплатить до '+date(invoice.due),bold:true,margin:[0,7,0,0] as [number,number,number,number]}]:[]),
    {text:'Назначение платежа: '+purpose,color:muted,margin:[0,7,0,0]},
   ]},
  ],
 };
}

export async function downloadPaymentInvoice(invoice:InvoiceExport,parties:InvoiceParties){
 const error=partyError(parties.seller,true)||partyError(parties.buyer)||(!parties.tax.trim()?'Укажите НДС.':'');
 if(error)throw Error(error);
 const filename=('Счёт '+invoice.number+' от '+date(invoice.date)).replace(/[<>:"/\\|?*]/g,'-').slice(0,120)+'.pdf';
 const response=await fetch(import.meta.env.BASE_URL+'brand-logo.png?v=20261110-2');
 if(!response.ok)throw Error('Не удалось загрузить логотип supply.');
 const bitmap=await createImageBitmap(await response.blob());
 const canvas=document.createElement('canvas');
 canvas.width=bitmap.width;canvas.height=bitmap.height;
 const ctx=canvas.getContext('2d');
 if(!ctx){bitmap.close();throw Error('Не удалось подготовить логотип supply.');}
 ctx.drawImage(bitmap,0,0);
 bitmap.close();
 ctx.globalCompositeOperation='source-in';ctx.fillStyle=blue;ctx.fillRect(0,0,canvas.width,canvas.height);
 const logo=canvas.toDataURL('image/png');
 pdfMake.createPdf(paymentInvoiceDefinition(invoice,parties,logo),undefined,undefined,fonts).download(filename);
}
