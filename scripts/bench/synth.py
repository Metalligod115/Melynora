"""Generate synthetic songs with a known lead-vocal pitch for the preparation benchmark.

Each song gets mix.wav (stereo), vocals.wav, accompaniment.wav and truth.json, which
holds the lead's pitch at every 50 ms frame centre (null where the lead is silent) and
the frames where a second voice sings a harmony.

Usage: python scripts/bench/synth.py [out-dir]   (default: bench-data/synthetic)
"""
import json
import sys
from pathlib import Path

import numpy as np
import soundfile

RATE = 44100
FRAME = 0.05
TAU = 2 * np.pi
# Formant centres and bandwidths (Hz) for a few sung vowels.
VOWELS = {
    "a": [(800, 80), (1150, 90), (2900, 120)],
    "e": [(400, 70), (2000, 100), (2600, 120)],
    "o": [(450, 70), (800, 80), (2830, 100)],
    "u": [(325, 50), (700, 60), (2530, 120)],
}


def midi_hz(midi):
    return 440.0 * 2 ** ((midi - 69) / 12)


def formant_gain(freqs, vowel):
    gain = np.full_like(freqs, 0.04)
    for centre, width in VOWELS[vowel]:
        gain += 1 / (1 + ((freqs - centre) / width) ** 2)
    return gain


def voice(f0, vowel, rng, breath=0.02):
    """Additive glottal-like source shaped by vowel formants, following the f0 curve."""
    phase = np.cumsum(TAU * f0 / RATE)
    out = np.zeros_like(f0)
    mean_f0 = float(np.mean(f0))
    for harmonic in range(1, int(5000 / mean_f0)):
        freq = harmonic * mean_f0
        amplitude = harmonic ** -1.1 * formant_gain(np.array([freq]), vowel)[0]
        out += amplitude * np.sin(harmonic * phase + rng.uniform(0, TAU))
    out /= max(1e-9, np.max(np.abs(out)))
    return out + breath * rng.standard_normal(len(out))


def melody_notes(rng, low, high, beats, bpm, harmony_from=None):
    """Phrases of 1-2 beat notes separated by rests, stepping mostly by small intervals."""
    beat = 60 / bpm
    notes, time, midi = [], 2 * beat, (low + high) // 2
    scale = [0, 2, 4, 5, 7, 9, 11]
    allowed = [m for m in range(low, high + 1) if (m - low) % 12 in scale]
    while time < beats * beat - 3 * beat:
        for _ in range(rng.integers(3, 7)):
            step = rng.choice([-2, -1, -1, 0, 1, 1, 2, 3, -3])
            index = int(np.clip(np.searchsorted(allowed, midi) + step, 0, len(allowed) - 1))
            midi = allowed[index]
            length = rng.choice([0.5, 1, 1, 1.5, 2]) * beat
            if time + length > (beats - 1) * beat:
                break
            notes.append({"start": time, "end": time + length * 0.94, "midi": int(midi),
                          "vowel": str(rng.choice(list(VOWELS))), "legato": bool(rng.random() < 0.4)})
            time += length
        time += rng.choice([1, 2]) * beat
    return notes


def render_lead(notes, total, rng):
    track = np.zeros(int(total * RATE))
    f0_truth = np.zeros(int(total * RATE))
    for i, note in enumerate(notes):
        start, end = int(note["start"] * RATE), int(note["end"] * RATE)
        length = end - start
        t = np.arange(length) / RATE
        target = midi_hz(note["midi"])
        cents = np.zeros(length)
        # Scoop into the note from below, or glide from the previous legato note.
        prev = notes[i - 1] if i else None
        if note["legato"] and prev and note["start"] - prev["end"] < 0.1:
            cents += 100 * (prev["midi"] - note["midi"]) * np.exp(-t / 0.04)
        else:
            cents -= 60 * np.exp(-t / 0.05)
        # Delayed vibrato and slow drift.
        depth = 35 * np.clip((t - 0.3) / 0.3, 0, 1)
        cents += depth * np.sin(TAU * rng.uniform(5, 6.2) * t + rng.uniform(0, TAU))
        cents += 6 * np.sin(TAU * 0.7 * t + rng.uniform(0, TAU))
        f0 = target * 2 ** (cents / 1200)
        envelope = np.minimum.reduce([np.ones(length), t / 0.03, (length - np.arange(length)) / RATE / 0.06])
        envelope *= 0.75 + 0.25 * np.sin(TAU * 0.5 * t / max(t[-1], 1e-3) * 0.5)
        track[start:end] += 0.3 * envelope * voice(f0, note["vowel"], rng)
        f0_truth[start:end] = np.where(envelope > 0.2, f0, 0)
    return track, f0_truth


def pluck(track, start, length, hz, volume, decay=2.5, bright=0.35):
    a, n = int(start * RATE), int(length * RATE)
    n = min(n, len(track) - a)
    t = np.arange(n) / RATE
    env = np.minimum(1, t / 0.008) * np.exp(-decay * t) * np.minimum(1, (n - np.arange(n)) / RATE / 0.05)
    p = TAU * hz * t
    track[a:a + n] += volume * env * (np.sin(p) + bright * np.sin(2 * p) + 0.15 * np.sin(3 * p) + 0.08 * np.sin(5 * p))


def render_backing(total, bpm, root, rng):
    beat = 60 / bpm
    left, right = np.zeros(int(total * RATE)), np.zeros(int(total * RATE))
    progression = [[0, 4, 7], [-3, 0, 4], [-7, -3, 0], [-5, -1, 2]]
    bar = 0
    while bar * 4 * beat < total:
        chord = progression[bar % 4]
        start = bar * 4 * beat
        for k, interval in enumerate(chord):
            for hit in range(4):
                target = left if k % 2 else right
                pluck(target, start + hit * beat, beat * 0.95, midi_hz(root + 12 + interval), 0.07, decay=1.8)
                pluck(left if k % 2 == 0 else right, start + hit * beat, beat * 0.95,
                      midi_hz(root + 12 + interval), 0.035, decay=1.8)
        for hit in range(8):
            bass = midi_hz(root - 12 + chord[0])
            for side in (left, right):
                pluck(side, start + hit * beat / 2, beat / 2 * 0.9, bass, 0.12, decay=4, bright=0.6)
        for b in range(4):
            t0 = int((start + b * beat) * RATE)
            n = min(int(0.12 * RATE), len(left) - t0)
            if n <= 0:
                continue
            t = np.arange(n) / RATE
            kick = 0.5 * np.sin(TAU * (50 + 90 * np.exp(-t / 0.02)) * t) * np.exp(-t / 0.08)
            hat = 0.05 * rng.standard_normal(n) * np.exp(-t / 0.015)
            snare = (0.18 * rng.standard_normal(n) * np.exp(-t / 0.05)) if b % 2 else 0
            for side in (left, right):
                side[t0:t0 + n] += (kick if b % 2 == 0 else 0) + snare + hat
        bar += 1
    return np.stack([left, right], axis=1)


def frames(f0_truth, total):
    out = []
    for index in range(int(np.ceil(total / FRAME))):
        centre = int((index + 0.5) * FRAME * RATE)
        window = f0_truth[max(0, centre - 220):centre + 220]
        out.append(float(window[len(window) // 2]) if window.size and np.all(window > 0) else None)
    return out


def make_song(out, name, seed, low, high, bpm, beats, root, harmony_bars=None):
    rng = np.random.default_rng(seed)
    total = beats * 60 / bpm
    notes = melody_notes(rng, low, high, beats, bpm)
    lead, f0_truth = render_lead(notes, total, rng)
    harmony = np.zeros_like(lead)
    harmony_frames = []
    if harmony_bars:
        start_s, end_s = (b * 4 * 60 / bpm for b in harmony_bars)
        upper = [dict(n, midi=n["midi"] + 4) for n in notes if start_s <= n["start"] < end_s]
        harmony, harmony_f0 = render_lead(upper, total, rng)
        harmony *= 0.8
        harmony_frames = [i for i, hz in enumerate(frames(harmony_f0, total)) if hz]
    vocals = np.stack([lead + harmony, lead + harmony], axis=1)
    backing = render_backing(total, bpm, root, rng)
    peak = max(np.max(np.abs(vocals + backing)), 1e-9) / 0.9
    directory = out / name
    directory.mkdir(parents=True, exist_ok=True)
    soundfile.write(directory / "vocals.wav", vocals / peak, RATE, subtype="PCM_16")
    soundfile.write(directory / "accompaniment.wav", backing / peak, RATE, subtype="PCM_16")
    soundfile.write(directory / "mix.wav", (vocals + backing) / peak, RATE, subtype="PCM_16")
    truth = {"frameSeconds": FRAME, "duration": total, "lead": frames(f0_truth, total),
             "harmonyFrames": harmony_frames, "notes": notes}
    (directory / "truth.json").write_text(json.dumps(truth))
    print(f"{name}: {total:.1f}s, {len(notes)} notes")


def main():
    out = Path(sys.argv[1] if len(sys.argv) > 1 else "bench-data/synthetic")
    make_song(out, "low-voice", 1, 45, 64, 96, 72, 40)
    make_song(out, "high-voice", 2, 57, 76, 112, 84, 45, harmony_bars=(12, 18))
    make_song(out, "long-song", 3, 52, 72, 104, 416, 43, harmony_bars=(40, 48))


if __name__ == "__main__":
    main()
