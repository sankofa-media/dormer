/**
 * Tintinnabuli melody generator: pure and deterministic, no DOM, no Math.random.
 *
 * Two ways to compose. The title and the dedication are a heading above the sheet and are never
 * sung; in both forms they only seed the random choices.
 * - "free" (without words): a phrase and its variations, built the way Fratres is built. A
 *   phrase is answered by its mirror (the inversion around the central pitch), the next phrase
 *   is one step longer, as the bars grow 7/4 - 9/4 - 11/4 in Fratres, the M-voice mode changes
 *   from phrase to phrase, a held rest (fermata) separates the phrases, and after three phrase
 *   pairs the central pitch moves down a third, as each Fratres variation starts a third lower.
 *   The piece grows until it lasts about the chosen number of minutes.
 * - "words" (from words): the reader's text writes the music by Pärt's syllabic method of Missa
 *   syllabica, Summa and Passio: every word is one melodic gesture, its syllable count is its
 *   note count, the gesture starts or ends on the central pitch, the stressed syllable is longer
 *   and lands on a triad pitch, commas lengthen the last note and full stops end the phrase
 *   with a fermata. The syllables are written under the M-voice, one per note.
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

export type Form = 'free' | 'words';
export const FORMS: Form[] = ['free', 'words'];

export interface Params {
 name: string;
 title: string;
 form: Form;
 length: 1 | 2 | 3; // minutes, free form only
 text: string; // the words, "words" form only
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
export interface Rest {start: number; beats: number; phrase: number; fermata?: boolean}
export interface Word {text: string; syllables: string[]; stress: number; pause: 'word' | 'comma' | 'stop' | 'end'}
export interface Piece {params: Params; bpm: number; silenceSeconds: number; words: Word[]; m: Note[]; t: Note[]; rests: Rest[]; totalBeats: number}

export const MODES: MelodyMode[] = ['up-from', 'down-to', 'down-from', 'up-to', 'alternate'];
export const SIDES: Side[] = ['superior', 'inferior', 'alternating'];
export const INSTRUMENTS: Instrument[] = ['piano', 'bells', 'strings', 'choir'];
export const TEMPO = [60, 52, 44, 36] as const;
export const REST = [1, 1.5, 2, 3] as const;
export const SILENCE = [3, 6, 10, 20] as const;
export const LIMITS = {name: 60, title: 80, words: 60, syllables: 12, text: 600};

const SCALE: Record<Tonality, number[]> = {minor: [0, 2, 3, 5, 7, 8, 10], major: [0, 2, 4, 5, 7, 9, 11]};
const TRIAD: Record<Tonality, number[]> = {minor: [0, 3, 7], major: [0, 4, 7]};
/** Register per instrument: window for the nucleus, octave shift of the T-voice, range the T-voice is folded into. */
export const REGISTER: Record<Instrument, {nucleus: [number, number]; tShift: number; t: [number, number]; m: [number, number]}> = {
 piano: {nucleus: [67, 78], tShift: -12, t: [43, 79], m: [55, 96]},
 bells: {nucleus: [62, 73], tShift: 0, t: [58, 80], m: [58, 80]},
 strings: {nucleus: [64, 75], tShift: -12, t: [40, 76], m: [55, 91]},
 choir: {nucleus: [47, 58], tShift: -12, t: [36, 52], m: [43, 61]},
};

export const DEFAULTS: Params = {name: '', title: '', form: 'free', length: 1, text: '', tonic: 9, tonality: 'minor', mode: 'alternate', position: 1, side: 'alternating', instrument: 'piano', breath: 1, silence: 1};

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
export const PAIRED: Exclude<MelodyMode, 'alternate'>[] = ['up-from', 'down-to', 'down-from', 'up-to'];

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

/** Pitch space, triad and tonic pitch for a parameter set. */
function space(p: Params) {
 const scale = SCALE[p.tonality].map(x => (x + p.tonic) % 12);
 const triad = TRIAD[p.tonality].map(x => (x + p.tonic) % 12);
 const reg = REGISTER[p.instrument];
 const mSpace: number[] = [];
 for (let n = 21; n <= 108; n++) if (scale.includes(n % 12)) mSpace.push(n);
 let tonicPitch = reg.nucleus[0];
 while (tonicPitch % 12 !== p.tonic) tonicPitch++;
 return {triad, reg, mSpace, centre: mSpace.indexOf(tonicPitch)};
}

/** The mirror of a mode: the same steps on the other side of the central pitch. */
export const MIRROR: Record<Exclude<MelodyMode, 'alternate'>, Exclude<MelodyMode, 'alternate'>> = {'up-from': 'down-from', 'down-from': 'up-from', 'down-to': 'up-to', 'up-to': 'down-to'};
type Mode = Exclude<MelodyMode, 'alternate'>;

/**
 * Stressed syllable on a triad pitch. Scale degree offsets from the central pitch (the tonic)
 * that are 0, 2 or 4 mod 7 are tonic, third and fifth. A stressed syllable on any other degree
 * moves one step to the nearest triad degree; when both neighbours are triad degrees it moves
 * towards the central pitch. So the stress always sounds on the central pitch or a triad note.
 */
export function stressStep(offset: number): number {
 const triadic = (o: number) => [0, 2, 4].includes(((o % 7) + 7) % 7);
 if (triadic(offset)) return offset;
 const toward = offset > 0 ? offset - 1 : offset + 1, away = offset > 0 ? offset + 1 : offset - 1;
 return triadic(toward) ? toward : away;
}

/** Seconds the written music lasts at its tempo, fermatas held, final silence excluded. */
export function durationSeconds(piece: Piece): number {
 const held = heldTimeline(piece.m);
 const extra = held.reduce((s, n, i) => s + (n.held - piece.m[i].beats), 0);
 return (piece.totalBeats + extra) * 60 / piece.bpm;
}

export function generate(input: Params): Piece {
 const p = normalize(input);
 return p.form === 'words' ? fromWords(p) : withoutWords(p);
}

/** The T note for every M note, alternating sides when asked to. */
function tVoice(p: Params, m: Note[], triad: number[], reg: (typeof REGISTER)[Instrument]): Note[] {
 let flip = true;
 return m.map(n => {
  const up = p.side === 'superior' ? true : p.side === 'inferior' ? false : flip;
  flip = !flip;
  return {...n, voice: 'T' as const, syllable: undefined, midi: fold(tNote(n.midi, triad, p.position, up) + reg.tShift, reg.t)};
 });
}

/** "Po slovam": Pärt's syllabic method; see the header comment and stressStep. */
function fromWords(p: Params): Piece {
 const random = rng(seedOf(p));
 const {triad, reg, mSpace, centre} = space(p);
 const all = words(p.text, 'end').slice(0, LIMITS.words);
 if (all.length) all[all.length - 1].pause = 'end';
 const unit = REST[p.breath];
 const m: Note[] = [], rests: Rest[] = [];
 let at = 0;
 all.forEach((w, k) => {
  // Alternate: a gesture that leaves the central pitch is answered by one that returns to it.
  const mode: Mode = p.mode === 'alternate' ? PAIRED[k % 4] : p.mode as Mode;
  const steps = contour(mode, w.syllables.length);
  steps[w.stress] = stressStep(steps[w.stress]);
  w.syllables.forEach((syllable, i) => {
   const pitch = fold(mSpace[Math.max(0, Math.min(mSpace.length - 1, centre + steps[i]))], reg.m);
   const last = i === w.syllables.length - 1;
   let beats = i === w.stress ? 2 : 1;
   if (last && w.pause === 'comma') beats += 1; // a comma lengthens the last note
   if (last && w.pause === 'end') beats = 4;
   m.push({voice: 'M', midi: pitch, start: at, beats, phrase: k, fermata: last && (w.pause === 'stop' || w.pause === 'end'), syllable});
   at += beats;
  });
  if (w.pause !== 'end') {
   const beats = half(w.pause === 'stop' ? unit * 3 : w.pause === 'comma' ? unit * 2 : unit * (random() < .3 ? 1.5 : 1));
   rests.push({start: at, beats, phrase: k, fermata: w.pause === 'stop'});
   at += beats;
  }
 });
 return {params: p, bpm: TEMPO[p.breath], silenceSeconds: SILENCE[p.silence], words: all, m, t: tVoice(p, m, triad, reg), rests, totalBeats: at};
}

/** "Bez slov": a phrase, its mirror and its growth, until the chosen length is reached. */
function withoutWords(p: Params): Piece {
 const random = rng(seedOf(p));
 const {triad, reg, mSpace, centre} = space(p);
 const bpm = TEMPO[p.breath], beat = 60 / bpm, target = p.length * 60;
 const unit = REST[p.breath];
 const first = 3 + Math.floor(random() * 2); // three or four notes in the first phrase
 const startMode: Mode = p.mode === 'alternate' ? PAIRED[Math.floor(random() * 4)] : p.mode as Mode;
 const m: Note[] = [], rests: Rest[] = [];
 let at = 0, seconds = 0, phrase = 0;
 /** Fratres rhythm: a long first note, short inner notes, a dotted long last note; the seed lengthens one inner note now and then. */
 const rhythm = (n: number) => {
  const r = Array.from({length: n}, (_, i) => i === 0 ? 2 : i === n - 1 ? 3 : 1);
  if (n > 3 && random() < .4) r[1 + Math.floor(random() * (n - 2))] = 2;
  return r;
 };
 const phraseSeconds = (r: number[], restBeats: number) => (r.reduce((x, y) => x + y, 0) + restBeats) * beat;
 const add = (mode: Mode, r: number[], degree: number, restBeats: number, end: boolean) => {
  const steps = contour(mode, r.length);
  r.forEach((beats, i) => {
   const last = i === r.length - 1;
   const pitch = fold(mSpace[Math.max(0, Math.min(mSpace.length - 1, centre + degree + steps[i]))], reg.m);
   m.push({voice: 'M', midi: pitch, start: at, beats: end && last ? 4 : beats, phrase, fermata: end && last});
   at += end && last ? 4 : beats;
  });
  if (!end) {rests.push({start: at, beats: restBeats, phrase, fermata: true});at += restBeats}
  phrase++;
 };
 const restIn = half(unit * 2), restOut = half(unit * 3);
 // The closing pair: a phrase of k notes and its mirror, whose last note is held under a fermata.
 const closing = (k: number) => ((k + 3) + restIn + k + 4 * FERMATA) * beat;
 for (let pair = 0; ; pair++) {
  // Three growing phrase pairs make a theme; each new theme starts a third lower.
  const n = first + (pair % 3), degree = -2 * (Math.floor(pair / 3) % 3);
  const mode: Mode = p.mode === 'alternate' ? PAIRED[(PAIRED.indexOf(startMode) + pair) % 4] : p.mode as Mode;
  const nominalPair = (2 * (n + 3) + restIn + restOut) * beat;
  if (seconds + nominalPair + closing(2) <= target) {
   const r = rhythm(n);
   add(mode, r, degree, restIn, false);add(MIRROR[mode], r, degree, restOut, false);
   seconds += phraseSeconds(r, restIn) + phraseSeconds(r, restOut);
   continue;
  }
  // Close with the phrase length that lands nearest the chosen length; with the alternating
  // mode the last gesture returns to the central pitch.
  let k = 2;
  for (let j = 3; j <= 12; j++) if (Math.abs(seconds + closing(j) - target) < Math.abs(seconds + closing(k) - target)) k = j;
  const last: Mode = p.mode === 'alternate' ? (pair % 2 ? 'up-to' : 'down-to') : mode;
  const rc = Array.from({length: k}, (_, i) => i === 0 ? 2 : i === k - 1 ? 3 : 1);
  add(MIRROR[last], rc, 0, restIn, false);
  add(last, rc, 0, 0, true);
  break;
 }
 return {params: p, bpm, silenceSeconds: SILENCE[p.silence], words: [], m, t: tVoice(p, m, triad, reg), rests, totalBeats: at};
}

/** Clamp and fill parameters so any input (form, URL) is playable. */
export function normalize(p: Partial<Params>): Params {
 const pick = <T,>(v: unknown, list: readonly T[], d: T): T => (list as readonly unknown[]).includes(v) ? v as T : d;
 const text = (v: unknown, max: number) => typeof v === 'string' ? [...v.replace(/[\u0000-\u001f<>]/g, '').trim()].slice(0, max).join('') : '';
 const tonic = Number(p.tonic);
 return {
  name: text(p.name, LIMITS.name), title: text(p.title, LIMITS.title),
  form: pick(p.form, FORMS, DEFAULTS.form),
  length: pick(Number(p.length), [1, 2, 3] as const, DEFAULTS.length),
  text: typeof p.text === 'string' ? [...p.text.replace(/[\u0000-\u0009\u000b-\u001f<>]/g, '').trim()].slice(0, LIMITS.text).join('') : '',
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

/** Parameters as a URL fragment, e.g. "#melody&n=Alina&t=...". The link carries the whole piece: nothing is stored anywhere else. */
export function encode(input: Params): string {
 const p = normalize(input);
 const q = new URLSearchParams({n: p.name, t: p.title, f: p.form, l: String(p.length), x: p.form === 'words' ? p.text : '', k: String(p.tonic), q: p.tonality, m: p.mode, p: String(p.position), s: p.side, i: p.instrument, b: String(p.breath), e: String(p.silence)});
 return `melody&${q.toString()}`;
}
export function decode(hash: string): Params | undefined {
 const h = hash.replace(/^#/, '');
 if (!h.startsWith('melody&')) return undefined;
 const q = new URLSearchParams(h.slice('melody&'.length));
 const p = normalize({name: q.get('n') ?? '', title: q.get('t') ?? '', form: q.get('f') as Form, length: Number(q.get('l')) as Params['length'], text: q.get('x') ?? '', tonic: Number(q.get('k')), tonality: q.get('q') as Tonality, mode: q.get('m') as MelodyMode, position: Number(q.get('p')) as 1 | 2, side: q.get('s') as Side, instrument: q.get('i') as Instrument, breath: Number(q.get('b')) as Params['breath'], silence: Number(q.get('e')) as Params['silence']});
 return p.name && p.title && (p.form === 'free' || p.text) ? p : undefined;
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

/**
 * A rest as ABC, split into rests no longer than a whole note: abcjs has no glyph for a longer
 * rest and would print "pitch is undefined" in its place. A fermata goes over the last part.
 */
export function restAbc(beats: number, fermata = false): string {
 let eighths = Math.round(beats * 2);
 const parts: number[] = [];
 while (eighths > 0) {const k = Math.min(8, eighths); parts.push(k); eighths -= k}
 return parts.map((k, i) => `${fermata && i === parts.length - 1 ? '!fermata!' : ''}z${k === 1 ? '' : k}`).join(' ');
}

/** Engraving source: V:M and V:T, one bar per word or phrase, lyrics under the melody only when it is set to words, final silence as a held rest. */
export function toAbc(piece: Piece): string {
 const {tonic, tonality, instrument} = piece.params;
 const voice = (notes: Note[], shift: number) => {
  const bars: string[] = [];
  let bar = '';
  let phrase = notes[0]?.phrase ?? 0;
  const restAt = new Map(piece.rests.map(r => [r.phrase, r]));
  const rest = (k: number) => {const r = restAt.get(k); return r ? ` ${restAbc(r.beats, r.fermata)}` : ''};
  for (const n of notes) {
   if (n.phrase !== phrase) {bars.push(bar + rest(phrase)); bar = ''; phrase = n.phrase}
   bar += `${bar ? ' ' : ''}${n.fermata ? '!fermata!' : ''}${abcPitch(n.midi + shift, tonic, tonality)}${len(n.beats)}`;
  }
  bars.push(bar + rest(phrase));
  bars.push('!fermata!z8');
  return bars.join(' | ') + ' |]';
 };
 const mc = clefFor(piece.m, instrument), tc = clefFor(piece.t, instrument);
 const lyrics = piece.params.form === 'words' ? piece.words.map(w => w.syllables.map(escLyric).map(s => s || '~').join('-')).join(' ') : '';
 return ['X:1', 'M:none', 'L:1/8', `Q:1/4=${piece.bpm}`, `K:${keyName(tonic, tonality)}${tonality === 'minor' ? 'm' : ''}`,
  `V:M clef=${mc.clef}`, `V:T clef=${tc.clef}`,
  `[V:M] ${voice(piece.m, mc.shift)}`, ...(lyrics ? [`w: ${lyrics}`] : []), `[V:T] ${voice(piece.t, tc.shift)}`].join('\n') + '\n';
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
