import { execFile } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { createReadStream, createWriteStream, existsSync } from 'node:fs';
import { mkdtemp, open, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { delimiter, dirname, join } from 'node:path';
import { Readable, Transform } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';

const run = promisify(execFile);
const maxBytes = 100 * 1024 * 1024;
const helper = fileURLToPath(new URL('./psarc-import.py', import.meta.url));
let importing = false;

function failure(statusCode, message) {
  return Object.assign(new Error(message), { statusCode });
}

function decoderPath() {
  if (process.env.VGMSTREAM_PATH) return process.env.VGMSTREAM_PATH;
  if (process.platform === 'win32' && process.env.LOCALAPPDATA) {
    const installed = join(process.env.LOCALAPPDATA, 'Programs', 'vgmstream', 'vgmstream-cli.exe');
    if (existsSync(installed)) return installed;
  }
  return 'vgmstream-cli';
}

// audio-separator shells out to `ffmpeg`, so expose the bundled binary on the helper's PATH.
async function separatorEnv() {
  const env = { ...process.env, TORCH_FORCE_NO_WEIGHTS_ONLY_LOAD: '1', PYTHONUTF8: '1' };
  const ffmpeg = process.env.FFMPEG_PATH || (await import('ffmpeg-static').catch(() => null))?.default;
  if (ffmpeg && existsSync(ffmpeg)) {
    const key = Object.keys(env).find((name) => name.toUpperCase() === 'PATH') ?? 'PATH';
    env[key] = [dirname(ffmpeg), env[key]].filter(Boolean).join(delimiter);
  }
  return env;
}

export async function handlePsarcImport(request, response) {
  const sendError = (code, error) => {
    response.writeHead(code, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
    response.end(JSON.stringify({ error }));
  };
  if (Number(request.headers['content-length']) > maxBytes) {
    return sendError(413, 'Choose a PSARC file up to 100 MB.');
  }
  const controller = new AbortController();
  const { signal } = controller;
  response.once('close', () => controller.abort());
  let dir;
  try {
    dir = await mkdtemp(join(tmpdir(), 'melynora-psarc-'));
    const archive = join(dir, 'song.psarc');
    let bytes = 0;
    const limited = new Transform({
      transform(chunk, encoding, callback) {
        bytes += chunk.length;
        if (bytes > maxBytes) return callback(failure(413, 'Choose a PSARC file up to 100 MB.'));
        callback(null, chunk);
      },
    });
    await pipeline(Readable.fromWeb(Readable.toWeb(request)), limited, createWriteStream(archive), { signal });
    const source = await open(archive, 'r');
    try {
      const magic = Buffer.alloc(4);
      await source.read(magic, 0, 4, 0);
      if (bytes < 32 || magic.toString() !== 'PSAR') {
        throw failure(400, 'Choose a valid Rocksmith 2014 PSARC file.');
      }
    } finally {
      await source.close();
    }

    const python = process.env.PYTHON_PATH || (process.platform === 'win32' ? 'python' : 'python3');
    if (importing) throw failure(409, 'A PSARC import is already running. Try again when it finishes.');
    importing = true;
    const { stdout } = await run(python, [helper, archive, decoderPath()], {
      signal, timeout: 60 * 60 * 1000, windowsHide: true, maxBuffer: 2 * 1024 * 1024,
      env: await separatorEnv(),
    }).catch((error) => {
      if (error.code === 'ENOENT') throw failure(503, 'PSARC import requires Python. Install it or set PYTHON_PATH.');
      if (error.killed && !signal.aborted) throw failure(504, 'PSARC vocal separation timed out.');
      const detail = error.stderr?.trim().split(/\r?\n/).at(-1);
      if (detail?.startsWith('PSARC import requires')) throw failure(503, detail);
      if (detail && /^(Choose|Could not read|No decodable|The PSARC|The Rocksmith|This Rocksmith)/.test(detail)) {
        throw failure(422, detail);
      }
      throw error;
    }).finally(() => { importing = false; });

    const lyrics = JSON.stringify(JSON.parse(stdout));
    const vocals = join(dir, 'vocals.wav');
    const { size } = await stat(vocals);
    const boundary = randomUUID();
    const prefix = Buffer.from(
      `--${boundary}\r\nContent-Disposition: form-data; name="lyrics"\r\n\r\n${lyrics}\r\n` +
      `--${boundary}\r\nContent-Disposition: form-data; name="audio"; filename="vocals.wav"\r\nContent-Type: audio/wav\r\n\r\n`,
    );
    const suffix = Buffer.from(`\r\n--${boundary}--\r\n`);
    response.writeHead(200, {
      'Content-Type': `multipart/form-data; boundary=${boundary}`,
      'Content-Length': prefix.length + size + suffix.length,
      'Cache-Control': 'no-store',
    });
    await pipeline(Readable.from((async function* () {
      yield prefix;
      yield* createReadStream(vocals);
      yield suffix;
    })()), response);
  } catch (error) {
    if (!signal.aborted && !response.headersSent) {
      if (!error.statusCode) console.error('PSARC import failed', error.stderr || error.message);
      sendError(error.statusCode ?? 500, error.statusCode ? error.message : 'Could not isolate vocals from this PSARC.');
    }
  } finally {
    if (dir) await rm(dir, { force: true, recursive: true, maxRetries: 3 }).catch((error) => {
      console.error('Could not clean up the PSARC import directory', error.message);
    });
  }
}
