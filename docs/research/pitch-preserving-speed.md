# Pitch-preserving speed adjustment

The HTML standard specifies pitch preservation during playback-rate changes when `preservesPitch` is enabled: https://html.spec.whatwg.org/dev/media.html. A media element offers a promising initial implementation for practice speed control.

The media element's `currentTime` represents playback position and supports seeking, but its precision and relationship to audible output require validation: https://developer.mozilla.org/en-US/docs/Web/API/HTMLMediaElement/currentTime. Use song time for pitch guidance, and measure microphone and output latency when aligning captured singing. Test seeking, loop boundaries, speed changes, and drift between independently played stems.

`AudioBufferSourceNode` playback-rate changes alter pitch without pitch correction: https://developer.mozilla.org/en-US/docs/Web/API/AudioBufferSourceNode. If native media playback cannot meet synchronization or audio-quality needs, evaluate a dedicated time-stretch processor.

These are design leads, not measured results. Test supported browsers, realistic songs and rates, artifacts, and latency before choosing an approach.