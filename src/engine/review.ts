/**
 * Review mode (?review=<key>): select any fragment of the page and comment on it, the way
 * damn.academy does. Players, score sheets and the composer get their own comment button.
 * Notes go to the review store at /api/review, so the author reads them without copy-paste;
 * a local copy keeps them when the network is down and is sent on the next visit.
 */
interface Note {id:string;page:string;chapter:string;kind:string;anchor:string;quote:string;prefix:string;suffix:string;text:string;deleted?:boolean;at?:string;local?:boolean}
const PAGE=location.pathname;
const CACHE=`dormer.review.${PAGE}`;
const BLOCKS='main figure,main .sheet,main .playlist,main .composer,main .rest-divider,main .video,main .song';
const params=new URLSearchParams(location.search);
const read=(k:string)=>{try{return localStorage.getItem(k)}catch{return null}};
const write=(k:string,v:string)=>{try{localStorage.setItem(k,v)}catch{/* private mode */}};
const key=(()=>{const k=params.get('review');if(k&&k.length>=16){write('dormer.review.key',k);return k}return read('dormer.review.key')??''})();
const uid=()=>crypto.randomUUID?.()??`${Date.now().toString(36)}-${Math.random().toString(36).slice(2,10)}`;
const norm=(s:string)=>s.replace(/\s+/g,' ').trim();

/** Path of an element inside <main>, stable across reloads of the same build. */
function pathOf(el:Element):string{const p:string[]=[];let e:Element|null=el;while(e&&e.tagName!=='MAIN'){const par:Element|null=e.parentElement;p.unshift(`${e.tagName.toLowerCase()}:${par?[...par.children].indexOf(e):0}`);e=par}return p.join('/')}
function byPath(path:string):Element|null{let e:Element|null=document.querySelector('main');for(const s of path.split('/')){if(!s)continue;e=e?.children[Number(s.split(':')[1])]??null}return e}
const chapterOf=(n:Node)=>{const el=n instanceof Element?n:n.parentElement;const s=el?.closest('section[id]');return s?.querySelector('h2')?.textContent?.trim()||s?.id||'обложка'};
const kindOf=(el:Element)=>el.matches('.sheet')?'нотный лист':el.matches('.playlist')?'плейлист':el.matches('.composer')?'конструктор':el.matches('.video,figure')?'видео или фигура':el.matches('.rest-divider')?'пауза между главами':el.matches('.song')?'запись':'блок';

/** Whitespace-collapsed text of a root with a map back to (node, offset). */
function textMap(root:Element){const nodes:Text[]=[];const w=document.createTreeWalker(root,NodeFilter.SHOW_TEXT,{acceptNode:n=>(n.parentElement?.closest('.rv-ui,script,style')?NodeFilter.FILTER_REJECT:NodeFilter.FILTER_ACCEPT)});while(w.nextNode())nodes.push(w.currentNode as Text);
 let s='';const map:[Text,number][]=[];let space=true;
 for(const n of nodes){const t=n.data;for(let i=0;i<t.length;i++){const ch=t[i];if(/\s/.test(ch)){if(!space){s+=' ';map.push([n,i]);space=true}}else{s+=ch;map.push([n,i]);space=false}}}
 return {s,map}}
function rangeFor(n:Note):Range|null{
 const root=(n.anchor&&byPath(n.anchor))||document.querySelector('main');if(!root)return null;
 const {s,map}=textMap(root);const q=norm(n.quote);if(!q)return null;
 let at=-1;const withCtx=norm(n.prefix)+(n.prefix?' ':'')+q;const p=s.indexOf(withCtx);
 if(p>=0)at=p+withCtx.length-q.length;else{const p2=s.indexOf(norm(n.prefix)+q);at=p2>=0?p2+norm(n.prefix).length:s.indexOf(q)}
 if(at<0)return null;const a=map[at],b=map[at+q.length-1];if(!a||!b)return null;
 const r=document.createRange();r.setStart(a[0],a[1]);r.setEnd(b[0],b[1]+1);return r}

export function initReview(){
 if(!key){alert('Для комментариев нужна ссылка с ключом.');return}
 let notes:Note[]=[];
 const style=document.createElement('style');
 style.textContent=`
 ::highlight(rv){background:#f2c94c88;}
 .rv-ui{font:14px/1.35 system-ui,-apple-system,sans-serif;color:#2b2118}
 .rv-pin{position:absolute;z-index:40;background:#b3141c;color:#fff;font:600 11px/20px system-ui;min-width:20px;height:20px;border-radius:10px;text-align:center;cursor:pointer;border:0;padding:0 4px;transform:translate(2px,-14px)}
 .rv-fab{position:absolute;z-index:50;background:#2b2118;color:#f3ead6;border:0;border-radius:6px;padding:7px 12px;cursor:pointer;box-shadow:0 3px 12px #0005}
 .rv-block-btn{position:absolute;z-index:45;background:#2b2118e6;color:#f3ead6;border:0;border-radius:6px;padding:5px 9px;cursor:pointer;font:13px system-ui}
 .rv-bar{position:fixed;right:12px;bottom:12px;z-index:9999;width:min(340px,calc(100vw - 24px));max-height:60vh;display:flex;flex-direction:column;background:#fffaf0;border:1px solid #2b211833;border-radius:10px;box-shadow:0 6px 24px #0004}
 .rv-bar .rv-head{margin:0;min-height:0;font:600 13px system-ui;display:flex;justify-content:space-between;align-items:center;gap:8px;padding:8px 10px;background:#2b2118;color:#f3ead6;border-radius:10px 10px 0 0}
 .rv-bar .rv-head button{background:none;border:0;color:inherit;cursor:pointer;font:inherit}
 .rv-bar ol{margin:0;padding:6px 10px 6px 30px;overflow:auto}
 .rv-bar li{padding:5px 0;border-bottom:1px solid #2b21181a;cursor:pointer}
 .rv-bar li q{display:block;color:#6b5a56;font-size:12px}
 .rv-bar .rv-foot{display:flex;gap:6px;padding:8px 10px;flex-wrap:wrap}
 .rv-bar .rv-foot button{font:inherit;background:#efe4c8;border:0;border-radius:5px;padding:5px 9px;cursor:pointer}
 .rv-bar.collapsed ol,.rv-bar.collapsed .rv-foot{display:none}
 .rv-dlg{border:0;border-radius:10px;padding:16px;width:min(560px,92vw)}
 .rv-dlg blockquote{margin:0 0 10px;padding:8px 10px;background:#f6efe0;border-left:3px solid #b3141c;font-size:13px;max-height:140px;overflow:auto}
 .rv-dlg textarea{width:100%;min-height:120px;font:15px/1.4 system-ui;box-sizing:border-box}
 .rv-dlg menu{display:flex;gap:8px;justify-content:flex-end;padding:0;margin:10px 0 0}
 .rv-dlg button{font:inherit;padding:6px 12px}`;
 document.head.append(style);
 const layer=document.createElement('div');layer.className='rv-ui';layer.style.cssText='position:absolute;left:0;top:0;width:0;height:0';document.body.append(layer);

 const bar=document.createElement('aside');bar.className='rv-bar rv-ui';
 bar.innerHTML=`<div class="rv-head"><b>Комментарии: <span data-n>0</span></b><span data-sync></span><button type="button" data-toggle aria-label="Свернуть">▾</button></div><ol></ol><div class="rv-foot"><button type="button" data-copy>Скопировать все</button></div>`;
 document.body.append(bar);
 bar.querySelector('[data-toggle]')!.addEventListener('click',()=>bar.classList.toggle('collapsed'));
 const sync=(t:string)=>{bar.querySelector('[data-sync]')!.textContent=t};

 const dlg=document.createElement('dialog');dlg.className='rv-dlg rv-ui';
 dlg.innerHTML=`<form method="dialog"><p><b data-where></b></p><blockquote data-quote></blockquote><textarea data-text placeholder="Что поправить?"></textarea><menu><button value="delete" data-delete>Удалить</button><button value="cancel" formnovalidate>Отмена</button><button value="ok">Сохранить</button></menu></form>`;
 document.body.append(dlg);
 const ta=dlg.querySelector('textarea')!;
 let editing:Note|null=null;

 const saveLocal=()=>write(CACHE,JSON.stringify(notes.filter(n=>n.local)));
 async function push(n:Note){try{const r=await fetch('/api/review',{method:'POST',headers:{'content-type':'application/json','x-review-key':key},body:JSON.stringify(n)});if(!r.ok)throw Error(String(r.status));const saved=await r.json();Object.assign(n,saved);n.local=false;sync('сохранено')}catch{n.local=true;sync('нет связи, сохранено в браузере')}saveLocal()}
 async function load(){
  let server:Note[]=[];try{const r=await fetch(`/api/review?page=${encodeURIComponent(PAGE)}`,{headers:{'x-review-key':key}});if(r.status===403){sync('неверный ключ');}else if(r.ok)server=await r.json()}catch{sync('нет связи')}
  let pending:Note[]=[];try{pending=JSON.parse(read(CACHE)??'[]')}catch{/* ignore */}
  // Notes from the first version (block comments kept only in this browser) are migrated to the store.
  pending=pending.map((o:Note&{key?:string})=>o.id?o:{id:uid(),page:PAGE,chapter:o.chapter,kind:o.kind,anchor:o.key??'',quote:o.quote,prefix:'',suffix:'',text:o.text,local:true});
  notes=server;for(const p of pending)if(!notes.some(n=>n.id===p.id)){notes.push(p);void push(p)}
  paint();
 }
 const order=()=>notes.map(n=>({n,r:n.kind==='фрагмент'?rangeFor(n):null,el:n.kind!=='фрагмент'?byPath(n.anchor):null})).sort((a,b)=>{const pa=a.r?.startContainer??a.el,pb=b.r?.startContainer??b.el;if(!pa||!pb)return 0;return pa.compareDocumentPosition(pb)&Node.DOCUMENT_POSITION_FOLLOWING?-1:1});
 function paint(){
  layer.replaceChildren();const hl:Range[]=[];const list=bar.querySelector('ol')!;list.replaceChildren();
  order().forEach(({n,r,el},i)=>{
   let rect:DOMRect|undefined;
   if(r){hl.push(r);const rs=r.getClientRects();rect=rs[rs.length-1]}else if(el){rect=el.getBoundingClientRect()}
   if(rect){const pin=document.createElement('button');pin.type='button';pin.className='rv-pin';pin.textContent=String(i+1);pin.title=n.text;
    pin.style.left=`${rect.right+scrollX}px`;pin.style.top=`${rect.top+scrollY}px`;pin.onclick=()=>open(n);layer.append(pin)}
   const li=document.createElement('li');li.innerHTML=`<span></span><q></q>`;li.querySelector('span')!.textContent=n.text;li.querySelector('q')!.textContent=`${n.chapter}: ${n.quote.slice(0,90)}`;
   li.onclick=()=>{(r?.startContainer.parentElement??el)?.scrollIntoView({block:'center',behavior:'smooth'});setTimeout(()=>open(n),400)};list.append(li)});
  const H=(globalThis as {Highlight?:new(...r:Range[])=>unknown}).Highlight;const reg=(CSS as unknown as {highlights?:Map<string,unknown>}).highlights;
  if(H&&reg){reg.set('rv',new H(...hl))}
  bar.querySelector('[data-n]')!.textContent=String(notes.length);
 }
 function open(n:Note){editing=n;dlg.querySelector('[data-where]')!.textContent=`${n.chapter} → ${n.kind}`;dlg.querySelector('[data-quote]')!.textContent=n.quote;ta.value=n.text;(dlg.querySelector('[data-delete]') as HTMLElement).hidden=!notes.includes(n);dlg.showModal();ta.focus()}
 dlg.querySelector('form')!.addEventListener('submit',e=>{
  const v=((e as SubmitEvent).submitter as HTMLButtonElement|null)?.value??'cancel';const n=editing;if(!n)return;
  if(v==='ok'&&ta.value.trim()){n.text=ta.value.trim();if(!notes.includes(n))notes.push(n);void push(n)}
  if(v==='delete'){notes=notes.filter(x=>x!==n);void push({...n,deleted:true})}
  editing=null;getSelection()?.removeAllRanges();fab.hidden=true;paint()});

 // A floating button over the selection, as on damn.academy.
 const fab=document.createElement('button');fab.type='button';fab.className='rv-fab rv-ui';fab.textContent='Комментировать';fab.hidden=true;document.body.append(fab);
 let pending:Note|null=null;
 const fromSelection=():Note|null=>{const sel=getSelection();if(!sel||sel.isCollapsed||!sel.rangeCount)return null;const r=sel.getRangeAt(0);const main=document.querySelector('main');if(!main?.contains(r.commonAncestorContainer))return null;
  const quote=norm(sel.toString());if(quote.length<1)return null;
  let anchor=r.commonAncestorContainer instanceof Element?r.commonAncestorContainer:r.commonAncestorContainer.parentElement!;anchor=anchor.closest('p,li,h1,h2,h3,h4,blockquote,figcaption,.text-block,section')??anchor;
  const {s}=textMap(anchor);const pre=document.createRange();pre.selectNodeContents(anchor);pre.setEnd(r.startContainer,r.startOffset);const before=norm(pre.toString());
  const idx=s.indexOf(before+(before?' ':'')+quote)>=0||s.indexOf(before+quote)>=0?before.length:s.indexOf(quote);
  return {id:uid(),page:PAGE,chapter:chapterOf(r.startContainer),kind:'фрагмент',anchor:pathOf(anchor),quote,prefix:before.slice(-60),suffix:s.slice(idx+quote.length,idx+quote.length+60),text:''}};
 const place=()=>{pending=fromSelection();if(!pending){fab.hidden=true;return}const r=getSelection()!.getRangeAt(0).getBoundingClientRect();fab.hidden=false;
  fab.style.left=`${Math.min(scrollX+r.left,scrollX+innerWidth-150)}px`;fab.style.top=`${scrollY+r.bottom+8}px`};
 let t:number|undefined;document.addEventListener('selectionchange',()=>{clearTimeout(t);t=window.setTimeout(place,250)});
 fab.addEventListener('pointerdown',e=>e.preventDefault());
 fab.addEventListener('click',()=>{if(pending)open(pending)});

 // Blocks without much text (players, sheets, the composer) get a corner button on hover or tap.
 const blockBtn=document.createElement('button');blockBtn.type='button';blockBtn.className='rv-block-btn rv-ui';blockBtn.textContent='Комментировать блок';blockBtn.hidden=true;document.body.append(blockBtn);
 let blockEl:Element|null=null;
 document.addEventListener('pointerover',e=>{const el=(e.target as Element).closest?.(BLOCKS);if(!el||el===blockEl)return;blockEl=el;const r=el.getBoundingClientRect();blockBtn.hidden=false;blockBtn.style.left=`${scrollX+r.right-170}px`;blockBtn.style.top=`${scrollY+r.top+6}px`});
 blockBtn.addEventListener('click',()=>{if(!blockEl)return;const q=norm(blockEl.textContent??'').slice(0,200)||'(без текста)';open({id:uid(),page:PAGE,chapter:chapterOf(blockEl),kind:kindOf(blockEl),anchor:pathOf(blockEl),quote:q,prefix:'',suffix:'',text:''})});

 bar.querySelector('[data-copy]')!.addEventListener('click',async()=>{const txt=`Комментарии к ${location.origin}${PAGE}\n\n`+order().map(({n},i)=>`${i+1}. [${n.chapter} → ${n.kind}] «${n.quote}»\n   ${n.text}`).join('\n\n');try{await navigator.clipboard.writeText(txt);sync('скопировано')}catch{prompt('Скопируйте текст',txt)}});
 let rt:number|undefined;addEventListener('resize',()=>{clearTimeout(rt);rt=window.setTimeout(paint,200)});
 // Fonts and lazy blocks shift the layout after load; repaint pins once things settle.
 void document.fonts?.ready.then(()=>setTimeout(paint,300));setTimeout(paint,2500);
 void load();
}
