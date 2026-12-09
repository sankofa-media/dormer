/**
 * Tintinnabuli melody generator: pure and deterministic, no DOM, no Math.random.
 *
 * The reader's words write the music, as text does in Pärt's Passio and Missa syllabica:
 * every word is a phrase, its syllable count is its note count, the stressed syllable is
 * longer, a word ends with a rest and punctuation adds a fermata and a longer rest.
 *
 * Rules (Hillier 1997 via Cornelissen and Belibou, see research/03 section 4):
 * - M-voice: diatonic steps from a central pitch (nucleus) in one of four modes: up from it,
 *   down to it (from above), down from it, up to it (from below). "Alternate" pairs them as in
 *   De profundis: mode 1 answered by mode 3, mode 2 by mode 4.
 * - T-voice: notes of the tonic triad only. Position p superior = the p-th triad pitch strictly
 *   above the M note, inferior = strictly below; alternating flips the side on every note.
 *   Octave transposition does not change the position, so the T-voice may be moved by octaves
 *   into the instrument's register (on the piano it sits an octave below the M-voice).
 */

export type Tonality = 'minor' | 'major';
export type MelodyMode = 'up-from' | 'down-to' | 'down-from' | 'up-to' | 'alternate';
export type Side = 'superior' | 'inferior' | 'alternating';
export type Instrument = 'piano' | 'bells' | 'strings' | 'choir';

export interface Params {
 name: string;
 title: string;
 tonic: number; // pitch class 0-11, 0 = C
 tonality: Tonality;
 mode: MelodyMode;
 position: 1 | 2;
 side: Side;
 instrument: Instrument;
 breath: 0 | 1 | 2 | 3; // slow ... almost still
 silence: 0 | 1 | 2 | 3; // final silence, index into SILENCE
}

export interface Note {voice: 'M' | 'T'; midi: number; start: number; beats: number; phrase: number; fermata: boolean; syllable?: string}
export interface Word {text: string; syllables: string[]; stress: number; pause: 'word' | 'comma' | 'stop' | 'end'}
export interface Piece {params: Params; bpm: number; silenceSeconds: number; words: Word[]; m: Note[]; t: Note[]; rests: {start: number; beats: number; phrase: number}[]; totalBeats: number}

export const MODES: MelodyMode[] = ['up-from', 'down-to', 'down-from', 'up-to', 'alternate'];
export const SIDES: Side[] = ['superior', 'inferior', 'alternating'];
export const INSTRUMENTS: Instrument[] = ['piano', 'bells', 'strings', 'choir'];
export const TEMPO = [60, 52, 44, 36] as const;
export const REST = [1, 1.5, 2, 3] as const;
export const SILENCE = [3, 6, 10, 20] as const;
export const LIMITS = {name: 60, title: 80, words: 24, syllables: 12};

const SCALE: Record<Tonality, number[]> = {minor: [0, 2, 3, 5, 7, 8, 10], major: [0, 2, 4, 5, 7, 9, 11]};
const TRIAD: Record<Tonality, number[]> = {minor: [0, 3, 7], major: [0, 4, 7]};
/** Register per instrument: window for the nucleus, octave shift of the T-voice, range the T-voice is folded into. */
export const REGISTER: Record<Instrument, {nucleus: [number, number]; tShift: number; t: [number, number]; m: [number, number]}> = {
 piano: {nucleus: [67, 78], tShift: -12, t: [43, 79], m: [55, 96]},
 bells: {nucleus: [62, 73], tShift: 0, t: [58, 80], m: [58, 80]},
 strings: {nucleus: [64, 75], tShift: -12, t: [40, 76], m: [55, 91]},
 choir: {nucleus: [47, 58], tShift: -12, t: [36, 52], m: [43, 61]},
};

export const DEFAULTS: Params = {name: '', title: '', tonic: 9, tonality: 'minor', mode: 'alternate', position: 1, side: 'alternating', instrument: 'piano', breath: 1, silence: 1};

const RU_VOWELS = 'аеёиоуыэюя';
const LATIN_VOWELS = 'aeiouyàáâãäåæèéêëìíîïòóôõöøùúûüýÿœ';
const isVowel = (c: string) => RU_VOWELS.includes(c) || LATIN_VOWELS.includes(c);
const cyrillic = (w: string) => /[Ѐ-ӿ]/.test(w);

/** Syllables of one word (lower-case letters), split for display under the notes. */
export function syllables(word: string): string[] {
 const w = word.normalize('NFC');
 const lower = w.toLowerCase();
 const letters = [...lower];
 let nuclei: number[] = [];
 if (cyrillic(lower)) {
  letters.forEach((c, i) => {if (RU_VOWELS.includes(c)) nuclei.push(i)});
 } else if (/\p{L}/u.test(lower)) {
  letters.forEach((c, i) => {if (isVowel(c) && !(i > 0 && isVowel(letters[i - 1]))) nuclei.push(i)});
  // Silent final e (name, love), but not "-le" (simple) and not a word of one vowel group.
  const n = letters.length;
  if (nuclei.length > 1 && letters[n - 1] === 'e' && nuclei.at(-1) === n - 1 && !(n > 2 && letters[n - 2] === 'l' && !isVowel(letters[n - 3]))) nuclei.pop();
  else if (nuclei.length > 1 && lower.endsWith('ed') && !/[td]ed$/.test(lower) && nuclei.at(-1) === n - 2) nuclei.pop();
 } else {
  // Digits and scripts without known vowels: roughly one note per two characters.
  const count = Math.max(1, Math.ceil(letters.length / 2));
  nuclei = Array.from({length: count}, (_, i) => Math.min(letters.length - 1, i * 2));
 }
 if (nuclei.length <= 1) return [w];
 const chars = [...w];
 const cuts: number[] = [];
 for (let k = 1; k < nuclei.length; k++) {
  const a = nuclei[k - 1], b = nuclei[k];
  let gap = 0;
  for (let i = a + 1; i < b; i++) if (!isVowel(letters[i])) gap++;
  // Vowel+vowel: cut between them; one consonant goes right; a cluster splits after its first
  // letter, and the soft and hard signs and й stay with the syllable on the left.
  let cut = gap <= 1 ? b - gap : a + 2;
  while (cut < b && 'ьъй'.includes(letters[cut])) cut++;
  cuts.push(Math.min(cut, b));
 }
 const parts: string[] = [];
 let from = 0;
 for (const c of cuts) {parts.push(chars.slice(from, c).join('')); from = c}
 parts.push(chars.slice(from).join(''));
 return parts.filter(p => p.length);
}

/** Index of the stressed syllable: ё or an acute accent when present, otherwise a heuristic. */
export function stress(word: string, count: number): number {
 if (count <= 1) return 0;
 const lower = word.normalize('NFD').toLowerCase();
 if (cyrillic(lower)) {
  let n = -1;
  for (const c of lower.normalize('NFC')) {
   if (RU_VOWELS.includes(c)) n++;
   if (c === 'ё') return Math.min(n, count - 1);
  }
  const accent = lower.indexOf('́');
  if (accent > 0) {let k = -1; for (const c of lower.slice(0, accent)) if (RU_VOWELS.includes(c)) k++; return Math.max(0, Math.min(k, count - 1))}
  return count - 2;
 }
 if (count === 2) return 0;
 return /(tion|sion|ic|ical|ity)$/.test(lower) ? count - 2 : count - 3;
}

const PUNCT_STOP = /[.!?…]+$/;
const PUNCT_COMMA = /[,;:—–-]+$/;

/** Words of a line, with their pause. Words without vowels (в, к, с) join the following word. */
export function words(line: string, last: 'stop' | 'end'): Word[] {
 const tokens = line.normalize('NFC').replace(/[\u0000-\u001f]/g, ' ').split(/\s+|(?<=\p{L})-(?=\p{L})/u).filter(Boolean);
 const out: Word[] = [];
 let pending = '';
 for (const raw of tokens) {
  const core = raw.replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}́]+$/gu, '');
  const pause: Word['pause'] = PUNCT_STOP.test(raw) ? 'stop' : PUNCT_COMMA.test(raw) ? 'comma' : 'word';
  if (!core) {if (out.length && pause !== 'word') out[out.length - 1].pause = pause; continue}
  const voweless = cyrillic(core) && ![...core.toLowerCase()].some(c => RU_VOWELS.includes(c));
  if (voweless && pause === 'word') {pending = pending ? `${pending} ${core}` : core; continue}
  const syl = syllables(core);
  if (pending) syl[0] = `${pending} ${syl[0]}`;
  const capped = syl.length > LIMITS.syllables ? [...syl.slice(0, LIMITS.syllables - 1), syl.slice(LIMITS.syllables - 1).join('')] : syl;
  out.push({text: pending ? `${pending} ${core}` : core, syllables: capped, stress: Math.min(stress(core, syl.length), capped.length - 1), pause});
  pending = '';
 }
 if (pending) out.push({text: pending, syllables: [pending], stress: 0, pause: 'word'});
 if (out.length) out[out.length - 1].pause = out[out.length - 1].pause === 'word' || last === 'end' ? last : out[out.length - 1].pause;
 return out;
}

/** FNV-1a over the canonical parameter string. */
export function seedOf(p: Params): number {
 let h = 0x811c9dc5;
 for (const ch of encode(p)) {h ^= ch.charCodeAt(0); h = Math.imul(h, 0x01000193) >>> 0}
 return h >>> 0;
}
export function rng(seed: number): () => number {
 let a = seed >>> 0;
 return () => {a = (a + 0x6d2b79f5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296};
}

const tri = (i: number, span = 7) => {const k = ((i % (2 * span)) + 2 * span) % (2 * span); return k <= span ? k : 2 * span - k};
export const PAIRED: MelodyMode[] = ['up-from', 'down-to', 'down-from', 'up-to'];

/** Scale-step offsets from the nucleus for an n-note phrase in one mode. */
export function contour(mode: Exclude<MelodyMode, 'alternate'>, n: number): number[] {
 return Array.from({length: n}, (_, i) => {
  switch (mode) {
  case 'up-from': return tri(i);
  case 'down-from': return 0 - tri(i) || 0;
  case 'down-to': return tri(n - 1 - i);
  case 'up-to': return 0 - tri(n - 1 - i) || 0;
  }
 });
}

/** The T note for an M note: position p on one side, from the triad pitch classes. */
export function tNote(m: number, triad: number[], position: number, up: boolean): number {
 let n = m, found = 0;
 while (found < position) {n += up ? 1 : -1; if (triad.includes(((n % 12) + 12) % 12)) found++}
 return n;
}

const fold = (n: number, [lo, hi]: [number, number]) => {while (n < lo) n += 12; while (n > hi) n -= 12; return n};
const half = (x: number) => Math.max(.5, Math.round(x * 2) / 2);

export function generate(input: Params): Piece {
 const p = normalize(input);
 const random = rng(seedOf(p));
 const scale = SCALE[p.tonality].map(x => (x + p.tonic) % 12);
 const triad = TRIAD[p.tonality].map(x => (x + p.tonic) % 12);
 const reg = REGISTER[p.instrument];
 const mSpace: number[] = [];
 for (let n = 21; n <= 108; n++) if (scale.includes(n % 12)) mSpace.push(n);
 let tonicPitch = reg.nucleus[0];
 while (tonicPitch % 12 !== p.tonic) tonicPitch++;
 const title = words(p.title, 'stop');
 const name = words(p.name, 'end');
 const all = [...title, ...name].slice(0, LIMITS.words);
 if (all.length) all[all.length - 1].pause = 'end';
 // The dedication sounds around another note of the triad, chosen by the seed.
 const nameNucleus = [0, 2, 4][Math.floor(random() * 3)];
 const unit = REST[p.breath];
 const m: Note[] = [], t: Note[] = [], rests: Piece['rests'] = [];
 let at = 0, flip = true;
 all.forEach((w, k) => {
  const mode = p.mode === 'alternate' ? PAIRED[k % 4] : p.mode;
  const degree = k < title.length ? 0 : nameNucleus;
  const centre = mSpace.indexOf(tonicPitch) + degree;
  const steps = contour(mode as Exclude<MelodyMode, 'alternate'>, w.syllables.length);
  w.syllables.forEach((syllable, i) => {
   let pitch = mSpace[Math.max(0, Math.min(mSpace.length - 1, centre + steps[i]))];
   pitch = fold(pitch, reg.m);
   const lastNote = i === w.syllables.length - 1;
   const beats = w.pause === 'end' && lastNote ? 4 : i === w.stress ? 2 : 1;
   const fermata = lastNote && w.pause !== 'word';
   m.push({voice: 'M', midi: pitch, start: at, beats, phrase: k, fermata, syllable});
   const up = p.side === 'superior' ? true : p.side === 'inferior' ? false : flip;
   flip = !flip;
   t.push({voice: 'T', midi: fold(tNote(pitch, triad, p.position, up) + reg.tShift, reg.t), start: at, beats, phrase: k, fermata});
   at += beats;
  });
  if (w.pause !== 'end') {
   const beats = half(w.pause === 'stop' ? unit * 3 : w.pause === 'comma' ? unit * 2 : unit * (random() < .3 ? 1.5 : 1));
   rests.push({start: at, beats, phrase: k});
   at += beats;
  }
 });
 return {params: p, bpm: TEMPO[p.breath], silenceSeconds: SILENCE[p.silence], words: all, m, t, rests, totalBeats: at};
}

/** Clamp and fill parameters so any input (form, URL) is playable. */
export function normalize(p: Partial<Params>): Params {
 const pick = <T,>(v: unknown, list: readonly T[], d: T): T => (list as readonly unknown[]).includes(v) ? v as T : d;
 const text = (v: unknown, max: number) => typeof v === 'string' ? [...v.replace(/[\u0000-\u001f<>]/g, '').trim()].slice(0, max).join('') : '';
 const tonic = Number(p.tonic);
 return {
  name: text(p.name, LIMITS.name), title: text(p.title, LIMITS.title),
  tonic: Number.isInteger(tonic) && tonic >= 0 && tonic < 12 ? tonic : DEFAULTS.tonic,
  tonality: pick(p.tonality, ['minor', 'major'] as const, DEFAULTS.tonality),
  mode: pick(p.mode, MODES, DEFAULTS.mode),
  position: pick(Number(p.position), [1, 2] as const, DEFAULTS.position),
  side: pick(p.side, SIDES, DEFAULTS.side),
  instrument: pick(p.instrument, INSTRUMENTS, DEFAULTS.instrument),
  breath: pick(Number(p.breath), [0, 1, 2, 3] as const, DEFAULTS.breath),
  silence: pick(Number(p.silence), [0, 1, 2, 3] as const, DEFAULTS.silence),
 };
}

/** Parameters as a URL fragment, e.g. "#melody&n=Alina&t=...". */
export function encode(input: Params): string {
 const p = normalize(input);
 const q = new URLSearchParams({n: p.name, t: p.title, k: String(p.tonic), q: p.tonality, m: p.mode, p: String(p.position), s: p.side, i: p.instrument, b: String(p.breath), e: String(p.silence)});
 return `melody&${q.toString()}`;
}
export function decode(hash: string): Params | undefined {
 const h = hash.replace(/^#/, '');
 if (!h.startsWith('melody&')) return undefined;
 const q = new URLSearchParams(h.slice('melody&'.length));
 const p = normalize({name: q.get('n') ?? '', title: q.get('t') ?? '', tonic: Number(q.get('k')), tonality: q.get('q') as Tonality, mode: q.get('m') as MelodyMode, position: Number(q.get('p')) as 1 | 2, side: q.get('s') as Side, instrument: q.get('i') as Instrument, breath: Number(q.get('b')) as Params['breath'], silence: Number(q.get('e')) as Params['silence']});
 return p.name && p.title ? p : undefined;
}

/* ---------- notation ---------- */

const MAJOR_KEYS = ['C', 'Db', 'D', 'Eb', 'E', 'F', 'F#', 'G', 'Ab', 'A', 'Bb', 'B'];
const MINOR_KEYS = ['C', 'C#', 'D', 'Eb', 'E', 'F', 'F#', 'G', 'G#', 'A', 'Bb', 'B'];
const LETTERS = ['C', 'D', 'E', 'F', 'G', 'A', 'B'];
const NATURAL = [0, 2, 4, 5, 7, 9, 11];
export const keyName = (tonic: number, tonality: Tonality) => tonality === 'major' ? MAJOR_KEYS[tonic] : MINOR_KEYS[tonic];

/** ABC spelling of a diatonic pitch in the key (the key signature supplies the accidentals). */
export function abcPitch(midi: number, tonic: number, tonality: Tonality): string {
 const key = keyName(tonic, tonality);
 const tonicLetter = LETTERS.indexOf(key[0]);
 const degree = SCALE[tonality].map(x => (x + tonic) % 12).indexOf(midi % 12);
 if (degree < 0) throw Error(`Pitch ${midi} is outside the scale`);
 const letter = (tonicLetter + degree) % 7;
 const alteration = (((midi % 12) - NATURAL[letter] + 18) % 12) - 6;
 const octave = (midi - alteration - NATURAL[letter]) / 12 - 1;
 const name = LETTERS[letter];
 if (octave >= 5) return name.toLowerCase() + "'".repeat(octave - 5);
 return name + ','.repeat(4 - octave);
}

const escLyric = (s: string) => s.replace(/[-_*~|\\%]/g, '').replace(/\s+/g, '~');
const len = (beats: number) => {const e = Math.round(beats * 2); return e === 1 ? '' : String(e)};

/** Clef for a voice by its average pitch; "treble-8" sounds an octave below the written note. */
export function clefFor(notes: Note[], instrument: Instrument): {clef: string; shift: number} {
 const avg = notes.reduce((s, n) => s + n.midi, 0) / Math.max(1, notes.length);
 if (avg >= 60) return {clef: 'treble', shift: 0};
 if (instrument === 'choir' && avg >= 47) return {clef: 'treble-8', shift: 12};
 return {clef: 'bass', shift: 0};
}

/** Engraving source: V:M and V:T, one bar per word, lyrics under the melody, final silence as a held rest. */
export function toAbc(piece: Piece): string {
 const {tonic, tonality, instrument} = piece.params;
 const voice = (notes: Note[], shift: number) => {
  const bars: string[] = [];
  let bar = '';
  let phrase = notes[0]?.phrase ?? 0;
  const restAt = new Map(piece.rests.map(r => [r.phrase, r]));
  for (const n of notes) {
   if (n.phrase !== phrase) {const r = restAt.get(phrase); bars.push(bar + (r ? ` z${len(r.beats)}` : '')); bar = ''; phrase = n.phrase}
   bar += `${bar ? ' ' : ''}${n.fermata ? '!fermata!' : ''}${abcPitch(n.midi + shift, tonic, tonality)}${len(n.beats)}`;
  }
  const r = restAt.get(phrase);
  bars.push(bar + (r ? ` z${len(r.beats)}` : ''));
  bars.push('!fermata!z8');
  return bars.join(' | ') + ' |]';
 };
 const mc = clefFor(piece.m, instrument), tc = clefFor(piece.t, instrument);
 const lyrics = piece.words.map(w => w.syllables.map(escLyric).map(s => s || '~').join('-')).join(' ');
 return ['X:1', 'M:none', 'L:1/8', `Q:1/4=${piece.bpm}`, `K:${keyName(tonic, tonality)}${tonality === 'minor' ? 'm' : ''}`,
  `V:M clef=${mc.clef}`, `V:T clef=${tc.clef}`,
  `[V:M] ${voice(piece.m, mc.shift)}`, `w: ${lyrics}`, `[V:T] ${voice(piece.t, tc.shift)}`].join('\n') + '\n';
}

/* ---------- MIDI ---------- */

export const PROGRAM: Record<Instrument, number> = {piano: 0, bells: 14, strings: 48, choir: 52};
/** Fermatas lengthen a note by this factor in playback and MIDI alike. */
export const FERMATA = 1.75;

/** Onset/length of every note in beats once fermatas are held (shared by playback and MIDI). */
export function heldTimeline<T extends {start: number; beats: number; fermata: boolean}>(notes: T[]): (T & {at: number; held: number})[] {
 const extra = new Map<number, number>();
 for (const n of notes) if (n.fermata) extra.set(n.start, Math.max(extra.get(n.start) ?? 0, n.beats * (FERMATA - 1)));
 const marks = [...extra.entries()].sort((a, b) => a[0] - b[0]);
 const shift = (beat: number) => marks.reduce((s, [at, x]) => at < beat - 1e-9 ? s + x : s, 0);
 return notes.map(n => ({...n, at: n.start + shift(n.start), held: n.beats + (n.fermata ? n.beats * (FERMATA - 1) : 0)}));
}

const vlq = (n: number) => {const out = [n & 0x7f]; while ((n >>= 7)) out.unshift((n & 0x7f) | 0x80); return out};
const u32 = (n: number) => [(n >>> 24) & 255, (n >>> 16) & 255, (n >>> 8) & 255, n & 255];
const u16 = (n: number) => [(n >>> 8) & 255, n & 255];
const ascii = (s: string) => [...new TextEncoder().encode(s)];
const chunk = (type: string, body: number[]) => [...ascii(type), ...u32(body.length), ...body];

/** Standard MIDI file, format 1: tempo track, M-voice on channel 1, T-voice on channel 2. */
export function toMidi(piece: Piece): Uint8Array {
 const ppq = 480;
 const title = `${piece.params.title} — ${piece.params.name}`;
 const meta = [...vlq(0), 0xff, 0x03, ...vlq(ascii(title).length), ...ascii(title),
  ...vlq(0), 0xff, 0x51, 3, ...u32(Math.round(60_000_000 / piece.bpm)).slice(1), ...vlq(0), 0xff, 0x2f, 0];
 const track = (notes: Note[], channel: number, name: string, velocity: number) => {
  const events: {tick: number; bytes: number[]}[] = [];
  for (const n of heldTimeline(notes)) {
   const on = Math.round(n.at * ppq), off = Math.round((n.at + n.held) * ppq) - 1;
   events.push({tick: on, bytes: [0x90 | channel, n.midi, velocity]}, {tick: Math.max(on + 1, off), bytes: [0x80 | channel, n.midi, 0]});
  }
  events.sort((a, b) => a.tick - b.tick || (a.bytes[0] & 0xf0) - (b.bytes[0] & 0xf0));
  const body = [...vlq(0), 0xff, 0x03, ...vlq(ascii(name).length), ...ascii(name), ...vlq(0), 0xc0 | channel, PROGRAM[piece.params.instrument]];
  let last = 0;
  for (const e of events) {body.push(...vlq(e.tick - last), ...e.bytes); last = e.tick}
  body.push(...vlq(0), 0xff, 0x2f, 0);
  return chunk('MTrk', body);
 };
 return new Uint8Array([...chunk('MThd', [...u16(1), ...u16(3), ...u16(ppq)]), ...chunk('MTrk', meta), ...track(piece.m, 0, 'M', 72), ...track(piece.t, 1, 'T', 60)]);
}
