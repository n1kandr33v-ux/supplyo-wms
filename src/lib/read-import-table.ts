import {unzipSync,strFromU8} from 'fflate';
import {parseCsv,type Grid} from './accounting-import';
export async function readImportTable(file:File):Promise<Grid>{
 if(file.size>5*1024*1024)throw Error('Размер таблицы — до 5 МБ.');
 if(file.name.toLowerCase().endsWith('.csv'))return parseCsv(await file.text());
 if(!file.name.toLowerCase().endsWith('.xlsx'))throw Error('Сохраните таблицу в формате XLSX или CSV.');
 let expanded=0;const zip=unzipSync(new Uint8Array(await file.arrayBuffer()),{filter:entry=>{expanded+=entry.originalSize;if(expanded>25*1024*1024)throw Error('Таблица слишком большая.');return entry.name.startsWith('xl/');}});
 const parse=(name:string)=>{if(!zip[name])throw Error('Не удалось прочитать лист Excel.');const doc=new DOMParser().parseFromString(strFromU8(zip[name]),'application/xml');if(doc.getElementsByTagNameNS('*','parsererror').length)throw Error('Некорректный файл Excel.');return doc;};
 const shared=zip['xl/sharedStrings.xml']?[...parse('xl/sharedStrings.xml').getElementsByTagNameNS('*','si')].map(e=>e.textContent||''):[];
 const book=parse('xl/workbook.xml'),sheet=book.getElementsByTagNameNS('*','sheet')[0];if(!sheet)throw Error('В файле нет листов.');
 const id=sheet.getAttributeNS('http://schemas.openxmlformats.org/officeDocument/2006/relationships','id')||sheet.getAttribute('r:id');
 const relation=[...parse('xl/_rels/workbook.xml.rels').getElementsByTagNameNS('*','Relationship')].find(e=>e.getAttribute('Id')===id);
 const target=relation?.getAttribute('Target')||'worksheets/sheet1.xml';const name=target.startsWith('/')?target.slice(1):'xl/'+target.replace(/^\.\//,'');
 const grid:Grid=[];for(const row of parse(name).getElementsByTagNameNS('*','row')){if(grid.length>=10000)throw Error('В таблице должно быть не больше 10 000 строк.');const cells:string[]=[];
  for(const c of row.getElementsByTagNameNS('*','c')){const ref=c.getAttribute('r')||'';const col=ref.match(/^[A-Z]+/i)?.[0];if(!col)continue;let index=0;for(const ch of col.toUpperCase())index=index*26+ch.charCodeAt(0)-64;index--;if(index>=80)continue;
   const cached=c.getElementsByTagNameNS('*','v')[0];if(c.getElementsByTagNameNS('*','f').length&&!cached)throw Error('Пересохраните Excel с рассчитанными формулами.');
   const raw=cached?.textContent||c.getElementsByTagNameNS('*','is')[0]?.textContent||'';const value=c.getAttribute('t')==='s'?(shared[Number(raw)]||''):raw;if(value.length>5000)throw Error('Слишком длинное значение в таблице.');cells[index]=value;
  }grid.push(Array.from({length:cells.length},(_,i)=>cells[i]||''));
 }if(!grid.some(r=>r.some(Boolean)))throw Error('Таблица пустая.');return grid;
}
