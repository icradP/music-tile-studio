"""Rebuild the eight individual tile recordings from the 2026-12-12 13:34:12
capture. Usage: python scripts/extract-octave.py INPUT.mp4 [OUTPUT_DIR]
Requires FFmpeg and NumPy. No synthesis or pitch shifting.
"""
import argparse
import subprocess
import wave
from pathlib import Path

import numpy as np

RATE = 48000
# Third pass, walking. Fundamental peaks measured on the unprocessed track.
NOTES = [
    ('C4', 20.459, 261.57), ('D4', 21.205, 293.76),
    ('E4', 21.895, 329.71), ('F4', 22.567, 348.96),
    ('G4', 23.290, 392.08), ('A4', 23.956, 439.52),
    ('B4', 24.619, 493.68), ('C5', 25.305, 522.28),
]


def isolate(x, hz, width, low):
    # Separate the overlapping decays of neighboring keys. Long windows resolve
    # the E/F semitone, shorter ones preserve upper partials at the attack.
    win = np.hanning(width)
    freq = np.fft.rfftfreq(width, 1 / RATE)
    harmonic = np.maximum(1, np.round(freq / hz))
    dist = freq - harmonic * hz
    sigma = RATE / width * .95 + .002 * freq
    weight = np.exp(-.5 * (dist / sigma) ** 2) * (freq < 10000)
    blend = np.clip((freq - 1080) / 480, 0, 1)
    weight *= (1 - blend) if low else blend
    out = np.zeros(len(x))
    norm = np.zeros(len(x))
    for i in range(0, len(x) - width + 1, width // 8):
        sl = slice(i, i + width)
        out[sl] += np.fft.irfft(np.fft.rfft(x[sl] * win) * weight) * win
        norm[sl] += win ** 2
    return out / np.maximum(norm, 1e-5)


def write_wav(path, x):
    with wave.open(str(path), 'wb') as fp:
        fp.setparams((1, 2, RATE, 0, 'NONE', 'not compressed'))
        fp.writeframes(np.rint(x * 32767).astype('<i2').tobytes())


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('input')
    parser.add_argument('output', type=Path, nargs='?',
                        default=Path(__file__).resolve().parents[1] / 'assets')
    args = parser.parse_args()
    audio = np.frombuffer(subprocess.check_output([
        'ffmpeg', '-nostdin', '-v', 'error', '-i', args.input, '-map', '0:a:0',
        '-ac', '1', '-ar', str(RATE), '-f', 'f32le', 'pipe:1',
    ]), dtype='<f4')
    length, pad = round(1.19 * RATE), 12288
    samples = []
    for name, start, hz in NOTES:
        i = round(start * RATE)
        raw = audio[i - pad:i + length + pad]
        if len(raw) != length + 2 * pad:
            raise ValueError('Expected the full 29-second three-pass recording')
        v = (isolate(raw, hz, 9216, True) + isolate(raw, hz, 3072, False))[pad:-pad]
        v[:240] *= np.linspace(0, 1, 240)
        v[-7200:] *= np.linspace(1, 0, 7200) ** 2
        # Verify each detected tone before writing any assets. Balance the
        # quieter upper tiles while preserving their original attack and decay.
        power = np.abs(np.fft.rfft(v[:19200] * np.hanning(19200), RATE))
        measured = np.argmax(power)
        if abs(measured - hz) > 4:
            raise ValueError(f'{name}: unexpected peak at {measured} Hz')
        rms = np.sqrt(np.mean(v[:24000] ** 2))
        v *= min(.12 / rms, .34 / np.max(np.abs(v)))
        print(f'{name}  {measured} Hz  peak {np.max(abs(v)):.3f}')
        samples.append(v)

    args.output.mkdir(parents=True, exist_ok=True)
    mix = np.zeros(round((.70 * 7 + 1.25) * RATE))
    for j, ((name, _, _), v) in enumerate(zip(NOTES, samples)):
        write_wav(args.output / f'tile-{name}.wav', v)
        i = round(.70 * RATE * j)
        mix[i:i + length] += .94 * v
    write_wav(args.output / 'C4-C5.wav', mix)


if __name__ == '__main__':
    main()
