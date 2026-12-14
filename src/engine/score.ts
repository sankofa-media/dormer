/**
 * Score sheets and the melody composer. Loaded only on pages that contain them; abcjs (engraving
 * only, our own audio) is fetched when the first sheet comes near the screen.
 */
import {perform, type ScoreNote} from './performance';
import {play, context, type Playback} from './sampler';
import {generate, toAbc, toMidi, encode, decode, normalize, keyName, type Params, type Instrument, type Form} from './tintinnabuli';

interface Pitch {pitch: number; startTie?: object; endTie?: boolean}
interface Elem {el_type: string; duration?: number; rest?: object; pitches?: Pitch[]; midiPitches?: {pitch: number}[]; decoration?: string[]; abselem?: {elemset?: SVGElement[]}}
interface Tune {lines: {staff?: {voices: Elem[][]}[]}[]; setUpAudio(o?: object): unknown}
interface Abcjs {renderAbc(target: HTMLElement, abc: string, params: object): Tune[]}

const ru = () => document.documentElement.lang === 'ru';
const T = (r: string, e: string) => ru() ? r : e;
let abcjs: Promise<Abcjs> | undefined;
const engraver = () => abcjs ??= import('abcjs').then(m => ((m as {default?: Abcjs}).default ?? m) as Abcjs);

/** Only one excerpt sounds at a time, and the bottom player pauses while it does (and vice versa). */
let current: {stop(): void} | undefined;
const claim = (owner: {stop(): void}) => {if (current && current !== owner) current.stop(); current = owner; window.dispatchEvent(new CustomEvent('dormer:audio', {detail: {source: 'sheet'}}))};
addEventListener('dormer:audio', e => {if ((e as CustomEvent).detail?.source === 'dock') current?.stop()});

const voiceIds = (abc: string) => [...abc.matchAll(/^V:\s*([A-Za-z0-9]+)/gm)].map(m => m[1]);
const family = (id: string) => id.startsWith('M') ? 'm' : 't';

/** Engrave, colour the voices and read the notes back (with their SVG elements) for playback. */
async function engrave(target: HTMLElement, abc: string): Promise<{notes: ScoreNote[]; elements: SVGElement[]; bpm?: number}> {
 const lib = await engraver();
 // Lay the music out for the width it gets, a little larger than 1:1, and wrap on narrow screens.
 const width = Math.max(260, target.clientWidth || 600);
 const staffwidth = Math.round(width / (width < 600 ? 1.05 : 1.2));
 const [tune] = lib.renderAbc(target, abc, {add_classes: true, responsive: 'resize', foregroundColor: 'currentColor', paddingleft: 0, paddingright: 0, paddingtop: 8, paddingbottom: 8, staffwidth, wrap: {minSpacing: 1.6, maxSpacing: 2.8, preferredMeasuresPerLine: width < 600 ? 2 : 4}});
 tune.setUpAudio({});
 const ids = voiceIds(abc);
 // Notes, rests and their marks take the voice's ink; staff lines, bar lines and clefs stay neutral.
 ids.forEach((id, i) => target.querySelectorAll(`.abcjs-v${i}:not(.abcjs-staff):not(.abcjs-bar):not(.abcjs-staff-extra):not(.abcjs-top-line)`).forEach(el => el.classList.add(`ink-${family(id) === 'm' ? 'M' : id}`)));
 const notes: ScoreNote[] = [], elements: SVGElement[] = [];
 const time = new Map<number, number>(), bars = new Map<number, number>();
 const open = new Map<string, ScoreNote>();
 for (const line of tune.lines) {
  let index = 0;
  for (const staff of line.staff ?? []) for (const voice of staff.voices) {
   const v = index++;
   const id = ids[v] ?? `V${v}`;
   if (id === 'P') continue; // percussion staff: engraved, not played
   for (const el of voice) {
    if (el.el_type === 'bar') {bars.set(v, (bars.get(v) ?? 0) + 1); continue}
    if (el.el_type !== 'note' || !el.duration) continue;
    const at = time.get(v) ?? 0, beats = el.duration * 4;
    time.set(v, at + beats);
    if (el.rest || !el.pitches) continue;
    const element = el.abselem?.elemset?.[0];
    const k = element ? elements.push(element) - 1 : undefined;
    el.pitches.forEach((p, i) => {
     const midi = el.midiPitches?.[i]?.pitch;
     if (midi === undefined) return;
     const key = `${v}:${midi}`;
     const tied = open.get(key);
     if (tied && p.endTie) {tied.beats = at + beats - tied.start; if (!p.startTie) open.delete(key); return}
     const note: ScoreNote = {voice: id, midi, start: at, beats, phrase: bars.get(v) ?? 0, fermata: !!el.decoration?.includes('fermata'), element: k};
     notes.push(note);
     if (p.startTie) open.set(key, note);
    });
   }
  }
 }
 const q = abc.match(/^Q:\s*1\/4=(\d+)/m);
 return {notes, elements, bpm: q ? Number(q[1]) : undefined};
}

/** Play/stop with a voice mix, note highlighting and a resonance ring when the sound has died away. */
function player(sheet: HTMLElement, button: HTMLButtonElement, get: () => Promise<{notes: ScoreNote[]; elements: SVGElement[]; bpm: number; instrument: Instrument; pedal: 'hold' | 'phrase'; tail: number}>) {
 let playback: Playback | undefined, frame = 0, mix = {m: true, t: true}, busy = false;
 const label = button.querySelector<HTMLElement>('.sheet-play-label')!;
 const setLabel = (state: 'idle' | 'loading' | 'playing') => {
  button.setAttribute('aria-pressed', String(state !== 'idle'));button.dataset.state = state;
  label.textContent = state === 'idle' ? T('Слушать', 'Listen') : state === 'loading' ? T('Загружаю звук…', 'Loading the sound…') : T('Остановить', 'Stop');
 };
 const clear = () => {cancelAnimationFrame(frame);sheet.querySelectorAll('.is-sounding').forEach(e => e.classList.remove('is-sounding'))};
 const owner = {stop: () => {playback?.stop();playback = undefined;clear();setLabel('idle')}};
 const start = async () => {
  if (busy) return;busy = true;
  try {
   setLabel('loading');claim(owner);
   const s = await get();
   const {sounds} = perform(s.notes, s.bpm, s.instrument, s.pedal);
   const p = await play(s.instrument, sounds, s.tail);
   if (current !== owner) {p.stop(.3);return}
   playback = p;p.setMix(mix, true);setLabel('playing');
   const ctx = context();
   const marks = sounds.filter(x => x.element !== undefined).map(x => ({el: s.elements[x.element!], from: x.time, voice: x.voice}));
   const ends = new Map<SVGElement, number>();
   for (const [i, m] of marks.entries()) {const next = marks.slice(i + 1).find(n => n.voice === m.voice); ends.set(m.el, next ? next.from : m.from + 2)}
   const tick = () => {
    const t = ctx.currentTime - p.startedAt;
    for (const m of marks) m.el.classList.toggle('is-sounding', t >= m.from && t < ends.get(m.el)!);
    frame = requestAnimationFrame(tick);
   };
   tick();
   void p.done.then(() => {if (playback !== p) return;playback = undefined;clear();setLabel('idle');sheet.classList.remove('ringing');void sheet.offsetWidth;sheet.classList.add('ringing')});
  } catch {
   setLabel('idle');label.textContent = T('Звук не загрузился, попробуйте ещё раз', 'The sound did not load; please try again');
  } finally {busy = false}
 };
 button.addEventListener('click', () => {if (button.dataset.state === 'idle' || !button.dataset.state) void start(); else owner.stop()});
 setLabel('idle');
 return {setMix(next: {m: boolean; t: boolean}) {mix = next;playback?.setMix(next)}, stop: owner.stop};
}

function voicesToggle(sheet: HTMLElement, onChange: (mix: {m: boolean; t: boolean}) => void) {
 const buttons = [...sheet.querySelectorAll<HTMLButtonElement>('[data-voices]')];
 const apply = (b: HTMLButtonElement) => {
  for (const x of buttons) x.setAttribute('aria-pressed', String(x === b));
  const mode = b.dataset.voices!;const mix = {m: mode !== 't', t: mode !== 'm'};
  sheet.dataset.mix = mode;onChange(mix);
 };
 for (const b of buttons) b.addEventListener('click', () => apply(b));
}

function scoreSheet(sheet: HTMLElement) {
 const music = sheet.querySelector<HTMLElement>('.sheet-music')!;
 const abc = music.dataset.abc!;
 let engraved: ReturnType<typeof engrave> | undefined;
 const ready = () => engraved ??= engrave(music, abc).then(r => {sheet.classList.add('is-engraved');return r});
 new IntersectionObserver((entries, o) => {if (entries.some(e => e.isIntersecting)) {o.disconnect();void ready()}}, {rootMargin: '600px 0px'}).observe(sheet);
 const controls = sheet.querySelector<HTMLElement>('.sheet-controls')!;controls.hidden = false;
 const p = player(sheet, sheet.querySelector<HTMLButtonElement>('.sheet-play')!, async () => {
  const r = await ready();
  return {notes: r.notes, elements: r.elements, bpm: Number(sheet.dataset.tempo) || r.bpm || 60, instrument: (sheet.dataset.instrument ?? 'piano') as Instrument, pedal: (sheet.dataset.pedal ?? 'phrase') as 'hold' | 'phrase', tail: 3};
 });
 voicesToggle(sheet, mix => p.setMix(mix));
}

/* ---------- composer ---------- */

const SOLFEGE: Record<string, string> = {C: 'до', D: 'ре', E: 'ми', F: 'фа', G: 'соль', A: 'ля', B: 'си'};
/** "ля минор" / "A minor", spelled as the key signature spells the tonic. */
export function keyLabel(p: Params): string {
 const k = keyName(p.tonic, p.tonality);
 if (ru()) return `${SOLFEGE[k[0]]}${k[1] === '#' ? '-диез' : k[1] === 'b' ? '-бемоль' : ''} ${p.tonality === 'minor' ? 'минор' : 'мажор'}`;
 return `${k[0]}${k[1] === '#' ? '♯' : k[1] === 'b' ? '♭' : ''} ${p.tonality}`;
}

/** The line under the title: the dedication, never sung. */
const dedication = (name: string) => T(`посвящается ${name}`, `for ${name}`);
const slug = (s: string) => s.normalize('NFKD').replace(/[\u0300-\u036f]/g, '').replace(/[^\p{L}\p{N}]+/gu, '-').replace(/^-|-$/g, '').toLowerCase().slice(0, 48) || 'melody';
function download(blob: Blob, name: string) {
 const a = document.createElement('a');a.href = URL.createObjectURL(blob);a.download = name;document.body.append(a);a.click();
 setTimeout(() => {URL.revokeObjectURL(a.href);a.remove()}, 1000);
}

/** The sheet as a PNG: paper, title, dedication and the engraved music with the voices in their inks. */
async function sheetPng(sheet: HTMLElement, title: string, dedication: string): Promise<Blob> {
 const svg = sheet.querySelector<SVGSVGElement>('.sheet-music svg')!;
 const clone = svg.cloneNode(true) as SVGSVGElement;
 const box = svg.getBoundingClientRect();
 const ink = getComputedStyle(sheet).getPropertyValue('--ink-brown').trim() || '#3a2618';
 const red = getComputedStyle(sheet).getPropertyValue('--ink-red').trim() || '#a5452f';
 clone.setAttribute('width', String(box.width));clone.setAttribute('height', String(box.height));
 clone.setAttribute('style', `color:${ink}`);
 clone.querySelectorAll('.ink-T').forEach(el => {el.setAttribute('fill', red);el.setAttribute('stroke', red);el.querySelectorAll('*').forEach(c => {if (c.getAttribute('fill') !== 'none') c.setAttribute('fill', red);if (c.getAttribute('stroke') && c.getAttribute('stroke') !== 'none') c.setAttribute('stroke', red)})});
 clone.querySelectorAll('text').forEach(t => t.setAttribute('font-family', 'Georgia, serif'));
 const scale = 2, pad = 64, head = 150;
 const canvas = document.createElement('canvas');
 canvas.width = Math.round((box.width + pad * 2) * scale);canvas.height = Math.round((box.height + head + pad * 2) * scale);
 const c = canvas.getContext('2d')!;c.scale(scale, scale);
 const w = canvas.width / scale, h = canvas.height / scale;
 c.fillStyle = '#efe4c8';c.fillRect(0, 0, w, h);
 // Foxing at the edges and a soft vignette, as on the page.
 const g = c.createRadialGradient(w / 2, h / 2, Math.min(w, h) * .3, w / 2, h / 2, Math.max(w, h) * .75);
 g.addColorStop(0, 'rgba(0,0,0,0)');g.addColorStop(1, 'rgba(120,80,30,.28)');c.fillStyle = g;c.fillRect(0, 0, w, h);
 let seed = 7;const r = () => {seed = (seed * 16807) % 2147483647;return seed / 2147483647};
 for (let i = 0; i < 2600; i++) {c.fillStyle = `rgba(90,60,20,${r() * .05})`;c.fillRect(r() * w, r() * h, 1 + r() * 1.5, 1 + r() * 1.5)}
 await document.fonts.load('500 40px "EB Garamond"').catch(() => undefined);
 await document.fonts.load('italic 22px "EB Garamond"').catch(() => undefined);
 c.fillStyle = ink;c.textAlign = 'center';
 c.font = '500 40px "EB Garamond", Georgia, serif';c.fillText(title, w / 2, pad + 40, w - pad * 2);
 c.font = 'italic 22px "EB Garamond", Georgia, serif';c.fillText(dedication, w / 2, pad + 80, w - pad * 2);
 const url = URL.createObjectURL(new Blob([new XMLSerializer().serializeToString(clone)], {type: 'image/svg+xml'}));
 try {
  const img = new Image();img.src = url;await img.decode();
  c.drawImage(img, pad, pad + head - 30, box.width, box.height);
 } finally {URL.revokeObjectURL(url)}
 return new Promise((resolve, reject) => canvas.toBlob(b => b ? resolve(b) : reject(Error('PNG export failed')), 'image/png'));
}

function composer(root: HTMLElement) {
 const form = root.querySelector<HTMLFormElement>('.composer-form')!;
 const out = root.querySelector<HTMLElement>('.composer-sheet')!;
 const music = out.querySelector<HTMLElement>('.sheet-music')!;
 const status = root.querySelector<HTMLElement>('.composer-status')!;
 const field = (n: string) => form.elements.namedItem(n) as HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement;
 const intro = root.querySelector<HTMLElement>('.composer-intro')!;
 const formOf = (): Form => (form.querySelector<HTMLInputElement>('input[name=form]:checked')?.value ?? 'free') as Form;
 /** Without words: a length to choose; from words: the text. */
 const showForm = () => {const words = formOf() === 'words';form.dataset.form = formOf();root.querySelector<HTMLElement>('.composer-length')!.hidden = words;root.querySelector<HTMLElement>('.composer-text')!.hidden = !words};
 form.querySelectorAll('input[name=form]').forEach(r => r.addEventListener('change', showForm));
 showForm();
 let piece: ReturnType<typeof generate> | undefined, engraved: Awaited<ReturnType<typeof engrave>> | undefined;
 const read = (): Params => normalize({name: field('name').value, title: field('title').value, form: formOf(), length: Number(field('length').value) as Params['length'], text: field('text').value, tonic: Number(field('tonic').value), tonality: field('tonality').value as Params['tonality'], mode: field('mode').value as Params['mode'], position: Number(field('position').value) as 1 | 2, side: field('side').value as Params['side'], instrument: field('instrument').value as Instrument, breath: Number(field('breath').value) as Params['breath'], silence: Number(field('silence').value) as Params['silence']});
 const fill = (p: Params) => {
  field('name').value = p.name;field('title').value = p.title;field('length').value = String(p.length);field('text').value = p.text;
  form.querySelectorAll<HTMLInputElement>('input[name=form]').forEach(r => {r.checked = r.value === p.form});showForm();field('tonic').value = String(p.tonic);field('tonality').value = p.tonality;field('mode').value = p.mode;
  field('position').value = String(p.position);field('side').value = p.side;field('instrument').value = p.instrument;field('breath').value = String(p.breath);field('silence').value = String(p.silence);
 };
 const compose = async (p: Params, focus: boolean, shared = false) => {
  p1.stop();
  intro.hidden = !shared;
  piece = generate(p);
  out.hidden = false;out.dataset.instrument = p.instrument;
  out.querySelector('.composer-title')!.textContent = p.title;
  out.querySelector('.composer-dedication')!.textContent = dedication(p.name);
  out.querySelector('.composer-key')!.textContent = keyLabel(p);
  engraved = await engrave(music, toAbc(piece));
  out.classList.add('is-engraved');
  history.replaceState(null, '', `#${encode(p)}`);
  root.closest('.chapter')?.classList.add('has-melody');
  if (focus) out.querySelector<HTMLElement>('.composer-title')!.focus();
 };
 const p1 = player(out, out.querySelector<HTMLButtonElement>('.sheet-play')!, async () => {
  if (!piece || !engraved) throw Error('Nothing composed yet');
  return {notes: engraved.notes, elements: engraved.elements, bpm: piece.bpm, instrument: piece.params.instrument, pedal: 'phrase', tail: piece.silenceSeconds};
 });
 voicesToggle(out, mix => p1.setMix(mix));
 form.addEventListener('submit', e => {
  e.preventDefault();
  const p = read();
  const missing = !p.name ? field('name') : !p.title ? field('title') : p.form === 'words' && !p.text ? field('text') : undefined;
  if (missing) {status.textContent = missing === field('name') ? T('Напишите, кому посвящена мелодия.', 'Write who the melody is dedicated to.') : missing === field('title') ? T('Дайте мелодии название.', 'Give the melody a title.') : T('Напишите слова, из которых сложится мелодия.', 'Write the words the melody is to be composed from.');missing.focus();return}
  status.textContent = '';
  void compose(p, true);
 });
 out.querySelector('[data-action=link]')!.addEventListener('click', async () => {
  if (!piece) return;
  const url = `${location.origin}${location.pathname}#${encode(piece.params)}`;
  try {await navigator.clipboard.writeText(url);status.textContent = T('Ссылка скопирована. Кто её откроет, услышит ту же мелодию.', 'Link copied. Whoever opens it will hear the same melody.')}
  catch {status.textContent = url}
 });
 out.querySelector('[data-action=png]')!.addEventListener('click', async () => {
  if (!piece) return;
  const p = piece.params;
  download(await sheetPng(out, p.title, dedication(p.name)), `${slug(p.title)}.png`);
 });
 out.querySelector('[data-action=midi]')!.addEventListener('click', () => {
  if (!piece) return;
  download(new Blob([toMidi(piece) as BlobPart], {type: 'audio/midi'}), `${slug(piece.params.title)}.mid`);
 });
 const fromHash = () => {const p = decode(location.hash);if (p) {fill(p);void compose(p, false, true).then(() => intro.scrollIntoView({block: 'start'}))}};
 addEventListener('hashchange', fromHash);
 if (location.hash) {
  // Opening a shared link: bring the reader to the sheet that was shared.
  const p = decode(location.hash);
  // An intro says what this is, then the heading and the sheet.
  if (p) {fill(p);void compose(p, false, true).then(() => intro.scrollIntoView({block: 'start'}))}
 }
}

export function init() {
 document.querySelectorAll<HTMLElement>('[data-score]').forEach(scoreSheet);
 document.querySelectorAll<HTMLElement>('[data-composer]').forEach(composer);
}
