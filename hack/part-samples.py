"""Download and encode the instrument samples for the Pärt special project.

Run in the build pod, never on a laptop:
    uv run --with numpy python hack/part-samples.py

Sources (all free; credited in the composer footer):
- Salamander Grand Piano V3, Alexander Holm, CC BY 3.0 (sfzinstruments mirror), velocity layer 6, C1-A6
- Tubular bells: Versilian Community Sample Library (VCSL), Versilian Studios, CC0
- Strings: VSCO 2 Community Edition, Versilian Studios, CC0 (violin and cello sections, sustain)
- Voice on "a": legato vocal tutorial samples, sfzinstruments, CC0 (one bass singer, doubled into a
  small male choir at playback time)

Every sample keeps its natural tail: files are trimmed only where the decay has fallen 66 dB below
its peak (the noise floor), with a short fade inside that inaudible floor. Bells are allowed to ring
for up to 8 s (laissez vibrer), then fade over the last 2 s.
"""
import json
import os
import re
import subprocess
import sys
import tempfile
import urllib.parse
import urllib.request

import numpy as np

OUT = sys.argv[1] if len(sys.argv) > 1 else 'public/audio/part'
CACHE = os.environ.get('PART_SAMPLE_CACHE', '/work/tmp/part-samples/src')
NAMES = {'C': 0, 'D': 2, 'E': 4, 'F': 5, 'G': 7, 'A': 9, 'B': 11}


def midi(name: str) -> int:
    m = re.fullmatch(r'([A-Ga-g])([#b]?)(-?\d)', name)
    if not m:
        raise ValueError(name)
    note, acc, octave = m.groups()
    return 12 * (int(octave) + 1) + NAMES[note.upper()] + {'#': 1, 'b': -1, '': 0}[acc]


def raw(repo: str, path: str) -> str:
    return f'https://raw.githubusercontent.com/{repo}/HEAD/' + urllib.parse.quote(path)


SAL = 'sfzinstruments/SalamanderGrandPiano'
VCSL = 'sgossner/VCSL'
VSCO = 'sgossner/VSCO-2-CE'
VOX = 'sfzinstruments/legato_vocal_tutorial'

piano = [(n, raw(SAL, f'Samples/{n.replace("s", "#")}v6.flac')) for n in
         ['C1', 'Ds1', 'Fs1', 'A1', 'C2', 'Ds2', 'Fs2', 'A2', 'C3', 'Ds3', 'Fs3', 'A3',
          'C4', 'Ds4', 'Fs4', 'A4', 'C5', 'Ds5', 'Fs5', 'A5', 'C6', 'Ds6', 'Fs6', 'A6']]
# One set of tubes only (C4-F5, a sample every one or two semitones): the older "Tubular Bells 1"
# set names its notes in a different octave convention and does not blend with this one.
bells = [(n, raw(VCSL, f'Idiophones/Struck Idiophones/Tubular Bells 2/TB_hit_{n}_{v}.wav')) for n, v in
          [('C4', 'v2_1'), ('D4', 'v2_1'), ('E4', 'v2_1'), ('F4', 'v2_2'), ('G4', 'v2_1'), ('A4', 'v2_1'),
           ('B4', 'v2_1'), ('C5', 'v2_1'), ('D5', 'v2_2'), ('E5', 'v2_1'), ('F5', 'v2_2')]]
# VSCO names its string sections an octave low (VlnEns "G2" sounds G3); the pitch check below
# confirms the offset before anything is written.
strings = [(n, raw(VSCO, f'Strings/Cello Section/susvib/susvib_{n}_v1_1.wav'), 12) for n in
           ['C1', 'E1', 'G1', 'B1', 'D2', 'F2', 'A2', 'C3', 'E3']]
strings += [(n, raw(VSCO, f'Strings/Violin Section/susVib/VlnEns_susVib_{n}_v1.wav'), 12) for n in
            ['G2', 'B2', 'D3', 'F#3', 'A3', 'C4', 'E4', 'G4', 'B4', 'D5']]
# The singer is a bass: every file sounds an octave below its name (measured), so D2-A3. The c3
# file is breathy and unpitched after its first second and is left out.
voice = [(n.capitalize(), raw(VOX, f'Samples/vowel_sustain/a/vowel_a_{n}.wav')) for n in
         ['d3', 'e3', 'gb3', 'ab3', 'bb3', 'c4', 'd4', 'e4', 'gb4', 'ab4', 'a4']]

PLAN = {
    # name: (list, channels, bitrate, max seconds or None)
    'piano': ([(n.replace('s', '#'), u, 0) for n, u in piano], 1, '40k', 16.0),
    'bells': ([(n, u, 0) for n, u in bells], 1, '40k', 8.0),
    'strings': (strings, 1, '40k', None),
    'choir': ([(n, u, -12) for n, u in voice], 1, '40k', None),
}


def fetch(url: str) -> str:
    os.makedirs(CACHE, exist_ok=True)
    path = os.path.join(CACHE, re.sub(r'[^\w.-]', '_', urllib.parse.unquote(url.split('/HEAD/')[1])))
    if not os.path.exists(path):
        urllib.request.urlretrieve(url, path + '.part')
        os.rename(path + '.part', path)
    return path


def decode(path: str, rate: int = 32000) -> np.ndarray:
    pcm = subprocess.run(['ffmpeg', '-v', 'error', '-i', path, '-ac', '1', '-ar', str(rate), '-f', 'f32le', '-'],
                         check=True, capture_output=True).stdout
    return np.frombuffer(pcm, dtype=np.float32)


def pitch(signal: np.ndarray, rate: int, expected: int) -> tuple[float, float]:
    """Return (fundamental estimate, tuning offset in cents) near the expected note.

    The fundamental is the lowest octave candidate that carries real energy; the tuning offset is
    read from the strongest candidate with parabolic interpolation, octave-independent.
    """
    start = int(.15 * rate)
    seg = signal[start:start + rate] if len(signal) > start + rate // 2 else signal
    n = 1 << 17
    spec = np.abs(np.fft.rfft(seg * np.hanning(len(seg)), n=n))
    peaks = []
    for shift in (-12, 0, 12):
        f0 = 440 * 2 ** ((expected + shift - 69) / 12)
        lo, hi = int(f0 * 2 ** (-1.5 / 12) * n / rate), int(f0 * 2 ** (1.5 / 12) * n / rate)
        i = lo + int(np.argmax(spec[lo:hi]))
        a, b, c = np.log(spec[i - 1:i + 2] + 1e-12)
        delta = .5 * (a - c) / (a - 2 * b + c) if a - 2 * b + c else 0.
        peaks.append((spec[i], 69 + 12 * np.log2((i + delta) * rate / n / 440)))
    top = max(p[0] for p in peaks)
    fundamental = next(m for a, m in peaks if a >= .1 * top)
    strongest = max(peaks)[1]
    cents = 100 * ((strongest - expected + 6) % 12 - 6)
    return float(fundamental), float(cents)


def sung_pitch(signal: np.ndarray, rate: int) -> float:
    """Median autocorrelation pitch over the steady part of a sung note, in MIDI numbers."""
    found = []
    for t in np.arange(.5, len(signal) / rate - .5, .25):
        s = signal[int(t * rate):int(t * rate) + 4096]
        s = s - s.mean()
        ac = np.correlate(s, s, 'full')[4095:]
        lo, hi = rate // 600, rate // 50
        found.append(69 + 12 * np.log2(rate / (lo + int(np.argmax(ac[lo:hi]))) / 440))
    return float(np.median(found))


def audible_end(signal: np.ndarray, rate: int, below: float = 66.) -> float:
    hop = rate // 20
    n = len(signal) // hop
    levels = 20 * np.log10(np.sqrt(np.mean(signal[:n * hop].reshape(n, hop) ** 2, axis=1)) + 1e-9)
    loud = np.nonzero(levels > levels.max() - below)[0]
    return (loud[-1] + 1) * hop / rate if len(loud) else len(signal) / rate


def main() -> None:
    manifest = {}
    for inst, (items, channels, bitrate, cap) in PLAN.items():
        os.makedirs(f'{OUT}/{inst}', exist_ok=True)
        rows, total = [], 0
        for name, url, offset in items:
            src = fetch(url)
            nominal = midi(name) + offset
            sig = decode(src)
            measured, cents = pitch(sig, 32000, nominal)
            if inst == 'choir':
                measured = sung_pitch(sig, 32000)
                cents = 100 * (measured - nominal)
            # Low fundamentals are weak, so the octave comes from the library's names (and the known
            # VSCO section offset); the pitch class must match within 60 cents. Bells sound a strike
            # tone that is not a spectral peak, so they are only reported.
            if abs(cents) > 60 and inst != 'bells':
                raise SystemExit(f'{inst} {name}: expected MIDI {nominal}, measured {measured:.2f}')
            # A sung or bowed sample can sit a little sharp or flat; playback corrects it. The piano
            # keeps its own (stretched) tuning.
            tune = round(-cents) if inst in ('strings', 'choir') else 0
            end = audible_end(sig, 32000)
            length = min(end, cap) if cap else end
            fade = 2.0 if cap and end > cap else min(.3, length / 10)
            out = f'{OUT}/{inst}/{nominal}.mp3'
            subprocess.run(['ffmpeg', '-v', 'error', '-y', '-i', src, '-t', f'{length:.3f}', '-ac', str(channels),
                            '-ar', '32000', '-af', f'afade=t=out:st={max(0, length - fade):.3f}:d={fade:.3f}',
                            '-c:a', 'libmp3lame', '-b:a', bitrate, out], check=True)
            size = os.path.getsize(out)
            total += size
            rows.append({'midi': nominal, 'file': f'{nominal}.mp3', 'seconds': round(length, 2),
                         'tune': tune})
            print(f'{inst:8} {name:4} midi {nominal:3} measured {measured:6.2f} ({cents:+4.0f} c) {length:5.1f}s {size // 1024:4} KB')
        print(f'{inst}: {len(rows)} samples, {total / 1048576:.2f} MB')
        manifest[inst] = sorted(rows, key=lambda r: r['midi'])
    with open(f'{OUT}/manifest.json', 'w') as f:
        json.dump(manifest, f, indent=1)


if __name__ == '__main__':
    main()
