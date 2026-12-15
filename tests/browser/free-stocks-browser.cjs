const http=require('http'),fs=require('fs'),path=require('path'),assert=require('assert/strict'),puppeteer=require('puppeteer');
(async()=>{
const root=path.resolve('dist'),server=http.createServer((req,res)=>{const file=path.resolve(root,'.'+decodeURIComponent(req.url.split('?')[0]));if(file!==root&&!file.startsWith(root+path.sep))return res.writeHead(404).end();try{const target=file===root?path.join(root,'index.html'):file;res.setHeader('Content-Type',({'.html':'text/html','.css':'text/css','.js':'application/javascript','.png':'image/png','.woff2':'font/woff2'})[path.extname(target)]||'application/octet-stream');res.end(fs.readFileSync(target));}catch{res.writeHead(404).end();}});
await new Promise(r=>server.listen(0,'127.0.0.1',r));const browser=await puppeteer.launch({headless:true});
try{
 const page=await browser.newPage();await page.setViewport({width:1440,height:1000});const errors=[],calls=[];page.on('pageerror',e=>errors.push(e.message));


 await page.setRequestInterception(true);page.on('request',req=>{const p=new URL(req.url()).pathname;if(!p.startsWith('/api/'))return req.continue();let d={};
 if(p==='/api/me')d={name:'Клиент',email:'free@example.test',subscription:{active:false,limit:0,expires:0},employeeAccess:[]};
 if(p==='/api/stores')d={stores:[{id:'own',name:'Мой магазин',marketplace:'wb',status:'ready'}]};
 if(p.endsWith('/warehouses'))d={warehouses:[{id:'49',name:'Обухово',hasInternalStock:false},{id:'47',name:'Казань',hasInternalStock:true,fulfillments:['ОптимумПак']}],scoped:false};
 if(p.endsWith('/stocks'))d={items:[{chrt_id:'1',title:'Тестовый товар',article:'a',barcodes:['123'],amount:3,version:1,cell:'Ф-1',address:'А-1',internal:{id:'i',quantity:4,version:1}}],summary:{quantity:3,positions:1,unknown:0},total:1,sync:{status:'ready',synced_at:new Date().toISOString()},canEdit:false};
 return req.respond({status:200,contentType:'application/json',body:JSON.stringify(d)});
 });
 await page.goto('http://127.0.0.1:'+server.address().port+'/#app',{waitUntil:'networkidle0'});
 await page.evaluate(()=>[...document.querySelectorAll('.live-sidebar button')].find(b=>b.textContent.trim()==='Остатки').click());
 await page.waitForSelector('.stock-table tbody tr');assert.ok(await page.$eval('.stock-table',e=>e.textContent.includes('Тестовый товар')));
 assert.equal(await page.evaluate(()=>[...document.querySelectorAll('.stock-mode button')].some(b=>b.textContent==='Инвентаризация')),false);
 assert.equal(await page.evaluate(()=>[...document.querySelectorAll('button')].find(b=>b.textContent==='Передать остатки на WB').disabled),true);
 assert.equal(await page.$eval('[aria-label="Фулфилмент и склад остатков"]',e=>e.value),'47');assert.ok(await page.$eval('.stock-heading p',e=>e.textContent.includes('ОптимумПак · Казань')));assert.ok(await page.$eval('.stock-table',e=>e.textContent.includes('4')));
 assert.equal(await page.$eval('#active-store',e=>e.value),'own');
 assert.equal(await page.evaluate(()=>[...document.querySelectorAll('.live-sidebar button')].find(b=>b.textContent.trim()==='Новые заказы').getAttribute('aria-disabled')),'true');
 assert.deepEqual(errors,[]);console.log('PASS unpaid owner sees own stocks and warehouse picker; inventory and edits stay restricted; orders stay paid');
 }finally{await browser.close();server.close();}
})().catch(e=>{console.error(e);process.exitCode=1});
