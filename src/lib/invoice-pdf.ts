import pdfMake from 'pdfmake/build/pdfmake';
import fonts from 'pdfmake/build/vfs_fonts';
import type {TDocumentDefinitions,TableCell} from 'pdfmake/interfaces';
import {invoiceLine,invoiceTotal} from './invoice';
import type {InvoiceExport} from './invoice-xlsx';

const blue='#272df5',black='#161616',muted='#50505a',line='#dedee5';
const money=(value:number)=>value.toLocaleString('ru-RU',{minimumFractionDigits:2,maximumFractionDigits:2})+' ₽';
const date=(value:string)=>value.split('-').reverse().join('.');

export function invoicePdfDefinition(invoice:InvoiceExport):TDocumentDefinitions {
 const items=invoice.invoiceItems?.length?invoice.invoiceItems:[{title:invoice.title,quantity:1,rate:invoice.amount,stage:'',note:''}];
 const meta=[invoice.person,invoice.date&&date(invoice.date),invoice.number&&'№ '+invoice.number].filter(Boolean).join('  ·  ');
 const headers=['Этап','Услуга','Цена за ед.','Общее кол-во','Сумма','Примечание'];
 const body:TableCell[][]=[
  [{text:invoice.title,colSpan:6,bold:true,fontSize:13,color:'#ffffff',alignment:'center',fillColor:blue,margin:[0,2,0,2]},{},{},{},{},{}],
  headers.map((value,i)=>({text:value,bold:true,color:'#ffffff',alignment:i>=2&&i<=4?'right':'left',fillColor:black})),
 ];
 for(const item of items)body.push([
  {text:item.stage||'',fillColor:'#e9e9ef'},
  {text:item.title},
  {text:money(item.rate),alignment:'right'},
  {text:item.quantity.toLocaleString('ru-RU',{maximumFractionDigits:3}),alignment:'right'},
  {text:money(invoiceLine(item)),alignment:'right',bold:true},
  {text:item.note||'',color:muted,fontSize:8},
 ]);
 const total=invoice.invoiceItems?.length?invoiceTotal(items):invoice.amount;
 body.push([{text:'ИТОГО',colSpan:4,bold:true,color:'#ffffff',fillColor:blue},{},{},{},{text:money(total),alignment:'right',bold:true,color:'#ffffff',fillColor:blue},{text:'',fillColor:blue}]);
 return {
  pageSize:'A4',pageOrientation:'landscape',pageMargins:[30,31,30,31],
  info:{title:invoice.title,creator:'supply'},defaultStyle:{font:'Roboto',fontSize:9,color:black,lineHeight:1.04},
  footer:(page,pages)=>pages>1?{text:`${page} / ${pages}`,alignment:'right',fontSize:8,color:muted,margin:[30,4,30,0]}:{text:''},
  content:[
   {columns:[{text:'supply',bold:true,color:blue,fontSize:11,width:'auto'},{text:meta,alignment:'right',color:muted,fontSize:9}],margin:[0,0,0,7]},
   {table:{headerRows:2,keepWithHeaderRows:1,dontBreakRows:true,widths:[100,'*',73,73,78,100],body},layout:{fillColor:(row)=>row>=2&&row%2===0?'#f7f7fa':'#ffffff',hLineColor:()=>line,vLineColor:()=>line,hLineWidth:(i)=>i<=2?0:0.45,vLineWidth:()=>0.45,paddingLeft:()=>6,paddingRight:()=>6,paddingTop:()=>4,paddingBottom:()=>4}},
  ],
 };
}

export function downloadInvoicePdf(invoice:InvoiceExport){
 const filename=('Расчёт '+(invoice.number||invoice.title)).replace(/[<>:"/\\|?*]/g,'-').slice(0,120)+'.pdf';
 pdfMake.createPdf(invoicePdfDefinition(invoice),undefined,undefined,fonts).download(filename);
}
