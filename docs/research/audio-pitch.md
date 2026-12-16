# Audio preparation and pitch detection research

## Candidate approach

Use offline separation to produce vocal and accompaniment stems, then derive a timestamped reference pitch track from the vocal stem. Facebook Research's [Demucs](https://github.com/facebookresearch/demucs) supports two-stem vocal separation; its repository states the fine-tuned model takes four times longer than its default. Separation may leave accompaniment bleed or multiple singers, so a vocal stem is not necessarily a clean lead vocal. Verify the applicable model weights' terms separately from source code licensing before deployment.

For reference extraction evaluate a continuous monophonic pitch tracker and compare with [Spotify Basic Pitch](https://github.com/spotify/basic-pitch), which produces notes and pitch bends. Its [inference API](https://github.com/spotify/basic-pitch/blob/main/basic_pitch/inference.py) exposes note events and pitch bends; it does not by itself identify which singer is the desired lead. Retain confidence and silence information rather than treating every frame as a valid target.

For live microphone analysis, [Pitchy](https://github.com/ianprime0509/pitchy) is a browser-compatible McLeod pitch detector returning frequency and clarity. Browser microphone capture requires user permission and a secure context ([MDN](https://developer.mozilla.org/en-US/docs/Web/API/MediaDevices/getUserMedia)). Headphones, input/output latency calibration, and timestamp alignment need evaluation in the intended experience.

## Unknowns and validation

No quality, latency, throughput, or cost numbers have been established for this app. Benchmark separation and pitch extraction on authorized test songs including harmonies, quiet passages, vibrato, and dense mixes; compare against annotated lead-vocal pitch and measure preparation time and compute cost. Measure live pitch error and end-to-end timing across supported browsers, microphones, and vocal ranges. Decide how to handle unreliable reference regions, simultaneous singers, and octave errors before promising fair scores. Evaluate licensing for each specific dependency and model artifact.