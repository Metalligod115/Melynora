#!/usr/bin/env bash
# Run every separation candidate over the benchmark mixes. Appends one JSON line per run
# to bench-data/out/separation.jsonl and writes vocal stems next to it.
# GPU runs cover every mix; CPU runs cover the 390 s MUSDB mix only (timing does not
# change quality).
set -u
cd "$(dirname "$0")/../.."
export FFMPEG_PATH="${FFMPEG_PATH:-$PWD/node_modules/ffmpeg-static/ffmpeg.exe}"
PY=.venv-bench/Scripts/python.exe
OUT=bench-data/out
mkdir -p "$OUT"
MODELS=(
  model_bs_roformer_ep_317_sdr_12.9755.ckpt
  vocals_mel_band_roformer.ckpt
  htdemucs.yaml
  htdemucs_ft.yaml
  Kim_Vocal_2.onnx
  UVR-MDX-NET-Voc_FT.onnx
)
declare -A MIXES=(
  [musdb]=bench-data/musdb/test/mix.wav
  [low-voice]=bench-data/synthetic/low-voice/mix.wav
  [high-voice]=bench-data/synthetic/high-voice/mix.wav
)
run() { # model device mix-name
  local stem="$OUT/$3--${1%.*}--$2.wav"
  [ -f "$stem" ] && { echo "skip $stem"; return; }
  echo "== $1 $2 $3"
  "$PY" scripts/bench/separate.py "$1" "$2" "${MIXES[$3]}" "$stem" 2>>"$OUT/separation.log" \
    | sed "s/^{/{\"input\": \"$3\", /" | tee -a "$OUT/separation.jsonl"
}
for model in "${MODELS[@]}"; do
  for mix in musdb low-voice high-voice; do run "$model" cuda "$mix"; done
done
for model in "${MODELS[@]}"; do run "$model" cpu musdb; done
