import { execFile } from 'node:child_process';
import { existsSync } from 'node:fs';
import { delimiter, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';

// Vocal separation (BS-RoFormer through audio-separator) shared by the PSARC and
// YouTube imports. It is slow and uses several GB of (GPU) memory, so only one
// separation runs at a time across both imports.
const run = promisify(execFile);
const helper = fileURLToPath(new URL('./vocal_separation.py', import.meta.url));
let separating = false;

export function failure(statusCode, message) {
  return Object.assign(new Error(message), { statusCode });
}

export function pythonCommand() {
  return process.env.PYTHON_PATH || (process.platform === 'win32' ? 'python' : 'python3');
}

// audio-separator shells out to `ffmpeg`, so expose the bundled binary on the helper's PATH.
export async function separatorEnv() {
  const env = { ...process.env, TORCH_FORCE_NO_WEIGHTS_ONLY_LOAD: '1', PYTHONUTF8: '1' };
  const ffmpeg = process.env.FFMPEG_PATH || (await import('ffmpeg-static').catch(() => null))?.default;
  if (ffmpeg && existsSync(ffmpeg)) {
    const key = Object.keys(env).find((name) => name.toUpperCase() === 'PATH') ?? 'PATH';
    env[key] = [dirname(ffmpeg), env[key]].filter(Boolean).join(delimiter);
  }
  return env;
}

// Runs `work` while holding the single separation slot; a second caller gets a 409.
export async function withSeparationSlot(busyMessage, work) {
  if (separating) throw failure(409, busyMessage);
  separating = true;
  try {
    return await work();
  } finally {
    separating = false;
  }
}

// Writes the isolated vocals of `source` (any audio FFmpeg reads) to `output` as a mono WAV.
export async function separateVocals(source, output, { signal } = {}) {
  await withSeparationSlot('Vocal isolation is already running for another song. Try again when it finishes.', async () => {
    await run(pythonCommand(), [helper, source, output], {
      signal, timeout: 60 * 60 * 1000, windowsHide: true, maxBuffer: 2 * 1024 * 1024,
      env: await separatorEnv(),
    }).catch((error) => {
      if (error.code === 'ENOENT') throw failure(503, 'Vocal isolation requires Python. Install it or set PYTHON_PATH.');
      if (signal?.aborted) throw error;
      if (error.killed) throw failure(504, 'Vocal isolation timed out.');
      const detail = error.stderr?.trim().split(/\r?\n/).at(-1);
      if (detail?.startsWith('Vocal isolation requires')) throw failure(503, detail);
      if (detail && /^(Choose|The song mix|The audio could not)/.test(detail)) throw failure(422, detail);
      console.error('Vocal isolation failed', error.stderr || error.message);
      throw failure(500, 'Could not isolate the vocals from this audio.');
    });
  });
}
