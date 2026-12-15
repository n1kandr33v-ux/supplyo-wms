export function generator(path:string){
 const demo=path==='dubl-kiz', label=demo||path==='generator-etiketok', matrix=path==='pechat-datamatrix'
 const tabs=[['generator-etiketok','Этикетки'],['generator-shtrihkodov','Штрихкоды'],['pechat-datamatrix','Data Matrix']]
 return `<link rel="stylesheet" href="/studio/editor.css">
 <section id="studio" data-demo="${demo}">
 ${demo?'<div id="try-layout"><h2>Попробуйте редактор этикеток</h2><p>На макете тестовый Data Matrix. Для печати своего КИЗ войдите в сервис.</p></div>':''}
 ${demo?'':`<nav aria-label="Генераторы">${tabs.map(([url,name])=>`<a href="/${url}" ${path===url?'aria-current="page"':''}>${name}</a>`).join('')}</nav>`}
 <div class="desk">
 <form id="options" autocomplete="off">
 <header><strong>Параметры</strong><button type="reset">Сбросить</button></header>
 ${label?'<label>Название товара<input id="product" maxlength="60" value="Крем для рук, 75 мл"></label><label>Артикул<input id="sku" maxlength="28" value="CRM-042"></label>':''}
 ${matrix?'':`<label>Формат штрихкода<select id="type"><option value="code128">Code 128</option><option value="ean13">EAN-13</option><option value="ean8">EAN-8</option></select></label>`}
 <label>${matrix?'Данные для Data Matrix':'Значение штрихкода'}<input id="value" maxlength="${matrix?160:60}" value="${matrix?'ZONE-A-012':'200000000042'}" spellcheck="false"></label>
 <small id="hint"></small>
 <fieldset><legend>Размер этикетки, мм</legend><div class="sizes">${['40×30','43×25','58×40','58×60','70×50','100×60'].map(s=>`<button type="button" data-size="${s}">${s}</button>`).join('')}</div>
 <div class="pair"><label>Ширина<input id="width" type="number" min="15" max="150" value="58"></label><label>Высота<input id="height" type="number" min="15" max="150" value="40"></label></div></fieldset>
 <label class="toggle"><input id="human" type="checkbox" checked>Подпись под кодом</label>
 </form>
 <div class="right"><header><strong>Предпросмотр</strong><span id="dims"></span></header>
 <div class="surface"><div id="board"><canvas id="output" aria-label="Этикетка"></canvas><div id="layers"></div></div><div id="issue" role="status"></div></div>
 <div class="elements" id="fields" aria-label="Элементы этикетки"></div>
 <div class="pair" id="coords">${['Слева','Сверху','Ширина','Высота'].map((name,i)=>`<label>${name}, мм<input type="number" step="0.1" min="0" data-axis="${i}"></label>`).join('')}</div>
 <header><button id="arrange">Сбросить размещение</button><button id="extra">+ Текст</button></header>
 <div id="extras"></div>
 <div class="actions"><button id="png">PNG</button><button id="pdf">Скачать PDF</button><button id="print">Печатать</button></div>
 <small id="notice" role="status">Перетащите элемент или потяните за синий угол, чтобы изменить размер.</small></div>
 </div></section><script type="module" src="/studio/editor.js"></script>`
}