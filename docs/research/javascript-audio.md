# JavaScript-first audio processing candidates

## Findings

- Spotify's [Basic Pitch TypeScript](https://github.com/spotify/basic-pitch-ts) is an Apache-2.0 audio-to-MIDI transcription library. Its package includes model files and TensorFlow.js dependencies ([package manifest](https://github.com/spotify/basic-pitch-ts/blob/main/package.json)). Evaluate its note and pitch-bend output on isolated vocals; MIDI transcription does not establish continuous pitch accuracy or confidence calibration.
- [ONNX Runtime Node bindings](https://onnxruntime.ai/docs/get-started/with-javascript/node.html) offer a JavaScript inference runtime for compatible ONNX models, with platform-dependent execution providers. An appropriate separation model, preprocessing and postprocessing pipeline still need to be selected and verified; the runtime alone does not separate vocals. Check model weights, conversion compatibility and licenses independently.
- [Demucs](https://github.com/facebookresearch/demucs) provides a Python/PyTorch separation baseline and CPU execution; GPU acceleration has hardware requirements. A Python worker is a fallback if a JavaScript pipeline cannot meet agreed quality or resource limits. This is not evidence that an arbitrary ONNX export matches the Python model.

## Validation before selection

On the actual host hardware, compare candidate outputs on permitted representative recordings: stem artifacts, target pitch and voiced-region confidence against references, preparation time, peak memory and concurrent-job behavior. Test overlapping singers separately. Confirm package and model-weight licenses and redistribution terms, platform support, and any acceleration dependencies. No benchmark or runtime integration was performed for this research; no promise of acceptable performance is established.