import {generator} from './generator.js'
import {copyFile} from 'node:fs/promises'
import {build} from 'esbuild'
import {mkdir,writeFile} from 'node:fs/promises'
import {resolve} from 'node:path'
const pages=[
['skaner-kiz','Сканер КИЗ онлайн','Наведите камеру на Data Matrix. Вы увидите GTIN и серийный номер товара. Сканирование работает в браузере без регистрации.','Как получить чёткий снимок','Положите упаковку под рассеянный свет. Если плёнка бликует, слегка наклоните её. Держите в кадре один код целиком, с белым полем по краям. После чтения камера отключится.'],
['proverka-kiz','Проверка структуры КИЗ','Вставьте строку с 2D-сканера, чтобы проверить контрольную цифру GTIN, серийный номер и формат блока проверки.','Как читать результат','После 01 идут 14 цифр GTIN, после 21 — серийный номер. Здесь поддерживаются номера из 6 или 13 символов и блоки 91/92 или 93. Если сканер передал только идентификатор, проверьте настройки передачи служебных символов и повторите сканирование.'],
['generator-etiketok','Генератор этикеток онлайн','Выберите размер, впишите артикул и штрихкод товара. Настройте расположение текста и скачайте макет для печати.','Как проверить размер','Для узкой упаковки попробуйте 43 × 25 мм. Выберите такой же размер в настройках принтера и масштаб 100%. Убедитесь, что артикул не перекрывает штрихкод, и проверьте отпечаток сканером.'],
['pechat-datamatrix','Печать Data Matrix онлайн','Создайте обычный Data Matrix для внутреннего учёта. Введите номер ячейки или партии и выберите формат бумаги.','Когда нужен другой формат','Для адреса хранения подойдёт обычный Data Matrix. Для повторной печати маркировки товара откройте «Печать КИЗ» и считайте исходный код с этой единицы. Внутренний номер склада не заменяет маркировку.'],
['generator-shtrihkodov','Генератор штрихкодов Code 128','Введите артикул или внутренний номер товара. Штрихкод обновится сразу. Скачайте готовый код в PDF или PNG.','Как проверить штрихкод','Для пробы введите A-0012, распечатайте этикетку и считайте её в текстовый редактор. Сверьте букву, дефис и оба нуля. Генератор кодирует введённое значение и не присваивает товару GTIN.'],
['blog/kak-sdelat-dubl-kiz','Как сделать дубль КИЗ для Wildberries и Ozon','Разберём на примере крема для рук, как перенести читаемый код с тюбика на внешнюю упаковку этой же единицы.','1. Подготовьте этикетку','Откройте «Дубль КИЗ» → «Редактор макета». Выберите размер рулона, добавьте название, артикул крема и баркод. Оставьте свободное место вокруг Data Matrix. Сделайте пробную печать с тестовыми данными.','02','2. Считайте код и проверьте результат','В «Сканировании» считайте Data Matrix с тюбика. Сверьте артикул на экране, затем выберите «Печатать» или «Скачать PDF». Сравните результат сканирования оригинала и копии. Для второго тюбика считайте его собственный код.','04','Если зажевало бумагу','В истории найдите строку по серийному номеру и размеру макета. Повторная печать того же КИЗ с тем же макетом не списывает ещё одну этикетку. Изменённый макет считается отдельно.','05'],
['blog/kiz-s-telefona','Как сканировать КИЗ телефоном и печатать на компьютере','Телефон считывает код с упаковки, компьютер передаёт этикетку на принтер. Для начала откройте сервис на компьютере.','1. Настройте принтер','В «Настройках печати» подключите печатный агент и выберите принтер. В редакторе задайте размер бумаги и нажмите «Пробная печать». Проверьте, что края кода целиком помещаются на этикетке.','03','2. Подключите телефон','В разделе «Сканирование» нажмите «Подключить телефон». Откройте QR-код камерой телефона, войдите в тот же аккаунт и разрешите доступ к камере. Дождитесь подтверждения подключения на компьютере.','', '3. Проверьте первую передачу','Считайте один код и дождитесь предпросмотра на компьютере. Если этикетка появилась только в истории, нажмите «Печатать». Для следующих товаров включите «Автопечать» и оставьте страницу сканирования открытой.','04']
]
const css=`<style>
.kwrap{max-width:1120px;margin:auto;padding:54px 20px;text-align:center}.kwrap h2{font-size:clamp(24px,4vw,36px);line-height:1.15;margin:0 0 24px}.kwrap p{max-width:690px;margin:16px auto;line-height:1.65;color:#cacacf}.klinks{display:flex;flex-wrap:wrap;gap:12px;justify-content:center}.klinks a,#tools button,#tools input,#tools select{font:inherit;border:1px solid #38383e;padding:12px 16px;background:#232326;color:white;border-radius:12px;max-width:100%;min-width:0}.klinks a:hover,#tools button{background:#2929f4;cursor:pointer}#tools button:disabled{opacity:.5}#tools label{display:grid;gap:8px;text-align:left;flex:1 1 155px}#tools{max-width:860px;margin:auto}#paper,#camera{width:min(100%,480px);margin:24px auto;position:relative;background:white;color:black;container-type:inline-size;overflow:hidden;border-radius:5px}#code{position:absolute;width:92%;height:90%;left:4%;bottom:5%;object-fit:contain}#caption{position:absolute;top:7%;left:6%;font:bold 4cqw Arial;cursor:move;touch-action:none;user-select:none;z-index:1}#caption~#code{height:39%}#sample{position:absolute;width:22%;right:5%;top:5%}.kguide{max-width:810px;text-align:left}.kguide img{width:100%;border-radius:14px;margin:14px auto 30px}.kguide h2{font-size:26px;margin-top:30px}.kguide p{max-width:none; font-size:18px}#result{overflow-wrap:anywhere}
@media print{body>*:not(#paper){display:none!important}body,html,#paper{margin:0!important;padding:0!important;background:white!important;border:0!important;border-radius:0!important}}
</style>`
function widget(path:string){
 return `<section class="kwrap" id="tools" data-tool="${path}">
 <div class="klinks"><input id="raw" aria-label="Строка КИЗ" placeholder="Вставьте КИЗ" autocomplete="off"><button id="check">Проверить</button><button id="scan">Включить камеру</button></div><video hidden playsinline muted id="camera"></video><p>Обработка на устройстве. Статус в «Честном знаке» и подлинность кода здесь не проверяются.</p>
 <p id="result" role="status"></p></section><script type="module" src="/kiz-tools/main.js"></script>`
}
export async function publishTools(out:string,html:string){
 await build({entryPoints:{editor:'studio.js'},outdir:resolve(out,'studio'),bundle:true,minify:true,splitting:true,format:'esm'})
 await copyFile('studio.css',resolve(out,'studio/editor.css'))
 await mkdir(resolve(out,'blog'),{recursive:true})
 await build({entryPoints:{main:'kiz-public.js'},outdir:resolve(out,'kiz-tools'),bundle:true,minify:true,splitting:true,format:'esm'})
 for(const [path,title,desc,...steps] of [...pages,['dubl-kiz','Дубль КИЗ онлайн']]){
 const links='<section class="kwrap"><h2>Инструменты и инструкции</h2><div class="klinks">'+pages.filter(p=>p[0]!==path).map(([url,t])=>`<a href="/${url}">${t}</a>`).join('')+'</div></section>'
 let page=html.replace('</head>',css+'</head>').replace('</main>',links+'</main>')
 if(path==='dubl-kiz')page=page.replace('href="#tools"','href="#try-layout"').replace('<!-- widget --></section>','</section>'+generator(path))
 else{
 const blog=path.startsWith('blog/')
 const studio=path.startsWith('generator-')||path==='pechat-datamatrix'
 const url='https://supplyteam.ru/'+path
 const schema={'@context':'https://schema.org','@type':blog?'Article':'WebApplication',name:title,headline:title,url,description:desc,inLanguage:'ru',author:{'@type':'Organization',name:'supply'}}
 let guide=''
 for(let i=0;i<steps.length;i+=3)guide+='<h2>'+steps[i]+'</h2><p>'+steps[i+1]+'</p>'+(steps[i+2]?`<img loading="lazy" src="/kiz-guide-${steps[i+2]}.png" alt="${steps[i]} в supply">`:'')
 page=page.replace(/<title>[\s\S]*?<style>/,`<title>${title} | supply</title><link rel="canonical" href="${url}"><meta name="description" content="${desc}"><meta property="og:title" content="${title}"><meta property="og:url" content="${url}"><script type="application/ld+json">${JSON.stringify(schema)}</script>`+(html.match(/<link rel="stylesheet"[^>]+>/g)||[]).join('')+'<style>').replace(/<main>[\s\S]*?<section class="kwrap"><h2>Инструменты/,`<main><section class="landing-hero"><h1>${title}</h1><p class="landing-lead">${desc}</p></section>${blog?'':studio?generator(path):widget(path)}<article class="kwrap kguide">${guide}</article><div class="klinks"><a href="/dubl-kiz">Перейти к печати КИЗ</a></div><section class="kwrap"><h2>Инструменты`)
 }
 await writeFile(resolve(out,path+'.html'),page)
 }
}