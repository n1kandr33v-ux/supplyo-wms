export function googleSheetExport(input:string){
 const url=new URL(input);if(url.protocol!=='https:'||url.hostname!=='docs.google.com'||url.port||url.username||url.password)throw Error('Вставьте ссылку на Google-таблицу.');
 const id=url.pathname.match(/^\/spreadsheets\/d\/([a-zA-Z0-9_-]{20,100})(?:\/|$)/)?.[1];if(!id)throw Error('Не удалось определить Google-таблицу.');
 const gid=url.searchParams.get('gid')||new URLSearchParams(url.hash.slice(1)).get('gid')||'0';if(!/^\d{1,15}$/.test(gid))throw Error('Некорректный номер листа.');
 return `https://docs.google.com/spreadsheets/d/${id}/export?format=csv&gid=${gid}`;
}
export async function readGoogleSheet(input:string,transport:typeof fetch=fetch){
 let target=googleSheetExport(input);
 for(let redirect=0;redirect<4;redirect++){
  const response=await transport(target,{redirect:'manual',signal:AbortSignal.timeout(15000)});
  if([301,302,303,307,308].includes(response.status)){
   const next=new URL(response.headers.get('location')||'',target);
   if(next.protocol!=='https:'||next.port||next.username||next.password||!(next.hostname==='docs.google.com'||next.hostname.endsWith('.googleusercontent.com')))throw Error('Таблица недоступна. Откройте доступ на просмотр по ссылке или загрузите Excel.');
   target=next.href;continue;
  }
  if(!response.ok||response.headers.get('content-type')?.includes('text/html'))throw Error('Таблица недоступна. Откройте доступ на просмотр по ссылке или загрузите Excel.');
  if(Number(response.headers.get('content-length')||0)>5*1024*1024)throw Error('Размер таблицы — до 5 МБ.');
  const reader=response.body?.getReader();if(!reader)throw Error('Google вернул пустую таблицу.');let size=0;const chunks:Uint8Array[]=[];
  try{for(;;){const {done,value}=await reader.read();if(done)break;size+=value.byteLength;if(size>5*1024*1024)throw Error('Размер таблицы — до 5 МБ.');chunks.push(value);}}finally{await reader.cancel();}
  const joined=new Uint8Array(size);let offset=0;for(const chunk of chunks){joined.set(chunk,offset);offset+=chunk.length;}const csv=new TextDecoder().decode(joined);
  if(!csv.trim()||/^\s*<!?html/i.test(csv))throw Error('Не удалось получить таблицу. Загрузите её в формате Excel.');return csv;
 }throw Error('Не удалось загрузить Google-таблицу. Попробуйте загрузить Excel.');
}
