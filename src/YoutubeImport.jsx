import { useEffect, useRef, useState } from 'react';
import { Download, Search, X } from 'lucide-react';
import { clearYoutubeHistory, readYoutubeHistory, rememberYoutubeVideo } from './youtube-history.js';
import { cacheYoutubeAudio, clearCachedYoutubeAudio, pruneYoutubeAudio, readCachedYoutubeAudio } from './youtube-cache.js';
import { youtubeLinkId } from '../youtube-url.js';

const EXTENSIONS = {
  'audio/mp4': 'm4a',
  'audio/x-m4a': 'm4a',
  'audio/webm': 'webm',
  'audio/mpeg': 'mp3',
  'audio/ogg': 'ogg',
  'audio/wav': 'wav',
};

// Isolated vocals are cached apart from the plain mix of the same video.
const cacheKey = (id, isolate) => (isolate ? `${id}:vocals` : id);

async function downloadVideo(url, signal, isolate) {
  // Lyrics are not fetched here: the practice page offers a "Find lyrics" search.
  const response = await fetch('/api/youtube', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ url, isolate }),
    signal,
  });
  if (!response.ok) {
    let message = response.status === 405
      ? 'This server answered the page but does not support YouTube import (405). Restart the server running this page (npm start, or npm run dev) on the latest code, then try again.'
      : `YouTube import failed (${response.status}).`;
    try {
      message = (await response.json()).error || message;
    } catch { /* keep the status-based message */ }
    throw new Error(message);
  }
  const blob = await response.blob();
  const type = response.headers.get('content-type')?.split(';')[0].trim() || 'audio/mp4';
  let title = 'YouTube audio';
  try {
    title = decodeURIComponent(response.headers.get('x-video-title') || '') || title;
  } catch { /* keep the fallback title */ }
  title = title.replace(/[<>:"/\\|?*\u0000-\u001f]/g, '').trim() || 'YouTube audio';
  const file = new File([blob], `${title}.${EXTENSIONS[type] || 'm4a'}`, { type });
  return { title, file, leadFile: null, solo: true, lyrics: null };
}

const thumbnailUrl = (id) => `https://i.ytimg.com/vi/${id}/mqdefault.jpg`;

function VideoList({ label, videos, onPick }) {
  return (
    <ul className="youtube-results" aria-label={label}>
      {videos.map(video => (
        <li key={video.id}>
          <button type="button" onClick={() => onPick(video)}>
            <img src={thumbnailUrl(video.id)} alt="" loading="lazy" />
            <span>{video.title}<small>{video.channel}</small></span>
            {video.duration && <small>{Math.floor(video.duration / 60)}:{String(video.duration % 60).padStart(2, '0')}</small>}
          </button>
        </li>
      ))}
    </ul>
  );
}

export default function YoutubeImport({ onImport }) {
  const [query, setQuery] = useState('');
  const [results, setResults] = useState([]);
  const [status, setStatus] = useState('');
  const [busy, setBusy] = useState(false);
  const [history, setHistory] = useState(readYoutubeHistory);
  const [isolate, setIsolate] = useState(false);
  const dialog = useRef(null);
  const search = useRef(null);
  const request = useRef(null);
  // Recommended warm-ups load on first open, independently of search/import requests.
  const [warmups, setWarmups] = useState({ status: 'idle', videos: [] });
  const warmupRequest = useRef(null);
  useEffect(() => () => {
    request.current?.abort();
    warmupRequest.current?.abort();
  }, []);

  async function loadWarmups() {
    // Fetch once per page load; a failed attempt is retried on the next open.
    if (warmupRequest.current || warmups.status === 'ready') return;
    const controller = new AbortController();
    warmupRequest.current = controller;
    setWarmups(current => ({ ...current, status: 'loading' }));
    try {
      const response = await fetch('/api/youtube/warmups', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: '{}',
        signal: controller.signal,
      });
      const data = await response.json().catch(() => null);
      if (controller.signal.aborted) return;
      if (!response.ok || !Array.isArray(data?.results)) throw new Error(data?.error || 'Warm-ups are unavailable.');
      setWarmups({ status: 'ready', videos: data.results });
    } catch {
      if (!controller.signal.aborted) setWarmups({ status: 'error', videos: [] });
    } finally {
      if (warmupRequest.current === controller) warmupRequest.current = null;
    }
  }

  async function run(picked) {
    if (busy || (!picked && !query.trim())) return;
    // A pasted YouTube link loads that video directly instead of searching.
    const linkId = picked ? null : youtubeLinkId(query);
    const video = picked ?? (linkId ? { id: linkId, title: null } : null);
    const controller = new AbortController();
    request.current = controller;
    setBusy(true);
    try {
      if (video) {
        const name = video.title ?? 'the linked video';
        // Reuse audio already saved in this browser; only download when it is missing.
        const key = cacheKey(video.id, isolate);
        const cached = await readCachedYoutubeAudio(key);
        if (controller.signal.aborted) return;
        let selection;
        if (cached) {
          setStatus(`Opening saved ${isolate ? 'vocals' : 'audio'} for ${name}…`);
          selection = { title: cached.title, file: cached.file, leadFile: null, solo: true, lyrics: null };
        } else {
          setStatus(isolate
            ? `Downloading ${name} and isolating the vocals… This can take a few minutes.`
            : `Downloading audio for ${name}…`);
          selection = await downloadVideo(video.id, controller.signal, isolate);
          if (controller.signal.aborted) return;
          void cacheYoutubeAudio(key, { title: selection.title, file: selection.file });
        }
        if (controller.signal.aborted) return;
        dialog.current.close();
        onImport({ ...selection, artwork: thumbnailUrl(video.id) });
        if (linkId) setQuery('');
        const next = rememberYoutubeVideo({ ...video, title: video.title ?? selection.title });
        setHistory(next);
        void pruneYoutubeAudio(next.map((item) => item.id));
        setResults([]);
        setStatus('');
      } else {
        setResults([]);
        setStatus('Searching YouTube…');
        const response = await fetch('/api/youtube/search', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ query: query.trim() }),
          signal: controller.signal,
        });
        const data = await response.json().catch(() => null);
        if (controller.signal.aborted) return;
        if (!response.ok || !Array.isArray(data?.results)) {
          throw new Error(data?.error || 'YouTube search is unavailable. Restart the server and try again.');
        }
        setResults(data.results);
        setStatus(data.results.length ? 'Choose a video to practice.' : 'No matching videos up to 15 minutes. Try another search.');
      }
    } catch (error) {
      if (!controller.signal.aborted) {
        controller.abort();
        setStatus(error instanceof TypeError ? 'Could not reach the server. Please try again.' : error.message);
      }
    } finally {
      if (request.current === controller) {
        request.current = null;
        setBusy(false);
      }
    }
  }

  function clearResults() {
    setResults([]);
    setStatus('');
  }

  const showRecent = history.length > 0;
  const showWarmups = warmups.status !== 'idle' && !(warmups.status === 'ready' && warmups.videos.length === 0);

  function closeSearch() {
    request.current?.abort();
    request.current = null;
    setBusy(false);
    clearResults();
  }

  return (
    <>
      <button className="button secondary" type="button" aria-haspopup="dialog" onClick={() => {
        dialog.current.showModal();
        search.current.focus();
        void loadWarmups();
      }}>
        <svg className="video-icon" viewBox="0 0 24 18" aria-hidden="true">
          <rect width="24" height="17" y=".5" rx="5" fill="#ff505c" />
          <path d="M10 5.4v7.2L16 9Z" fill="white" />
        </svg>
        Search YouTube
      </button>
      <dialog ref={dialog} aria-labelledby="youtube-title" onClose={closeSearch}>
        <div className="dialog-heading">
          <h2 id="youtube-title">Search YouTube</h2>
          <button className="icon-button" type="button" aria-label="Close" onClick={() => dialog.current.close()}><X /></button>
        </div>
        <form className="youtube-import" onSubmit={event => { event.preventDefault(); run(); }}>
          <input ref={search} type="search" aria-label="Song, artist or YouTube link" placeholder="Song, artist or YouTube link" maxLength={200}
            value={query} disabled={busy} onChange={event => { setQuery(event.target.value); clearResults(); }} />
          <button className="button primary" disabled={busy || !query.trim()}>
            {youtubeLinkId(query) ? <><Download />Load</> : <><Search />Search</>}
          </button>
        </form>
        <label className="youtube-isolate">
          <input type="checkbox" aria-describedby="youtube-isolate-note" checked={isolate} disabled={busy} onChange={event => setIsolate(event.target.checked)} />
          Isolate vocals from imported song?
        </label>
        <p className="youtube-isolate-note" id="youtube-isolate-note">
          The song plays as the singer’s voice only, without the music, so your pitch can be scored.
          Isolation runs on the server and adds about 30 seconds to a 4-minute song with a GPU, or around 15 minutes without one.
          Results may be off for heavily processed or synth-like vocals.
        </p>
        <p className="youtube-hint">Use videos you own or have permission to download. Up to 15 minutes and 100 MB.</p>
        <p className="youtube-status" role="status">{status}</p>
        {results.length > 0 && !busy && (
          <>
            <VideoList label="YouTube results" videos={results} onPick={run} />
            <button className="button quiet" type="button" onClick={clearResults}>Close results</button>
          </>
        )}
        {results.length === 0 && !busy && (showRecent || showWarmups) && (
          <div className={`youtube-suggestions${showRecent && showWarmups ? ' two-up' : ''}`}>
            {showRecent && (
              <section className="youtube-recent" aria-label="Recently imported">
                <div className="youtube-recent-heading">
                  <span>Recent imports</span>
                  <button className="button quiet" type="button" onClick={() => { void clearCachedYoutubeAudio(); setHistory(clearYoutubeHistory()); }}>Clear history</button>
                </div>
                <VideoList label="Recently imported videos" videos={history} onPick={run} />
              </section>
            )}
            {showWarmups && (
              <section className="youtube-warmups" aria-label="Recommended vocal warmups">
                <div className="youtube-recent-heading">
                  <span>Recommended vocal warmups</span>
                </div>
                {warmups.status === 'ready'
                  ? <VideoList label="Recommended vocal warmup videos" videos={warmups.videos} onPick={run} />
                  : <p className="youtube-muted">{warmups.status === 'error' ? 'Couldn’t load warmups.' : 'Loading warmups…'}</p>}
              </section>
            )}
          </div>
        )}
      </dialog>
    </>
  );
}
