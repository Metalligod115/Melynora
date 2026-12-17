import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdtemp, readdir, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Readable } from 'node:stream';
import { fileURLToPath } from 'node:url';
import { separateVocals } from './vocal-separation.js';

// YouTube audio import shared by server.js (production) and vite.config.js
// (dev middleware), so the import box works identically on both servers.
// Only videos the user has the rights to use should be imported; YouTube's
// terms restrict downloading, so this is for your own/permitted recordings.
const MAX_IMPORT_SECONDS = 15 * 60; // matches the app's 15-minute audio limit

// Search results whose title names isolated vocals sort ahead of other matches.
function vocalRank(title) {
  return typeof title === 'string' && /\bisolated\s+vocals?\b/i.test(title) ? 1 : 0;
}
const MAX_IMPORT_BYTES = 100 * 1024 * 1024; // matches the app's 100 MB limit
const AUDIO_MIME = { m4a: 'audio/mp4', mp4: 'audio/mp4', webm: 'audio/webm', opus: 'audio/ogg', ogg: 'audio/ogg', mp3: 'audio/mpeg', wav: 'audio/wav' };

export function youtubeVideoId(input) {
  if (typeof input !== 'string') return null;
  const value = input.trim();
  if (/^[A-Za-z0-9_-]{11}$/.test(value)) return value;
  let parsed;
  try {
    parsed = new URL(/^https?:\/\//i.test(value) ? value : `https://${value}`);
  } catch {
    return null;
  }
  const host = parsed.hostname.replace(/^www\.|^m\./, '');
  let id = null;
  if (host === 'youtu.be') id = parsed.pathname.split('/')[1];
  else if (host === 'youtube.com' || host === 'music.youtube.com' || host === 'youtube-nocookie.com') {
    if (parsed.pathname === '/watch') id = parsed.searchParams.get('v');
    else {
      const match = /^\/(?:shorts|live|embed|v)\/([A-Za-z0-9_-]{11})/.exec(parsed.pathname);
      id = match?.[1];
    }
  }
  return id && /^[A-Za-z0-9_-]{11}$/.test(id) ? id : null;
}

function bundledYtDlp() {
  // A standalone yt-dlp placed next to this file (gitignored) just works,
  // and stays current independently of any Python install.
  for (const name of ['yt-dlp.exe', 'yt-dlp']) {
    const path = fileURLToPath(new URL(`./${name}`, import.meta.url));
    if (existsSync(path)) return path;
  }
  return null;
}

function ytDlpCandidates() {
  // YTDLP_PATH points at a yt-dlp executable (keeps tests/deployment explicit).
  if (process.env.YTDLP_PATH) return [[process.env.YTDLP_PATH]];
  const candidates = [];
  const bundled = bundledYtDlp();
  if (bundled) candidates.push([bundled]);
  candidates.push(['yt-dlp'], ['python', '-m', 'yt_dlp'], ['py', '-m', 'yt_dlp'], ['python3', '-m', 'yt_dlp']);
  return candidates;
}

let resolvedYtDlp = null;

function runProcess(command, args, timeoutMs, timeoutMessage = 'Process timed out.') {
  return new Promise((resolve, reject) => {
    const child = spawn(command[0], [...command.slice(1), ...args], { windowsHide: true });
    const stdout = [];
    const stderr = [];
    let stdoutBytes = 0;
    let settled = false;
    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      child.kill();
      reject(Object.assign(new Error(timeoutMessage), { statusCode: 504 }));
    }, timeoutMs);
    child.stdout.on('data', (chunk) => {
      stdoutBytes += chunk.length;
      if (stdoutBytes <= 16 * 1024 * 1024) stdout.push(chunk);
    });
    child.stderr.on('data', (chunk) => { if (stderr.reduce((n, c) => n + c.length, 0) < 64 * 1024) stderr.push(chunk); });
    child.on('error', (error) => {
      clearTimeout(timer);
      if (settled) return;
      settled = true;
      reject(error);
    });
    child.on('close', (code) => {
      clearTimeout(timer);
      if (settled) return;
      settled = true;
      const out = Buffer.concat(stdout).toString('utf8');
      if (code === 0) resolve(out);
      else reject(Object.assign(new Error(Buffer.concat(stderr).toString('utf8').trim()), { statusCode: 502 }));
    });
  });
}

async function runYtDlp(args, timeoutMs = 5 * 60 * 1000) {
  const candidates = resolvedYtDlp ? [resolvedYtDlp] : ytDlpCandidates();
  let lastError = null;
  for (const command of candidates) {
    try {
      // Modern yt-dlp needs a JS runtime to discover some YouTube formats.
      // Reuse the Node executable already running Melynora.
      const out = await runProcess(command, ['--js-runtimes', `node:${process.execPath}`, ...args], timeoutMs, 'YouTube import timed out.')
        .catch((error) => {
          if (/no such option: --js-runtimes/i.test(error.message)) {
            return runProcess(command, args, timeoutMs, 'YouTube import timed out.');
          }
          throw error;
        });
      resolvedYtDlp = command;
      return out;
    } catch (error) {
      if (error.code === 'ENOENT' || error.code === 'EINVAL') {
        lastError = error;
        continue;
      }
      resolvedYtDlp = command; // the binary exists; its failure is the result
      throw error;
    }
  }
  throw lastError ?? Object.assign(new Error('yt-dlp was not found.'), { code: 'ENOENT' });
}

// The last ERROR line yt-dlp printed, cleaned up for display. This is what
// separates "age-restricted (needs cookies)" from "unavailable" from
// "no formats (PO token required)" — all of which look identical otherwise.
export function ytDlpErrorDetail(error) {
  const lines = String(error?.message || '')
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line.startsWith('ERROR:'));
  const last = lines.at(-1)?.replace(/^ERROR:\s*/, '') || 'yt-dlp reported an error.';
  return last.replace(/https?:\/\/\S+/g, '…').replace(/\s+/g, ' ').slice(0, 240);
}

const NON_LYRIC_CUE = /^\[(?:music|applause|laughter|cheering|instrumental)\]$/i;

function parseVttTime(value) {
  const token = String(value ?? '').trim().split(/\s+/)[0];
  const match = /^(?:(\d+):)?(\d{1,2}):(\d{1,2})\.(\d{1,3})$/.exec(token);
  if (!match) return null;
  const [, hours, minutes, seconds, fraction] = match;
  return Number(hours || 0) * 3600 + Number(minutes) * 60 + Number(seconds) + Number(`0.${fraction}`);
}

function cleanVttText(text) {
  return String(text ?? '')
    .replace(/<[^>]+>/g, '')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/\s+/g, ' ')
    .trim();
}

function decodeEntities(text) {
  return String(text ?? '')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"');
}

function distributeTimedWords(tokens, start, end, words, joinPrev = false) {
  if (!tokens.length) return;
  const weights = tokens.map((token) => Math.max(1, token.length));
  const total = weights.reduce((sum, n) => sum + n, 0);
  const span = Math.max(0.05 * tokens.length, end - start);
  let cursor = start;
  tokens.forEach((token, index) => {
    const dur = span * (weights[index] / total);
    const wStart = cursor;
    const wEnd = Math.max(wStart + 0.04, cursor + dur);
    cursor += dur;
    if (index === 0 && joinPrev && words.length) {
      words[words.length - 1].text += token;
      words[words.length - 1].end = Math.max(words[words.length - 1].end, wEnd);
    } else {
      words.push({ start: wStart, end: wEnd, text: token });
    }
  });
}

function parseInlineTimedWords(rawText, cueStart, cueEnd, tagRegex, parseTagTime) {
  const matches = [...rawText.matchAll(tagRegex)];
  if (!matches.length) return null;
  const spans = [];
  let cursor = 0;
  let spanStart = cueStart;
  for (const match of matches) {
    const tagTime = parseTagTime(match);
    const chunk = decodeEntities(rawText.slice(cursor, match.index).replace(/<[^>]+>/g, ''));
    if (tagTime !== null) {
      spans.push({ start: spanStart, end: Math.max(spanStart + 0.04, tagTime), raw: chunk });
      spanStart = tagTime;
    }
    cursor = match.index + match[0].length;
  }
  const tail = decodeEntities(rawText.slice(cursor).replace(/<[^>]+>/g, ''));
  spans.push({ start: spanStart, end: Math.max(spanStart + 0.08, cueEnd), raw: tail });

  const words = [];
  let prevEndedWithSpace = true;
  for (const span of spans) {
    const trimmed = span.raw.replace(/\s+/g, ' ').trim();
    if (!trimmed) {
      if (/\s/.test(span.raw)) prevEndedWithSpace = true;
      continue;
    }
    const joinPrev = !prevEndedWithSpace && !/^\s/.test(span.raw) && words.length > 0 && !/^[(\["'“]/.test(trimmed);
    const tokens = trimmed.split(' ').filter(Boolean);
    distributeTimedWords(tokens, span.start, span.end, words, joinPrev);
    prevEndedWithSpace = /\s$/.test(span.raw);
  }
  return words.length ? words : null;
}

// Auto-generated captions arrive as a rolling window ("line one", then
// "line one word two", …) and often carry inline <HH:MM:SS.mmm><c> word
// timestamps. Collapse rolling windows and keep word timings when present.
export function parseVttText(text) {
  const lines = [];
  for (const block of String(text ?? '').split(/\r?\n\r?\n+/)) {
    const rows = block.split(/\r?\n/);
    const timing = rows.findIndex((row) => row.includes('-->'));
    if (timing < 0) continue;
    const [rawStart, rawEnd] = rows[timing].split('-->');
    const start = parseVttTime(rawStart);
    const end = parseVttTime(rawEnd);
    if (start === null || end === null) continue;
    let contentRows = rows.slice(timing + 1).filter((row) => row.trim());
    if (!contentRows.length) continue;

    // YouTube 2-line captions repeat the previous line on the top row while
    // the new line rolls on the bottom row. Drop the repeated top row.
    const last = lines.at(-1);
    while (contentRows.length > 1 && last && cleanVttText(contentRows[0]) === last.text) {
      contentRows = contentRows.slice(1);
    }

    const joinedRaw = contentRows.join(' ');
    const words = parseInlineTimedWords(
      joinedRaw,
      start,
      end,
      /<((?:\d+:)?\d{1,2}:\d{1,2}\.\d{1,3})>/g,
      (match) => parseVttTime(match[1]),
    );
    if (words) {
      const lyric = words.map((w) => w.text).join(' ');
      if (!lyric || NON_LYRIC_CUE.test(lyric)) continue;
      if (last && lyric === last.text) continue;
      lines.push({ start: words[0].start, end: words.at(-1).end, text: lyric, words });
      continue;
    }

    const lyric = cleanVttText(joinedRaw);
    if (!lyric || NON_LYRIC_CUE.test(lyric)) continue;
    if (last && (lyric === last.text || last.text.endsWith(lyric))) {
      if (!last.words?.length) last.end = end;
      continue;
    }
    if (last && !last.words?.length && lyric.startsWith(last.text)) {
      last.end = end;
      const rest = lyric.slice(last.text.length).trim();
      if (rest) lines.push({ start, end, text: rest });
      continue;
    }
    lines.push({ start, end, text: lyric });
  }
  return lines;
}

// LRCLIB synced lyrics are LRC: [mm:ss.xx] text, starts only (or enhanced
// LRC with inline <mm:ss.xx> word timestamps).
export function parseLrcText(text) {
  const lines = [];
  for (const row of String(text ?? '').split(/\r?\n/)) {
    const tags = [...row.matchAll(/\[(\d+):(\d{1,2}(?:\.\d+)?)\]/g)];
    if (!tags.length) continue;
    const body = row.replace(/\[[^\]]*\]/g, '');
    const lyric = cleanVttText(body);
    if (!lyric) continue;
    const hasWordTags = tags.length === 1 && /<(\d+):(\d{1,2}(?:\.\d+)?)>/.test(body);
    for (const [, minutes, seconds] of tags) {
      const start = Number(minutes) * 60 + Number(seconds);
      const entry = { start, end: start + 4, text: lyric };
      if (hasWordTags) {
        const words = parseInlineTimedWords(
          body,
          start,
          start + 4,
          /<(\d+):(\d{1,2}(?:\.\d+)?)>/g,
          (match) => Number(match[1]) * 60 + Number(match[2]),
        );
        if (words?.length) {
          entry.words = words;
          entry.end = words.at(-1).end;
        }
      }
      lines.push(entry);
    }
  }
  lines.sort((a, b) => a.start - b.start);
  return lines.map((line, index) => {
    const nextStart = index + 1 < lines.length ? lines[index + 1].start : line.end;
    if (line.words?.length) {
      const lastWord = line.words.at(-1);
      if (nextStart > lastWord.start && lastWord.end > nextStart) lastWord.end = nextStart;
      return { ...line, end: Math.max(line.start, lastWord.end) };
    }
    return { ...line, end: index + 1 < lines.length ? nextStart : line.end };
  });
}

const LYRICS_HEADERS = { 'User-Agent': 'Melynora/0.1 (+https://github.com/Metalligod115/Melynora)' };

// Lyrics are only searched and downloaded on request: the user searches by
// file name, then picks one result. Nothing is attached automatically.
async function lyricsJson(url, fetchFn) {
  const response = await fetchFn(url, { headers: LYRICS_HEADERS, signal: AbortSignal.timeout(10000) });
  return response.ok ? response.json().catch(() => null) : null;
}

async function searchLrclib(query, fetchFn) {
  const hits = await lyricsJson(`https://lrclib.net/api/search?${new URLSearchParams({ q: query })}`, fetchFn);
  if (!Array.isArray(hits)) return [];
  return hits
    .filter((hit) => Number.isInteger(hit?.id) && (hit.syncedLyrics || hit.plainLyrics))
    .slice(0, 10)
    .map((hit) => ({
      source: 'lrclib',
      ref: String(hit.id),
      title: String(hit.trackName || hit.name || 'Untitled').slice(0, 200),
      artist: String(hit.artistName || '').slice(0, 200),
      synced: Boolean(hit.syncedLyrics),
      duration: Number(hit.duration) > 0 ? Math.round(Number(hit.duration)) : null,
    }))
    .sort((a, b) => Number(b.synced) - Number(a.synced));
}

export function parseGeniusHtml(html) {
  const text = String(html ?? '');
  const containers = [];
  const openTag = /<div\b[^>]*data-lyrics-container=(?:"true"|'true'|true)[^>]*>/gi;
  let match;
  while ((match = openTag.exec(text)) !== null) {
    let depth = 1;
    let cursor = match.index + match[0].length;
    const tagRe = /<\/?div\b[^>]*>/gi;
    tagRe.lastIndex = cursor;
    let tag;
    while ((tag = tagRe.exec(text)) !== null) {
      if (tag[0].startsWith('</')) depth -= 1;
      else depth += 1;
      if (depth === 0) {
        containers.push(text.slice(cursor, tag.index));
        break;
      }
    }
  }
  if (!containers.length) return null;
  const lines = [];
  for (const block of containers) {
    const decoded = decodeEntities(
      block
        .replace(/<br\s*\/?>/gi, '\n')
        .replace(/<[^>]+>/g, '')
        .replace(/&#x27;|&#39;/gi, "'"),
    );
    for (const raw of decoded.split(/\r?\n/)) {
      const line = raw.replace(/\s+/g, ' ').trim();
      if (!line || /^\[[^\]]+\]$/.test(line)) continue;
      lines.push({ text: line });
    }
  }
  return lines.length ? lines : null;
}

function isGeniusUrl(value) {
  if (typeof value !== 'string' || value.length > 300) return false;
  try {
    const url = new URL(value);
    return url.protocol === 'https:' && url.hostname === 'genius.com' && !url.username && !url.password;
  } catch {
    return false;
  }
}

async function searchGenius(query, fetchFn) {
  const token = process.env.GENIUS_ACCESS_TOKEN;
  let hits = null;
  if (token) {
    const res = await fetchFn(`https://api.genius.com/search?q=${encodeURIComponent(query)}`, {
      headers: { ...LYRICS_HEADERS, Authorization: `Bearer ${token}` },
      signal: AbortSignal.timeout(10000),
    });
    if (res.ok) {
      const data = await res.json().catch(() => null);
      hits = data?.response?.hits?.map((h) => h?.result) ?? null;
    }
  } else {
    const res = await fetchFn(`https://genius.com/api/search/multi?q=${encodeURIComponent(query)}`, {
      headers: LYRICS_HEADERS,
      signal: AbortSignal.timeout(10000),
    });
    if (res.ok) {
      const data = await res.json().catch(() => null);
      hits = data?.response?.sections?.find((s) => s?.type === 'song')?.hits?.map((h) => h?.result) ?? null;
    }
  }
  return (hits ?? [])
    .filter((item) => isGeniusUrl(item?.url))
    .slice(0, 10)
    .map((item) => ({
      source: 'genius',
      ref: item.url,
      title: String(item.title || 'Untitled').slice(0, 200),
      artist: String(item.primary_artist?.name || '').slice(0, 200),
      synced: false,
      duration: null,
    }));
}

// Genius pages carry plain text only; the app times it against the audio later.
async function fetchGeniusText(url, fetchFn) {
  const page = await fetchFn(url, { headers: LYRICS_HEADERS, signal: AbortSignal.timeout(10000) });
  if (!page.ok) return null;
  const lines = parseGeniusHtml(await page.text());
  return lines ? lines.map((line) => line.text).join('\n') : null;
}

// Local Whisper transcription / forced alignment (transcribe.py + faster-whisper).
// Best-effort for YouTube imports (returns null on error); strict when invoked directly.
async function transcribeAudioLines(audioPath, { alignLines = null, dir = null, throwOnError = false } = {}) {
  const script = fileURLToPath(new URL('./transcribe.py', import.meta.url));
  const model = /^\S+$/.test(process.env.WHISPER_MODEL || '') ? process.env.WHISPER_MODEL : 'tiny.en';
  const candidates = process.env.PYTHON_PATH ? [[process.env.PYTHON_PATH]] : [['python'], ['py'], ['python3']];
  const extraArgs = [];
  if (alignLines?.length && dir) {
    const alignPath = join(dir, 'align.json');
    await writeFile(alignPath, JSON.stringify(alignLines), 'utf8');
    extraArgs.push('--align', alignPath);
  }
  for (const command of candidates) {
    try {
      const out = await runProcess(command, [script, audioPath, model, ...extraArgs], 10 * 60 * 1000, 'Transcription timed out.');
      const lines = JSON.parse(out);
      return Array.isArray(lines) && lines.length ? lines : null;
    } catch (error) {
      if (error.code === 'ENOENT' || error.code === 'EINVAL') continue;
      const detail = ytDlpErrorDetail(error) || String(error.message || error).slice(0, 200);
      console.error(`[youtube-lyrics] transcription unavailable: ${detail}`);
      if (throwOnError) throw Object.assign(new Error(`Lyric transcription failed: ${detail}`), { statusCode: 503 });
      return null;
    }
  }
  const missing = 'no python executable found (set PYTHON_PATH or install Python).';
  console.error(`[youtube-lyrics] transcription unavailable: ${missing}`);
  if (throwOnError) throw Object.assign(new Error(`Local lyric sync is unavailable: ${missing}`), { statusCode: 503 });
  return null;
}

function sendJson(response, status, payload) {
  response.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
  response.end(JSON.stringify(payload));
}

async function readJsonBody(request, response) {
  let body = '';
  for await (const chunk of request) {
    body += chunk;
    if (body.length > 8192) {
      sendJson(response, 413, { error: 'That request was too large.' });
      request.destroy();
      return null;
    }
  }
  try {
    return JSON.parse(body) ?? {};
  } catch {
    sendJson(response, 400, { error: 'Send a valid JSON request.' });
    return null;
  }
}

// Optional opt-in (YTDLP_COOKIES_FROM_BROWSER=chrome|edge|firefox|…): lets
// yt-dlp use that browser's sign-in for age-restricted videos. Off by
// default because it reads the browser's cookie store.
function cookieArgs() {
  const browser = /^(chrome|edge|firefox|brave|chromium|opera|vivaldi|safari)$/.test(process.env.YTDLP_COOKIES_FROM_BROWSER || '')
    ? process.env.YTDLP_COOKIES_FROM_BROWSER
    : null;
  return browser ? ['--cookies-from-browser', browser] : [];
}

async function encodeMp3(source, destination) {
  const ffmpeg = process.env.FFMPEG_PATH || (await import('ffmpeg-static').catch(() => null))?.default;
  if (!ffmpeg || !existsSync(ffmpeg)) {
    throw Object.assign(new Error('MP3 conversion requires FFmpeg. Run npm install or set FFMPEG_PATH to its executable.'), { statusCode: 503 });
  }
  const progress = await runProcess([ffmpeg], [
    '-nostdin', '-loglevel', 'error', '-progress', 'pipe:1',
    '-protocol_whitelist', 'file', '-i', source, '-map', '0:a:0', '-map_metadata', '-1',
    '-t', String(MAX_IMPORT_SECONDS + 1), '-c:a', 'libmp3lame', '-b:a', '192k', '-ac', '2', destination,
  ], 120_000, 'MP3 conversion timed out.');
  // Check the encoded duration too when YouTube lacks reliable metadata.
  const micros = Number([...progress.matchAll(/out_time_us=(\d+)/g)].at(-1)?.[1]);
  if (micros > (MAX_IMPORT_SECONDS + 0.1) * 1e6) {
    throw Object.assign(new Error('Choose a video up to 15 minutes long.'), { statusCode: 400 });
  }
}

export async function handleYoutubeSearch(request, response, extract = runYtDlp) {
  const payload = await readJsonBody(request, response);
  if (payload === null) return;
  const query = typeof payload.query === 'string' ? payload.query.trim() : '';
  if (!query || query.length > 200 || query.includes('\0')) {
    return sendJson(response, 400, { error: 'Enter a song or artist name up to 200 characters long.' });
  }
  try {
    // Plain search and an "isolated vocals" search run together. Vocal-stem
    // matches are ranked first; plain matches fill in behind them.
    const searchFor = async (term) => {
      const output = await extract([
        '--ignore-config', '--flat-playlist', '--dump-single-json', '--', `ytsearch15:${term}`,
      ], 30_000);
      return JSON.parse(output).entries ?? [];
    };
    const [plain, vocals] = await Promise.all([
      searchFor(query),
      searchFor(`${query} isolated vocals`).catch(() => []),
    ]);
    const candidates = [];
    const seen = new Set();
    for (const entry of [...vocals.map(entry => ({ entry, rank: vocalRank(entry?.title) })), ...plain.map(entry => ({ entry, rank: 0 }))]) {
      const { id } = entry.entry ?? {};
      if (!id || youtubeVideoId(id) !== id || !entry.entry.title || seen.has(id)) continue;
      if (entry.entry.is_live || ['is_live', 'is_upcoming'].includes(entry.entry.live_status) || entry.entry.duration > MAX_IMPORT_SECONDS) continue;
      seen.add(id);
      candidates.push(entry);
    }
    // Array.prototype.sort is stable, so each rank keeps YouTube's own order.
    const results = candidates
      .sort((a, b) => b.rank - a.rank)
      .slice(0, 10)
      .map(({ entry }) => ({
        id: entry.id, title: entry.title, channel: entry.channel || entry.uploader || '',
        duration: entry.duration > 0 ? Math.round(entry.duration) : null,
      }));
    sendJson(response, 200, { results });
  } catch (error) {
    if (error.code === 'ENOENT') return sendJson(response, 503, { error: 'YouTube search requires yt-dlp on the server.' });
    if (error.statusCode === 504) return sendJson(response, 504, { error: 'YouTube search timed out. Please try again.' });
    sendJson(response, 502, { error: 'Could not search YouTube. Please try again.' });
  }
}

// Recommended warmups come from one fixed channel, so the list is fetched once
// and reused for a while instead of hitting YouTube every time the dialog opens.
const WARMUP_CHANNEL_URL = 'https://www.youtube.com/@Jacobsvocalacademy/videos';
const WARMUP_CACHE_MS = 12 * 60 * 60 * 1000;
const WARMUP_TITLE = /\bwarm[\s-]?ups?\b/i;
const warmupCache = { videos: null, at: 0, pending: null };

async function fetchWarmups(extract) {
  const output = await extract([
    '--ignore-config', '--flat-playlist', '--dump-single-json', '--playlist-end', '400', '--', WARMUP_CHANNEL_URL,
  ], 60_000);
  const playlist = JSON.parse(output);
  const channel = playlist.channel || playlist.uploader || '';
  const seen = new Set();
  const videos = [];
  for (const entry of playlist.entries ?? []) {
    const id = entry?.id;
    if (!id || youtubeVideoId(id) !== id || seen.has(id) || !WARMUP_TITLE.test(entry.title ?? '')) continue;
    if (entry.is_live || ['is_live', 'is_upcoming'].includes(entry.live_status) || entry.duration > MAX_IMPORT_SECONDS) continue;
    seen.add(id);
    videos.push({
      id, title: entry.title, channel: entry.channel || entry.uploader || channel,
      duration: entry.duration > 0 ? Math.round(entry.duration) : null,
    });
  }
  return videos;
}

export async function handleYoutubeWarmups(request, response, extract = runYtDlp, cache = warmupCache) {
  try {
    if (!cache.videos || Date.now() - cache.at > WARMUP_CACHE_MS) {
      // Concurrent requests share one yt-dlp run.
      cache.pending ??= fetchWarmups(extract).finally(() => { cache.pending = null; });
      const videos = await cache.pending;
      if (cache.videos !== videos) Object.assign(cache, { videos, at: Date.now() });
    }
    sendJson(response, 200, { results: cache.videos });
  } catch (error) {
    if (error.code === 'ENOENT') return sendJson(response, 503, { error: 'Vocal warmups require yt-dlp on the server.' });
    if (error.statusCode === 504) return sendJson(response, 504, { error: 'Loading vocal warmups timed out.' });
    sendJson(response, 502, { error: 'Could not load vocal warmups.' });
  }
}

export async function handleYoutubeImport(request, response, extract = runYtDlp, separate = separateVocals) {
  const payload = await readJsonBody(request, response);
  if (payload === null) return;
  const mp3 = payload?.format === 'mp3';
  if (payload?.format !== undefined && !mp3) {
    sendJson(response, 400, { error: 'Only MP3 downloads are supported.' });
    return;
  }
  // Opt-in: replace the downloaded mix with its isolated lead vocal (BS-RoFormer).
  const isolate = payload?.isolate === true;
  if (payload?.isolate !== undefined && typeof payload.isolate !== 'boolean') {
    sendJson(response, 400, { error: 'Send "isolate" as true or false.' });
    return;
  }
  if (isolate && mp3) {
    sendJson(response, 400, { error: 'Vocal isolation is only available when importing for practice, not for MP3 downloads.' });
    return;
  }
  const controller = new AbortController();
  response.once?.('close', () => controller.abort());
  const id = youtubeVideoId(payload?.url);
  if (!id) {
    sendJson(response, 400, { error: 'Paste a YouTube video URL, or an 11-character video ID.' });
    return;
  }
  // Only the canonical URL built from the validated ID reaches yt-dlp.
  const url = `https://www.youtube.com/watch?v=${id}`;
  const cookies = cookieArgs();
  // Some videos only expose formats to certain player clients (or transiently
  // 403): retry once asking for alternate clients before giving up.
  const attempts = [
    [...cookies],
    [...cookies, '--retries', '3', '--fragment-retries', '3', '--extractor-args', 'youtube:player_client=web_safari,tv,android'],
  ];
  const dir = await mkdtemp(join(tmpdir(), 'melynora-youtube-'));
  try {
    let info;
    let downloaded = false;
    let lastError = null;
    for (const extraArgs of attempts) {
      try {
        info = JSON.parse(await extract(['--no-playlist', '--no-warnings', ...extraArgs, '--dump-single-json', url]));
        if (mp3 && info.is_live) {
          sendJson(response, 400, { error: 'Choose a recorded video instead of a live stream.' });
          return;
        }
        if (Number.isFinite(info.duration) && info.duration > MAX_IMPORT_SECONDS) {
          const minutes = Math.round(info.duration / 60);
          sendJson(response, 400, { error: `That video is about ${minutes} minutes long. Melynora can load audio up to 15 minutes; trim it first or upload a shorter file.` });
          return;
        }
        await extract([
          '--no-playlist', '--no-warnings', '--max-filesize', '100M', ...extraArgs,
          // Audio-only first; fall back to a muxed file (its audio track is what
          // the app plays/decodes) for videos where YouTube only offers those.
          '-f', 'bestaudio[ext=m4a]/bestaudio[ext=webm]/bestaudio/best[ext=mp4]/best',
          '-o', join(dir, 'audio.%(ext)s'), url,
        ]);
        downloaded = true;
        break;
      } catch (error) {
        // Only yt-dlp's own failures (502) get the alternate-client retry;
        // missing binary (ENOENT), timeouts and the length cap do not.
        if (error.code === 'ENOENT' || error.statusCode !== 502) throw error;
        lastError = error;
      }
    }
    if (!downloaded) throw lastError ?? Object.assign(new Error('yt-dlp produced no audio file.'), { statusCode: 502 });
    const files = (await readdir(dir)).filter((name) => /^audio\.[A-Za-z0-9]+$/.test(name));
    if (!files.length) throw Object.assign(new Error('yt-dlp produced no audio file.'), { statusCode: 502 });
    const source = join(dir, files[0]);
    if ((await stat(source)).size > MAX_IMPORT_BYTES) {
      sendJson(response, 413, { error: 'That audio is over the 100 MB limit. Choose a shorter or lower-quality video.' });
      return;
    }
    const output = mp3 ? join(dir, 'download.mp3') : isolate ? join(dir, 'vocals.wav') : source;
    if (isolate) {
      try {
        await separate(source, output, { signal: controller.signal });
      } catch (error) {
        if (controller.signal.aborted) return;
        sendJson(response, error.statusCode ?? 500, { error: error.statusCode ? error.message : 'Could not isolate the vocals from this audio.' });
        return;
      }
    }
    if (mp3) {
      try {
        await encodeMp3(source, output);
      } catch (error) {
        if ([400, 503, 504].includes(error.statusCode)) sendJson(response, error.statusCode, { error: error.message });
        else sendJson(response, 502, { error: 'Could not convert this audio to MP3. Try another video.' });
        return;
      }
    }
    const bytes = await readFile(output);
    const extension = mp3 ? 'mp3' : isolate ? 'wav' : files[0].split('.').at(-1).toLowerCase();
    response.writeHead(200, {
      ...(mp3 && { 'Content-Disposition': 'attachment; filename="audio.mp3"' }),
      'Content-Type': AUDIO_MIME[extension] ?? 'application/octet-stream',
      'Content-Length': bytes.length,
      'X-Video-Title': encodeURIComponent(String(info.title || 'YouTube audio').slice(0, 200)),
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff',
    });
    response.end(bytes);
  } catch (error) {
    if (response.writableEnded) return;
    if (error.code === 'ENOENT') {
      sendJson(response, 503, { error: 'YouTube import is not available on this server: yt-dlp was not found. Download the latest yt-dlp (https://github.com/yt-dlp/yt-dlp/releases) next to youtube-import.js, or point YTDLP_PATH at a yt-dlp executable, then restart the server.' });
    } else if (error.statusCode === 400 || error.statusCode === 413 || error.statusCode === 504) {
      sendJson(response, error.statusCode, { error: error.message });
    } else {
      const detail = ytDlpErrorDetail(error);
      console.error(`[youtube-import] ${id}: ${detail}`);
      if (/DRM protected/i.test(detail)) {
        sendJson(response, 422, { error: 'YouTube marks this video as DRM protected, so its audio cannot be imported. Try a different video, or upload an audio file you have.' });
        return;
      }
      sendJson(response, 502, { error: `Could not download audio for that video: ${detail}` });
    }
  } finally {
    await rm(dir, { recursive: true, force: true }).catch(() => {});
  }
}

// POST {"query": "..."} -> { results: [{source, ref, title, artist, synced, duration}] }
// Searches LRCLIB and Genius. Results are only listed; their text is fetched
// by handleLyricsFetch when the user picks one.
export async function handleLyricsSearch(request, response, fetchFn = fetch) {
  const payload = await readJsonBody(request, response);
  if (payload === null) return;
  const query = typeof payload.query === 'string' ? payload.query.trim() : '';
  if (!query || query.length > 200 || query.includes('\0')) {
    return sendJson(response, 400, { error: 'Enter a song or artist name up to 200 characters long.' });
  }
  const [lrclib, genius] = await Promise.allSettled([searchLrclib(query, fetchFn), searchGenius(query, fetchFn)]);
  if (lrclib.status === 'rejected' && genius.status === 'rejected') {
    return sendJson(response, 502, { error: 'Lyrics search is unavailable right now. Try again in a moment.' });
  }
  sendJson(response, 200, { results: [...(lrclib.value ?? []), ...(genius.value ?? [])] });
}

// POST {"source": "lrclib" | "genius", "ref": "..."} -> { text, synced }
export async function handleLyricsFetch(request, response, fetchFn = fetch) {
  const payload = await readJsonBody(request, response);
  if (payload === null) return;
  const { source, ref } = payload;
  const lrclibId = source === 'lrclib' && typeof ref === 'string' && /^\d{1,12}$/.test(ref);
  const genius = source === 'genius' && isGeniusUrl(ref);
  if (!lrclibId && !genius) {
    return sendJson(response, 400, { error: 'Choose one of the lyrics results.' });
  }
  try {
    let text = null;
    let synced = false;
    if (lrclibId) {
      const record = await lyricsJson(`https://lrclib.net/api/get/${ref}`, fetchFn);
      if (record?.syncedLyrics) {
        text = record.syncedLyrics;
        synced = true;
      } else {
        text = record?.plainLyrics ?? null;
      }
    } else {
      text = await fetchGeniusText(ref, fetchFn);
    }
    if (!text?.trim()) return sendJson(response, 404, { error: 'Those lyrics are no longer available.' });
    sendJson(response, 200, { text, synced });
  } catch {
    sendJson(response, 502, { error: 'Could not load those lyrics. Try another result.' });
  }
}

// POST multipart/form-data (audio file + optional JSON lyrics array) -> { lines }
// Runs local faster-whisper word transcription or alignment on uploaded audio.
export async function handleLyricsSync(request, response) {
  const maxBodyBytes = MAX_IMPORT_BYTES + 2 * 1024 * 1024;
  const contentLength = Number(request.headers['content-length']);
  if (Number.isFinite(contentLength) && contentLength > maxBodyBytes) {
    sendJson(response, 413, { error: 'Audio upload exceeds the 100 MB limit.' });
    return;
  }
  const dir = await mkdtemp(join(tmpdir(), 'melynora-sync-'));
  try {
    let received = 0;
    const limited = Readable.toWeb(request).pipeThrough(new TransformStream({
      transform(chunk, controller) {
        received += chunk.byteLength;
        if (received > maxBodyBytes) {
          controller.error(Object.assign(new Error('Audio upload exceeds the 100 MB limit.'), { statusCode: 413 }));
          return;
        }
        controller.enqueue(chunk);
      },
    }));
    const form = await new Request('http://localhost/api/lyrics/sync', {
      method: 'POST',
      headers: request.headers,
      body: limited,
      duplex: 'half',
    }).formData();
    const audio = form.get('audio');
    if (!audio || typeof audio.arrayBuffer !== 'function' || !audio.size) {
      sendJson(response, 400, { error: 'Send an audio file in the "audio" form field.' });
      return;
    }
    if (audio.size > MAX_IMPORT_BYTES) {
      sendJson(response, 413, { error: 'Audio upload exceeds the 100 MB limit.' });
      return;
    }
    let alignLines = null;
    const rawLyrics = form.get('lyrics');
    if (typeof rawLyrics === 'string' && rawLyrics.trim()) {
      const parsed = JSON.parse(rawLyrics);
      if (Array.isArray(parsed) && parsed.length) alignLines = parsed;
    }
    const extMatch = /\.([A-Za-z0-9]{1,8})$/.exec(audio.name || '');
    const ext = extMatch ? extMatch[1].toLowerCase() : 'audio';
    const audioPath = join(dir, `upload.${ext}`);
    await writeFile(audioPath, Buffer.from(await audio.arrayBuffer()));
    const lines = await transcribeAudioLines(audioPath, { alignLines, dir, throwOnError: true });
    if (!lines?.length) {
      sendJson(response, 404, { error: 'Could not detect matching vocal words in that audio.' });
      return;
    }
    sendJson(response, 200, { lines });
  } catch (error) {
    if (response.writableEnded) return;
    if (error.statusCode === 413 || error.statusCode === 503) {
      sendJson(response, error.statusCode, { error: error.message });
    } else if (error instanceof SyntaxError) {
      sendJson(response, 400, { error: 'Invalid lyrics JSON payload.' });
    } else {
      sendJson(response, 400, { error: error.message || 'Could not parse lyric sync request.' });
    }
  } finally {
    await rm(dir, { recursive: true, force: true }).catch(() => {});
  }
}
