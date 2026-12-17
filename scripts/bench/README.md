# Audio preparation benchmark

These scripts reproduce [docs/research/audio-preparation-benchmark.md](../../docs/research/audio-preparation-benchmark.md). Generated audio and outputs go to `bench-data/`, which is gitignored. Every run is capped at 10 minutes (`BENCH_TIMEOUT`, in seconds).

## Setup

Run these from the repository root, in Git Bash on Windows.

```sh
# Python 3.11 environment with CUDA 12.8 PyTorch (about 3 GB). onnxruntime-gpu 1.24+
# expects CUDA 13, so pin 1.23.2.
python3.11 -m venv .venv-bench
.venv-bench/Scripts/python -m pip install "audio-separator[gpu]" demucs soundfile psutil "onnxruntime-gpu==1.23.2"
.venv-bench/Scripts/python -m pip install --force-reinstall --no-deps torch torchvision torchaudio \
  --index-url https://download.pytorch.org/whl/cu128

# onnxruntime-node for the JavaScript-only pipeline (not a project dependency)
npm install --no-save onnxruntime-node
```

## Material

```sh
python scripts/bench/synth.py   # synthetic songs with known pitch -> bench-data/synthetic

# MUSDB18 7-second clips (research use; see the dataset terms)
mkdir -p bench-data/musdb && curl -L -o bench-data/musdb/musdb18-7.zip \
  "https://zenodo.org/records/3270814/files/MUSDB18-7-STEMS.zip?download=1"
unzip -q bench-data/musdb/musdb18-7.zip -d bench-data/musdb/raw
python scripts/bench/musdb.py "$PWD/node_modules/ffmpeg-static/ffmpeg.exe"
```

## Runs

| Script | Measures |
| --- | --- |
| `run-separation.sh` | Python separation (`separate.py`, audio-separator) for each model on GPU and CPU |
| `run-js-separation.sh` | JavaScript-only MDX-Net separation (`mdx-node.js`) with onnxruntime-node CPU, DirectML and WebGPU |
| `browser-prepare.js <audio>...` | The app's in-browser decode and pitch extraction in headless Edge and Chrome |
| `score.js > bench-data/out/quality.json` | SDR and pitch accuracy of every stem, scored with the app's extractor |
| `evaluate-pitch.js <audio> [--truth t.json \| --reference clean.wav]` | Pitch accuracy of a single file |
