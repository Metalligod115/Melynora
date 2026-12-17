// Time the app's real in-browser preparation (decodeAudioData at 12 kHz, channel mixing
// and the reference-pitch worker) in headless Edge and Chrome over the DevTools protocol.
//
// Usage: node scripts/bench/browser-prepare.js <audio>...  (prints one JSON line per run)
import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { extname, join, resolve } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';

const BROWSERS = {
  edge: 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
  chrome: 'C:/Program Files/Google/Chrome/Application/chrome.exe',
};
const RUNS = Number(process.env.BENCH_RUNS ?? 3);
const ROOT = resolve('.');
const TYPES = { '.js': 'text/javascript', '.html': 'text/html', '.wav': 'audio/wav', '.mp3': 'audio/mpeg' };
const PAGE = `<!doctype html><script type="module">
import { analyzeLead } from '/src/preparation.js';
window.bench = async (url) => {
  const blob = await (await fetch(url)).blob();
  const started = performance.now();
  const { targets, metrics } = await analyzeLead(new File([blob], 'audio'), new AbortController().signal, () => {});
  return { totalMs: performance.now() - started, decodeMs: metrics.decodeMs, extractMs: metrics.processingMs,
    audioSeconds: metrics.audioSeconds, targetCoverage: metrics.targetCoverage, bytes: blob.size,
    heapMiB: performance.memory ? performance.memory.usedJSHeapSize / 2 ** 20 : null };
};
window.ready = true;
</script>`;

const server = createServer(async (request, response) => {
  const path = decodeURIComponent(new URL(request.url, 'http://x').pathname);
  if (path === '/') { response.writeHead(200, { 'Content-Type': 'text/html' }); return response.end(PAGE); }
  const file = join(ROOT, path);
  if (!file.startsWith(ROOT) || !(path.startsWith('/src/') || path.startsWith('/bench-data/')) || !existsSync(file)) {
    response.writeHead(404); return response.end();
  }
  response.writeHead(200, { 'Content-Type': TYPES[extname(file)] ?? 'application/octet-stream' });
  response.end(await readFile(file));
});
await new Promise((done) => server.listen(0, '127.0.0.1', done));
const origin = `http://127.0.0.1:${server.address().port}`;

async function devtools(browser) {
  const profile = await mkdtemp(join(tmpdir(), 'melynora-bench-browser-'));
  const child = spawn(BROWSERS[browser], ['--headless=new', '--remote-debugging-port=0', `--user-data-dir=${profile}`,
    '--no-first-run', '--no-default-browser-check', '--enable-precise-memory-info', `${origin}/`], { stdio: 'ignore' });
  let port;
  for (let i = 0; i < 100 && !port; i += 1) {
    await sleep(100);
    port = await readFile(join(profile, 'DevToolsActivePort'), 'utf8').then((t) => t.split('\n')[0]).catch(() => null);
  }
  const targets = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json();
  const socket = new WebSocket(targets.find((t) => t.type === 'page').webSocketDebuggerUrl);
  await new Promise((done) => socket.addEventListener('open', done, { once: true }));
  let id = 0;
  const pending = new Map();
  socket.addEventListener('message', ({ data }) => {
    const message = JSON.parse(data);
    pending.get(message.id)?.(message);
  });
  const evaluate = (expression) => new Promise((done, fail) => {
    id += 1;
    pending.set(id, (m) => (m.result?.exceptionDetails ? fail(new Error(m.result.exceptionDetails.exception?.description))
      : done(m.result?.result?.value)));
    socket.send(JSON.stringify({ id, method: 'Runtime.evaluate',
      params: { expression, awaitPromise: true, returnByValue: true } }));
  });
  const version = await (await fetch(`http://127.0.0.1:${port}/json/version`)).json();
  while (!(await evaluate('window.ready === true'))) await sleep(100);
  return {
    version: version.Browser, evaluate,
    async close() { socket.close(); child.kill(); await sleep(500); await rm(profile, { recursive: true, force: true }); },
  };
}

for (const browser of Object.keys(BROWSERS)) {
  const session = await devtools(browser);
  try {
    for (const file of process.argv.slice(2)) {
      for (let run = 0; run < RUNS; run += 1) {
        const result = await session.evaluate(`bench(${JSON.stringify(`/${file.replaceAll('\\', '/')}`)})`);
        console.log(JSON.stringify({ browser: session.version, file, run, ...result }));
      }
    }
  } finally {
    await session.close();
  }
}
server.close();
