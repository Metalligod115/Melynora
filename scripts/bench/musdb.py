"""Join the MUSDB18 7-second test clips into one mix with its true vocal stem.

Download https://zenodo.org/records/3270814/files/MUSDB18-7-STEMS.zip (research use;
see the dataset terms) and unzip it into bench-data/musdb/raw first.

Writes bench-data/musdb/test/{mix,vocals}.wav and clips.json (start/end of each clip;
clips are separated by one second of silence).

Usage: python scripts/bench/musdb.py [ffmpeg-path]
"""
import json
import subprocess
import sys
from pathlib import Path

import numpy as np
import soundfile

RATE = 44100
ROOT = Path("bench-data/musdb")


def stream(ffmpeg, path, index):
    raw = subprocess.run([ffmpeg, "-v", "error", "-i", str(path), "-map", f"0:{index}", "-f", "f32le",
                          "-ac", "2", "-ar", str(RATE), "-"], capture_output=True, check=True).stdout
    return np.frombuffer(raw, dtype=np.float32).reshape(-1, 2)


def main():
    ffmpeg = sys.argv[1] if len(sys.argv) > 1 else "ffmpeg"
    gap = np.zeros((RATE, 2), dtype=np.float32)
    mixes, vocals, clips, time = [], [], [], 0.0
    for path in sorted((ROOT / "raw" / "test").glob("*.stem.mp4")):
        mix, vocal = stream(ffmpeg, path, 0), stream(ffmpeg, path, 4)
        length = min(len(mix), len(vocal))
        mixes += [mix[:length], gap]
        vocals += [vocal[:length], gap]
        clips.append({"name": path.name.removesuffix(".stem.mp4"), "start": time, "end": time + length / RATE})
        time += length / RATE + 1
    out = ROOT / "test"
    out.mkdir(parents=True, exist_ok=True)
    soundfile.write(out / "mix.wav", np.concatenate(mixes), RATE, subtype="FLOAT")
    soundfile.write(out / "vocals.wav", np.concatenate(vocals), RATE, subtype="FLOAT")
    (out / "clips.json").write_text(json.dumps(clips, indent=1))
    print(f"{len(clips)} clips, {time:.1f}s")


if __name__ == "__main__":
    main()
