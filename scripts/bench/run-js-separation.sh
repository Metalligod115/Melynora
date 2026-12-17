#!/usr/bin/env bash
# Run the JavaScript MDX-Net pipeline (scripts/bench/mdx-node.js) for each ONNX model and
# onnxruntime-node execution provider. Each run is capped at BENCH_TIMEOUT seconds.
set -u
cd "$(dirname "$0")/../.."
OUT=bench-data/out
MODELS_DIR="${SEPARATOR_MODEL_DIR:-$HOME/.cache/melynora/audio-separator-models}"
declare -A MIXES=(
  [musdb]=bench-data/musdb/test/mix.wav
  [low-voice]=bench-data/synthetic/low-voice/mix.wav
  [high-voice]=bench-data/synthetic/high-voice/mix.wav
)
for model in Kim_Vocal_2 UVR-MDX-NET-Voc_FT; do
  for device in dml webgpu cpu; do
    for mix in musdb low-voice high-voice; do
      stem="$OUT/$mix--$model-js--$device.wav"
      [ -f "$stem" ] && continue
      echo "== $model $device $mix"
      if result=$(timeout "${BENCH_TIMEOUT:-600}" node scripts/bench/mdx-node.js "$(cygpath -w "$MODELS_DIR/$model.onnx")" \
          "$device" "${MIXES[$mix]}" "$stem" 2>>"$OUT/separation-js.log"); then
        echo "{\"input\": \"$mix\", ${result#\{}" | tee -a "$OUT/separation.jsonl"
      else
        rm -f "$stem"
        echo "{\"input\": \"$mix\", \"model\": \"$model.onnx\", \"runtime\": \"onnxruntime-node\", \"device\": \"$device\", \"failed\": true}" \
          | tee -a "$OUT/separation.jsonl"
      fi
    done
  done
done
