import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdtemp, readdir, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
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

function runYtDlp(args, timeoutMs = 5 * 60 * 1000) {
  const candidates = resolvedYtDlp ? [resolvedYtDlp] : ytDlpCandidates();
  return new Promise((resolve, reject) => {
    let attempt = 0;
    const launch = () => {
      const command = candidates[attempt];
      const child = spawn(command[0], [...command.slice(1), ...args], { windowsHide: true });
      const stdout = [];
      const stderr = [];
      let settled = false;
      const timer = setTimeout(() => {
        if (settled) return;
        settled = true;
        child.kill();
        reject(Object.assign(new Error('YouTube import timed out.'), { statusCode: 504 }));
      }, timeoutMs);
      child.stdout.on('data', (chunk) => stdout.push(chunk));
      child.stderr.on('data', (chunk) => { if (stderr.reduce((n, c) => n + c.length, 0) < 64 * 1024) stderr.push(chunk); });
      child.on('error', (error) => {
        clearTimeout(timer);
        if (settled) return;
        if ((error.code === 'ENOENT' || error.code === 'EINVAL') && attempt + 1 < candidates.length && !resolvedYtDlp) {
          attempt += 1;
          launch();
          return;
        }
        settled = true;
        reject(error);
      });
      child.on('close', (code) => {
        clearTimeout(timer);
        if (settled) return;
        settled = true;
        resolvedYtDlp = command;
        const out = Buffer.concat(stdout).toString('utf8');
        if (code === 0) resolve(out);
        else reject(Object.assign(new Error(Buffer.concat(stderr).toString('utf8').trim()), { statusCode: 502 }));
      });
    };
    launch();
  });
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

function parseVttTime(value) {
  const match = /^(?:(\d+):)?(\d{1,2}):(\d{1,2})\.(\d{1,3})$/.exec(value.trim());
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

// Auto-generated captions arrive as a rolling window ("line one", then
// "line one word two", …). Collapse those into single lines so the strip
// shows each lyric line once instead of fragments of it.
export function parseVttText(text) {
  const lines = [];
  for (const block of String(text ?? '').split(/\r?\n\r?\n+/)) {
    const rows = block.split(/\r?\n/);
    const timing = rows.findIndex((row) => row.includes('-->'));
    if (timing < 0) continue;
    const [rawStart, rawEnd] = rows[timing].split('-->');
    const start = parseVttTime(rawStart);
    const end = parseVttTime(rawEnd);
    const lyric = cleanVttText(rows.slice(timing + 1).join(' '));
    if (start === null || end === null || !lyric) continue;
    const last = lines.at(-1);
    if (last && (lyric === last.text || last.text.endsWith(lyric))) {
      last.end = end;
      continue;
    }
    if (last && lyric.startsWith(last.text)) {
      last.end = end;
      const rest = lyric.slice(last.text.length).trim();
      if (rest) lines.push({ start, end, text: rest });
      continue;
    }
    lines.push({ start, end, text: lyric });
  }
  return lines;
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

// POST {"url": "..."} -> { lines: [{start, end, text}] } from the video's
// English subtitles (manual subs preferred, auto-generated as fallback).
// Absence of subtitles is not an error for the caller: it replies 404 and
// the client simply loads the song without lyrics.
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
        sendJson(response, 200, { lines });
        return;
      }
    }
    if (lastError && !response.writableEnded) {
      const detail = ytDlpErrorDetail(lastError);
      console.error(`[youtube-lyrics] ${id}: ${detail}`);
      sendJson(response, 502, { error: `Could not fetch subtitles for that video: ${detail}` });
      return;
    }
    sendJson(response, 404, { error: 'No English subtitles found for that video.' });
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
