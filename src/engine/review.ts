/**
 * Review mode (?review): click any element of a longread to leave a comment on it.
 * Comments stay in this browser (localStorage) and can be copied as one plain-text list
 * that names the chapter and quotes the element, so the editor can paste it to the author.
 */
interface Note {key:string;chapter:string;kind:string;quote:string;text:string;at:string}
const STORE=`dormer.review.${location.pathname}`;
const TARGETS='main h1,main h2,main h3,main h4,main p,main li,main figure,main .sheet,main .playlist,main .composer,main .rest-divider,main .song,main img,main blockquote';
const load=():Note[]=>{try{return JSON.parse(localStorage.getItem(STORE)??'[]')}catch{return []}};
const save=(n:Note[])=>{try{localStorage.setItem(STORE,JSON.stringify(n))}catch{/* private mode: keep in memory */}};

function keyOf(el:Element):string{
 const path:string[]=[];let e:Element|null=el;
 while(e&&e.tagName!=='MAIN'){const parent:Element|null=e.parentElement;const i=parent?[...parent.children].indexOf(e):0;path.unshift(`${e.tagName.toLowerCase()}:${i}`);e=parent}
 return path.join('/');
}
const kindOf=(el:Element)=>el.matches('.sheet,figure.sheet')?'нотный лист':el.matches('.playlist')?'плейлист':el.matches('.composer')?'конструктор':el.matches('figure')?'фигура/видео':el.matches('img')?'картинка':el.matches('h1,h2,h3,h4')?'заголовок':el.matches('li')?'пункт':el.matches('.rest-divider')?'пауза между главами':'абзац';
const quoteOf=(el:Element)=>(el.textContent??'').replace(/\s+/g,' ').trim().slice(0,140)||(el as HTMLImageElement).alt||'(без текста)';
const chapterOf=(el:Element)=>{const s=el.closest('section[id]');const h=s?.querySelector('h2');return h?.textContent?.trim()||s?.id||'обложка'};

export function initReview(){
 let notes=load();
 document.body.classList.add('review');
 const style=document.createElement('style');
 style.textContent=`
 .review main :is(${TARGETS.replaceAll('main ','')}):hover{outline:2px dashed #b3141c;outline-offset:4px;cursor:copy}
 .review .has-note{outline:2px solid #b3141c!important;outline-offset:4px;position:relative}
 .review-badge{position:absolute;right:-14px;top:-14px;z-index:30;background:#b3141c;color:#fff;font:600 12px/24px system-ui;min-width:24px;height:24px;border-radius:12px;text-align:center;pointer-events:none}
 .review-bar{position:fixed;left:12px;bottom:12px;z-index:9999;display:flex;gap:6px;flex-wrap:wrap;align-items:center;background:#2b2118;color:#f3ead6;padding:8px 10px;border-radius:8px;font:14px/1.3 system-ui;box-shadow:0 4px 18px #0006;max-width:calc(100vw - 24px)}
 .review-bar button{font:inherit;background:#f3ead6;color:#2b2118;border:0;border-radius:5px;padding:6px 10px;cursor:pointer}
 .review-dlg{border:0;border-radius:10px;padding:16px;width:min(560px,92vw);font:15px/1.4 system-ui}
 .review-dlg blockquote{margin:0 0 10px;padding:8px 10px;background:#f3ead6;border-left:3px solid #b3141c;font-size:13px;max-height:120px;overflow:auto}
 .review-dlg textarea{width:100%;min-height:120px;font:inherit;box-sizing:border-box}
 .review-dlg menu{display:flex;gap:8px;justify-content:flex-end;padding:0;margin:10px 0 0}
 .review-dlg button{font:inherit;padding:6px 12px}`;
 document.head.append(style);

 const bar=document.createElement('div');bar.className='review-bar';bar.setAttribute('role','region');bar.setAttribute('aria-label','Режим комментариев');
 bar.innerHTML=`<span>Комментарии: <b data-count>0</b>. Нажмите на любой элемент.</span><button type="button" data-copy>Скопировать все</button><button type="button" data-download>Скачать</button><button type="button" data-clear>Очистить</button>`;
 document.body.append(bar);

 const dlg=document.createElement('dialog');dlg.className='review-dlg';
 dlg.innerHTML=`<form method="dialog"><p><b data-where></b></p><blockquote data-quote></blockquote><textarea data-text placeholder="Что поправить?"></textarea><menu><button value="delete" data-delete>Удалить</button><button value="cancel">Отмена</button><button value="ok">Сохранить</button></menu></form>`;
 document.body.append(dlg);
 let current:Element|null=null;

 const paint=()=>{
  document.querySelectorAll('.has-note').forEach(e=>e.classList.remove('has-note'));document.querySelectorAll('.review-badge').forEach(e=>e.remove());
  notes.forEach((n,i)=>{const el=find(n.key);if(!el)return;el.classList.add('has-note');const b=document.createElement('span');b.className='review-badge';b.textContent=String(i+1);(el.tagName==='IMG'?el.parentElement!:el).append(b)});
  bar.querySelector('[data-count]')!.textContent=String(notes.length);
 };
 const find=(key:string)=>{let e:Element|null=document.querySelector('main');for(const step of key.split('/')){const i=Number(step.split(':')[1]);e=e?.children[i]??null}return e};
 const report=()=>notes.map((n,i)=>`${i+1}. [${n.chapter} → ${n.kind}] «${n.quote}»\n   ${n.text}`).join('\n\n');

 document.addEventListener('click',e=>{
  if(dlg.open||bar.contains(e.target as Node))return;
  const el=(e.target as Element).closest(TARGETS);if(!el||!el.closest('main'))return;
  // Let the reader still use controls inside sheets, players and the composer.
  if((e.target as Element).closest('button,a,input,select,textarea,label,iframe'))return;
  e.preventDefault();e.stopPropagation();
  current=el;const key=keyOf(el);const existing=notes.find(n=>n.key===key);
  dlg.querySelector('[data-where]')!.textContent=`${chapterOf(el)} → ${kindOf(el)}`;
  dlg.querySelector('[data-quote]')!.textContent=quoteOf(el);
  (dlg.querySelector('[data-text]') as HTMLTextAreaElement).value=existing?.text??'';
  (dlg.querySelector('[data-delete]') as HTMLElement).hidden=!existing;
  dlg.showModal();(dlg.querySelector('[data-text]') as HTMLTextAreaElement).focus();
 },true);

 // Save on submit, not on 'close': the close event is queued and could see the next element.
 dlg.querySelector('form')!.addEventListener('submit',e=>{
  const value=((e as SubmitEvent).submitter as HTMLButtonElement|null)?.value??'cancel';dlg.returnValue=value;
  if(!current)return;const key=keyOf(current);const text=(dlg.querySelector('[data-text]') as HTMLTextAreaElement).value.trim();
  if(dlg.returnValue==='ok'&&text){const n={key,chapter:chapterOf(current),kind:kindOf(current),quote:quoteOf(current),text,at:new Date().toISOString()};const i=notes.findIndex(x=>x.key===key);if(i>=0)notes[i]=n;else notes.push(n)}
  if(dlg.returnValue==='delete')notes=notes.filter(n=>n.key!==key);
  notes.sort((a,b)=>{const ea=find(a.key),eb=find(b.key);return ea&&eb?(ea.compareDocumentPosition(eb)&Node.DOCUMENT_POSITION_FOLLOWING?-1:1):0});
  save(notes);paint();current=null;
 });
 dlg.addEventListener('close',()=>{current=null});

 bar.querySelector('[data-copy]')!.addEventListener('click',async()=>{const t=`Комментарии к ${location.href.split('?')[0]}\n\n${report()}`;try{await navigator.clipboard.writeText(t);(bar.querySelector('[data-copy]') as HTMLElement).textContent='Скопировано'}catch{prompt('Скопируйте текст',t)}setTimeout(()=>{(bar.querySelector('[data-copy]') as HTMLElement).textContent='Скопировать все'},2000)});
 bar.querySelector('[data-download]')!.addEventListener('click',()=>{const a=document.createElement('a');a.href=URL.createObjectURL(new Blob([`Комментарии к ${location.href.split('?')[0]}\n\n${report()}\n`],{type:'text/plain'}));a.download='dormer-comments.txt';a.click()});
 bar.querySelector('[data-clear]')!.addEventListener('click',()=>{if(notes.length&&confirm('Удалить все комментарии?')){notes=[];save(notes);paint()}});
 paint();
}
