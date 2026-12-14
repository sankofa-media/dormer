import {describe, it, expect} from 'vitest';
import {readFileSync} from 'node:fs';
import {parse} from 'yaml';
import {generate, encode, decode, normalize, syllables, stress, words, toAbc, toMidi, abcPitch, tNote, contour, heldTimeline, DEFAULTS, MODES, SIDES, INSTRUMENTS, REGISTER, type Params} from '../src/engine/tintinnabuli';
import {perform, noteShape, STYLE} from '../src/engine/performance';
import {validateBlock, validateProject} from '../src/model';
import {projectPage} from '../src/render';
import {fixtureData} from './fixtures';

const SCALE = {minor: [0, 2, 3, 5, 7, 8, 10], major: [0, 2, 4, 5, 7, 9, 11]};
const TRIAD = {minor: [0, 3, 7], major: [0, 4, 7]};
const base: Params = {...DEFAULTS, name: 'Алина', title: 'Свет над водой, тишина.'};
const pc = (n: number) => ((n % 12) + 12) % 12;
/** Every combination of the musical choices, for property checks. */
function* all(): Generator<Params> {
 for (const tonic of [0, 4, 9, 11]) for (const tonality of ['minor', 'major'] as const) for (const mode of MODES) for (const position of [1, 2] as const) for (const side of SIDES) for (const instrument of INSTRUMENTS)
  yield {...base, name: 'Anna Maria', title: 'Ludus, for the evening light', tonic, tonality, mode, position, side, instrument};
}

describe('syllables and stress', () => {
 it('counts Russian syllables by vowels', () => {
  expect(syllables('тишина')).toEqual(['ти', 'ши', 'на']);
  expect(syllables('Алина').length).toBe(3);
  expect(syllables('свет')).toEqual(['свет']);
  expect(syllables('здравствуйте').length).toBe(3);
 });
 it('counts English syllables with a silent final e', () => {
  expect(syllables('evening').length).toBe(3);
  expect(syllables('love').length).toBe(1);
  expect(syllables('simple').length).toBe(2);
  expect(syllables('light').length).toBe(1);
 });
 it('finds the stress from ё, an acute accent or a heuristic', () => {
  expect(stress('ёлка', 2)).toBe(0);
  expect(stress('зелёный', 3)).toBe(1);
  expect(stress('доро́га', 3)).toBe(1);
  expect(stress('evening', 3)).toBe(0);
  expect(stress('meditation', 4)).toBe(2);
 });
 it('turns punctuation into pauses and joins words without vowels to the next word', () => {
  const w = words('Свет над водой, в тишине.', 'stop');
  expect(w.map(x => x.pause)).toEqual(['word', 'word', 'comma', 'stop']);
  expect(w[3].text).toBe('в тишине');
  expect(w[3].syllables.length).toBe(3);
 });
});

describe('tintinnabuli rules', () => {
 it('one note per syllable, the stressed syllable longer, word ends with a rest', () => {
  const piece = generate(base);
  const counts = piece.words.map(w => w.syllables.length);
  expect(piece.m.length).toBe(counts.reduce((a, b) => a + b, 0));
  piece.words.forEach((w, k) => {
   const notes = piece.m.filter(n => n.phrase === k);
   expect(notes.length).toBe(w.syllables.length);
   if (w.pause !== 'end') {
    expect(notes[w.stress].beats).toBe(2);
    notes.forEach((n, i) => {if (i !== w.stress && i !== notes.length - 1) expect(n.beats).toBe(1)});
    expect(piece.rests.some(r => r.phrase === k)).toBe(true);
   }
  });
  // Punctuation is held: the comma after "водой" and the full stop of the title.
  expect(piece.m.filter(n => n.fermata).length).toBe(3);
 });
 it('T-voice notes always belong to the tonic triad and keep the chosen position', () => {
  for (const p of all()) {
   const piece = generate(p);
   const triad = TRIAD[p.tonality].map(x => (x + p.tonic) % 12);
   piece.t.forEach((t, i) => {
    const m = piece.m[i];
    expect(triad).toContain(pc(t.midi));
    expect(t.start).toBe(m.start);
    expect(t.beats).toBe(m.beats);
    // Position is octave-independent: the T pitch class equals the rule applied to the M note.
    const up = p.side === 'superior' ? true : p.side === 'inferior' ? false : i % 2 === 0;
    expect(pc(t.midi)).toBe(pc(tNote(m.midi, triad, p.position, up)));
    const reg = REGISTER[p.instrument];
    expect(t.midi).toBeGreaterThanOrEqual(reg.t[0]);expect(t.midi).toBeLessThanOrEqual(reg.t[1]);
   });
  }
 });
 it('T position 1 is the nearest triad note strictly on its side, position 2 the next one', () => {
  const a = [9, 0, 4]; // A minor
  expect(tNote(71, a, 1, false)).toBe(69); // B4 -> A4 below
  expect(tNote(69, a, 1, false)).toBe(64); // A4 is a triad note: strictly below is E4
  expect(tNote(71, a, 1, true)).toBe(72);
  expect(tNote(71, a, 2, true)).toBe(76);
  expect(tNote(71, a, 2, false)).toBe(64);
 });
 it('M-voice stays in the scale and follows the chosen direction', () => {
  for (const p of all()) {
   const piece = generate(p);
   const scale = SCALE[p.tonality].map(x => (x + p.tonic) % 12);
   for (const n of piece.m) expect(scale).toContain(pc(n.midi));
  }
  const shapes = {
   'up-from': (s: number[]) => s.every((x, i) => i === 0 || x > s[i - 1]),
   'down-from': (s: number[]) => s.every((x, i) => i === 0 || x < s[i - 1]),
   'down-to': (s: number[]) => s.every((x, i) => i === 0 || x < s[i - 1]),
   'up-to': (s: number[]) => s.every((x, i) => i === 0 || x > s[i - 1]),
  };
  for (const mode of ['up-from', 'down-from', 'down-to', 'up-to'] as const) {
   const piece = generate({...base, mode, name: 'Мария Александровна', title: 'Тишина'});
   for (let k = 0; k < piece.words.length; k++) {
    const line = piece.m.filter(n => n.phrase === k).map(n => n.midi);
    if (line.length > 1 && line.length <= 8) expect(shapes[mode](line), `${mode} ${line}`).toBe(true);
   }
   // "From" starts on the central note, "to" ends on it: the title sits on the tonic.
   const first = piece.m.filter(n => n.phrase === 0).map(n => n.midi);
   const target = mode.endsWith('from') ? first[0] : first.at(-1)!;
   expect(pc(target)).toBe(base.tonic);
  }
  expect(contour('up-to', 4)).toEqual([-3, -2, -1, 0]);
  expect(contour('down-to', 3)).toEqual([2, 1, 0]);
 });
 it('alternating mode pairs 1 with 3 and 2 with 4 as in De profundis', () => {
  const piece = generate({...base, mode: 'alternate', title: 'один девять три четыре', name: 'Анна'});
  const line = (k: number) => piece.m.filter(n => n.phrase === k).map(n => n.midi);
  expect(line(0)[0]).toBeLessThan(line(0)[1]); // up from
  expect(line(1)[0]).toBeGreaterThan(line(1)[1]); // down to
 });
 it('is deterministic: same parameters, identical music; other words, other music', () => {
  for (const p of [base, {...base, instrument: 'bells' as const, breath: 3 as const}]) {
   expect(JSON.stringify(generate(p))).toBe(JSON.stringify(generate({...p})));
   expect(toAbc(generate(p))).toBe(toAbc(generate(p)));
   expect([...toMidi(generate(p))]).toEqual([...toMidi(generate(p))]);
  }
  expect(toAbc(generate(base))).not.toBe(toAbc(generate({...base, name: 'Нора'})));
 });
 it('round-trips every parameter through the URL fragment', () => {
  for (const p of [...all()].filter((_, i) => i % 37 === 0)) {
   const q = {...p, breath: 2 as const, silence: 3 as const, name: 'Анна-Мария & Co', title: 'Свет? #1 / 100%'};
   expect(decode('#' + encode(q))).toEqual(normalize(q));
  }
  expect(decode('#melody&n=&t=x')).toBeUndefined();
  expect(decode('#other')).toBeUndefined();
  expect(decode('#melody&n=A&t=B&k=99&i=organ&q=lydian')!.tonic).toBe(DEFAULTS.tonic);
 });
});

describe('notation and MIDI', () => {
 it('spells pitches in the key', () => {
  expect(abcPitch(71, 11, 'minor')).toBe('B');
  expect(abcPitch(73, 11, 'minor')).toBe('c');
  expect(abcPitch(59, 11, 'minor')).toBe('B,');
  expect(abcPitch(47, 11, 'minor')).toBe('B,,');
  expect(abcPitch(88, 2, 'minor')).toBe("e'");
  expect(abcPitch(70, 5, 'major')).toBe('B');
 });
 it('writes two voices, one bar per word, lyrics and a final held silence', () => {
  const abc = toAbc(generate(base));
  expect(abc).toMatch(/^V:M /m);expect(abc).toMatch(/^V:T /m);expect(abc).toMatch(/^K:Am$/m);
  expect(abc).toMatch(/^w: Свет над во-дой ти-ши-на А-ли-на$/m);
  expect(abc.match(/!fermata!z8 \|\]/g)?.length).toBe(2);
 });
 it('produces a valid format 1 MIDI file with both voices', () => {
  const midi = toMidi(generate(base));
  expect(String.fromCharCode(...midi.slice(0, 4))).toBe('MThd');
  expect(midi[9]).toBe(1);expect(midi[11]).toBe(3);
  const tracks = [...String.fromCharCode(...midi).matchAll(/MTrk/g)].length;
  expect(tracks).toBe(3);
  const piece = generate(base);
  const noteOns = [...midi].filter((b, i) => (b & 0xf0) === 0x90 && i > 22 && midi[i + 2] > 0).length;
  expect(noteOns).toBeGreaterThanOrEqual(piece.m.length + piece.t.length);
 });
 it('holds fermatas in the shared timeline', () => {
  const t = heldTimeline([{start: 0, beats: 2, fermata: true}, {start: 2, beats: 1, fermata: false}]);
  expect(t[1].at).toBe(3.5);expect(t[0].held).toBe(3.5);
 });
});

describe('performance model', () => {
 const piece = generate(base);
 const notes = [...piece.m, ...piece.t];
 it('keeps chords together, shapes dynamics within ±15 % and never cuts piano or bells', () => {
  const {sounds} = perform(notes, piece.bpm, 'piano');
  const byStart = new Map<number, number[]>();
  for (const s of sounds) byStart.set(Math.round(s.time * 1e6), [...(byStart.get(Math.round(s.time * 1e6)) ?? []), s.midi]);
  expect([...byStart.values()].every(v => v.length === 2)).toBe(true);
  for (const s of sounds) {expect(s.gain).toBeLessThanOrEqual(1);expect(s.gain).toBeGreaterThan(.6);expect(s.release).toBeGreaterThanOrEqual(.4)}
  expect(perform(notes, piece.bpm, 'bells').sounds.every(s => s.release === Infinity && s.hold === Infinity)).toBe(true);
 });
 it('timing moves only a few milliseconds and phrases breathe', () => {
  const {sounds} = perform(piece.m, 60, 'strings');
  const plain = heldTimeline(piece.m);
  // Ritardando plus agogics stay within a fraction of a beat at 60 bpm.
  sounds.forEach((s, i) => expect(Math.abs(s.time - plain[i].at)).toBeLessThan(.5));
  const last = sounds.filter((_, i) => plain[i + 1]?.phrase !== plain[i].phrase);
  for (const s of last) expect(s.hold).toBeLessThan(4 * 1.75);
  expect(STYLE.hold).toBe(.75);
 });
 it('holds both notes of a drone fifth written as a chord in one voice through the whole excerpt', () => {
  // Fratres: the A-E fifth is one tied chord in V:D under a melody that runs for many bars.
  const drone = [{voice: 'D', midi: 45, start: 0, beats: 66, phrase: 0, fermata: false}, {voice: 'D', midi: 52, start: 0, beats: 66, phrase: 0, fermata: false}];
  const melody = Array.from({length: 40}, (_, i) => ({voice: 'M', midi: 64 + (i % 3), start: 12 + i * 1.35, beats: 1, phrase: 2 + Math.floor(i / 8), fermata: false}));
  const {sounds, seconds} = perform([...drone, ...melody], 72, 'strings');
  const d = sounds.filter(s => s.voice === 'D');
  expect(d).toHaveLength(2);
  const beat = 60 / 72;
  for (const s of d) expect(s.time + s.hold).toBeGreaterThan(seconds - beat - .01);
  const m = sounds.find(s => s.voice === 'M')!;
  expect(d[0].gain / m.gain).toBeGreaterThan(.8);
 });
 it('swells held tones of bowed and sung instruments', () => {
  expect(noteShape(0, 4, .35)).toBeLessThan(1);
  expect(noteShape(2, 4, .35)).toBe(1);
  expect(noteShape(3.9, 4, .35)).toBeLessThan(.8);
 });
});

describe('score, composer and rest blocks', () => {
 const bi = {ru: 'Лист', en: 'Sheet'};
 const abc = 'X:1\nL:1/4\nK:Am\nV:M\nV:T\n[V:M] A B c2 |]\n[V:T] E E E2 |]\n';
 it('validates score blocks', () => {
  expect(() => validateBlock({type: 'score', title: bi, abc, credit: 'UE'})).not.toThrow();
  expect(() => validateBlock({type: 'score', title: bi, abc, credit: bi, tempo: 60, instrument: 'bells', pedal: 'hold', stemless: true, caption: bi})).not.toThrow();
  expect(() => validateBlock({type: 'score', title: bi, abc: abc.replace(/V:T/g, 'V:X'), credit: 'UE'})).toThrow();
  expect(() => validateBlock({type: 'score', title: bi, abc: abc.replace(/V:M/g, 'V:A'), credit: 'UE'})).toThrow('melody');
  expect(() => validateBlock({type: 'score', title: bi, abc: 'V:M\nV:T', credit: 'UE'})).toThrow('K:');
  for (const patch of [{tempo: 5}, {instrument: 'organ'}, {pedal: 'up'}, {credit: ''}, {title: 'x'}, {stemless: 'yes'}]) expect(() => validateBlock({type: 'score', title: bi, abc, credit: 'UE', ...patch})).toThrow();
 });
 it('validates composer and rest blocks', () => {
  expect(() => validateBlock({type: 'composer', title: bi})).not.toThrow();
  expect(() => validateBlock({type: 'composer', title: bi, lede: {ru: 'Есть'}})).toThrow();
  expect(() => validateBlock({type: 'rest'})).not.toThrow();
  expect(() => validateBlock({type: 'rest', mark: 'whole', caption: bi})).not.toThrow();
  expect(() => validateBlock({type: 'rest', mark: 'breve'})).toThrow();
 });
 it('accepts the Pärt draft, which has no cover, and renders it bilingually', () => {
  const part = parse(readFileSync('content/projects/part/project.yaml', 'utf8'));
  expect(validateProject(part)).toBe(part);
  expect(() => validateProject({...part, theme: 'watercolor'})).toThrow();
  for (const lang of ['ru', 'en'] as const) {
   const html = projectPage({...fixtureData(part), unlisted: ['part']}, part, lang);
   expect(html).toContain('theme-hall');expect(html).toContain('data-score');expect(html).toContain('data-composer');expect(html).toContain('class="stave"');
   expect(html).not.toContain('data-pagefind-body');
   expect(html).toContain(lang === 'ru' ? 'трезвучие' : 'triad');
   expect(html).toContain('/fonts/part/eb-garamond-400.woff2');
  }
 });
});
