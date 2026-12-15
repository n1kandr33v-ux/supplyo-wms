import {test} from 'node:test';
import assert from 'node:assert/strict';
import {parseCsv,guessColumns,importPrices,importInvoices,tableDate} from '../src/lib/accounting-import.ts';
import {googleSheetExport,readGoogleSheet} from './google-sheet-import.ts';
test('price import handles decimal commas, header mapping and updates matching services without removing other prices',()=>{
 const grid=parseCsv('Прайс\nУслуга;Ед. изм.;Цена, ₽\nУпаковка;шт.;12,50\n"Хранение; склад";день;55');const h=guessColumns(grid);
 const prices=importPrices(grid,h.index,h.map,[{id:'pack',title:'Упаковка',unit:'шт.',rate:10},{id:'keep',title:'Доставка',unit:'шт.',rate:100}]);
 assert.equal(h.index,1);assert.equal(prices.length,3);assert.equal(prices[0].id,'pack');assert.equal(prices[0].rate,12.5);assert.equal(prices[1].id,'keep');assert.equal(prices[2].title,'Хранение; склад');
 assert.throws(()=>importPrices(parseCsv('Услуга,Цена\nX,-1'),0,{service:0,rate:1},[]));
});
test('invoice register and individual service imports preserve dates and exact kopeck totals',()=>{
 const defaults={number:'СЧ',person:'ИП Клиент',date:'2026-12-07',due:''};
 const grid=parseCsv('Номер;Клиент;Дата;Сумма\nСЧ-1;ИП Клиент;24.11.2026;1 250,50\nСЧ-2;ООО Тест;2026-12-01;50');const {index,map}=guessColumns(grid);
 const imported=importInvoices(grid,index,map,defaults,'register');assert.equal(imported.length,2);assert.equal(imported[0].amount,1250.5);assert.equal(imported[0].date,'2026-11-24');
 const detail=parseCsv('Услуга;Количество;Цена\nУпаковка;1,005;9\nКИЗ;2;1,99');const h=guessColumns(detail),invoice=importInvoices(detail,h.index,h.map,defaults,'services')[0];assert.equal(invoice.amount,13.03);assert.equal(invoice.invoiceItems!.length,2);
 assert.equal(tableDate('46350',''),'2026-11-24');assert.throws(()=>tableDate('31.11.2026',''));assert.throws(()=>importInvoices([...grid,grid[1]],index,map,defaults,'register'),/Повторяется/);
});
test('Google import only reads canonical Google export endpoints and rejects private redirects and oversized content',async()=>{
 const link='https://docs.google.com/spreadsheets/d/12345678901234567890/edit#gid=42';assert.equal(googleSheetExport(link),'https://docs.google.com/spreadsheets/d/12345678901234567890/export?format=csv&gid=42');
 for(const bad of ['http://127.0.0.1/x','https://docs.google.com.evil.test/spreadsheets/d/12345678901234567890/edit','https://user:pass@docs.google.com/spreadsheets/d/12345678901234567890/edit'])assert.throws(()=>googleSheetExport(bad));
 const transport=async()=>new Response('Клиент,Сумма\nТест,100',{headers:{'content-type':'text/csv'}});assert.match(await readGoogleSheet(link,transport as typeof fetch),/Сумма/);
 await assert.rejects(readGoogleSheet(link,(async()=>new Response('',{status:302,headers:{location:'http://127.0.0.1/private'}})) as typeof fetch),/недоступна/);
 await assert.rejects(readGoogleSheet(link,(async()=>new Response('',{headers:{'content-type':'text/html'}})) as typeof fetch),/недоступна/);
 await assert.rejects(readGoogleSheet(link,(async()=>new Response('',{headers:{'content-type':'text/csv','content-length':'9000000'}})) as typeof fetch),/5 МБ/);
});
test('invoice keeps repeated logistics lines and continuation rows from merged cells',()=>{
 const grid=parseCsv('Этап,Услуга,Количество,Цена,Сумма\nЛогистика,Доставка,2,100,200\n,,3,100,300\nЛогистика,Доставка,1,100,100\n,Итого,,,600');
 const {index,map}=guessColumns(grid);
 const [invoice]=importInvoices(grid,index,map,{number:'СЧ-1',person:'Клиент',date:'2026-12-11',due:''},'services');
 assert.equal(invoice.amount,600);
 assert.deepEqual(invoice.invoiceItems?.map(({stage,title,quantity})=>[stage,title,quantity]),[
  ['Логистика','Доставка',2],['Логистика','Доставка',3],['Логистика','Доставка',1],
 ]);
 assert.equal(new Set(invoice.invoiceItems?.map(item=>item.serviceId)).size,3);
});
