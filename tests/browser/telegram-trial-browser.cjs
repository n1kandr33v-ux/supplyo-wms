const http=require('node:http'),fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict'),puppeteer=require('puppeteer');
(async()=>{
 const root=path.resolve('dist');const server=http.createServer((req,res)=>{const name=path.join(root,new URL(req.url,'http://local').pathname);const file=name===root+path.sep?path.join(root,'index.html'):name;try{res.setHeader('Content-Type',({'.html':'text/html','.js':'application/javascript','.css':'text/css','.png':'image/png','.woff2':'font/woff2'})[path.extname(file)]||'application/octet-stream');res.end(fs.readFileSync(file));}catch{res.writeHead(404).end();}});
 await new Promise(r=>server.listen(0,'127.0.0.1',r));const browser=await puppeteer.launch({headless:true});
 try{
 const page=await browser.newPage();await page.setViewport({width:1440,height:1000});const errors=[];page.on('pageerror',e=>errors.push(e.message));

 let used=false,connected=false,attempts=0,externalTelegram=0;
 const token='a'.repeat(32);
 await page.setRequestInterception(true);page.on('request',req=>{
  const url=new URL(req.url()),p=url.pathname;if(/telegram\.org$/.test(url.hostname)){externalTelegram++;return req.abort('blockedbyclient');}
  if(!p.startsWith('/api/'))return req.continue();let data={},status=200;
  if(p==='/api/me')data={name:'Тестовый пользователь',email:'trial@example.test',paymentsEnabled:true,subscription:{active:false,limit:0,expires:0},employeeAccess:[]};
  if(p==='/api/stores')data={stores:[]};if(p==='/api/billing')data={plans:{},payments:[]};
  if(p==='/api/subscription/telegram-trial')data={enabled:true,used,botUsername:'supplyteambot'};
  if(p.endsWith('/bot-link'))data={token,appUrl:'tg://resolve?domain=supplyteambot&start=trial_'+token,webUrl:'https://t.me/supplyteambot?start=trial_'+token,command:'/start trial_'+token};
  if(p.endsWith('/bot-status'))data={connected,activated:used};
  if(p.endsWith('/bot-activate')){attempts++;assert.equal(JSON.parse(req.postData()).token,token);if(attempts===1){status=429;data={error:'Подождите перед повторной проверкой.',retryAfter:1};}else{used=true;data={ok:true};}}
  return req.respond({status,contentType:'application/json',body:JSON.stringify(data)});
 });
 const base='http://127.0.0.1:'+server.address().port;
 await page.goto(base+'/#payment=trial-preview',{waitUntil:'networkidle0'});await page.evaluate(()=>[...document.querySelectorAll('button')].find(b=>b.textContent.trim()==='Понятно')?.click());
 await page.click('.telegram-trial-start');await page.waitForSelector('.telegram-trial-open-app');assert.equal(await page.$('iframe'),null);
 assert.ok((await page.$eval('.telegram-trial-open-app',e=>e.href)).startsWith('tg://resolve?domain=supplyteambot'));
 assert.equal(await page.$eval('.telegram-trial-activate',e=>e.disabled),true);
 await (await page.$('.telegram-trial-dialog')).screenshot({path:'.deploy/telegram-bot-trial-desktop.png'});
 await page.setViewport({width:390,height:844});await page.waitForFunction(()=>document.documentElement.scrollWidth<=innerWidth);
 await page.click('.telegram-trial-manual summary');await (await page.$('.telegram-trial-dialog')).screenshot({path:'.deploy/telegram-bot-trial-mobile.png'});
 connected=true;await page.waitForFunction(()=>!document.querySelector('.telegram-trial-activate').disabled);
 await page.click('.telegram-trial-activate');await page.waitForFunction(()=>document.querySelector('.telegram-trial-activate').textContent.includes('через'));
 await page.waitForFunction(()=>!document.querySelector('.telegram-trial-activate').disabled);await page.click('.telegram-trial-activate');await page.waitForSelector('.telegram-trial-done');
 await page.reload({waitUntil:'networkidle0'});assert.equal(await page.$('.telegram-trial'),null);
 used=false;connected=false;await page.reload({waitUntil:'networkidle0'});await page.click('.telegram-trial-start');await page.waitForSelector('.telegram-trial-open-app');connected=true;used=true;await page.waitForSelector('.telegram-trial-done');
 assert.equal(externalTelegram,0);assert.deepEqual(errors,[]);console.log('Native Telegram flow: no iframe or external scripts, app link, manual fallback, cooldown, activation and automatic update passed');
 }finally{await browser.close();await new Promise(r=>server.close(r));}
})().catch(e=>{console.error(e);process.exit(1)});
