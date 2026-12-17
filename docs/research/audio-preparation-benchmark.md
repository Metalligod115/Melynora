# Audio preparation benchmark

Benchmark for [#15](https://github.com/Metalligod115/Melynora/issues/15), run on 2026-12-17. The scripts are in [`scripts/bench/`](../../scripts/bench/README.md) and the raw results are in [`audio-preparation-results/`](audio-preparation-results/).

## Host

The selected private-test host is the workspace PC:

- Windows 11, Ryzen 7 7800X3D, 48 GB RAM.
- RTX 5070 Ti, 16 GB, driver 621.47.
- Browsers: Edge 159 and Chrome 159.

## Material

| Set | What it is | Ground truth |
| --- | --- | --- |
| MUSDB18 7-second test clips | 50 real songs (research-use dataset), joined into one 390 s mix with 1 s gaps | The true vocal stem; pitch targets extracted from it by the app |
| `low-voice`, `high-voice` | Generated 45 s songs: a formant-shaped voice with scoops, vibrato and glides over chords, bass and drums. `high-voice` has a sung third above the lead for six bars | Exact lead pitch in every 50 ms frame |
| `long-song` | A generated 4-minute song, also looped to 15 minutes | Exact lead pitch |

Only the generator and the dataset download link are committed, not the audio.

## Metrics

- **Pitch:** the app's own extractor (`prepareReference`) runs on each separated stem and is compared frame by frame with the truth. All pitch percentages are shares of the frames where the lead sings.
  - **Recall:** frames where the extractor found a target.
  - **Raw:** frames where the target is within 50 cents of the true pitch.
  - **Chroma:** the same as raw, but an octave error still counts as correct.
  - **False targets:** share of the extractor's targets that fall where the lead is silent.
- **SDR:** median vocal signal-to-distortion ratio per clip, in dB (MDX-challenge definition). SDR depends on output level, so compare pitch metrics across runtimes rather than SDR.

## Results

### Without separation, real songs can't be scored

On the MUSDB mixes the extractor finds a target for only **16 %** of the frames where someone sings, and only **8.5 %** are within 50 cents. **28 %** of its targets fall on accompaniment. The synthetic mixes give 91 %, because synthetic backing is much easier to see through. Full-mix uploads therefore need separation before scoring; until then they correctly stay listening and practice only.

### Separation quality (MUSDB, 390 s)

| Model | Weights license | SDR | Recall | Raw | Chroma | False targets |
| --- | --- | ---: | ---: | ---: | ---: | ---: |
| BS-RoFormer viperx 1297 (used by PSARC import) | Not stated upstream | 11.94 | 89.9 % | 86.3 % | 87.3 % | 9.0 % |
| Mel-Band RoFormer (Kimberley Jensen) | Not stated upstream | 11.10 | 89.3 % | 85.3 % | 86.3 % | 11.4 % |
| Kim_Vocal_2 (MDX-Net ONNX) | Not stated upstream | 10.50 | 92.0 % | 85.4 % | 87.5 % | 9.9 % |
| UVR-MDX-NET Voc_FT (MDX-Net ONNX) | Not stated upstream | 10.52 | 91.5 % | 85.8 % | 87.8 % | 11.1 % |
| htdemucs (Demucs v4) | MIT (Meta) | 8.96 | 86.5 % | 79.7 % | 81.7 % | 12.4 % |
| htdemucs_ft | MIT (Meta) | 9.02 | 87.3 % | 80.8 % | 82.6 % | 12.1 % |

The four UVR-family models are within about one point of each other on raw pitch accuracy. Demucs is about 5 points behind.

Caveats:

- The community models were trained on datasets that aren't published. Some may include MUSDB songs, which would make them look better here than on new songs.
- These clips are only 7 s long. The next step is permitted full-length songs and the singers in [#16](https://github.com/Metalligod115/Melynora/issues/16).

### Synthetic songs

| Model | low-voice raw | high-voice raw | Harmony frames: raw / chroma |
| --- | ---: | ---: | ---: |
| True vocal stem | 100 % | 100 % | 7.9 % / 94.9 % |
| Mel-Band RoFormer | 100 % | 100 % | 7.9 % / 94.9 % |
| htdemucs_ft | 100 % | 100 % | 7.9 % / 94.9 % |
| htdemucs | 92.5 % | 96.0 % | 7.9 % / 94.9 % |
| Kim_Vocal_2 | 100 % | 74.5 % | 7.9 % / 94.9 % |
| Voc_FT | 100 % | 68.9 % | 7.9 % / 94.9 % |
| BS-RoFormer viperx | **0 %** | **0 %** | 0 % |

Findings:

- **BS-RoFormer drops synthetic voices.** It outputs silence (−90 dBFS) for both synthetic songs, on CPU and GPU, from 16-bit and float input, and through the app's own audio-separator 0.18 setup. It treats an additive-synth voice as accompaniment. That makes synthetic material useless for testing it, and heavily processed or synth-like leads in real songs may also disappear. Test vocoded or auto-tuned songs before relying on it.
- **A harmony a third above throws the lead an octave low.** With a second voice, the extractor reports the lead an octave below its true pitch in about 92 % of frames, even on the clean true stem. Scoring accepts octave equivalents, so scores survive, but the timeline shows the target in the wrong octave. This belongs to [#16](https://github.com/Metalligod115/Melynora/issues/16) and [#11](https://github.com/Metalligod115/Melynora/issues/11). Two lead/backing "karaoke" models (UVR_MDXNET_KARA_2 and Mel-RoFormer karaoke) did not fix it.
- **MDX-Net models lose the high synthetic voice.** Recall falls to 70–77 % on the G3–C5 voice. Check this against real high voices.

### Speed and resources (separation)

"Realtime" means audio seconds processed per second.

| Model | Runtime | GPU: 390 s mix | GPU realtime | CPU realtime* | Peak RAM | Peak GPU memory |
| --- | --- | ---: | ---: | ---: | ---: | ---: |
| BS-RoFormer | PyTorch CUDA | 46.5 s | 8.4× | 0.28× | 2.5 GB | 3.2 GB |
| Mel-Band RoFormer | PyTorch CUDA | 21.2 s | 18.4× | 0.59× | 2.9 GB | 3.9 GB |
| htdemucs | PyTorch CUDA | 24.8 s | 15.7× | 1.9× | 3.6 GB | 2.3 GB |
| htdemucs_ft | PyTorch CUDA | 41.5 s | 9.4× | 0.50× | 5.1 GB | 1.7 GB |
| Voc_FT | onnxruntime-gpu (Python) | 17.4 s | 22.4× | 2.1× | 2.7 GB | 2.6 GB |
| Kim_Vocal_2 | **onnxruntime-node (JavaScript), DirectML** | 48.6 s | 8.0× | 2.1× | 0.8 GB | n/a |
| Voc_FT | **onnxruntime-node (JavaScript), DirectML** | 43.2 s | 9.0× | 2.0× | 0.8 GB | n/a |
| Voc_FT | onnxruntime-node (JavaScript), WebGPU | 47.1 s | 8.3× | — | 0.7 GB | n/a |

\* CPU times come from the 45 s clip, using 6 threads. A 4-minute song takes about 14 minutes on CPU with BS-RoFormer, or about 2 minutes with the ONNX models.

Notes:

- A model loads in 0.2–3.6 s. The first CUDA run in a session includes 10–30 s of GPU warm-up; Kim_Vocal_2 took 51 s on its first GPU run against 17 s for Voc_FT right after it.
- Demucs uses audio-separator's default of two shifts, which doubles its time.

### JavaScript-only separation works

[`mdx-node.js`](../../scripts/bench/mdx-node.js) runs MDX-Net ONNX models with no Python. It ports audio-separator's chunking, STFT and inverse STFT to JavaScript and runs the model with onnxruntime-node.

- **Same output as Python:** its stems give the same pitch targets as audio-separator's to the frame on every input.
- **Fast enough on GPU:** about 8–9× realtime with DirectML or WebGPU, using about 0.8 GB RAM. That is 4× less memory than any Python run.
- **The bottleneck is the JavaScript FFT.** On the MUSDB mix, 37–42 s of the 43–49 s goes to a Bluestein FFT for the 7680-point frames; the model takes only 5 s. A mixed-radix or WASM FFT would bring it close to the Python GPU speed.
- **No CUDA install needed:** DirectML and WebGPU ship with onnxruntime-node on Windows.

This answers the open question from [#12](https://github.com/Metalligod115/Melynora/issues/12) and from the [JavaScript audio research](javascript-audio.md): a JavaScript-first server can separate vocals on the selected host without a Python worker, if an MDX-Net ONNX model is acceptable. The RoFormers are about 0.5 points better on raw pitch, but this benchmark only runs them through Python.

### In-browser preparation (decode and pitch extraction)

The app's real `analyzeLead` (`decodeAudioData` at 12 kHz, channel mixing and the pitch worker) in headless browsers on an idle machine. Median of 3 runs:

| Input | Edge 159 | Chrome 159 |
| --- | ---: | ---: |
| 4 min WAV (42 MB) | 0.99 s (decode 0.27) | 0.98 s (decode 0.27) |
| 4 min MP3 192 kbps | 1.01 s (decode 0.36) | 1.13 s (decode 0.36) |
| 15 min MP3 (upload limit) | 5.88 s (decode 1.43) | 3.70 s (decode 1.32) |

Edge varied more on the 15-minute file (4.3–6.6 s). The JS heap stayed under 90 MB. Pitch extraction dominates, and neither decoding nor extraction is a bottleneck next to separation.

### Pipeline budget for a 4-minute song on this host

| Step | Time |
| --- | --- |
| Upload and decode | under 0.5 s locally |
| GPU separation, best quality (BS-RoFormer) | about 29 s |
| GPU separation, JavaScript only (Voc_FT through onnxruntime-node) | about 27 s, falling with a faster FFT |
| Pitch extraction | about 0.7 s |

That keeps preparation under 30–40 s plus a one-time model load. Two jobs at once fit easily in the 16 GB GPU (3–4 GB each). On CPU only, the RoFormers are too slow (about 14 minutes per song) and the ONNX models are borderline (about 2 minutes).

## Weight licenses

| Component | License | Source |
| --- | --- | --- |
| Demucs code and htdemucs weights | MIT | [facebookresearch/demucs](https://github.com/facebookresearch/demucs) |
| audio-separator | MIT | [nomadkaraoke/python-audio-separator](https://github.com/nomadkaraoke/python-audio-separator) |
| onnxruntime and onnxruntime-node | MIT | [microsoft/onnxruntime](https://github.com/microsoft/onnxruntime) |
| BS-RoFormer and Mel-Band RoFormer architecture and training code | MIT | [lucidrains/BS-RoFormer](https://github.com/lucidrains/BS-RoFormer), [ZFTurbo/Music-Source-Separation-Training](https://github.com/ZFTurbo/Music-Source-Separation-Training) |
| BS-RoFormer viperx, Mel-Band RoFormer Kim, Kim_Vocal_2 and Voc_FT **weights** | **No license stated upstream** | [KimberleyJensen/Mel-Band-Roformer-Vocal-Model](https://github.com/KimberleyJensen/Mel-Band-Roformer-Vocal-Model) has no license file. [TRvlvr/model_repo](https://github.com/TRvlvr/model_repo), which hosts the UVR downloads, has none either. UVR's own [license](https://github.com/Anjok07/ultimatevocalremovergui) covers its code only and says each model belongs to its authors. Mirrors variously claim MIT or CC BY-NC-SA 4.0; neither claim is backed by the authors. |

Only Demucs has clearly licensed weights. Using the other weights in a free, private, invite-only test is a risk decision for the project owner. Anything public or commercial would need permission from the model authors, or a fallback to Demucs at about 5 points lower raw accuracy.

## Other findings

- **The app's RoFormer setting depended on the audio-separator version.** `psarc-import.py` passed `overlap: 8`. Up to version 0.46 that means an 8-second step, so each chunk is processed once. From 0.47.0 it means 8 overlapping windows per chunk, so each chunk is processed 8 times: 384 passes instead of about 49, which made the same job about 5× slower (258 s against 46 s). `psarc-import.py` now picks the single-pass value for the installed version: 8 before 0.47, 1 from 0.47. Both settings were checked on a real clip.
- **Recent onnxruntime-gpu builds need CUDA 13.** onnxruntime-gpu 1.32 (the newest) silently falls back to CPU next to CUDA 12.8 PyTorch; 1.23.2 works.

## Decision

**BS-RoFormer viperx 1297** (`model_bs_roformer_ep_317_sdr_12.9755.ckpt`) is the separation model for the private test, chosen on 2026-12-17. It has the best measured quality, and the app's PSARC import already uses it.

What follows from it:

- **Python worker:** separation keeps the audio-separator worker, as [#10](https://github.com/Metalligod115/Melynora/issues/10) allows. The JavaScript-only MDX-Net path stays documented as a fallback.
- **License risk accepted for the private test:** the project owner accepts the unlicensed weights for a free, invite-only test. Anything public or commercial needs the authors' permission or a switch to htdemucs (MIT).
- **GPU required:** on this host's GPU a 4-minute song takes about 29 s. On CPU only it takes about 14 minutes, too slow for testers.
- **Processed vocals:** synth-like or heavily processed leads may be dropped (see the synthetic results). Include such songs in the [#16](https://github.com/Metalligod115/Melynora/issues/16) material.

## Remaining

Moved to [#16](https://github.com/Metalligod115/Melynora/issues/16): repeat the quality comparison on permitted full-length songs with backing vocals and processed leads, using the same recordings as the scoring validation.
