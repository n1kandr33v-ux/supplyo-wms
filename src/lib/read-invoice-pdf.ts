import {getDocument,GlobalWorkerOptions} from 'pdfjs-dist';
import workerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';
import {guessColumns,normalizeHeader,tableNumber,type Grid} from './accounting-import';

GlobalWorkerOptions.workerSrc=workerUrl;
type Fragment={text:string;x:number;y:number};

export async function readInvoicePdf(file:File):Promise<Grid>{
 if(file.size>5*1024*1024)throw Error('Размер PDF — до 5 МБ.');
 const task=getDocument({data:await file.arrayBuffer()});
 try{
  const doc=await task.promise;
  if(doc.numPages>30)throw Error('PDF должен содержать не больше 30 страниц.');
  const rows:Grid=[],header=['Услуга','Цена за ед.','Общее кол-во','Сумма','Этап'];
  let total:number|undefined;
  let columns:{service:number;rate:number;quantity:number;amount:number;end:number}|undefined;
  for(let page=1;page<=doc.numPages;page++){
   const content=await (await doc.getPage(page)).getTextContent();
   const fragments:Fragment[]=content.items.flatMap(item=>'str' in item&&item.str.trim()?[{text:item.str.trim(),x:item.transform[4],y:item.transform[5]}]:[]);
   fragments.sort((a,b)=>b.y-a.y||a.x-b.x);
   const lines:Fragment[][]=[];
   for(const f of fragments){
    const line=lines.at(-1);
    if(line&&Math.abs(line[0].y-f.y)<2)line.push(f);else lines.push([f]);
   }
   let current:string[]|undefined;
   for(const line of lines){
    line.sort((a,b)=>a.x-b.x);
    const guess=guessColumns([line.map(f=>f.text)]).map;
    if(guess.service!==undefined&&guess.rate!==undefined&&guess.quantity!==undefined&&guess.amount!==undefined){
     const x=(key:string)=>line[guess[key]].x;
     const stage=line.find(f=>normalizeHeader(f.text)==='этап');
     columns={service:stage?stage.x+(x('service')-stage.x)*0.4:0,rate:x('rate')-24,quantity:x('quantity')-12,amount:x('amount')-18,end:x('amount')+95};
     continue;
    }
    if(!columns||total!==undefined)continue;
    const c=columns;
    const cell=(from:number,to:number)=>line.filter(f=>f.x>=from&&f.x<to).map(f=>f.text).join(' ');
    const amount=cell(c.amount,c.end);
    if(line.some(f=>/^итого\s*[:.]?$/i.test(f.text))){total=tableNumber(amount,'итог PDF');continue;}
    const name=cell(c.service,c.rate),rate=cell(c.rate,c.quantity),quantity=cell(c.quantity,c.amount),stage=cell(0,c.service);
    if(rate||quantity||amount){
     if(!name||!rate||!quantity||!amount)throw Error('Не удалось прочитать строку услуг в PDF.');
     current=[name,rate,quantity,amount,stage];
     rows.push(current);
    }else if(current){
     if(name)current[0]+=' '+name;
     if(stage)current[4]+=(current[4]?' ':'')+stage;
    }
   }
  }
  if(!rows.length||total===undefined)throw Error('В PDF не найдена текстовая таблица услуг с итоговой суммой.');
  const sum=rows.reduce((n,row)=>n+Math.round(tableNumber(row[3],'сумма услуги')*100),0);
  if(sum!==Math.round(total*100))throw Error('Сумма строк PDF расходится с итогом счёта.');
  const info=file.name.replace(/\.pdf$/i,'').match(/(?:—|–)\s*(.+?)\s+-\s+(\d{1,2}\.\d{1,2}\.\d{2,4})$/);
  const date=info?.[2].replace(/\.(\d{2})$/ ,'.20$1');
  return [...(info?[['Клиент',info[1]],['Дата',date!]]:[]),header,...rows];
 }finally{await task.destroy();}
}
