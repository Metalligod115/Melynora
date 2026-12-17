import {
  AudioLines, AudioWaveform, ChevronDown, Flag, Gauge, Headphones, History, LogOut,
  Mic, MicVocal, Minus, Music2, Pause, Piano, Play, Plus, Repeat2, RotateCcw, Settings2,
  ShieldCheck, SlidersHorizontal, Upload, Volume2, X,
} from 'lucide-react';
import YoutubeImport from './YoutubeImport.jsx';
import mark from './assets/melynora.svg';
import singer from './assets/singer-minimal.png';
import cover from './assets/evening-light.svg';

function Header() {
  return (
    <header className="site-header">
      <div className="container header-inner">
        <a className="brand" href="/" aria-label="Melynora home">
          <img src={mark} width="38" height="38" alt="" />
          Melynora
        </a>
        <nav aria-label="Main navigation">
          <a href="#studio" aria-current="page"><AudioWaveform />Studio</a>
          <button id="open-range" type="button" aria-haspopup="dialog" aria-label="Vocal range test">
            <Piano /><span><span className="nav-prefix">Vocal </span>range</span>
          </button>
          <button id="open-history" type="button" aria-haspopup="dialog" aria-label="Score history">
            <History /><span><span className="nav-prefix">Score </span>history</span>
          </button>
        </nav>
      </div>
    </header>
  );
}

function Hero() {
  return (
    <div className="hero">
      <div className="container hero-inner">
        <div className="hero-copy">
          <h1>Train your <em>voice.</em></h1>
          <p>Follow your pitch in real time, loop tricky sections, and sing along for a score.</p>
          <button className="button primary start-button" type="button" id="start-practice" disabled>
            <Play className="play-icon" fill="currentColor" />
            <Pause className="pause-icon" fill="currentColor" />
            <span id="start-label">Start practicing</span>
          </button>
        </div>
        <img className="hero-art" src={singer} fetchPriority="high" width="1944" height="809" alt="" />
      </div>
    </div>
  );
}

function CurrentSong({ onImport }) {
  return (
    <section className="song" aria-label="Current song">
      <div className="song-details">
        <div className="song-art" id="song-art">
          <img id="song-cover" data-demo-src={cover} alt="" width="56" height="56"
            onError={event => event.currentTarget.removeAttribute('src')} />
          <Music2 />
        </div>
        <div className="song-info">
          <h2 id="song-title">Preparing demo</h2>
          <p id="preparation" role="status" />
          <progress id="progress" max="1" hidden aria-label="Preparing reference audio" />
        </div>
      </div>
      <div className="song-actions">
        <button className="button secondary" id="try-demo" type="button" hidden>Load demo</button>
        <button className="button secondary" id="open-upload" type="button" aria-haspopup="dialog">
          <Upload />Upload audio
        </button>
        <YoutubeImport onImport={onImport} />
      </div>
    </section>
  );
}

function Playback() {
  return (
    <div className="playback">
      <button type="button" className="icon-button" id="reset-timeline" title="Reset to the beginning" aria-label="Reset" disabled>
        <RotateCcw />
      </button>
      <button className="button primary" type="button" id="play" aria-label="Play" disabled>
        <Play className="play-icon" fill="currentColor" />
        <Pause className="pause-icon" fill="currentColor" />
      </button>
      <button className="button secondary" type="button" id="finish" hidden>Finish</button>
      <div className="seek">
        <span id="time">0:00</span>
        <input aria-label="Playback position" type="range" id="position" min="0" max="1" step="0.01" defaultValue="0" disabled />
        <span id="duration">0:00</span>
      </div>
      <label className="master-volume" htmlFor="master-volume">
        <Volume2 />
        <input id="master-volume" type="range" min="0" max="100" defaultValue="100" aria-label="Overall volume" />
        <output id="master-value" htmlFor="master-volume">100%</output>
      </label>
    </div>
  );
}

function Timeline() {
  return (
    <section className="timeline" aria-labelledby="pitch-title">
      <div className="timeline-heading">
        <h2 id="pitch-title">Pitch timeline</h2>
        <div className="legend" aria-label="Timeline legend">
          <span className="reference">Reference</span>
          <span className="voice">Your voice</span>
        </div>
        <div className="timeline-tools">
          <div className="zoom" role="group" aria-label="Timeline zoom">
            <button type="button" className="icon-button" id="zoom-out" aria-label="Zoom out" title="Zoom out"><Minus /></button>
            <button type="button" className="icon-button" id="zoom-in" aria-label="Zoom in" title="Zoom in"><Plus /></button>
          </div>
          <button className="button secondary" id="open-settings" type="button" aria-haspopup="dialog" aria-controls="session-settings" aria-label="Session settings">
            <SlidersHorizontal /><span><span className="settings-prefix">Session </span>Settings</span>
          </button>
        </div>
      </div>
      <p id="pitch-caption" hidden />
      <canvas id="timeline" role="img" aria-label="Pitch timeline showing the reference melody, your detected pitch, and playback position" aria-describedby="timeline-hint" />
      <p id="timeline-hint" className="sr-only">Scroll over the timeline to zoom.</p>
      <Playback />
      <div id="lyrics" className="lyrics" hidden aria-label="Lyrics">
        <div className="lyrics-window">
          <ol id="lyrics-lines" className="lyrics-lines" />
        </div>
      </div>
      <div className="timeline-options">
        <label><input id="show-note-labels" type="checkbox" defaultChecked />Note names</label>
        <button type="button" className="button quiet" id="find-lyrics" hidden>Find lyrics</button>
        <button type="button" className="button quiet" id="sync-lyrics" hidden>Sync words</button>
        <button type="button" className="button quiet" id="flag" disabled><Flag />Flag target</button>
      </div>
      <p id="playback-status" className="status" role="status" hidden />
      <SessionControls />
    </section>
  );
}

function SessionControls() {
  return (
    <dialog id="session-settings" className="controls" aria-labelledby="mode-title">
      <div className="dialog-heading">
        <h2 id="mode-title">Session settings</h2>
        <form method="dialog">
          <button className="icon-button" type="submit" aria-label="Close session settings"><X /></button>
        </form>
      </div>
      <div className="mode-tabs" role="group" aria-label="Session mode">
        <button type="button" id="practice" aria-pressed="true"><Headphones />Practice</button>
        <button type="button" id="sing" aria-pressed="false"><MicVocal />Sing-along</button>
      </div>
      <p id="mode-description" className="mode-description" />
      <div className="mic-section">
        <div className="control-heading">
          <label htmlFor="mic-device"><Mic />Microphone</label>
          <button className="switch" id="mic" type="button" role="switch" aria-checked="false" aria-label="Enable mic" disabled />
        </div>
        <div className="select-wrap">
          <select id="mic-device" defaultValue="" disabled>
            <option value="">Default input</option>
          </select>
          <ChevronDown />
        </div>
        <meter id="mic-level" min="0" max="1" value="0" aria-label="Microphone level" />
        <p id="mic-status" role="status" />
      </div>
      <div id="practice-controls" className="practice-controls">
        <label className="control-heading" htmlFor="loop">
          <span><Repeat2 />Repeat a section</span>
          <input className="switch" id="loop" role="switch" type="checkbox" disabled />
        </label>
        <div className="loop-fields" id="loop-fields" hidden>
          <label>Start (sec)<input id="loop-start" type="number" min="0" step="0.1" defaultValue="0" /></label>
          <label>End (sec)<input id="loop-end" type="number" min="0" step="0.1" defaultValue="8" /></label>
          <p>Enter times here, or close settings and drag on the timeline to set your loop.</p>
        </div>
        <div className="control-heading">
          <label htmlFor="speed"><Gauge />Playback speed</label>
          <div className="select-wrap">
            <select id="speed" defaultValue="1" disabled>
              <option value="1">1×</option>
              <option value="0.85">0.85×</option>
              <option value="0.7">0.7×</option>
            </select>
            <ChevronDown />
          </div>
        </div>
        <div>
          <div className="control-heading">
            <label htmlFor="lead-volume"><Volume2 />Reference volume</label>
            <output id="lead-value" htmlFor="lead-volume">60%</output>
          </div>
          <input id="lead-volume" type="range" min="0" max="100" defaultValue="60" disabled />
        </div>
      </div>
      <p id="settings-status" className="status" role="status" hidden />
    </dialog>
  );
}

function PitchFeedback() {
  return (
    <section className="panel feedback" aria-label="Live pitch feedback">
      <div><span id="target-label">Target note</span><b id="target">—</b></div>
      <div>Your voice<b id="voice">—</b></div>
      <strong><AudioLines /><span id="guidance">Ready to listen</span></strong>
    </section>
  );
}

function SessionResults() {
  return (
    <section className="panel results" id="results" aria-labelledby="results-title" aria-live="polite" hidden>
      <div className="result-heading">
        <div>
          <h2 id="results-title">Session results</h2>
          <p id="result-message" />
        </div>
        <strong id="result-score" />
      </div>
      <ul id="result-sections" className="result-sections" />
      <div className="actions" id="result-actions" hidden>
        <button type="button" className="button secondary" id="result-practice">Go to Practice</button>
        <button type="button" className="button primary" id="replay">Sing again</button>
      </div>
    </section>
  );
}

export default function PracticePage({ onImport }) {
  return (
    <>
      <Header />
      <main>
        <Hero />
        <div className="container studio" id="studio" tabIndex={-1}>
          <div className="panel player">
            <CurrentSong onImport={onImport} />
            <Timeline />
            <PitchFeedback />
          </div>
          <SessionResults />
          <div className="session-footer">
            <details className="diagnostics">
              <summary><Settings2 />Validation tools<ChevronDown /></summary>
              <div className="diagnostic-content">
                <p>Compare pitch, timing, and loop behavior with known recordings. Speed and scoring settings are provisional.</p>
                <label>Microphone delay correction (ms) <input id="mic-delay" type="number" min="-500" max="500" step="5" defaultValue="0" /></label>
                <p id="diagnostic-summary" />
                <button className="button secondary" id="export" type="button" disabled>Export validation report</button>
              </div>
            </details>
            <button className="button quiet" id="end-session" type="button" disabled><LogOut />End session</button>
          </div>
          <footer><ShieldCheck /><span>Session audio clears when you end a session or after 30 minutes of inactivity. Scores and target flags stay in this browser.</span></footer>
        </div>
      </main>
    </>
  );
}
