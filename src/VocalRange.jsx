import { useEffect, useRef, useState } from 'react';
import { X } from 'lucide-react';
import { classifyMicFrame, microphoneErrorMessage, openMicrophone } from './microphone.js';
import { pitchName } from './scoring.js';
import { estimateVoiceType, VOICE_TYPES } from './voice-type.js';
import { findSimilarSingers } from './singer-ranges.js';

function RangeChart({ low, high, singers = false }) {
  const lowNote = Math.round(69 + 12 * Math.log2(low / 440));
  const highNote = Math.round(69 + 12 * Math.log2(high / 440));
  const nearest = findSimilarSingers(lowNote, highNote);
  const rows = [{ name: 'You', low: lowNote, high: highNote }, ...(singers ? nearest : VOICE_TYPES)];
  const start = Math.min(36, Math.floor(Math.min(...rows.map((row) => row.low)) / 12) * 12);
  const end = Math.max(84, Math.ceil(Math.max(...rows.map((row) => row.high)) / 12) * 12);
  const ticks = Array.from({ length: (end - start) / 12 + 1 }, (_, index) => start + index * 12);
  const matches = estimateVoiceType(low, high);

  return <figure className="range-chart">
    <figcaption className="sr-only">Your range compared with {singers ? 'reported singer ranges' : 'typical voice types'}</figcaption>
    <div className="range-chart-scroll" role="img" aria-label={rows.map((row) => `${row.name}: ${pitchName(440 * 2 ** ((row.low - 69) / 12))} to ${pitchName(440 * 2 ** ((row.high - 69) / 12))}`).join('; ')} tabIndex={0}>
      {rows.map((row) => <div className={`range-chart-row${row.name === 'You' ? ' is-user' : ''}${matches.includes(row.name) ? ' is-match' : ''}`} key={row.name}>
        <span className="range-chart-label">{row.name === 'Contralto (alto)' ? 'Alto' : row.name}</span>
        <span className="range-chart-track"><span className="range-chart-bar" style={{ left: `${(row.low - start) / (end - start) * 100}%`, width: `${Math.max(0.8, (row.high - row.low) / (end - start) * 100)}%` }} /></span>
      </div>)}
      <div className="range-chart-axis"><span /> <div>{ticks.map((note) => <span key={note}>{pitchName(440 * 2 ** ((note - 69) / 12))}</span>)}</div></div>
    </div>
  </figure>;
}

export default function VocalRange({ onStart }) {
  const dialog = useRef(null);
  const controller = useRef(null);
  const stable = useRef({ note: null, count: 0 });
  const [phase, setPhase] = useState('ready');
  const [reading, setReading] = useState(null);
  const [low, setLow] = useState(null);
  const [high, setHigh] = useState(null);
  const [message, setMessage] = useState('');
  const [shareMessage, setShareMessage] = useState('');

  function stop() {
    controller.current?.abort();
    controller.current = null;
    stable.current = { note: null, count: 0 };
  }

  useEffect(() => {
    const button = document.getElementById('open-range');
    const open = () => {
      setPhase('ready'); setReading(null); setLow(null); setHigh(null); setMessage(''); setShareMessage('');
      if (!dialog.current.open) dialog.current.showModal();
    };
    button.addEventListener('click', open);
    window.addEventListener('pagehide', stop);
    const params = new URLSearchParams(window.location.search);
    const sharedLow = Number(params.get('rangeLow'));
    const sharedHigh = Number(params.get('rangeHigh'));
    if (params.has('rangeLow') && params.has('rangeHigh') && Number.isInteger(sharedLow) && Number.isInteger(sharedHigh) && sharedLow >= 33 && sharedHigh <= 86 && sharedLow <= sharedHigh) {
      setLow(440 * 2 ** ((sharedLow - 69) / 12));
      setHigh(440 * 2 ** ((sharedHigh - 69) / 12));
      setPhase('result');
      if (!dialog.current.open) dialog.current.showModal();
    }
    return () => { button.removeEventListener('click', open); window.removeEventListener('pagehide', stop); stop(); };
  }, []);

  async function start() {
    onStart();
    stop();
    const active = new AbortController();
    controller.current = active;
    setPhase('connecting');
    setMessage('Requesting microphone access…');
    const deviceId = document.getElementById('mic-device')?.value || undefined;
    try {
      await openMicrophone((frame) => {
        if (classifyMicFrame(frame) !== 'voiced') {
          stable.current = { note: null, count: 0 };
          setReading(null);
          return;
        }
        const note = Math.round(69 + 12 * Math.log2(frame.hz / 440));
        const previous = stable.current;
        stable.current = { note, count: previous.note === note ? previous.count + 1 : 1 };
        setReading(stable.current.count >= 5 ? 440 * 2 ** ((note - 69) / 12) : null);
      }, (error) => {
        if (active.signal.aborted) return;
        stop(); setPhase('ready'); setMessage(error);
      }, active.signal, { deviceId });
      if (!active.signal.aborted) { setPhase('low'); setMessage(''); }
    } catch (error) {
      if (active.signal.aborted) return;
      stop(); setPhase('ready');
      setMessage(microphoneErrorMessage(error, deviceId));
    }
  }

  function shareUrl() {
    const url = new URL(window.location.href);
    url.searchParams.set('rangeLow', Math.round(69 + 12 * Math.log2(low / 440)));
    url.searchParams.set('rangeHigh', Math.round(69 + 12 * Math.log2(high / 440)));
    return url.href;
  }

  async function copyLink() {
    try { await navigator.clipboard.writeText(shareUrl()); setShareMessage('Link copied.'); }
    catch { setShareMessage('Could not copy the link. Check your browser permissions.'); }
  }

  function capture() {
    if (reading === null) return;
    if (phase === 'low') {
      setLow(reading); setReading(null); stable.current = { note: null, count: 0 }; setPhase('high');
    } else if (reading < low) {
      setMessage('Your high note should be at least as high as your low note. Try again.');
    } else {
      setHigh(reading); setPhase('result'); setMessage(''); stop();
    }
  }

  return <dialog ref={dialog} className={`range-dialog${phase === 'result' ? ' range-dialog-result' : ''}`} aria-labelledby="range-title" onClose={stop}>
    <div className="dialog-heading">
      <h2 id="range-title">{phase === 'result' ? 'Your vocal range' : 'Vocal range test'}</h2>
      <button className="icon-button" type="button" aria-label="Close" onClick={() => dialog.current.close()}><X /></button>
    </div>
    {phase === 'ready' || phase === 'connecting' ? <p>Find a quiet place, then sing your lowest and highest comfortable notes. Hold each note steady and capture it. Avoid straining your voice.</p>
      : phase === 'result' ? <>
        <div className="range-summary">
          <div><span>Range</span><strong className="range-summary-notes">{pitchName(low)} <small>to</small> {pitchName(high)}</strong><p>{Math.round(12 * Math.log2(high / low))} semitones</p></div>
          <div><span>Closest voice type</span><strong>{estimateVoiceType(low, high).join(' or ') || 'Inconclusive'}</strong></div>
        </div>
        <p className="range-explanation">Voice type is a rough guide. Singing teachers also listen to where your voice sounds most comfortable and to its tone, and your range grows with warm-up and practice.</p>
        <RangeChart low={low} high={high} />
        <div className="singer-comparison">
          <h3>Similar singers</h3>
          <p>These singers’ low and high notes are within a few semitones of yours. We compare your comfortable notes with their working ranges in published songs, excluding one-off extreme notes.</p>
          {findSimilarSingers(Math.round(69 + 12 * Math.log2(low / 440)), Math.round(69 + 12 * Math.log2(high / 440))).length ? <RangeChart low={low} high={high} singers /> : <p>No singer in our selection has a working range this close to yours yet.</p>}
          <p>Ranges are approximate and vary by source. <a href="https://findkaraoke.net/vocal-ranges/singers" target="_blank" rel="noopener noreferrer">Singer range source (official sheet music)</a></p>
        </div>
        <div className="range-share">
          <p>Compare with a friend</p>
          <div className="range-share-actions">
            <button type="button" className="button secondary" onClick={copyLink}>Copy link</button>
            {[
              ['X', `https://twitter.com/intent/tweet?url=${encodeURIComponent(shareUrl())}`],
              ['LinkedIn', `https://www.linkedin.com/sharing/share-offsite/?url=${encodeURIComponent(shareUrl())}`],
              ['Facebook', `https://www.facebook.com/sharer/sharer.php?u=${encodeURIComponent(shareUrl())}`],
              ['WhatsApp', `https://wa.me/?text=${encodeURIComponent(shareUrl())}`],
            ].map(([name, url]) => <a key={name} className="button secondary" href={url} target="_blank" rel="noopener noreferrer">{name}</a>)}
          </div>
          {shareMessage && <p role="status">{shareMessage}</p>}
        </div>
      </>
      : <p>{phase === 'low' ? 'Sing your lowest comfortable note' : 'Sing your highest comfortable note'} and hold it steady, then capture it.</p>}
    {(phase === 'low' || phase === 'high') && <p className="range-reading" aria-live="polite">{reading ? pitchName(reading) : 'Listening for a steady note…'}</p>}
    {message && <p role="status">{message}</p>}
    <div className="actions">
      {phase === 'result' && <button type="button" className="button quiet" onClick={() => dialog.current.close()}>Close</button>}
      {(phase === 'ready' || phase === 'result') && <button type="button" className="button primary" onClick={start}>{phase === 'result' ? 'Try again' : 'Start test'}</button>}
      {(phase === 'low' || phase === 'high') && <button type="button" className="button primary" disabled={!reading} onClick={capture}>Capture {phase} note</button>}
    </div>
  </dialog>;
}
