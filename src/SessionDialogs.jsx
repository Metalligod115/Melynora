import { useImperativeHandle, useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import { deleteSongEntry, readHistory } from './history.js';

const uploadHints = {
  mix: 'Use a full mix for listening and loop practice. Pitch feedback needs an isolated lead vocal.',
  lead: 'Use a recording with one clear lead. The app plays this file while you sing or practice.',
  split: 'Choose accompaniment first and an isolated lead exported from the same start and end points.',
};

export default function SessionDialogs({ onUpload, actionsRef }) {
  const uploadDialog = useRef(null);
  const uploadForm = useRef(null);
  const historyDialog = useRef(null);
  const [sourceType, setSourceType] = useState('mix');
  const [activeField, setActiveField] = useState(null);
  const [uploadError, setUploadError] = useState('');
  const [history, setHistory] = useState([]);
  const [deleteErrors, setDeleteErrors] = useState(() => new Set());
  const split = sourceType === 'split';

  function resetUpload() {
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
    resetUpload,
  }));

  function dragOverUpload(event) {
    if (!event.dataTransfer.types.includes('Files')) return;
    event.preventDefault();
    const field = event.target.closest('[data-file-drop]');
    event.dataTransfer.dropEffect = field ? 'copy' : 'none';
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
    if (!input) return;

    const { files } = event.dataTransfer;
    if (files.length !== 1) {
      setUploadError('Drop one audio file per field.');
      return;
    }
    const file = files[0];
    const fileName = file.name.toLowerCase();
    const accepted = file.type.startsWith('audio/')
      || input.accept.split(',').some((type) => type.startsWith('.') && fileName.endsWith(type));
    if (!accepted) {
      setUploadError('Choose an audio file such as WAV, MP3, M4A, FLAC, or OGG.');
      return;
    }
    input.files = files;
    setUploadError('');
  }

  async function submitUpload(event) {
    event.preventDefault();
    const { elements } = event.currentTarget;
    const file = elements.namedItem('song-file').files[0];
    const leadFile = split ? elements.namedItem('lead-file').files[0] : null;
    const lyricsFile = elements.namedItem('lyrics-file')?.files?.[0] ?? null;
    const lyrics = lyricsFile ? await lyricsFile.text().catch(() => null) : null;
    uploadDialog.current.close();
    void onUpload({ title: file.name, file, leadFile, solo: sourceType === 'lead', lyrics });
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
          <label className={activeField === 'song' ? 'file-drop is-dragging' : 'file-drop'} data-file-drop="song">
            <span id="song-file-label">{split ? 'Accompaniment file' : 'Audio file'}</span>
            <span className="file-drop-hint" id="song-file-hint">Drop an audio file here or choose a file.</span>
            <input
              id="song-file"
              type="file"
              accept="audio/*,.wav,.mp3,.m4a,.flac,.ogg"
              aria-labelledby="song-file-label"
              aria-describedby="song-file-hint"
              onChange={() => setUploadError('')}
              required
            />
          </label>
          <label>
            File type
            <select id="source-type" value={sourceType} onChange={(event) => updateSourceType(event.target.value)}>
              <option value="mix">Full song mix</option>
              <option value="lead">Isolated lead vocal</option>
              <option value="split">Accompaniment with separate lead vocal</option>
            </select>
          </label>
          <label
            className={activeField === 'lead' ? 'file-drop is-dragging' : 'file-drop'}
            data-file-drop="lead"
            id="lead-field"
            hidden={!split}
          >
            <span id="lead-file-label">Lead vocal file</span>
            <span className="file-drop-hint" id="lead-file-hint">Drop a lead vocal file here or choose a file.</span>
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
          <label>
            Lyrics file (optional)
            <input
              id="lyrics-file"
              type="file"
              accept=".lrc,.srt,.vtt,.txt,text/plain"
            />
            <span className="file-drop-hint">Synced .lrc, .srt or .vtt, or plain text lines. Shown scrolling under the timeline as the song plays.</span>
          </label>
          <div>
            <p className="upload-drop-error" id="upload-drop-error" role="status">{uploadError}</p>
            <p id="upload-hint">{uploadHints[sourceType]}</p>
          </div>
          <p>Audio files can be up to 100 MB and 15 minutes each.</p>
          <div className="actions">
            <button id="cancel-upload" className="button secondary" type="button" onClick={() => uploadDialog.current.close()}>Cancel</button>
            <button className="button primary" type="submit">Prepare audio</button>
          </div>
        </form>
      </dialog>

      <dialog id="history-dialog" aria-labelledby="history-title" ref={historyDialog}>
        <h2 id="history-title">Score history</h2>
        <p>History is stored in this browser and can be cleared by browser settings. Re-upload the same audio file to use it again.</p>
        <div id="history-list">
          {history.length ? history.map(([id, entry]) => (
            <article key={id} className="history-entry">
              <h3>{entry.title}</h3>
              {entry.results.map((result, index) => {
                const score = result.score === null ? 'Score withheld' : `${result.score} / 100`;
                return (
                  <p key={`${result.date}-${index}`}>
                    {new Date(result.date).toLocaleString()} · {score} · {Math.round(result.coverage * 100)}% assessable
                  </p>
                );
              })}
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
            </article>
          )) : 'No results or target flags yet.'}
        </div>
        <form method="dialog" className="actions">
          <button className="button secondary" type="submit">Close</button>
        </form>
      </dialog>

      <audio id="main-audio" preload="auto" />
      <audio id="lead-audio" preload="auto" />
    </>
  );
}
