/**
 * A small Web Audio sampler for the score sheets and the melody composer.
 * Samples (one every one to three semitones, see hack/part-samples.py) are loaded on the first
 * play only and pitch-shifted by playbackRate in between. A generated hall impulse response lets
 * every sound die away in a space; nothing is cut: a stop fades the whole hall out slowly.
 */
import type {Instrument} from './tintinnabuli';
import {noteShape, type Sound} from './performance';

interface Sample {midi: number; file: string; seconds: number; tune: number}
type Manifest = Record<Instrument, Sample[]>;

const BASE = '/audio/part';
let ctx: AudioContext | undefined;
let manifest: Promise<Manifest> | undefined;
const banks = new Map<Instrument, Promise<{sample: Sample; buffer: AudioBuffer}[]>>();
let hall: {input: GainNode; dry: GainNode; wet: GainNode} | undefined;

/** Level per instrument so the four timbres sit at a similar loudness. */
const LEVEL: Record<Instrument, number> = {piano: .9, bells: .55, strings: .7, choir: .75};
const WET: Record<Instrument, number> = {piano: .32, bells: .4, strings: .36, choir: .42};

export function context(): AudioContext {
 if (!ctx) {
  const AC = window.AudioContext ?? (window as unknown as {webkitAudioContext: typeof AudioContext}).webkitAudioContext;
  ctx = new AC({latencyHint: 'playback'});
 }
 return ctx;
}

/** Exponentially decaying stereo noise, darker as it fades: a hall of about 3.4 s. */
function impulse(c: BaseAudioContext, seconds = 3.4): AudioBuffer {
 const rate = c.sampleRate, length = Math.floor(rate * seconds);
 const ir = c.createBuffer(2, length, rate);
 let seed = 0x9e3779b9;
 const noise = () => {seed ^= seed << 13; seed ^= seed >>> 17; seed ^= seed << 5; return ((seed >>> 0) / 4294967296) * 2 - 1};
 for (let ch = 0; ch < 2; ch++) {
  const data = ir.getChannelData(ch);
  let low = 0;
  const pre = Math.floor(.022 * rate);
  for (let i = pre; i < length; i++) {
   const t = (i - pre) / rate;
   const k = Math.min(.92, .25 + t * .25); // one-pole low-pass that closes as the tail goes on
   low = low * k + noise() * (1 - k);
   data[i] = low * Math.exp(-t * 6.9 / seconds) * 2.2;
  }
 }
 return ir;
}

function chain(c: AudioContext) {
 if (hall) return hall;
 const input = c.createGain(), dry = c.createGain(), wet = c.createGain();
 const reverb = c.createConvolver();reverb.buffer = impulse(c);
 const master = c.createDynamicsCompressor();
 master.threshold.value = -14;master.knee.value = 12;master.ratio.value = 3;master.attack.value = .02;master.release.value = .4;
 input.connect(dry).connect(master);input.connect(reverb).connect(wet).connect(master);master.connect(c.destination);
 hall = {input, dry, wet};
 return hall;
}

async function loadManifest(): Promise<Manifest> {
 return manifest ??= fetch(`${BASE}/manifest.json`).then(r => {if (!r.ok) throw Error('Sample manifest unavailable'); return r.json()});
}

export function load(instrument: Instrument): Promise<{sample: Sample; buffer: AudioBuffer}[]> {
 let bank = banks.get(instrument);
 if (!bank) {
  const c = context();
  bank = loadManifest().then(m => Promise.all(m[instrument].map(async sample => {
   const r = await fetch(`${BASE}/${instrument}/${sample.file}`);
   if (!r.ok) throw Error(`Sample ${instrument}/${sample.file} unavailable`);
   return {sample, buffer: await c.decodeAudioData(await r.arrayBuffer())};
  })));
  bank.catch(() => banks.delete(instrument));
  banks.set(instrument, bank);
 }
 return bank;
}

/** setMix: which voice families sound (M-voices, or T-voice and drone), crossfaded over 0.4 s. */
export interface Playback {stop(fade?: number): void; setMix(mix: {m: boolean; t: boolean}, immediate?: boolean): void; done: Promise<void>; startedAt: number}

/** Schedule sounds; returns a handle that fades out on stop. */
export async function play(instrument: Instrument, sounds: Sound[], tailSeconds: number): Promise<Playback> {
 const c = context();
 if (c.state === 'suspended') await c.resume();
 const bank = await load(instrument);
 const {input, dry, wet} = chain(c);
 dry.gain.value = 1;wet.gain.value = WET[instrument];
 const out = c.createGain();out.gain.value = LEVEL[instrument];out.connect(input);
 const groups = {m: c.createGain(), t: c.createGain()};
 groups.m.connect(out);groups.t.connect(out);
 const t0 = c.currentTime + .12;
 const sources: AudioScheduledSourceNode[] = [];
 let last = 0;
 const nearest = (midi: number) => bank.reduce((best, s) => Math.abs(s.sample.midi - midi) < Math.abs(best.sample.midi - midi) ? s : best);
 const voiceLayers = instrument === 'choir' ? [{cents: 0, delay: 0, gain: .62}, {cents: -7, delay: .019, gain: .48}, {cents: 6, delay: .037, gain: .44}] : [{cents: 0, delay: 0, gain: 1}];
 for (const s of sounds) {
  const {sample, buffer} = nearest(s.midi);
  for (const layer of voiceLayers) {
   const rate = 2 ** ((s.midi - sample.midi + (sample.tune + layer.cents) / 100) / 12);
   const length = buffer.duration / rate; // seconds the sample lasts at this pitch
   const start = t0 + s.time + layer.delay;
   const keyUp = Number.isFinite(s.hold) ? start + s.hold : Infinity;
   const natural = start + length;
   const sustained = instrument === 'strings' || instrument === 'choir';
   // Key-up plus five release time constants; a sustained sample can be relayed past its own end.
   const stopAt = Number.isFinite(s.release) && (keyUp < natural || sustained) ? (sustained ? keyUp + s.release * 5 : Math.min(natural, keyUp + s.release * 5)) : natural;
   const env = c.createGain();env.connect(s.voice.startsWith('M') ? groups.m : groups.t);
   const peak = s.gain * layer.gain;
   env.gain.setValueAtTime(0, start);
   env.gain.linearRampToValueAtTime(peak, start + s.attack);
   // Held tones of bowed and sung instruments open after the attack and fade before the release.
   if (s.swell && Number.isFinite(s.hold) && s.hold > .6) {
    const steps = Math.max(8, Math.ceil(s.hold * 20));
    const curve = new Float32Array(steps).map((_, i) => peak * noteShape(i / (steps - 1) * s.hold, s.hold, s.swell));
    env.gain.setValueCurveAtTime(curve, start + s.attack + .001, Math.max(.05, s.hold - s.attack - .002));
   }
   if (Number.isFinite(s.release) && Number.isFinite(keyUp) && (keyUp < natural || sustained)) env.gain.setTargetAtTime(0, keyUp, s.release / 4);
   // Sustained samples shorter than the note are relayed with an equal-power crossfade into a
   // fresh copy that enters after its own attack.
   const cross = .6, entry = Math.min(.8, buffer.duration / 3);
   let at = start, offset = 0, first = true;
   while (true) {
    const segment = Math.max(1, (buffer.duration - offset) / rate - 1.6);
    const src = c.createBufferSource();src.buffer = buffer;src.playbackRate.value = rate;
    const g = c.createGain();src.connect(g).connect(env);
    if (!first) {g.gain.setValueAtTime(0, at);g.gain.linearRampToValueAtTime(1, at + cross)}
    const relay = Number.isFinite(stopAt) && stopAt > at + segment + cross && instrument !== 'piano' && instrument !== 'bells';
    src.start(at, offset);
    if (relay) {g.gain.setValueAtTime(1, at + segment);g.gain.linearRampToValueAtTime(0, at + segment + cross);src.stop(at + segment + cross + .05)}
    else src.stop(Math.max(at + .05, stopAt));
    sources.push(src);
    last = Math.max(last, relay ? at + segment + cross : stopAt);
    if (!relay) break;
    at += segment;offset = entry;first = false;
   }
  }
 }
 const end = Math.max(last, t0 + (sounds.at(-1)?.time ?? 0)) + tailSeconds;
 let finish!: () => void;
 const done = new Promise<void>(r => {finish = r});
 const timer = setTimeout(() => {out.disconnect();finish()}, (end - c.currentTime) * 1000 + 200);
 return {
  startedAt: t0,
  done,
  setMix(mix, immediate = false) {
   const now = c.currentTime;
   for (const k of ['m', 't'] as const) {
    const g = groups[k].gain;g.cancelScheduledValues(now);
    if (immediate) g.setValueAtTime(mix[k] ? 1 : 0, now);else {g.setValueAtTime(g.value, now);g.linearRampToValueAtTime(mix[k] ? 1 : 0, now + .4)}
   }
  },
  stop(fade = 1.6) {
   const now = c.currentTime;
   out.gain.cancelScheduledValues(now);out.gain.setValueAtTime(out.gain.value, now);out.gain.setTargetAtTime(0, now, fade / 4);
   for (const s of sources) {try {s.stop(now + fade + .1)} catch {/* already stopped */}}
   clearTimeout(timer);setTimeout(() => {out.disconnect();finish()}, (fade + .2) * 1000);
  },
 };
}
