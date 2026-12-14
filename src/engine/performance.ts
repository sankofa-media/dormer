/**
 * How a written note is played: a port of the tintinnabuli performance profile from
 * Mnemosyne (src/mnemosyne/music/live_performance.py, resonance.py, instruments.yaml).
 *
 * The owner's complaint about generated tintinnabuli was "impossible to listen to": cut-off
 * releases, mechanical evenness and one timbre everywhere. This module answers the first two
 * (the sampler answers the third): small phrase-shaped dynamics, a few milliseconds of agogic
 * timing, a slight slowing towards each phrase end, soft attacks, a swell on held tones of
 * bowed and sung instruments, legato joins inside a phrase, the last note of a phrase held for
 * three quarters of its length followed by a breath, and releases that are never cut.
 * Everything is deterministic: there is no randomness, so the same score always sounds the same.
 */
import {heldTimeline} from './tintinnabuli';
import type {Instrument} from './tintinnabuli';

export const STYLE = {dynamics: .15, timing: .008, cadence: .018, swell: .35, legato: .03, hold: .75} as const;

export interface ScoreNote {voice: string; midi: number; start: number; beats: number; phrase: number; fermata: boolean; element?: number}
export interface Sound {
 voice: string; midi: number; element?: number;
 /** Onset and key-down length in seconds. */
 time: number; hold: number;
 /** 0..1 before the instrument's own level. */
 gain: number;
 attack: number;
 /** Release after the key (or the pedal) lets go, in seconds; Infinity means let the sample ring out. */
 release: number;
 /** Swell depth for held tones (bowed and sung). */
 swell: number;
}
export interface Instrumentation {attack: number; release: number; sustained: boolean; ringing: boolean; pedal: boolean}

export const INSTRUMENT: Record<Instrument, Instrumentation> = {
 // Piano: pedal, damper release never shorter than 0.4 s.
 piano: {attack: .004, release: .6, sustained: false, ringing: false, pedal: true},
 // Tubular bells: laissez vibrer, the sample (up to 8 s) rings out.
 bells: {attack: .002, release: Infinity, sustained: false, ringing: true, pedal: false},
 strings: {attack: .12, release: .8, sustained: true, ringing: false, pedal: false},
 choir: {attack: .16, release: .8, sustained: true, ringing: false, pedal: false},
};

/** Level of a held tone t seconds after its onset (live_performance.note_shape). */
export function noteShape(t: number, seconds: number, swell: number): number {
 if (seconds < .6 || !swell) return 1;
 const rise = Math.min(.35 * seconds, 1.2), fall = Math.min(.4 * seconds, 1.8);
 if (t < rise) return 1 - swell / 2 * Math.cos(Math.PI / 2 * t / rise);
 if (t > seconds - fall) return 1 - swell * Math.sin(Math.PI / 2 * Math.min(1, (t - seconds + fall) / fall));
 return 1;
}

/**
 * Turn written notes into sounds.
 * pedal: "hold" keeps the piano pedal down for the whole excerpt (Für Alina, bars 1-11);
 * "phrase" changes it at every new phrase, just after the new phrase's first note.
 */
export function perform(notes: ScoreNote[], bpm: number, instrument: Instrument, pedal: 'hold' | 'phrase' = 'phrase'): {sounds: Sound[]; seconds: number} {
 const spec = INSTRUMENT[instrument];
 const beat = 60 / bpm;
 const timeline = heldTimeline(notes).sort((a, b) => a.at - b.at || a.voice.localeCompare(b.voice));
 if (!timeline.length) return {sounds: [], seconds: 0};
 // Phrase spans in held beats.
 const spans = new Map<number, [number, number]>();
 for (const n of timeline) {const s = spans.get(n.phrase); spans.set(n.phrase, s ? [Math.min(s[0], n.at), Math.max(s[1], n.at + n.held)] : [n.at, n.at + n.held])}
 const phaseOf = (phrase: number, at: number) => {const [a, b] = spans.get(phrase)!; return b > a ? Math.min(1, Math.max(0, (at - a) / (b - a))) : 0};
 // Slight slowing towards the phrase end, endpoints fixed: d(time)/d(beat) grows from 1-a to 1+a.
 const a = Math.min(.3, STYLE.cadence * 8);
 const warp = (phrase: number, at: number) => {const [s, e] = spans.get(phrase)!; const L = e - s; if (L <= 0) return at; const f = (at - s) / L; return s + L * (f - a * f * (1 - f))};
 const seconds = (phrase: number, at: number) => warp(phrase, at) * beat;
 const voices = [...new Set(timeline.map(n => n.voice))];
 const sounds: Sound[] = [];
 for (const voice of voices) {
  const line = timeline.filter(n => n.voice === voice);
  line.forEach(n => {
   // The next onset in this voice: notes of a chord written in one voice (a drone fifth) start
   // together and must not be read as a legato step from one to the other.
   const next = line.find(x => x.at > n.at + 1e-6);
   const phase = phaseOf(n.phrase, n.at);
   // Agogic motion: zero at phrase boundaries, a few milliseconds inside, equal for equal onsets.
   const jitter = STYLE.timing * Math.sin(n.at * 2.39996323) * Math.sin(Math.PI * phase);
   const time = Math.max(0, seconds(n.phrase, n.at) + jitter);
   const end = seconds(n.phrase, n.at + n.held);
   const lastInPhrase = !next || next.phrase !== n.phrase || next.at > n.at + n.held + 1e-6;
   let hold: number;
   // Three quarters sound, the rest is a breath; a long held tone (a drone under a whole
   // excerpt) breathes for at most one beat instead of falling silent for a quarter of its length.
   if (lastInPhrase) hold = (end - time) - Math.min((end - time) * (1 - STYLE.hold), beat);
   else hold = Math.max(.05, seconds(next.phrase, next.at) + STYLE.legato - time); // legato join
   const gain = (1 + STYLE.dynamics * Math.sin(Math.PI * phase)) / (1 + STYLE.dynamics) * (voice === 'T' ? .82 : voice === 'D' ? .85 : 1);
   let release = spec.release;
   if (spec.pedal) {
    // The key lets go, the pedal keeps the string sounding until it changes.
    const pedalUp = pedal === 'hold' ? Infinity : (() => {
     const following = timeline.find(x => x.phrase !== n.phrase && x.at >= n.at + n.held - 1e-6);
     return following ? seconds(following.phrase, following.at) + .08 : Infinity;
    })();
    hold = pedalUp === Infinity ? Infinity : Math.max(hold, pedalUp - time);
   }
   if (spec.ringing) {hold = Infinity; release = Infinity}
   sounds.push({voice, midi: n.midi, element: n.element, time, hold, gain, attack: spec.attack, release, swell: spec.sustained ? STYLE.swell : 0});
  });
 }
 const last = timeline.at(-1)!;
 return {sounds: sounds.sort((x, y) => x.time - y.time), seconds: seconds(last.phrase, last.at + last.held)};
}
