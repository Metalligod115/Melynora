# Melynora

Melynora is a local desktop web app for practicing a melody and trying scored sing-along. The built-in demo uses an original 25-second melody with known pitches and separate lead and backing tracks.

## Run locally

Use Node.js 20.19 or newer in the 20.x series, or Node.js 22.12 or newer. Run `npm install` to install the React and Vite dependencies.

- `npm run dev` starts Vite with Fast Refresh at [localhost:5173](http://127.0.0.1:5173).
- `npm run build` builds the app to `dist/`. Then `npm start` serves that build at [localhost:4173](http://127.0.0.1:4173).
- `npm test` runs the automated tests, including a Vite build for the server integration tests.

Use desktop Chrome or Edge. In PowerShell, substitute `npm.cmd` for `npm` if script execution is disabled.

Choose **Practice** to listen, set a loop, or try slower playback. The microphone turns on automatically when a song loads (the browser asks for permission the first time; turning it off or denying permission is remembered for the rest of the page session, and the **Enable mic** button always overrides). Choose **Sing-along** and sing or hum a steady note to pass the input check. Headphones help isolate your voice from playback.

For your own audio, use **Upload audio**. Full mixes support listening and loop practice. For pitch feedback, supply an isolated lead vocal, either on its own or paired with accompaniment exported from the same start and end points. The app rejects paired files whose durations differ by more than 250 ms. The current build prepares pitch from the supplied lead. Automatic vocal separation remains a validation task.

Next to **Upload audio**, the **Import YouTube audio** box accepts a YouTube URL (or video ID). The server extracts the video's audio with [yt-dlp](https://github.com/yt-dlp/yt-dlp) and returns it to the browser, which loads it like an uploaded lead recording so its pitch appears on the timeline. Videos up to 15 minutes / 100 MB are accepted. Only import videos you own or have permission to use. yt-dlp must be available to the server: download the latest standalone [yt-dlp.exe](https://github.com/yt-dlp/yt-dlp/releases/latest/download/yt-dlp.exe) (Windows) or binary and either place it next to `youtube-import.js` in the repo root (auto-detected, gitignored) or set `YTDLP_PATH` to it before starting the server — the standalone build stays current, which matters because YouTube changes frequently and older/pip builds often stop working. `pip install -U yt-dlp` also works if the server can find a recent `yt-dlp` on its PATH (or via `python -m yt_dlp`). Both `npm start` and `npm run dev` serve the endpoint (Vite dev has it built in). Without yt-dlp the box reports that clearly instead of failing silently. If the box says the server answered 405, you are talking to an old server process: restart it on the latest code. Age-restricted videos need a signed-in browser session: set `YTDLP_COOKIES_FROM_BROWSER` (for example `chrome`, `edge`, or `firefox`) in the server's environment before starting it, and the import will use that browser's cookies. It is off by default because it reads the browser's cookie store. When an import fails, the box now shows yt-dlp's own error (unavailable, age-restricted, no downloadable formats, …) instead of a generic message. Imported songs show synced lyrics under the timeline when available: the video's English subtitles first, then a strict LRCLIB match for the same recording, then local Whisper transcription of the downloaded audio (`transcribe.py`, needs `pip install faster-whisper`; first use downloads the `tiny.en` model, set `WHISPER_MODEL=base.en` for better accuracy, `PYTHON_PATH` to choose the Python executable). Transcription is best-effort: without those installed, caption-less videos simply load without lyrics.

The server serves only app files on loopback (plus the YouTube import endpoint above). The browser processes audio files and microphone input locally. **End session**, closing the tab, or 30 minutes without user interaction releases the active audio and microphone. A suspended tab checks the deadline when it resumes. Score history and target flags stay in the browser until deleted or cleared.

For an invited test, run `npm run build`, set `MELYNORA_TEST_PASSWORD` to a randomly generated shared password, and run `npm start`. The browser prompts for username `tester` and that password. The server binds to loopback. Remote use requires an HTTPS proxy or tunnel on the same host, since HTTP Basic authentication relies on HTTPS for transport security. [MDN HTTP authentication](https://developer.mozilla.org/en-US/docs/Web/HTTP/Guides/Authentication)

## Private-test validation

**Validation tools** exports a JSON report with preparation timings, the known-pitch demo comparison, playback drift and loop overshoot, the latest feedback summary, and saved target flags. It contains no microphone recordings or uploaded audio. Export before ending a session.

Windows validation so far:

- Chrome and Edge both scored a synthetic A3 reference with simulated microphone input at 100/100. The demo recovered all 252 stable reference frames within 0.48 cents of their known pitches. Synthetic overlapping voices produced false targets even when the detector reported high confidence. Use an isolated lead when evaluating the current extractor.
- Browser-rendered 330 Hz and 440 Hz stems stayed within 0.29 cents at all three speeds in Chrome and Edge. Across those short synthetic loop trials, the largest measured stem clock drift was 8.49 ms and the largest loop overshoot was 6.53 ms. Physical latency and audible artifacts still need testing.
- The host candidate's Ryzen 7 7800X3D took 0.55–0.59 seconds to extract pitch from 15 minutes of synthetic mono PCM already sampled at 12 kHz, with a process peak of about 105 MiB in this run. Browser decoding and stem separation were outside that benchmark.
- Both browsers passed cancellation, failure, inactivity, and reload cleanup checks. Both also completed sessions with the local shared-password gate enabled. Invited remote access and macOS still need testing.

| Issue | What to validate |
| --- | --- |
| [Audio preparation](https://github.com/Metalligod115/Melynora/issues/15) | Use permitted lead recordings and paired stems to measure decoding and pitch extraction. Compare extracted notes with known pitches and flag bad targets on the timeline. The demo measures the pitch extractor. Compare separation candidates, licenses, resource use, and quality on the selected host separately. |
| [Pitch feedback and scoring](https://github.com/Metalligod115/Melynora/issues/16) | Try known pitches, octave equivalents, silence, clipping, noise, and real singers. The current scoring settings give full credit within 35 cents, taper to zero at 100 cents, and require 65% assessable coverage and at least one second of target pitch. Change the microphone delay correction to explore timing. Use representative recordings to set final thresholds. |
| [Playback and synchronization](https://github.com/Metalligod115/Melynora/issues/17) | On desktop Chrome and Edge on Windows and macOS, compare 1×, 0.85× and 0.7× in Practice with aligned stems. Listen for pitch changes, artifacts, and problems at loop boundaries. The report measures browser media clocks and microphone frame age. Measure audible and hardware latency separately. |
| [Access and cleanup](https://github.com/Metalligod115/Melynora/issues/18) | Try ending a session during playback and preparation, leaving a session idle, closing the tab, and retrying a broken file. Verify audio and microphone release and confirm that browser history survives. The shared password can be tested locally. Verify access again through the selected HTTPS endpoint before inviting singers. |
