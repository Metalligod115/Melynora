import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Readable } from 'node:stream';
import { fileURLToPath } from 'node:url';

// YouTube audio import shared by server.js (production) and vite.config.js
// (dev middleware), so the import box works identically on both servers.
// Only videos the user has the rights to use should be imported; YouTube's
// terms restrict downloading, so this is for your own/permitted recordings.
const MAX_IMPORT_SECONDS = 15 * 60; // matches the app's 15-minute audio limit
const MAX_IMPORT_BYTES = 100 * 1024 * 1024; // matches the app's 100 MB limit
const AUDIO_MIME = { m4a: 'audio/mp4', mp4: 'audio/mp4', webm: 'audio/webm', opus: 'audio/ogg', ogg: 'audio/ogg', mp3: 'audio/mpeg' };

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
      const out = await runProcess(command, args, timeoutMs, 'YouTube import timed out.');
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

const matchKey = (value) => String(value ?? '')
  .toLowerCase()
  .replace(/\s*[\(\[][^\)\]]*[\)\]]/g, '') // (Official Video), [Lyrics], (feat. ...)
  .replace(/[^a-z0-9]/g, '');

function cleanTrackMeta(info) {
  const duration = Math.round(Number(info?.duration));
  let title = String(info?.title || '').trim();
  let artist = String(info?.artist || info?.uploader || '').replace(/\s*-\s*Topic$/, '').replace(/\s*VEVO$/i, '').trim();
  const split = title.split(/\s+-\s+/);
  if (split.length > 1 && !artist) {
    artist = split[0].trim();
    title = split.slice(1).join(' - ').trim();
  }
  title = title.replace(/\s*[\(\[][^\)\]]*(official|video|audio|lyrics?|music video|hd|4k|remaster|explicit|visualizer)[^\)\]]*[\)\]]/gi, '').trim();
  return { artist, title, duration };
}

// Strict LRCLIB lookup: only accept synced lyrics when artist, title and
// duration all agree with this exact recording. A different recording's
// timestamps would scroll out of sync, which is worse than no lyrics.
async function fetchLrclibLines(info) {
  const { artist, title, duration } = cleanTrackMeta(info);
  if (!artist || !title || !Number.isFinite(duration) || duration <= 0) return null;
  const headers = { 'User-Agent': 'Melynora/0.1 (+https://github.com/Metalligod115/Melynora)' };
  const get = async (path) => {
    const response = await fetch(`https://lrclib.net/api/${path}`, { headers, signal: AbortSignal.timeout(10000) });
    return response.ok ? response.json().catch(() => null) : null;
  };
  const params = new URLSearchParams({ track_name: title, artist_name: artist, duration: String(duration) });
  const exact = await get(`get?${params}`);
  if (exact?.syncedLyrics) return parseLrcText(exact.syncedLyrics);
  const searchParams = new URLSearchParams({ track_name: title, artist_name: artist });
  const hits = await get(`search?${searchParams}`);
  if (!Array.isArray(hits)) return null;
  const hit = hits.find((candidate) => candidate?.syncedLyrics
    && Math.abs(Number(candidate.duration) - duration) <= 3
    && matchKey(candidate.trackName) === matchKey(title)
    && (matchKey(candidate.artistName) === matchKey(artist)
      || matchKey(candidate.artistName).includes(matchKey(artist))
      || matchKey(artist).includes(matchKey(candidate.artistName))));
  return hit ? parseLrcText(hit.syncedLyrics) : null;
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

async function fetchGeniusLines(info) {
  const { artist, title } = cleanTrackMeta(info);
  if (!title) return null;
  const query = artist ? `${artist} ${title}` : title;
  const token = process.env.GENIUS_ACCESS_TOKEN;
  const headers = { 'User-Agent': 'Melynora/0.1 (+https://github.com/Metalligod115/Melynora)' };
  let results = null;
  if (token) {
    const res = await fetch(`https://api.genius.com/search?q=${encodeURIComponent(query)}`, {
      headers: { ...headers, Authorization: `Bearer ${token}` },
      signal: AbortSignal.timeout(10000),
    });
    if (res.ok) {
      const data = await res.json().catch(() => null);
      results = data?.response?.hits?.map((h) => h?.result).filter(Boolean) ?? null;
    }
  } else {
    const res = await fetch(`https://genius.com/api/search/multi?q=${encodeURIComponent(query)}`, {
      headers,
      signal: AbortSignal.timeout(10000),
    });
    if (res.ok) {
      const data = await res.json().catch(() => null);
      const section = data?.response?.sections?.find((s) => s?.type === 'song');
      results = section?.hits?.map((h) => h?.result).filter(Boolean) ?? null;
    }
  }
  if (!Array.isArray(results) || !results.length) return null;
  const titleKey = matchKey(title);
  const artistKey = matchKey(artist);
  const hit = results.find((item) => {
    if (!item?.url || !/^https:\/\/genius\.com\//i.test(item.url)) return false;
    const itemTitle = matchKey(item.title);
    const titleOk = itemTitle === titleKey || itemTitle.includes(titleKey) || titleKey.includes(itemTitle);
    if (!titleOk) return false;
    if (!artistKey) return true;
    const itemArtist = matchKey(item.primary_artist?.name);
    return itemArtist === artistKey || itemArtist.includes(artistKey) || artistKey.includes(itemArtist);
  });
  if (!hit) return null;
  const page = await fetch(hit.url, { headers, signal: AbortSignal.timeout(10000) });
  if (!page.ok) return null;
  return parseGeniusHtml(await page.text());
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
    return JSON.parse(body);
  } catch {
    sendJson(response, 400, { error: 'Send JSON like {"url": "https://www.youtube.com/watch?v=…"}' });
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

export async function handleYoutubeImport(request, response) {
  const payload = await readJsonBody(request, response);
  if (payload === null) return;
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
        info = JSON.parse(await runYtDlp(['--no-playlist', '--no-warnings', ...extraArgs, '--dump-single-json', url]));
        if (Number.isFinite(info.duration) && info.duration > MAX_IMPORT_SECONDS) {
          const minutes = Math.round(info.duration / 60);
          sendJson(response, 400, { error: `That video is about ${minutes} minutes long. Melynora can load audio up to 15 minutes; trim it first or upload a shorter file.` });
          return;
        }
        await runYtDlp([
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
    const bytes = await readFile(join(dir, files[0]));
    if (bytes.length > MAX_IMPORT_BYTES) {
      sendJson(response, 413, { error: 'That audio is over the 100 MB limit. Choose a shorter or lower-quality video.' });
      return;
    }
    const extension = files[0].split('.').at(-1).toLowerCase();
    response.writeHead(200, {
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
      sendJson(response, 502, { error: `Could not download audio for that video: ${detail}` });
    }
  } finally {
    await rm(dir, { recursive: true, force: true }).catch(() => {});
  }
}

// POST {"url": "..."} -> { lines: [{start, end, text, words?}] } from the video's
// English subtitles (manual subs preferred, auto-generated as fallback), strict
// LRCLIB match, or local Whisper transcription. Line-only subtitles/LRCLIB are
// aligned against the audio with Whisper when available so words stay synced.
export async function handleYoutubeLyrics(request, response) {
  const payload = await readJsonBody(request, response);
  if (payload === null) return;
  const id = youtubeVideoId(payload?.url);
  if (!id) {
    sendJson(response, 400, { error: 'Paste a YouTube video URL, or an 11-character video ID.' });
    return;
  }
  const url = `https://www.youtube.com/watch?v=${id}`;
  const dir = await mkdtemp(join(tmpdir(), 'melynora-subs-'));
  try {
    let lastError = null;
    let candidateLines = null;
    let videoDuration = 0;
    for (const flag of ['--write-subs', '--write-auto-subs']) {
      try {
        await runYtDlp([
          '--no-playlist', '--no-warnings', '--skip-download', ...cookieArgs(),
          '--sub-langs', 'en.*', '--sub-format', 'vtt/best',
          flag, '-o', join(dir, 'subs.%(ext)s'), url,
        ], 2 * 60 * 1000);
      } catch (error) {
        if (error.code === 'ENOENT' || error.statusCode !== 502) throw error;
        lastError = error;
        continue;
      }
      const files = (await readdir(dir)).filter((name) => /^subs\..*\.vtt$/.test(name));
      if (!files.length) continue;
      const lines = parseVttText(await readFile(join(dir, files[0]), 'utf8'));
      if (lines.length) {
        if (lines.some((line) => line.words?.length)) {
          sendJson(response, 200, { lines });
          return;
        }
        candidateLines = lines;
        break;
      }
    }
    try {
      if (!candidateLines) {
        const info = JSON.parse(await runYtDlp(['--no-playlist', '--no-warnings', ...cookieArgs(), '--dump-single-json', url]));
        videoDuration = Number(info?.duration) || 0;
        const fromDatabase = await fetchLrclibLines(info).catch(() => null);
        if (fromDatabase?.length) {
          if (fromDatabase.some((line) => line.words?.length)) {
            sendJson(response, 200, { lines: fromDatabase });
            return;
          }
          candidateLines = fromDatabase;
        } else {
          const fromGenius = await fetchGeniusLines(info).catch(() => null);
          if (fromGenius?.length) candidateLines = fromGenius;
        }
      }
      await runYtDlp([
        '--no-playlist', '--no-warnings', '--max-filesize', '100M', ...cookieArgs(),
        '-f', 'bestaudio[ext=m4a]/bestaudio[ext=webm]/bestaudio/best[ext=mp4]/best',
        '-o', join(dir, 'audio.%(ext)s'), url,
      ]);
      const audioFiles = (await readdir(dir)).filter((name) => /^audio\.[A-Za-z0-9]+$/.test(name));
      if (audioFiles.length) {
        const audioPath = join(dir, audioFiles[0]);
        const synced = await transcribeAudioLines(audioPath, { alignLines: candidateLines, dir });
        if (synced?.length) {
          sendJson(response, 200, { lines: synced });
          return;
        }
      }
    } catch (error) {
      if (error.code === 'ENOENT' || error.code === 'EINVAL') {
        if (candidateLines) {
          sendJson(response, 200, { lines: candidateLines });
          return;
        }
        throw error;
      }
      if (!lastError) lastError = error;
    }
    if (candidateLines?.length) {
      if (candidateLines.every((line) => Number.isFinite(line.start))) {
        sendJson(response, 200, { lines: candidateLines });
        return;
      }
      if (videoDuration > 0) {
        const span = videoDuration / candidateLines.length;
        sendJson(response, 200, {
          lines: candidateLines.map((line, index) => ({
            start: index * span,
            end: (index + 1) * span,
            text: line.text,
          })),
        });
        return;
      }
    }
    if (lastError && !response.writableEnded) {
      const detail = ytDlpErrorDetail(lastError);
      console.error(`[youtube-lyrics] ${id}: ${detail}`);
      sendJson(response, 502, { error: `Could not fetch lyrics for that video: ${detail}` });
      return;
    }
    sendJson(response, 404, { error: 'No English subtitles or synced lyrics found for that video, and transcription is unavailable (install faster-whisper: pip install faster-whisper).' });
  } catch (error) {
    if (response.writableEnded) return;
    if (error.code === 'ENOENT') {
      sendJson(response, 503, { error: 'YouTube import is not available on this server: yt-dlp was not found.' });
    } else if (error.statusCode === 504) {
      sendJson(response, 504, { error: error.message });
    } else {
      const detail = ytDlpErrorDetail(error);
      console.error(`[youtube-lyrics] ${id}: ${detail}`);
      sendJson(response, 502, { error: `Could not fetch subtitles for that video: ${detail}` });
    }
  } finally {
    await rm(dir, { recursive: true, force: true }).catch(() => {});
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
