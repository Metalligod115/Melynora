# Melynora

Melynora is a local desktop web app for practicing a melody and trying scored sing-along. It shows your pitch in real time against a reference melody, lets you loop and slow down tricky sections, and scores full sing-along runs.

The built-in demo uses an original 25-second melody with known pitches and separate lead and backing tracks.

## Contents

- [Quick start](#quick-start)
- [Using Melynora](#using-melynora)
- [Optional tools](#optional-tools)
- [Environment variables](#environment-variables)
- [Privacy and sessions](#privacy-and-sessions)
- [Invited testing](#invited-testing)
- [Private-test validation](#private-test-validation)

## Quick start

### Windows app

Download `Melynora.exe` from the [latest release](https://github.com/Metalligod115/Melynora/releases/latest), or build it yourself (see [Build the Windows app](#build-the-windows-app)), which creates `release\Melynora.exe`. Then:

1. Install the [Microsoft Edge WebView2 Runtime](https://developer.microsoft.com/microsoft-edge/webview2/) if it isn't already installed (64-bit Windows only).
2. Double-click `Melynora.exe`.

Melynora opens in its own window, and closing the window stops the local server.

- **First launch:** the app extracts itself to `%LOCALAPPDATA%\Melynora`.
- **Storage:** scores and history are stored separately from your browser.
- **Port:** the app normally uses loopback port 4174. If that port is busy, the session uses a temporary port with separate storage.

### Run from source

Requirements:

- Node.js 20.19+ (20.x series) or 22.12+.
- Desktop Chrome or Edge.

```sh
npm install
npm run dev
```

| Command | What it does |
| --- | --- |
| `npm run dev` | Starts Vite with Fast Refresh at [localhost:5173](http://127.0.0.1:5173). |
| `npm run build` | Builds the app to `dist/`. |
| `npm start` | Serves the build at [localhost:4173](http://127.0.0.1:4173). |
| `npm test` | Runs the automated tests, including a Vite build for the server integration tests. |
| `npm run build:exe` | Builds the Windows app (see below). |

In PowerShell, use `npm.cmd` instead of `npm` if script execution is disabled.

### Build the Windows app

Run `npm install` and `npm run build:exe` on Windows. The EXE is written to `release\Melynora.exe` (the `release/` folder is gitignored). The build needs:

- x64 Node.js.
- The .NET Framework 4.8 compiler.

The build downloads the WebView2 SDK from NuGet and verifies its checksum.

- **Bundled:** the EXE includes Node.js, FFmpeg, and `yt-dlp.exe` if that file is in the project root at build time.
- **Not bundled:** PSARC import and word syncing still need the [optional tools](#optional-tools).

To check the practice screen and audio APIs in a hidden window, run:

```powershell
.\release\Melynora.exe --smoke-test
```

## Using Melynora

### Practice

Choose **Start practicing** to play the demo and follow the notes.

![The practice screen after a successful match: the note under the playhead glows, sparks fly from the playhead, and the singer's pitch trail follows the melody](docs/images/practice.png)

The bar above the pitch timeline holds:

- **Practice / Sing-along:** switches modes.
- **Mic:** turns the microphone on or off.
- **Speed:** plays at 1×, 0.85× or 0.7×.
- **Loop:** repeats a section. With Loop on, drag across the timeline to choose it.
- **Zoom:** use the plus and minus buttons, or scroll over the timeline.
- **Fullscreen practice:** shows only the player.
- **Session settings:** microphone input, loop times, reference volume, and validation tools.

<img src="docs/images/settings.png" alt="The Session settings dialog with microphone input, loop section, reference volume and advanced validation tools" width="640">

On phones, the same controls fit in two rows above a narrower timeline:

<img src="docs/images/phone.png" alt="The practice screen on a phone" width="390">

### Microphone

- The demo waits until you start playback to request microphone access.
- Loading another song or choosing **Sing-along** also enables the microphone.
- If you turn the mic off or deny permission, it stays off for the rest of the page session until you turn it back on with the **Mic** button.
- Headphones help keep playback out of the mic.

### Sing-along

In **Sing-along**, sing or hum a steady note to pass the mic check, then sing the whole song for a pitch score. Scores are saved in **Score history**.

<img src="docs/images/score-history.png" alt="Score history before any scores, with a Start your first sing-along button" width="640">

### Your own audio

Use **Upload audio**:

| Source | What you get |
| --- | --- |
| Full song mix | Listening and loop practice only. |
| Isolated lead vocal | Pitch feedback and scoring. |
| Backing track + lead vocal | Pitch feedback with accompaniment. Both files must be exported from the same start and end points. The app rejects pairs whose durations differ by more than 250 ms. |
| Rocksmith PSARC | Isolated vocals and synced lyrics from a Rocksmith 2014 archive. See [PSARC import](#psarc-import). |

### YouTube

1. Choose **Search YouTube** next to **Upload audio**.
2. Enter a song or artist name and select **Search**.
3. Select a video to start practice.

The server extracts the audio with yt-dlp, and the browser loads it like an uploaded lead recording so its pitch appears on the timeline.

- **Recent imports and warmups:** before you search, the dialog lists your recent imports and **Recommended vocal warmups**. The warmups come from the [Jacobs Vocal Academy](https://www.youtube.com/@Jacobsvocalacademy/videos) channel and are cached for 12 hours.
- **Limits:** videos up to 15 minutes / 100 MB.
- **Permission:** only import videos you own or have permission to use.

This feature needs [yt-dlp](#yt-dlp).

### Lyrics

Lyrics are never attached automatically. To add them:

1. Click **Find lyrics** on the practice page. It searches LRCLIB and Genius using the song's file name or video title.
2. Pick the result that matches the recording.

What happens next depends on the result:

- **Timed results** show under the timeline right away.
- **Plain-text results** are spread evenly over the song until you click **Sync words**. That times them to the audio with local Whisper transcription (see [Word syncing](#word-syncing)). Transcription is best-effort and only runs when you ask for it.

## Optional tools

### yt-dlp

YouTube search, import and MP3 export need [yt-dlp](https://github.com/yt-dlp/yt-dlp). The standalone build is recommended. YouTube changes often, and older or pip builds frequently stop working.

1. Download the latest standalone [yt-dlp.exe](https://github.com/yt-dlp/yt-dlp/releases/latest/download/yt-dlp.exe) (Windows) or binary.
2. Either place it in the repo root next to `youtube-import.js` (auto-detected and gitignored), or set `YTDLP_PATH` to its path.

`pip install -U yt-dlp` also works if the server can find a recent `yt-dlp` on its PATH or through `python -m yt_dlp`.

Both `npm start` and `npm run dev` serve the YouTube endpoints.

**Troubleshooting:**

- **yt-dlp missing:** the dialog says so instead of failing silently.
- **Import fails:** the dialog shows yt-dlp's own error, such as unavailable, age-restricted, or no downloadable formats.
- **"Server answered 405":** an old server process is still running. Restart it on the latest code.
- **Age-restricted videos:** set `YTDLP_COOKIES_FROM_BROWSER` (for example `chrome`, `edge` or `firefox`) before starting the server. It's off by default because it reads that browser's cookie store.

**MP3 export:** `POST /api/youtube` with `{"url":"https://youtu.be/aqz-KE-bpKQ","format":"mp3"}` returns a 192 kbps stereo MP3. It's converted on the server with FFmpeg and shares the limits above. Only download recordings you have permission to save.

**Vocal isolation:** tick **Isolate vocals from imported song?** in the YouTube dialog to replace the downloaded mix with its isolated lead vocal, so a full song can be scored. It uses the same BS-RoFormer separation and setup as the [PSARC import](#psarc-import), without `rsrtools` or vgmstream. The API takes `"isolate": true` and returns a mono WAV. Isolated vocals are saved in the browser separately from the plain mix, and only one separation runs at a time.

### PSARC import

Choose **Rocksmith PSARC** under **Upload audio** to import a single-song Rocksmith 2014 archive with a vocal chart.

The server separates the vocals from the song mix with the BS-RoFormer model (`model_bs_roformer_ep_317_sdr_12.9755.ckpt`) through [audio-separator](https://github.com/nomadkaraoke/python-audio-separator). It uses the chart's timestamps to highlight the lyrics during playback.

Setup:

1. Install the Python packages. With an NVIDIA GPU, install the CUDA build of PyTorch first, then `audio-separator[gpu]`:
   ```sh
   python -m pip install --force-reinstall --no-deps torch torchvision torchaudio --index-url https://download.pytorch.org/whl/cu128
   python -m pip install rsrtools "audio-separator[gpu]" soundfile "onnxruntime-gpu==1.23.2"
   ```
   Without a GPU, use `python -m pip install rsrtools "audio-separator[cpu]" soundfile` instead. Verify the GPU is visible with `python -c "import torch; print(torch.cuda.is_available())"`, which should print `True`. The separator logs a warning when it runs on CPU. Set `MELYNORA_REQUIRE_GPU=1` to make the import fail immediately on a CPU-only server instead.
2. Install [vgmstream-cli](https://github.com/vgmstream/vgmstream/releases). Put it on the server's PATH or set `VGMSTREAM_PATH` to it. On Windows, the server also checks `%LOCALAPPDATA%\Programs\vgmstream`.

What to expect:

- **Model download:** the first import downloads the model (about 640 MB) to `~/.cache/melynora/audio-separator-models`.
- **Speed:** on a CUDA GPU, a 4-minute song takes under a minute. On CPU, BS-RoFormer takes about 14 minutes for a 4-minute song.

### Word syncing

**Sync words** uses `transcribe.py`, which needs `pip install faster-whisper`.

- **Model download:** the first use downloads the `tiny.en` model.
- **Accuracy:** set `WHISPER_MODEL=base.en` for better results.

### FFmpeg

FFmpeg comes from the `ffmpeg-static` package installed by `npm install`. Set `FFMPEG_PATH` to use a different installation.

## Environment variables

| Variable | Purpose |
| --- | --- |
| `YTDLP_PATH` | Path to the yt-dlp executable. |
| `YTDLP_COOKIES_FROM_BROWSER` | Browser whose cookies yt-dlp uses for age-restricted videos (`chrome`, `edge`, `firefox`). |
| `FFMPEG_PATH` | Absolute path to an FFmpeg executable. |
| `PYTHON_PATH` | Python executable for PSARC import and word syncing. |
| `VGMSTREAM_PATH` | Absolute path to `vgmstream-cli`. |
| `SEPARATOR_MODEL_DIR` | Where to store the vocal separation model. |
| `WHISPER_MODEL` | Whisper model for word syncing (default `tiny.en`). |
| `MELYNORA_TEST_PASSWORD` | Enables the shared-password gate for invited tests. |

## Privacy and sessions

The app and its import endpoints run on loopback, and the browser processes practice audio and microphone input locally.

Active audio and the microphone are released when any of these happens:

- You choose **End session**.
- You close the tab.
- 30 minutes pass without interaction. A suspended tab checks this deadline when it resumes.

Score history and target flags stay in the browser until you delete or clear them.

## Invited testing

1. Run `npm run build`.
2. Set `MELYNORA_TEST_PASSWORD` to a randomly generated shared password.
3. Run `npm start`.

The browser prompts for username `tester` and that password.

The server binds to loopback. Remote use requires an HTTPS proxy or tunnel on the same host, because HTTP Basic authentication relies on HTTPS for transport security ([MDN: HTTP authentication](https://developer.mozilla.org/en-US/docs/Web/HTTP/Guides/Authentication)).

## Private-test validation

**Validation tools** (Session settings → Advanced) exports a JSON report. It includes:

- Preparation timings.
- The known-pitch demo comparison.
- Playback drift and loop overshoot.
- The latest feedback summary.
- Saved target flags.

It contains no microphone recordings or uploaded audio. Export before ending a session.

### Windows results so far

- **Scoring:** Chrome and Edge both scored a synthetic A3 reference with simulated microphone input at 100/100.
- **Demo extraction:** the demo recovered all 252 stable reference frames within 0.48 cents of their known pitches.
- **Overlapping voices:** synthetic overlapping voices produced false targets even when the detector reported high confidence. Use an isolated lead when evaluating the current extractor.
- **Speed and loops:** browser-rendered 330 Hz and 440 Hz stems stayed within 0.29 cents at all three speeds in Chrome and Edge. Across those short synthetic loop trials, the largest stem clock drift was 8.49 ms and the largest loop overshoot was 6.53 ms. Physical latency and audible artifacts still need testing.
- **Performance:** on a Ryzen 7 7800X3D, extracting pitch from 15 minutes of synthetic mono PCM (already sampled at 12 kHz) took 0.55–0.59 seconds, with a process peak of about 105 MiB.
- **Preparation benchmark:** on the selected host (the PC above, plus an RTX 5070 Ti), in-browser decoding and pitch extraction take about 1 second for a 4-minute song and 4–6 seconds for a 15-minute MP3. GPU vocal separation runs at 8–22× realtime. A JavaScript-only ONNX pipeline runs at about 9× realtime, with the same pitch targets as Python. On real mixes without separation, only 8.5% of sung frames get a correct target. See the [audio preparation benchmark](docs/research/audio-preparation-benchmark.md).
- **Cleanup and access:** both browsers passed cancellation, failure, inactivity and reload cleanup checks, and completed sessions with the local shared-password gate enabled. Invited remote access and macOS still need testing.

### Open validation issues

| Issue | What to validate |
| --- | --- |
| [Pitch feedback and scoring](https://github.com/Metalligod115/Melynora/issues/16) | Separate permitted full-length songs with BS-RoFormer, the model chosen in the [audio preparation benchmark](docs/research/audio-preparation-benchmark.md). Include songs with backing vocals and processed leads. Try known pitches, octave equivalents, silence, clipping, noise, and real singers. The current scoring settings give full credit within 35 cents, taper to zero at 100 cents, and require 65% assessable coverage and at least one second of target pitch. Change the microphone delay correction to explore timing. Use representative recordings to set final thresholds. |
| [Playback and synchronization](https://github.com/Metalligod115/Melynora/issues/17) | On desktop Chrome and Edge on Windows and macOS, compare 1×, 0.85× and 0.7× in Practice with aligned stems. Listen for pitch changes, artifacts, and problems at loop boundaries. The report measures browser media clocks and microphone frame age. Measure audible and hardware latency separately. |
| [Access and cleanup](https://github.com/Metalligod115/Melynora/issues/18) | Try ending a session during playback and preparation, leaving a session idle, closing the tab, and retrying a broken file. Verify audio and microphone release and confirm that browser history survives. The shared password can be tested locally. Verify access again through the selected HTTPS endpoint before inviting singers. |
