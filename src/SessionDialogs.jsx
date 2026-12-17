import { useImperativeHandle, useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import { MicVocal, Search, Trophy, X } from 'lucide-react';
import { deleteSongEntry, readHistory } from './history.js';
import { MAX_AUDIO_BYTES } from './preparation.js';

const uploadHints = {
  mix: 'Use a full mix for listening and loop practice. Pitch feedback needs an isolated lead vocal.',
  lead: 'Use a recording with one clear lead. The app plays this file while you sing or practice.',
  split: 'Choose accompaniment first and an isolated lead exported from the same start and end points.',
  psarc: 'Import isolated vocals and synced lyrics from a Rocksmith 2014 song archive.',
};

export default function SessionDialogs({ onUpload, onStartSingAlong, actionsRef }) {
  const uploadDialog = useRef(null);
  const uploadForm = useRef(null);
  const archiveImport = useRef(null);
  const historyDialog = useRef(null);
  const [sourceType, setSourceType] = useState('mix');
  const [activeField, setActiveField] = useState(null);
  const [uploadError, setUploadError] = useState('');
  const [importing, setImporting] = useState(false);
  const [history, setHistory] = useState([]);
  const [deleteErrors, setDeleteErrors] = useState(() => new Set());
  const lyricsDialog = useRef(null);
  const lyricsPick = useRef(null);
  const lyricsRequest = useRef(null);
  const [lyricsQuery, setLyricsQuery] = useState('');
  const [lyricResults, setLyricResults] = useState([]);
  const [lyricStatus, setLyricStatus] = useState('');
  const [lyricBusy, setLyricBusy] = useState(false);
  const split = sourceType === 'split';
  const psarc = sourceType === 'psarc';

  function resetUpload() {
    archiveImport.current?.abort();
    archiveImport.current = null;
    setImporting(false);
    if (!uploadForm.current) return;
    uploadForm.current.reset();
    updateSourceType('mix');
  }

  function updateSourceType(type) {
    setSourceType(type);
    setActiveField(null);
    setUploadError('');
  }

  function refreshHistory() {
    setHistory(Object.entries(readHistory()));
    setDeleteErrors(new Set());
  }

  useImperativeHandle(actionsRef, () => ({
    openUpload() {
      uploadDialog.current.showModal();
    },
    openHistory() {
      flushSync(refreshHistory);
      historyDialog.current.showModal();
    },
    openLyrics({ query, onPick }) {
      lyricsPick.current = onPick;
      setLyricsQuery(query);
      setLyricResults([]);
      setLyricStatus('');
      lyricsDialog.current.showModal();
      lyricsDialog.current.querySelector('input').focus();
    },
    resetUpload,
  }));

  function dragOverUpload(event) {
    if (!event.dataTransfer.types.includes('Files')) return;
    event.preventDefault();
    const field = event.target.closest('[data-file-drop]');
    event.dataTransfer.dropEffect = field && !importing ? 'copy' : 'none';
    setActiveField(field?.dataset.fileDrop ?? null);
  }

  function leaveUploadField(event) {
    const field = event.target.closest('[data-file-drop]');
    if (field && !field.contains(event.relatedTarget)) {
      setActiveField((active) => active === field.dataset.fileDrop ? null : active);
    }
  }

  function dropUploadFile(event) {
    if (!event.dataTransfer.types.includes('Files')) return;
    event.preventDefault();
    setActiveField(null);
    const input = event.target.closest('[data-file-drop]')?.querySelector('input');
    if (!input || importing) return;

    const { files } = event.dataTransfer;
    if (files.length !== 1) {
      setUploadError('Drop one file per field.');
      return;
    }
    const file = files[0];
    const fileName = file.name.toLowerCase();
    const accepted = (!psarc && file.type.startsWith('audio/'))
      || input.accept.split(',').some((type) => type.startsWith('.') && fileName.endsWith(type));
    if (!accepted) {
      setUploadError(psarc ? 'Choose a .psarc file.' : 'Choose an audio file such as WAV, MP3, M4A, FLAC, or OGG.');
      return;
    }
    input.files = files;
    setUploadError('');
  }

  async function submitUpload(event) {
    event.preventDefault();
    if (archiveImport.current) return;
    const { elements } = event.currentTarget;
    const file = elements.namedItem('song-file').files[0];
    if (psarc) {
      if (!/\.psarc$/i.test(file.name) || file.size > MAX_AUDIO_BYTES) {
        setUploadError('Choose a .psarc file up to 100 MB.');
        return;
      }
      const controller = new AbortController();
      archiveImport.current = controller;
      setImporting(true);
      setUploadError('');
      let selection;
      try {
        const response = await fetch('/api/psarc', { method: 'POST', body: file, signal: controller.signal });
        if (!response.ok) {
          const result = await response.json().catch(() => null);
          throw new Error(result?.error ?? 'The server could not import the PSARC.');
        }
        const form = await response.formData();
        const vocals = form.get('audio');
        const lyrics = JSON.parse(form.get('lyrics'));
        if (!(vocals instanceof File) || !vocals.size || !Array.isArray(lyrics) || !lyrics.length) {
          throw new Error('The server returned incomplete vocals or lyrics.');
        }
        const title = file.name.replace(/(?:_[pm])?\.psarc$/i, '');
        selection = { title, file: vocals, leadFile: null, solo: true, lyrics };
      } catch (error) {
        if (!controller.signal.aborted) setUploadError(error.message);
      } finally {
        if (archiveImport.current === controller) {
          archiveImport.current = null;
          setImporting(false);
        }
      }
      if (selection && !controller.signal.aborted && uploadDialog.current.open) {
        uploadDialog.current.close();
        void onUpload(selection);
      }
      return;
    }
    const leadFile = split ? elements.namedItem('lead-file').files[0] : null;
    const lyricsFile = elements.namedItem('lyrics-file')?.files?.[0] ?? null;
    const lyrics = lyricsFile ? await lyricsFile.text().catch(() => null) : null;
    uploadDialog.current.close();
    void onUpload({ title: file.name, file, leadFile, solo: sourceType === 'lead', lyrics });
  }

  function closeLyrics() {
    lyricsRequest.current?.abort();
    lyricsRequest.current = null;
    lyricsPick.current = null;
    setLyricBusy(false);
    setLyricResults([]);
    setLyricStatus('');
  }

  // One lyrics request at a time; a new request cancels the previous one.
  async function requestLyrics(path, body) {
    lyricsRequest.current?.abort();
    const controller = new AbortController();
    lyricsRequest.current = controller;
    setLyricBusy(true);
    try {
      const response = await fetch(path, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
        signal: controller.signal,
      });
      const data = await response.json().catch(() => null);
      if (!response.ok) throw new Error(data?.error || `Lyrics request failed (${response.status}).`);
      return data;
    } finally {
      if (lyricsRequest.current === controller) {
        lyricsRequest.current = null;
        setLyricBusy(false);
      }
    }
  }

  function lyricsErrorMessage(error) {
    return error instanceof TypeError ? 'Could not reach the server. Please try again.' : error.message;
  }

  async function searchLyrics(event) {
    event.preventDefault();
    const query = lyricsQuery.trim();
    if (!query || lyricBusy) return;
    setLyricResults([]);
    setLyricStatus('Searching lyrics…');
    try {
      const data = await requestLyrics('/api/lyrics/search', { query });
      const results = Array.isArray(data?.results) ? data.results : [];
      setLyricResults(results);
      setLyricStatus(results.length ? 'Choose the lyrics that match this recording.' : 'No lyrics found. Try a different song or artist name.');
    } catch (error) {
      if (error.name !== 'AbortError') setLyricStatus(lyricsErrorMessage(error));
    }
  }

  async function pickLyrics(result) {
    if (lyricBusy) return;
    const onPick = lyricsPick.current;
    setLyricStatus(`Loading lyrics from ${result.source === 'lrclib' ? 'LRCLIB' : 'Genius'}…`);
    try {
      const data = await requestLyrics('/api/lyrics/fetch', { source: result.source, ref: result.ref });
      lyricsDialog.current.close();
      onPick?.(data?.text ?? '');
    } catch (error) {
      if (error.name !== 'AbortError') setLyricStatus(lyricsErrorMessage(error));
    }
  }

  function removeHistoryEntry(id, title) {
    if (!window.confirm(`Delete the saved results and target flags for “${title}”?`)) return;
    try {
      deleteSongEntry(id);
      refreshHistory();
    } catch {
      setDeleteErrors((errors) => new Set(errors).add(id));
    }
  }

  return (
    <>
      <dialog
        id="upload-dialog"
        aria-labelledby="upload-title"
        ref={uploadDialog}
        onClose={resetUpload}
        onDragEnter={dragOverUpload}
        onDragOver={dragOverUpload}
        onDragLeave={leaveUploadField}
        onDrop={dropUploadFile}
      >
        <form id="upload-form" ref={uploadForm} onSubmit={submitUpload}>
          <h2 id="upload-title">Load audio</h2>
          <label>
            File type
            <select id="source-type" value={sourceType} disabled={importing} onChange={(event) => updateSourceType(event.target.value)}>
              <option value="mix">Full song mix</option>
              <option value="lead">Isolated lead vocal</option>
              <option value="split">Backing track + lead vocal</option>
              <option value="psarc">Rocksmith PSARC</option>
            </select>
          </label>
          <label className={activeField === 'song' ? 'file-drop is-dragging' : 'file-drop'} data-file-drop="song">
            <span id="song-file-label">{psarc ? 'PSARC file' : split ? 'Accompaniment file' : 'Audio file'}</span>
            <span className="file-drop-hint" id="song-file-hint">{psarc ? 'Drop a .psarc file here.' : 'Drop audio here or browse.'}</span>
            <input
              key={psarc ? 'psarc' : 'audio'}
              id="song-file"
              type="file"
              accept={psarc ? '.psarc' : 'audio/*,.wav,.mp3,.m4a,.flac,.ogg'}
              aria-labelledby="song-file-label"
              aria-describedby="song-file-hint"
              onChange={() => setUploadError('')}
              disabled={importing}
              required
            />
          </label>
          <label
            className={activeField === 'lead' ? 'file-drop is-dragging' : 'file-drop'}
            data-file-drop="lead"
            id="lead-field"
            hidden={!split}
          >
            <span id="lead-file-label">Lead vocal file</span>
            <span className="file-drop-hint" id="lead-file-hint">Drop a lead vocal here or browse.</span>
            <input
              id="lead-file"
              type="file"
              accept="audio/*,.wav,.mp3,.m4a,.flac,.ogg"
              aria-labelledby="lead-file-label"
              aria-describedby="lead-file-hint"
              onChange={() => setUploadError('')}
              required={split}
            />
          </label>
          <label hidden={psarc}>
            Lyrics file (optional)
            <input
              id="lyrics-file"
              type="file"
              accept=".lrc,.srt,.vtt,.txt,text/plain"
            />
            <span className="file-drop-hint">Use .lrc, .srt, .vtt or plain text for scrolling lyrics.</span>
          </label>
          <div>
            <p className="upload-drop-error" id="upload-drop-error" role="status">{uploadError}</p>
            <p id="upload-hint" role="status">{importing ? 'Isolating vocals and importing timed lyrics…' : uploadHints[sourceType]}</p>
          </div>
          <p>{psarc ? 'Archives can be up to 100 MB. Songs can be up to 15 minutes.' : 'Audio files can be up to 100 MB and 15 minutes each.'}</p>
          <div className="actions">
            <button id="cancel-upload" className="button secondary" type="button" onClick={() => uploadDialog.current.close()}>Cancel</button>
            <button className="button primary" type="submit" disabled={importing}>{psarc ? 'Import PSARC' : 'Prepare audio'}</button>
          </div>
        </form>
      </dialog>

      <dialog id="lyrics-dialog" aria-labelledby="lyrics-title" ref={lyricsDialog} onClose={closeLyrics}>
        <div className="dialog-heading">
          <h2 id="lyrics-title">Find lyrics</h2>
          <button className="icon-button" type="button" aria-label="Close" onClick={() => lyricsDialog.current.close()}><X /></button>
        </div>
        <form className="lyrics-search" onSubmit={searchLyrics}>
          <input
            type="search"
            aria-label="Song or artist"
            placeholder="Song or artist"
            maxLength={200}
            value={lyricsQuery}
            disabled={lyricBusy}
            onChange={(event) => setLyricsQuery(event.target.value)}
          />
          <button className="button primary" type="submit" disabled={lyricBusy || !lyricsQuery.trim()}><Search />Search</button>
        </form>
        <div className="lyric-matches">
          <p role="status">{lyricStatus}</p>
          {lyricResults.length > 0 && (
            <ul className="lyrics-results" aria-label="Lyrics results">
              {lyricResults.map((result) => (
                <li key={`${result.source}-${result.ref}`}>
                  <button type="button" disabled={lyricBusy} onClick={() => pickLyrics(result)}>
                    <span>{result.title}{result.artist && <small>{result.artist}</small>}</span>
                    <small>{result.source === 'lrclib' ? 'LRCLIB' : 'Genius'} · {result.synced ? 'Timed lines' : 'Plain text'}</small>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
      </dialog>

      <dialog id="history-dialog" aria-labelledby="history-title" ref={historyDialog}>
        <div className="dialog-heading">
          <h2 id="history-title">Score history</h2>
          <button className="icon-button" type="button" aria-label="Close" onClick={() => historyDialog.current.close()}><X /></button>
        </div>
        <p>This browser saves your scores and flags until you clear them. Upload the same track to practice it again.</p>
        <div id="history-list">
          {history.length ? history.map(([id, entry]) => (
            <article key={id} className="history-entry">
              <h3>{entry.title}</h3>
              {entry.results.map((result, index) => {
                const score = result.score === null ? 'No score' : `${result.score} / 100`;
                return (
                  <div className="history-score" key={`${result.date}-${index}`}>
                    <div>
                      <time dateTime={result.date}>{new Date(result.date).toLocaleString()}</time>
                      <p>Heard you clearly for {Math.round(result.coverage * 100)}% of the melody</p>
                    </div>
                    <strong>{score}</strong>
                  </div>
                );
              })}
              <div className="history-actions">
                <p>
                  {deleteErrors.has(id) ? 'This browser could not delete the entry.'
                    : `${entry.flags.length} target ${entry.flags.length === 1 ? 'flag' : 'flags'}`}
                </p>
                <button
                  type="button"
                  className="button quiet"
                  aria-label={`Delete entry for ${entry.title}`}
                  onClick={() => removeHistoryEntry(id, entry.title)}
                >
                  Delete entry
                </button>
              </div>
            </article>
          )) : (
            <div className="history-empty">
              <span className="history-empty-icon"><Trophy /></span>
              <h3>No scores yet</h3>
              <p>Sing a whole song in Sing-along mode and your pitch score lands here, so you can watch it climb.</p>
              <button
                type="button"
                className="button primary"
                onClick={() => {
                  historyDialog.current.close();
                  onStartSingAlong?.();
                }}
              >
                <MicVocal />Start your first sing-along
              </button>
            </div>
          )}
        </div>
      </dialog>

      <audio id="main-audio" preload="auto" />
      <audio id="lead-audio" preload="auto" />
    </>
  );
}
