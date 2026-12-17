import { createDemo } from './demo.js';
import { readHistory, saveSongEntry } from './history.js';
import { classifyMicFrame, listAudioInputs, microphoneErrorMessage, openMicrophone } from './microphone.js';
import { analyzeLead, compareKnownReference, identifySong, MAX_AUDIO_BYTES, MAX_DURATION } from './preparation.js';
import { comparePitch, FRAME_SECONDS, pitchName, SCORING, summarize } from './scoring.js';
import { breakdown, describeSection, points, tips, verdict, weakestSections, withheldReason } from './feedback.js';
import { buildReferenceNotes } from './reference-notes.js';
import { hasTimestamps, hasWordTimings, lineProgress, lyricIndexAt, lyricsSearchQuery, parseLyrics, wordProgress } from './lyrics.js';
import { canScrubTimeline, drawTimeline, pitchRange, timeAtX, truncateSamples, visibleWindow } from './timeline.js';
import { createTransport } from './transport.js';

const SESSION_IDLE_MS = 30 * 60 * 1000;
const idleMessage = 'The session expired after 30 minutes without interaction. Load audio to start again.';
const clock = (seconds) => `${Math.floor(seconds / 60)}:${String(Math.floor(seconds % 60)).padStart(2, '0')}`;
const afterCheck = 'Mic check passed. Headphones help keep playback out of the mic.';
const DEMO_WINDOW = 12;
// Phones get a tighter default window so notes and labels stay readable.
const NARROW_WINDOW = 6;
const NARROW_TIMELINE = 600;
const MIN_WINDOW = 2.5;

export function mountPracticeSession(root, dialogs) {
  const elements = new Map(Array.from(root.querySelectorAll('[id]'), (element) => [element.id, element]));
  const $ = (id) => elements.get(id);
  const mainAudio = $('main-audio');
  const leadAudio = $('lead-audio');
  const canvas = $('timeline');
  const settings = $('session-settings');
  const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)');
  const bindings = new AbortController();
  const { signal } = bindings;

  let song = null;
  let loading = null;
  let mode = 'practice';
  let loop = null;
  let rate = 1;
  let position = 0;
  let snippetLength = 5;
  let targetSnippetLength = 5;
  let zoomFrame = 0;
  let scoredRun = false;
  let samples = [];
  let captureFloor = 0;
  let latest = null;
  let runMetrics = null;
  let lastResult = null;
  let repetition = 0;
  let micController = null;
  let microphone = null;
  let micChecked = false;
  let micAutoBlocked = false; // user turned the mic off or denied permission: don't auto-retry
  let micOnFirstPlay = false;
  let micCheckFrames = 0;
  let micMessage = '';
  let lastPaint = -Infinity;
  let effectsFrame = 0;
  let currentLyricIndex = -1;
  let currentLyricEl = null;
  let currentLyricWords = [];
  let syncController = null;
  let dragSelection = null;
  let idleDeadline = 0;
  let idleTimer = 0;
  let deviceRefreshId = 0;

  const transport = createTransport(mainAudio, leadAudio, {
    signal,
    onTick(time) {
      if (signal.aborted) return;
      position = time;
      paint();
    },
    onRepetition() {
      if (mode !== 'practice' || !loop) return;
      repetition += 1;
      if (samples.some(Boolean)) showResult('practice', `Repetition ${repetition}`, loop);
      resetSamples(loop.start);
    },
    onEnd() {
      if (scoredRun) finishScored();
      else {
        if (mode === 'practice' && samples.some(Boolean)) showResult('practice', 'Practice feedback');
        renderControls();
        paint();
      }
    },
    onError(message) {
      status(message);
      renderControls();
    },
  });

  function status(message = '') {
    for (const id of ['playback-status', 'settings-status']) {
      $(id).textContent = message;
      $(id).hidden = !message;
    }
  }

  function hasReference() {
    return Boolean(song?.metrics?.targetFrames);
  }

  function canScore() {
    return (song?.metrics?.targetFrames ?? 0) >= SCORING.minimumTargetFrames;
  }

  function renderControls() {
    const ready = Boolean(song);
    const practice = mode === 'practice';
    const playing = transport.isPlaying();
    $('studio').classList.toggle('is-empty', !ready && !loading);
    $('practice').setAttribute('aria-pressed', practice);
    $('sing').setAttribute('aria-pressed', !practice);
    $('mode-description').textContent = practice
      ? 'Practice: loop tricky sections, slow them down, and follow your pitch live.'
      : 'Sing-along: check your mic, then sing the whole song for a pitch score.';
    $('practice-controls').hidden = !practice;
    $('practice-quick').hidden = !practice;
    $('loop').closest('.chip').classList.toggle('is-on', $('loop').checked);
    $('end-session').disabled = !ready && !loading;
    $('position').disabled = !canScrubTimeline({ ready, scoredRun });
    $('reset-timeline').disabled = $('position').disabled;
    $('loop').disabled = !ready || transport.duration < 0.5;
    $('loop-fields').hidden = !$('loop').checked;
    $('speed').disabled = !ready || !transport.metrics().preservesPitch;
    $('lead-volume').disabled = !song?.hasLead;
    $('export').disabled = !ready;
    $('play').disabled = !ready || (!practice && !playing && (!canScore() || !micChecked));
    $('play').setAttribute('aria-label', playing ? 'Pause' : 'Play');
    $('play').classList.toggle('is-playing', playing);
    $('start-practice').disabled = Boolean(loading) || (ready && !practice && !canScore());
    $('start-practice').classList.toggle('is-playing', playing);
    $('start-label').textContent = playing ? 'Pause' : !ready ? 'Load demo'
      : !practice ? (micChecked ? 'Start sing-along' : 'Check microphone')
      : position > 0 && position < transport.duration ? 'Resume practice' : 'Start practicing';
    updateZoomButtons();
    $('finish').hidden = !scoredRun;
    $('mic-delay').disabled = scoredRun || playing;
    $('mic').disabled = !ready;
    const findButton = $('find-lyrics');
    if (findButton) findButton.hidden = !ready || Boolean(song?.isDemo);
    const syncButton = $('sync-lyrics');
    if (syncButton) {
      syncButton.hidden = !ready || Boolean(song?.isDemo) || hasWordTimings(song?.lyrics);
      syncButton.disabled = !ready || Boolean(syncController);
      syncButton.textContent = syncController ? 'Syncing…' : (song?.lyrics?.length ? 'Sync words' : 'Detect lyrics');
    }
    $('mic-device').disabled = !ready;
    const selecting = ready && practice && $('loop').checked;
    canvas.classList.toggle('selecting', selecting);
    canvas.title = $('timeline-hint').textContent = selecting
      ? 'Drag to choose a section to repeat. Scroll to zoom.'
      : 'Scroll to zoom or use the zoom buttons.';
    const micAction = micController ? (microphone ? 'Turn off mic' : 'Cancel mic check') : 'Enable mic';
    const micState = !micController ? 'off' : micChecked ? 'on' : 'checking';
    $('mic').setAttribute('aria-checked', Boolean(micController));
    $('mic').dataset.state = micState;
    $('mic').title = micAction;
    $('mic-chip-label').textContent = { off: 'Mic off', checking: 'Checking mic', on: 'Mic on' }[micState];
    $('mic-status').textContent = micMessage || 'Enable your mic for live pitch feedback.';
    $('pitch-caption').hidden = hasReference() || !ready;
    $('pitch-caption').textContent = 'Load an isolated lead vocal to see the melody and get pitch feedback.';
  }

  function fillSlider(input) {
    input.style.setProperty('--fill', `${100 * input.valueAsNumber / (Number(input.max) || 1)}%`);
  }

  function paint() {
    lastPaint = performance.now();
    cancelAnimationFrame(effectsFrame);
    effectsFrame = 0;
    const duration = transport.duration;
    $('position').value = position;
    fillSlider($('position'));
    $('time').textContent = clock(position);
    $('duration').textContent = clock(duration);
    const index = Math.floor(position / FRAME_SECONDS);
    const target = song?.targets[index];
    // Preview the next entrance during rests without scoring the rest itself.
    let nextNote = null;
    if (!target && hasReference()) {
      const until = Math.min(song.targets.length, Math.ceil(Math.min(position + 3, loop?.end ?? duration) / FRAME_SECONDS));
      for (let i = index + 1; i < until; i++) {
        if (song.targets[i]) {
          nextNote = song.targets[i];
          break;
        }
      }
    }
    const frame = latest;
    $('target-label').textContent = nextNote ? 'Next note' : 'Target note';
    $('target').textContent = pitchName(target || nextNote);
    $('voice').textContent = pitchName(frame?.hz);
    $('flag').disabled = !target;
    let guidance = micChecked ? 'Ready to sing' : micController ? 'Hum a steady note to check the mic' : 'Ready to listen';
    if (transport.isPlaying()) {
      if (loop && position < loop.start) guidance = 'Lead-in';
      else if (!target) guidance = nextNote ? 'Get ready' : 'No target pitch';
      else if (!micChecked) guidance = micController ? 'Mic check needed' : 'Listening only';
      else if (frame?.status === 'uncertain') guidance = 'Input unclear';
      else if (frame?.status !== 'voiced') guidance = 'Listening';
      else {
        const cents = comparePitch(frame.hz, song.targets[Math.floor(frame.time / FRAME_SECONDS)]);
        guidance = cents === null ? 'Listening' : Math.abs(cents) <= SCORING.fullCreditCents ? 'On pitch'
          : cents > 0 ? 'Too high' : 'Too low';
      }
    }
    $('guidance').textContent = guidance;
    const playing = transport.isPlaying();
    const animating = drawTimeline(canvas, {
      duration, time: position, targets: song?.targets ?? [], samples, range: song?.range ?? [53, 69], loop, snippetLength,
      showNoteLabels: $('show-note-labels').checked, isPlaying: playing, reducedMotion: reducedMotion.matches, now: lastPaint,
    });
    // The transport repaints during playback. After it stops, keep drawing
    // until the last sparks fade. A new paint cancels the pending frame.
    if (animating && !playing) effectsFrame = requestAnimationFrame(paint);
    updateLyrics(position);
  }

  function clearLyricHighlight(el, wordEls) {
    if (!el) return;
    el.classList.remove('is-current');
    el.style.removeProperty('--p');
    for (const wordEl of wordEls) {
      wordEl.classList.remove('is-active', 'is-sung');
      wordEl.style.removeProperty('--p');
    }
  }

  function renderLyrics() {
    const lines = song?.lyrics ?? [];
    const list = $('lyrics-lines');
    currentLyricIndex = -1;
    currentLyricEl = null;
    currentLyricWords = [];
    list.replaceChildren(...lines.map((line) => {
      const item = document.createElement('li');
      if (line.words?.length) {
        line.words.forEach((word, index) => {
          if (index > 0) item.append(' ');
          const span = document.createElement('span');
          span.className = 'lyric-word';
          span.textContent = word.text;
          item.append(span);
        });
      } else {
        const span = document.createElement('span');
        span.className = 'lyric-text';
        span.textContent = line.text;
        item.append(span);
      }
      return item;
    }));
    list.style.transform = '';
    $('lyrics').hidden = !lines.length;
    updateLyrics(position, true);
  }

  // Use the actual row position so long lines can wrap and resizing a phone
  // doesn't leave the highlighted words outside the lyrics window.
  function centerLyrics() {
    if (!currentLyricEl || $('lyrics').hidden) return;
    const list = $('lyrics-lines');
    const height = currentLyricEl.offsetHeight;
    list.parentElement.style.setProperty('--active-height', `${height}px`);
    const offset = (list.parentElement.clientHeight - height) / 2 - currentLyricEl.offsetTop;
    list.style.transform = `translateY(${offset}px)`;
  }

  function updateLyrics(time, force = false) {
    const lines = song?.lyrics;
    if (!lines?.length) return;
    const index = Math.max(0, lyricIndexAt(lines, time));
    const list = $('lyrics-lines');
    if (force || index !== currentLyricIndex) {
      clearLyricHighlight(currentLyricEl, currentLyricWords);
      currentLyricIndex = index;
      currentLyricEl = list.children[index] ?? null;
      currentLyricWords = currentLyricEl ? Array.from(currentLyricEl.querySelectorAll('.lyric-word')) : [];
      currentLyricEl?.classList.add('is-current');
      centerLyrics();
    }
    if (currentLyricEl) {
      const line = lines[index];
      if (line.words?.length && currentLyricWords.length === line.words.length) {
        for (let i = 0; i < line.words.length; i += 1) {
          const p = wordProgress(line.words[i], time);
          const wordEl = currentLyricWords[i];
          wordEl.style.setProperty('--p', (p * 100).toFixed(1));
          wordEl.classList.toggle('is-active', p > 0 && p < 1);
          wordEl.classList.toggle('is-sung', p >= 1);
        }
      } else {
        const progress = lineProgress(line, time);
        currentLyricEl.style.setProperty('--p', (progress * 100).toFixed(1));
      }
    }
  }

  function resetSamples(floor = 0) {
    samples = [];
    latest = null;
    captureFloor = floor;
    runMetrics = { frames: 0, voiced: 0, silent: 0, uncertain: 0, peakRms: 0, totalFrameAgeMs: 0, maxFrameAgeMs: 0 };
  }

  function stopMic(message = '') {
    micController?.abort();
    microphone?.close();
    microphone = null;
    micController = null;
    micChecked = false;
    micCheckFrames = 0;
    latest = null;
    micMessage = message;
    $('mic-level').value = 0;
    showVoiceWave(0, false);
  }

  function showVoiceWave(level, voiced) {
    const wave = $('voice-wave');
    wave.style.setProperty('--level', level.toFixed(3));
    wave.classList.toggle('is-active', voiced);
  }

  function receiveMic(frame) {
    const level = Math.min(1, Math.sqrt(frame.rms * 4));
    $('mic-level').value = level;
    const quality = classifyMicFrame(frame);
    showVoiceWave(level, quality === 'voiced');
    if (!micChecked) {
      micCheckFrames = quality === 'voiced' ? micCheckFrames + 1 : 0;
      if (micCheckFrames >= 4) {
        micChecked = true;
        micMessage = afterCheck;
        renderControls();
      }
    }
    const correction = Number($('mic-delay').value) / 1000;
    const delay = Number.isFinite(correction) ? Math.min(0.5, Math.max(-0.5, correction)) : 0;
    const mediaTime = transport.position();
    const time = Math.min(mediaTime, mediaTime - (frame.delaySeconds + delay) * rate);
    const sample = { hz: quality === 'voiced' ? frame.hz : null, status: quality, time };
    if (transport.isPlaying() && !mainAudio.paused && !mainAudio.seeking && micChecked) {
      if (time < captureFloor || (loop && (time < loop.start || time >= loop.end))) return;
      const index = Math.floor(time / FRAME_SECONDS);
      if (index < song.targets.length) {
        const error = Math.abs(time - (index + 0.5) * FRAME_SECONDS);
        if (!samples[index] || error < samples[index].error) samples[index] = { ...sample, error };
      }
      runMetrics.frames += 1;
      runMetrics[quality] += 1;
      runMetrics.peakRms = Math.max(runMetrics.peakRms, frame.rms);
      runMetrics.totalFrameAgeMs += frame.delaySeconds * 1000;
      runMetrics.maxFrameAgeMs = Math.max(runMetrics.maxFrameAgeMs, frame.delaySeconds * 1000);
    }
    latest = sample;
    if (!transport.isPlaying() && performance.now() - lastPaint >= 60) paint();
  }

  async function refreshAudioInputs() {
    const refreshId = ++deviceRefreshId;
    const select = $('mic-device');
    const previous = select.value;
    const options = await listAudioInputs();
    if (signal.aborted || refreshId !== deviceRefreshId) return;
    select.replaceChildren(...options.map(({ value, label }) => {
      const option = document.createElement('option');
      option.value = value;
      option.textContent = value ? label : 'Default input';
      option.title = label;
      return option;
    }));
    select.value = options.some((option) => option.value === previous) ? previous : '';
    select.title = select.selectedOptions[0]?.title ?? '';
  }

  async function startMic() {
    const controller = new AbortController();
    const deviceId = $('mic-device').value;
    micController = controller;
    micMessage = 'Requesting microphone access…';
    renderControls();
    try {
      microphone = await openMicrophone(receiveMic, (message) => {
        if (micController !== controller) return;
        stopMic(message);
        if (scoredRun) transport.pause();
        renderControls();
      }, controller.signal, { deviceId });
      if (controller.signal.aborted) return false;
      micMessage = 'Sing or hum a steady note to check the input.';
      renderControls();
      void refreshAudioInputs();
      return true;
    } catch (error) {
      if (controller.signal.aborted) return false;
      if (error.name === 'NotAllowedError') micAutoBlocked = true;
      stopMic(microphoneErrorMessage(error, deviceId));
      renderControls();
      void refreshAudioInputs();
      return false;
    }
  }

  async function toggleMic() {
    if (micController) {
      micAutoBlocked = true; // explicit off/cancel: respect it, don't auto-enable again
      stopMic();
      if (scoredRun) {
        transport.pause();
        status('Enable the mic and pass the input check to resume scoring.');
      }
      renderControls();
      paint();
      return false;
    }
    return startMic();
  }

  // The initial demo waits for a gesture so opening the site doesn't prompt
  // for permission. Explicit imports and Sing-along still enable the mic.
  async function enableMicByDefault() {
    micOnFirstPlay = false;
    if (!song || micController || micAutoBlocked) return;
    await toggleMic();
  }

  function releaseSession() {
    clearTimeout(idleTimer);
    idleDeadline = 0;
    loading?.abort();
    loading = null;
    syncController?.abort();
    syncController = null;
    stopMic();
  }

  function endSession(message = 'Choose a track to start a new session.') {
    settings.close();
    releaseSession();
    song = null;
    micOnFirstPlay = false;
    cancelAnimationFrame(zoomFrame);
    zoomFrame = 0;
    loop = null;
    dragSelection = null;
    rate = 1;
    scoredRun = false;
    lastResult = null;
    repetition = 0;
    resetSamples();
    transport.clear();
    transport.setRate(1);
    $('song-title').textContent = 'No audio loaded';
    $('song-cover').removeAttribute('src');
    $('lyrics').hidden = true;
    currentLyricIndex = -1;
    currentLyricEl = null;
    currentLyricWords = [];
    $('preparation').textContent = message;
    $('progress').hidden = true;
    $('try-demo').hidden = true;
    $('results').hidden = true;
    $('diagnostic-summary').textContent = '';
    $('loop').checked = false;
    $('speed').value = '1';
    dialogs.resetUpload();
    status();
    renderControls();
    paint();
  }

  function expireIdleSession() {
    if (idleDeadline && Date.now() >= idleDeadline) endSession(idleMessage);
  }

  function markSessionActivity() {
    expireIdleSession();
    if (!song && !loading) return;
    clearTimeout(idleTimer);
    idleDeadline = Date.now() + SESSION_IDLE_MS;
    idleTimer = setTimeout(() => endSession(idleMessage), SESSION_IDLE_MS);
  }

  async function loadSong({ title, file, leadFile, solo = false, demo = null, lyrics = null, artwork = null }, { deferMic = false } = {}) {
    endSession('Opening audio…');
    const controller = new AbortController();
    const { signal } = controller;
    loading = controller;
    markSessionActivity();
    $('song-title').textContent = title;
    const cover = $('song-cover');
    if (demo || artwork) cover.src = demo ? cover.dataset.demoSrc : artwork;
    $('progress').value = 0;
    $('progress').hidden = false;
    renderControls();
    const started = performance.now();
    try {
      if ([file, leadFile].some((item) => item?.size > MAX_AUDIO_BYTES)) throw new Error('Choose audio files up to 100 MB each.');
      await transport.load(file, leadFile);
      signal.throwIfAborted();
      const duration = transport.duration;
      if (duration > MAX_DURATION || (leadFile && leadAudio.duration > MAX_DURATION)) {
        throw new Error('Choose audio up to 15 minutes long.');
      }
      const identity = demo ? 'evening-light-v1' : await identifySong(file, signal);
      let targets = [];
      let metrics = null;
      if (leadFile || solo) {
        $('preparation').textContent = 'Extracting reference pitch…';
        ({ targets, metrics } = await analyzeLead(leadFile ?? file, signal, (value) => { $('progress').value = value; }));
        targets.length = Math.min(targets.length, Math.ceil(duration / FRAME_SECONDS));
        metrics.targetFrames = targets.filter(Boolean).length;
        metrics.totalFrames = targets.length;
        metrics.targetCoverage = targets.length ? metrics.targetFrames / targets.length : 0;
      }
      signal.throwIfAborted();
      const knownReference = demo ? compareKnownReference(targets, demo.notes, FRAME_SECONDS) : null;
      // Snap the reference to whole sung notes (on the recording's own tuning)
      // so vibrato and scoops do not flicker between neighboring semitones.
      const reference = buildReferenceNotes(targets);
      targets = reference.targets;
      if (metrics) Object.assign(metrics, { referenceNotes: reference.notes.length, tuningCents: reference.tuningCents });
      song = {
        id: identity, title, hasLead: Boolean(leadFile), isDemo: Boolean(demo),
        sourceFile: demo ? null : (leadFile ?? file),
        targets, range: pitchRange(targets), duration,
        lyrics: parseLyrics(lyrics, duration),
        lyricsTimed: hasTimestamps(lyrics),
        metrics, preparationMs: performance.now() - started,
        knownReference,
      };
      const narrow = canvas.clientWidth > 0 && canvas.clientWidth < NARROW_TIMELINE;
      snippetLength = targetSnippetLength = Math.min(duration, narrow ? NARROW_WINDOW : demo ? DEMO_WINDOW : 5);
      $('position').max = duration;
      $('loop-start').value = '0';
      $('loop-end').value = Math.min(duration, 8).toFixed(2);
      $('loop-start').max = duration;
      $('loop-end').max = duration;
      transport.setLeadVolume(Number($('lead-volume').value) / 100);
      const saved = readHistory()[identity]?.results.length ?? 0;
      const description = canScore() ? `${demo ? 'Demo track' : 'Lead reference ready'} · ${clock(duration)}`
        : metrics ? 'Too little reliable reference pitch for a score. You can still practice or listen.'
        : `Listening and loop practice · ${clock(duration)}`;
      $('preparation').textContent = description + (saved ? ` · ${saved} saved ${saved === 1 ? 'result' : 'results'}` : '');
      renderLyrics();
      // Line-only lyrics highlight a whole line at a time; align them to the audio
      // so each word lights up as it is sung. Runs in the background, like "Sync words".
      if (song.lyrics.length && song.sourceFile && !hasWordTimings(song.lyrics)) void syncSongLyrics();
      $('try-demo').hidden = Boolean(demo);
      if (song.knownReference) {
        const reference = song.knownReference;
        $('diagnostic-summary').textContent = `Demo extraction found ${reference.detected} of ${reference.expected} stable reference frames. Maximum pitch error was ${reference.maximumAbsoluteCents.toFixed(1)} cents.`;
      }
      micOnFirstPlay = deferMic;
      if (!deferMic) void enableMicByDefault();
      setMode('practice');
    } catch (error) {
      if (signal.aborted) return;
      const message = error.name === 'EncodingError' ? 'The lead vocal could not be decoded. Try a different audio file.' : error.message;
      endSession(`${message} You can upload again or load the demo.`);
    } finally {
      if (loading === controller) {
        loading = null;
        $('progress').hidden = true;
        renderControls();
        paint();
      }
    }
  }

  function loadDemo(options) {
    const demo = createDemo();
    const n = demo.notes;
    const splitNote = (note, first, second) => {
      const mid = (note.start + note.end) / 2;
      return [{ start: note.start, end: mid, text: first }, { start: mid, end: note.end, text: second }];
    };
    const finalNote = n[22];
    const finalWords = ['Then', 'sing', 'it', 'through', 'for', 'a', 'score'];
    const finalStep = (finalNote.end - finalNote.start) / finalWords.length;
    const lyrics = [
      {
        start: n[0].start, end: n[5].end, text: 'Evening light on the melody',
        words: [
          { start: n[0].start, end: n[0].end, text: 'Evening' },
          { start: n[1].start, end: n[1].end, text: 'light' },
          { start: n[2].start, end: n[2].end, text: 'on' },
          { start: n[3].start, end: n[3].end, text: 'the' },
          { start: n[4].start, end: n[5].end, text: 'melody' },
        ],
      },
      {
        start: n[6].start, end: n[10].end, text: 'Follow every note as it rises',
        words: [
          { start: n[6].start, end: n[6].end, text: 'Follow' },
          { start: n[7].start, end: n[7].end, text: 'every' },
          { start: n[8].start, end: n[8].end, text: 'note' },
          ...splitNote(n[9], 'as', 'it'),
          { start: n[10].start, end: n[10].end, text: 'rises' },
        ],
      },
      {
        start: n[11].start, end: n[16].end, text: 'Sing the line and hold it steady',
        words: [
          { start: n[11].start, end: n[11].end, text: 'Sing' },
          ...splitNote(n[12], 'the', 'line'),
          { start: n[13].start, end: n[13].end, text: 'and' },
          { start: n[14].start, end: n[14].end, text: 'hold' },
          { start: n[15].start, end: n[15].end, text: 'it' },
          { start: n[16].start, end: n[16].end, text: 'steady' },
        ],
      },
      {
        start: n[17].start, end: n[21].end, text: 'Loop the section, take it slower',
        words: [
          ...splitNote(n[17], 'Loop', 'the'),
          { start: n[18].start, end: n[18].end, text: 'section,' },
          { start: n[19].start, end: n[19].end, text: 'take' },
          { start: n[20].start, end: n[20].end, text: 'it' },
          { start: n[21].start, end: n[21].end, text: 'slower' },
        ],
      },
      {
        start: finalNote.start, end: finalNote.end, text: 'Then sing it through for a score',
        words: finalWords.map((text, index) => ({
          start: finalNote.start + index * finalStep,
          end: finalNote.start + (index + 1) * finalStep,
          text,
        })),
      },
    ];
    void loadSong({ title: demo.title, file: demo.song, leadFile: demo.lead, demo, lyrics }, options);
  }

  function setMode(nextMode) {
    transport.pause();
    mode = nextMode;
    loop = null;
    scoredRun = false;
    repetition = 0;
    rate = 1;
    dragSelection = null;
    $('speed').value = '1';
    $('loop').checked = false;
    $('results').hidden = true;
    transport.setLoop(null);
    transport.setRate(rate);
    resetSamples();
    transport.seek(0);
    status(mode === 'sing' && song && !canScore() ? 'Scoring needs more reliable reference pitch. Try a recording with an isolated lead vocal.' : '');
    renderControls();
    paint();
    if (mode === 'sing') void enableMicByDefault();
  }

  function applyLoop() {
    if (!song) return;
    const start = $('loop-start').valueAsNumber;
    const end = Math.min($('loop-end').valueAsNumber, transport.duration);
    if ($('loop').checked && !(start >= 0 && end - start >= 0.5 - 1e-8)) {
      if (loop) {
        $('loop-start').value = loop.start;
        $('loop-end').value = loop.end;
      } else $('loop').checked = false;
      status('Choose a loop at least half a second long within the song.');
      renderControls();
      return;
    }
    loop = $('loop').checked ? { start, end, leadIn: 1 } : null;
    commitLoop();
  }

  function commitLoop() {
    transport.pause();
    transport.setLoop(loop);
    resetSamples(loop?.start ?? position);
    repetition = 0;
    $('results').hidden = true;
    if (loop) transport.seek(Math.max(0, loop.start - loop.leadIn));
    status();
    renderControls();
    paint();
  }

  // Dragging on the timeline while "Repeat a section" is on selects the loop
  // range. Playback pauses on pointerdown so the visible window (the playhead
  // snippet) stays put while mapping pixels back to song time.
  function dragTime(event) {
    const rect = canvas.getBoundingClientRect();
    return timeAtX(event.clientX - rect.left, rect.width, dragSelection.window);
  }

  function updateDraggedLoop(event) {
    const current = dragTime(event);
    const start = Math.min(dragSelection.anchor, current);
    const end = Math.max(dragSelection.anchor, current);
    loop = { start, end, leadIn: 1 };
    $('loop-start').value = start.toFixed(2);
    $('loop-end').value = end.toFixed(2);
    paint();
  }

  function startDragSelection(event) {
    if (mode !== 'practice' || !$('loop').checked || !song || transport.duration < 0.5 || event.button !== 0) return;
    dragSelection = {
      id: event.pointerId,
      window: visibleWindow(transport.duration, position, snippetLength),
      anchor: 0,
      previousLoop: loop,
      previousStart: $('loop-start').value,
      previousEnd: $('loop-end').value,
    };
    dragSelection.anchor = dragTime(event);
    transport.pause();
    canvas.setPointerCapture?.(event.pointerId);
    event.preventDefault();
    updateDraggedLoop(event);
    renderControls();
  }

  function finishDragSelection(event, commit) {
    if (!dragSelection || (event.pointerId !== undefined && event.pointerId !== dragSelection.id)) return;
    const { previousLoop, previousStart, previousEnd } = dragSelection;
    dragSelection = null;
    if (!commit || !loop || loop.end - loop.start < 0.5) {
      loop = previousLoop;
      $('loop-start').value = previousStart;
      $('loop-end').value = previousEnd;
      transport.setLoop(loop);
      if (commit) status('Choose a loop at least half a second long within the song.');
      paint();
      renderControls();
      return;
    }
    commitLoop();
  }

  async function togglePlayback() {
    if (transport.isPlaying()) {
      transport.pause();
      renderControls();
      return;
    }
    if (canvas.getBoundingClientRect().top < 0) {
      $('pitch-title').scrollIntoView({ block: 'start', behavior: reducedMotion.matches ? 'instant' : 'smooth' });
    }
    status();
    if (micOnFirstPlay) void enableMicByDefault();
    if (mode === 'sing' && !scoredRun) {
      scoredRun = true;
      $('results').hidden = true;
      resetSamples();
      transport.seek(0);
    } else if (mode === 'practice' && !loop && position >= transport.duration) {
      resetSamples();
      $('results').hidden = true;
      transport.seek(0);
    }
    const pending = transport.play();
    renderControls();
    try {
      await pending;
    } catch {
      if (signal.aborted) return;
      status('Playback could not start. Check the audio device and try again.');
    }
    if (signal.aborted) return;
    renderControls();
    paint();
  }

  function showResult(kind, title, bounds) {
    const result = summarize(song.targets, samples, bounds ?? { end: transport.duration });
    const metrics = { ...runMetrics, meanFrameAgeMs: runMetrics.frames ? runMetrics.totalFrameAgeMs / runMetrics.frames : null };
    lastResult = { kind, rate, bounds: bounds ?? null, ...result, microphone: metrics };
    if (kind === 'practice') {
      delete lastResult.score;
      lastResult.sections = result.sections.map(({ score, ...section }) => ({ ...section, reliable: score !== null }));
    }
    const scored = kind === 'sing';
    $('results-title').textContent = title;
    renderResult(result, { scored, wholeRun: !bounds });
    $('result-actions').hidden = !scored;
    $('results').hidden = false;
    return result;
  }

  function renderResult(result, { scored, wholeRun }) {
    const node = (tag, className, text) => {
      const element = document.createElement(tag);
      if (className) element.className = className;
      if (text !== undefined) element.textContent = text;
      return element;
    };
    const bar = (parts) => parts.filter(({ percent }) => percent > 0).map(({ key, label, percent }) => {
      const segment = node('span', `is-${key}`);
      segment.style.flexGrow = percent;
      segment.title = `${label}: ${percent}%`;
      return segment;
    });
    const heard = result.assessableFrames > 0;
    const parts = breakdown(result);
    const judgement = scored ? verdict(result.score) : null;
    const withheld = withheldReason(result);

    const score = $('result-score');
    score.replaceChildren();
    if (scored && judgement) {
      const value = node('span', 'result-score-value', String(result.score));
      value.append(node('small', '', ' / 100'));
      score.append(node('span', 'result-verdict', judgement.title), value);
    } else if (scored) score.append(node('span', 'result-score-value', 'No score'));

    const onPitch = parts.find(({ key }) => key === 'matched').percent;
    $('result-message').textContent = judgement ? judgement.detail
      : scored ? withheld
      : !result.targetFrames ? 'This section has no clear melody to compare with.'
      : heard ? `${onPitch}% of your singing was right on pitch.`
      : "We couldn't hear enough singing to give feedback. Check that your mic is on and close to you.";

    $('result-breakdown-title').textContent = scored && result.score !== null ? 'How your score was worked out' : 'What we heard';
    $('result-bar').replaceChildren(...bar(parts));
    $('result-breakdown').replaceChildren(...parts.map(({ key, label, points: value, description, percent }) => {
      const row = node('li', `is-${key}`);
      const heading = node('div', 'breakdown-heading');
      heading.append(node('b', '', label), node('span', 'breakdown-percent', `${percent}%`));
      const detail = node('p');
      if (scored) detail.append(node('em', '', `${value}. `));
      detail.append(description);
      row.append(heading, detail);
      return row;
    }));
    $('result-bar').parentElement.hidden = !heard;

    const split = scored ? points(result) : null;
    $('result-points').hidden = !split;
    if (split) {
      $('result-points').textContent = split.partial
        ? `${split.onPitch} points for on-pitch singing + ${split.partial} for close notes = ${split.total} out of 100.`
        : `${split.onPitch} points for on-pitch singing, out of 100.`;
    }
    $('result-footnote').textContent = 'Each moment of the melody counts equally. Singing the same notes in a higher or lower octave counts as on pitch.'
      + (result.uncertain ? " Moments we couldn't hear clearly are left out, so they don't count for or against you." : '');

    const advice = tips(result);
    $('result-tips-panel').hidden = !advice.length;
    $('result-tips').replaceChildren(...advice.map((tip) => node('li', '', tip)));

    const sections = result.sections.filter((section) => section.targetFrames);
    const weak = new Set(wholeRun ? weakestSections(sections) : []);
    $('result-sections-heading').hidden = sections.length < 2;
    $('result-sections').hidden = sections.length < 2;
    $('result-sections').replaceChildren(...sections.map((section) => {
      const { tone, label } = describeSection(section);
      const card = node('li');
      card.dataset.tone = tone;
      const heading = node('div', 'section-heading');
      heading.append(node('b', '', `${clock(section.start)}–${clock(section.end)}`));
      if (scored && section.score !== null) heading.append(node('span', 'section-score', `${section.score}`));
      card.append(heading, node('p', 'section-label', label));
      if (section.score !== null) {
        const mini = node('div', 'result-bar is-mini');
        mini.setAttribute('aria-hidden', 'true');
        mini.append(...bar(breakdown(section)));
        card.append(mini);
      }
      if (weak.has(section) && section.end - section.start >= 0.5) {
        const button = node('button', 'button secondary section-practice', 'Practice this part');
        button.type = 'button';
        button.dataset.start = section.start;
        button.dataset.end = section.end;
        card.append(button);
      }
      return card;
    }));
  }

  function practiceSection(start, end) {
    if (!song) return;
    setMode('practice');
    $('loop').checked = true;
    $('loop-start').value = start.toFixed(2);
    $('loop-end').value = Math.min(end, transport.duration).toFixed(2);
    applyLoop();
    status(`Looping ${clock(start)}–${clock(end)}. Press play to practice this part.`);
    $('pitch-title').scrollIntoView({ block: 'start', behavior: reducedMotion.matches ? 'instant' : 'smooth' });
    $('play').focus({ preventScroll: true });
  }

  function finishScored() {
    if (!scoredRun || !song) return;
    scoredRun = false;
    transport.pause();
    const result = showResult('sing', 'Sing-along results');
    try {
      saveSongEntry(song, (entry) => entry.results.unshift({ date: new Date().toISOString(), score: result.score, coverage: result.coverage }));
    } catch {
      status('This browser could not save your score history.');
    }
    stopMic();
    renderControls();
    paint();
    setFocusMode(false);
    $('results').scrollIntoView({ block: 'start', behavior: reducedMotion.matches ? 'instant' : 'smooth' });
  }

  // Opens the search dialog prefilled from the file name. Picked lyrics replace
  // the current ones; timing them to the audio stays a manual "Sync words" step.
  function findSongLyrics() {
    if (!song || song.isDemo) return;
    const targetSong = song;
    dialogs.openLyrics({
      query: lyricsSearchQuery(targetSong.title),
      onPick(text) {
        if (song !== targetSong) return;
        const lines = parseLyrics(text, targetSong.duration);
        if (!lines.length) {
          status('Those lyrics could not be read. Try another result.');
          return;
        }
        targetSong.lyrics = lines;
        targetSong.lyricsTimed = hasTimestamps(text);
        status('Lyrics loaded. Use Sync words to light up each word as it is sung.');
        renderLyrics();
        renderControls();
      },
    });
  }

  async function syncSongLyrics() {
    if (!song?.sourceFile || syncController) return;
    const targetSong = song;
    const controller = new AbortController();
    syncController = controller;
    status('Syncing lyrics with audio…');
    renderControls();
    try {
      const form = new FormData();
      form.append('audio', targetSong.sourceFile, targetSong.sourceFile.name || 'audio.m4a');
      if (targetSong.lyrics.length) {
        // Plain-text lines only have an even spread of times; sending those as
        // hints pulls the aligner off the real timing, so send text alone.
        form.append('lyrics', JSON.stringify(targetSong.lyrics.map(({ start, end, text }) => (
          targetSong.lyricsTimed ? { start, end, text } : { text }
        ))));
      }
      const response = await fetch('/api/lyrics/sync', { method: 'POST', body: form, signal: controller.signal });
      const data = await response.json().catch(() => null);
      if (!response.ok) throw new Error(data?.error || `Lyric sync failed (${response.status}).`);
      if (controller.signal.aborted || song !== targetSong) return;
      const synced = parseLyrics(data?.lines, targetSong.duration);
      if (!synced.length) throw new Error('No vocal words could be synced in this audio.');
      targetSong.lyrics = synced;
      status('');
      renderLyrics();
    } catch (error) {
      if (controller.signal.aborted) return;
      status(error instanceof TypeError ? 'Local lyric sync requires the app server (npm start or npm run dev).' : error.message);
    } finally {
      if (syncController === controller) {
        syncController = null;
        renderControls();
      }
    }
  }

  function flagTarget() {
    const index = Math.floor(position / FRAME_SECONDS);
    if (!song?.targets[index]) return;
    try {
      saveSongEntry(song, (entry) => {
        if (!entry.flags.some((flag) => flag.frame === index)) {
          entry.flags.push({ frame: index, time: (index + 0.5) * FRAME_SECONDS, hz: song.targets[index] });
        }
      });
      status(`Flag saved at ${clock(position)}. It will be included in the validation report.`);
    } catch {
      status('This browser could not save your target flag.');
    }
  }

  function exportReport() {
    if (!song) return;
    const report = {
      schemaVersion: 1,
      generatedAt: new Date().toISOString(),
      browser: navigator.userAgent,
      recording: song.title,
      durationSeconds: song.duration,
      preparation: { elapsedMs: song.preparationMs, reference: song.metrics, knownReference: song.knownReference },
      scoringSettings: SCORING,
      configuredMicrophoneCorrectionMs: Number($('mic-delay').value),
      playback: transport.metrics(),
      lastResult,
      targetFlags: readHistory()[song.id]?.flags ?? [],
    };
    const pointer = URL.createObjectURL(new Blob([JSON.stringify(report, null, 2)], { type: 'application/json' }));
    const anchor = document.createElement('a');
    anchor.href = pointer;
    anchor.download = `melynora-validation-${Date.now()}.json`;
    anchor.click();
    setTimeout(() => URL.revokeObjectURL(pointer), 1000);
  }

  function listen(target, event, handler, options) {
    target.addEventListener(event, handler, { ...options, signal });
  }

  function openSettings() {
    settings.showModal();
  }

  // Fullscreen practice: the player fills the window (and the screen, where
  // the browser allows it) so nothing but the song competes for attention.
  function setFocusMode(on) {
    const player = $('player');
    if (player.classList.contains('is-focus') === on) return;
    player.classList.toggle('is-focus', on);
    document.documentElement.classList.toggle('has-focus-mode', on);
    $('focus-mode').setAttribute('aria-pressed', on);
    const label = on ? 'Exit fullscreen practice' : 'Fullscreen practice';
    $('focus-mode').setAttribute('aria-label', label);
    $('focus-mode').title = label;
    if (on && !document.fullscreenElement) document.documentElement.requestFullscreen?.().catch(() => {});
    if (!on && document.fullscreenElement) document.exitFullscreen?.().catch(() => {});
    paint();
    centerLyrics();
  }

  function startSingAlong() {
    const behavior = reducedMotion.matches ? 'instant' : 'smooth';
    if (!song) {
      loadDemo();
      $('studio').scrollIntoView({ block: 'start', behavior });
      return;
    }
    if (mode !== 'sing') setMode('sing');
    $('studio').scrollIntoView({ block: 'start', behavior });
    $(micChecked ? 'play' : 'mic').focus({ preventScroll: true });
  }

  listen($('open-upload'), 'click', () => dialogs.openUpload());
  listen($('open-history'), 'click', () => dialogs.openHistory());
  listen($('open-settings'), 'click', () => openSettings());
  listen($('focus-mode'), 'click', () => setFocusMode(!$('player').classList.contains('is-focus')));
  listen(document, 'fullscreenchange', () => { if (!document.fullscreenElement) setFocusMode(false); });
  listen(window, 'keydown', (event) => {
    if (event.key === 'Escape' && !document.querySelector('dialog[open]')) setFocusMode(false);
  });
  listen($('try-demo'), 'click', () => loadDemo());
  listen($('start-practice'), 'click', () => {
    const studio = $('studio');
    const behavior = reducedMotion.matches ? 'instant' : 'smooth';
    if (!song) {
      studio.focus({ preventScroll: true });
      loadDemo();
    } else if ($('play').disabled) {
      if (!micController) $('mic').click();
      $('mic').focus({ preventScroll: true });
    } else {
      $('play').focus({ preventScroll: true });
      void togglePlayback();
    }
    studio.scrollIntoView({ block: 'start', behavior });
  });
  listen($('end-session'), 'click', () => endSession());
  listen($('practice'), 'click', () => { if (mode !== 'practice') setMode('practice'); });
  listen($('sing'), 'click', () => { if (mode !== 'sing') setMode('sing'); });
  listen($('result-practice'), 'click', () => {
    setMode('practice');
    $('practice').focus();
  });
  listen($('result-sections'), 'click', (event) => {
    const button = event.target.closest('.section-practice');
    if (button) practiceSection(Number(button.dataset.start), Number(button.dataset.end));
  });
  listen($('replay'), 'click', () => {
    setMode('sing');
    $(micChecked ? 'play' : 'mic').focus();
  });
  listen(canvas, 'pointerdown', startDragSelection);
  listen(canvas, 'pointermove', (event) => { if (dragSelection) updateDraggedLoop(event); });
  listen(canvas, 'pointerup', (event) => finishDragSelection(event, true));
  listen(canvas, 'pointercancel', (event) => finishDragSelection(event, false));
  listen($('show-note-labels'), 'change', paint);
  function animateZoom() {
    zoomFrame = 0;
    const diff = targetSnippetLength - snippetLength;
    if (Math.abs(diff) < 0.01) {
      snippetLength = targetSnippetLength;
      paint();
      return;
    }
    snippetLength += diff * 0.22;
    paint();
    zoomFrame = requestAnimationFrame(animateZoom);
  }

  function updateZoomButtons() {
    $('zoom-out').disabled = !song || targetSnippetLength >= transport.duration;
    $('zoom-in').disabled = !song || targetSnippetLength <= MIN_WINDOW;
  }
  function zoom(direction) {
    if (!song) return;
    const step = direction * Math.max(0.5, targetSnippetLength * 0.18);
    targetSnippetLength = Math.min(transport.duration, Math.max(MIN_WINDOW, targetSnippetLength + step));
    updateZoomButtons();
    if (reducedMotion.matches) {
      snippetLength = targetSnippetLength;
      paint();
    } else if (!zoomFrame) zoomFrame = requestAnimationFrame(animateZoom);
  }
  listen($('zoom-in'), 'click', () => zoom(-1));
  listen($('zoom-out'), 'click', () => zoom(1));
  listen(canvas, 'wheel', (event) => {
    if (!event.deltaY || event.ctrlKey || $(event.deltaY > 0 ? 'zoom-out' : 'zoom-in').disabled) return;
    event.preventDefault();
    zoom(Math.sign(event.deltaY));
  }, { passive: false });
  listen($('reset-timeline'), 'click', () => {
    transport.pause();
    dragSelection = null;
    $('loop').checked = false;
    loop = null;
    transport.setLoop(null);
    repetition = 0;
    resetSamples();
    $('results').hidden = true;
    status();
    transport.seek(0);
    renderControls();
  });
  listen($('position'), 'input', () => {
    const time = Number($('position').value);
    const seek = loop ? Math.max(loop.start - loop.leadIn, Math.min(time, loop.end - 0.05)) : time;
    captureFloor = seek;
    latest = null;
    truncateSamples(samples, seek);
    transport.seek(seek);
  });
  for (const id of ['loop', 'loop-start', 'loop-end']) listen($(id), 'change', applyLoop);
  listen($('speed'), 'change', () => {
    rate = Number($('speed').value);
    resetSamples(position);
    transport.setRate(rate);
  });
  listen($('master-volume'), 'input', () => {
    const volume = Number($('master-volume').value);
    transport.setMasterVolume(volume / 100);
    $('master-value').textContent = `${volume}%`;
    fillSlider($('master-volume'));
  });
  listen($('lead-volume'), 'input', () => {
    const volume = Number($('lead-volume').value);
    transport.setLeadVolume(volume / 100);
    $('lead-value').textContent = `${volume}%`;
    fillSlider($('lead-volume'));
  });
  listen($('mic'), 'click', () => { micOnFirstPlay = false; micAutoBlocked = false; void toggleMic(); });
  listen($('mic-device'), 'change', () => {
    $('mic-device').title = $('mic-device').selectedOptions[0]?.title ?? '';
    if (!micController) return;
    micAutoBlocked = false;
    if (scoredRun) {
      transport.pause();
      status('Pass the input check to resume scoring.');
    }
    stopMic();
    renderControls();
    paint();
    void startMic();
  });
  if (navigator.mediaDevices?.addEventListener) {
    listen(navigator.mediaDevices, 'devicechange', () => { void refreshAudioInputs(); });
  }
  listen($('play'), 'click', togglePlayback);
  listen($('finish'), 'click', finishScored);
  if ($('find-lyrics')) listen($('find-lyrics'), 'click', findSongLyrics);
  if ($('sync-lyrics')) listen($('sync-lyrics'), 'click', syncSongLyrics);
  listen($('flag'), 'click', flagTarget);
  listen($('export'), 'click', exportReport);
  listen(window, 'pagehide', () => endSession());
  listen(window, 'pointerdown', markSessionActivity, { passive: true });
  listen(window, 'keydown', markSessionActivity);
  listen(document, 'visibilitychange', expireIdleSession);
  const resizeObserver = new ResizeObserver(() => {
    paint();
    centerLyrics();
  });
  resizeObserver.observe(canvas);
  resizeObserver.observe($('lyrics-lines'));
  void refreshAudioInputs();
  fillSlider($('master-volume'));
  fillSlider($('lead-volume'));
  loadDemo({ deferMic: true });

  return {
    loadSong,
    startSingAlong,
    prepareRangeTest() {
      transport.pause();
      stopMic();
      if (scoredRun) status('Enable the mic and pass the input check to resume scoring.');
      renderControls();
      paint();
    },
    dispose() {
      bindings.abort();
      cancelAnimationFrame(zoomFrame);
      cancelAnimationFrame(effectsFrame);
      resizeObserver.disconnect();
      setFocusMode(false);
      releaseSession();
      transport.clear();
    },
  };
}
