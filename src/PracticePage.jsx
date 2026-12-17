import {
  AudioWaveform, ChevronDown, Flag, Gauge, Headphones, History, LogOut, Maximize2,
  Mic, MicVocal, Minimize2, Minus, Music2, Pause, Piano, Play, Plus, Repeat2, RotateCcw, Settings2,
  ShieldCheck, SlidersHorizontal, Upload, Volume2, X,
} from 'lucide-react';
import YoutubeImport from './YoutubeImport.jsx';
import { SCORING } from './scoring.js';
import mark from './assets/melynora.svg';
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
        <HeroArt />
      </div>
    </div>
  );
}

// A microphone in a soft glow, with the reference melody (lavender, stepped
// notes) and a singer's voice (mint, wavering around it) flowing behind it.
function HeroArt() {
  return (
    <svg className="hero-art" viewBox="0 0 640 360" aria-hidden="true" focusable="false">
      <defs>
        <radialGradient id="hero-glow" cx="50%" cy="46%" r="50%">
          <stop offset="0" stopColor="#bea5ff" stopOpacity=".42" />
          <stop offset=".45" stopColor="#8c6ff0" stopOpacity=".16" />
          <stop offset="1" stopColor="#8c6ff0" stopOpacity="0" />
        </radialGradient>
        <linearGradient id="hero-mic" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stopColor="#d9caff" />
          <stop offset="1" stopColor="#9f86ea" />
        </linearGradient>
        <linearGradient id="hero-fade" x1="0" x2="1">
          <stop offset="0" stopColor="#fff" stopOpacity="0" />
          <stop offset=".22" stopColor="#fff" stopOpacity="1" />
          <stop offset=".8" stopColor="#fff" stopOpacity="1" />
          <stop offset="1" stopColor="#fff" stopOpacity="0" />
        </linearGradient>
        <mask id="hero-lines-mask">
          <rect width="640" height="360" fill="url(#hero-fade)" />
        </mask>
        <filter id="hero-blur" x="-20%" y="-20%" width="140%" height="140%">
          <feGaussianBlur stdDeviation="3" />
        </filter>
      </defs>
      <ellipse className="hero-glow" cx="320" cy="170" rx="250" ry="185" fill="url(#hero-glow)" />
      <g mask="url(#hero-lines-mask)" fill="none" strokeLinecap="round" strokeLinejoin="round">
        <path className="hero-line hero-line-ref" stroke="#bea5ff" strokeWidth="6" opacity=".55"
          d="M-10 236 H70 Q82 236 86 224 L90 212 Q94 200 106 200 H170 Q182 200 186 188 L190 176 Q194 164 206 164 H268 M372 150 H430 Q442 150 446 162 L450 174 Q454 186 466 186 H530 Q542 186 546 174 L550 162 Q554 150 566 150 H650" />
        <path className="hero-line hero-line-voice" stroke="#64dfc1" strokeWidth="4.5"
          d="M-10 250 C20 246 40 240 62 238 S84 214 104 210 C124 206 140 204 168 206 S186 178 206 172 C226 166 246 170 266 168 M374 158 C394 154 414 160 432 156 S448 186 468 192 C488 196 506 190 528 192 S548 166 566 158 C590 152 620 156 650 154" />
        <path stroke="#64dfc1" strokeWidth="10" opacity=".35" filter="url(#hero-blur)"
          d="M374 158 C394 154 414 160 432 156 S448 186 468 192 C488 196 506 190 528 192" />
      </g>
      <g className="hero-sparks" fill="#8dffec">
        <circle cx="472" cy="184" r="3" />
        <circle cx="486" cy="172" r="1.8" opacity=".8" />
        <circle cx="460" cy="198" r="1.6" opacity=".6" />
        <circle cx="168" cy="196" r="2.2" opacity=".7" />
      </g>
      <g className="hero-mic">
        <rect x="278" y="48" width="84" height="164" rx="42" fill="url(#hero-mic)" />
        <g stroke="#1b102e" strokeWidth="9" strokeLinecap="round" opacity=".85">
          <path d="M278 112 H300 M340 112 H362 M278 134 H300 M340 134 H362 M278 156 H300 M340 156 H362" />
        </g>
        <circle cx="320" cy="76" r="6" fill="#ffc48e" />
        <path d="M262 152 V164 A58 58 0 0 0 378 164 V152" fill="none" stroke="#bea5ff" strokeWidth="11" strokeLinecap="round" />
        <rect x="314" y="222" width="12" height="44" fill="#bea5ff" />
        <rect x="318" y="232" width="4" height="16" rx="2" fill="#ffc48e" />
        <path d="M278 290 A42 28 0 0 1 362 290 Z" fill="#bea5ff" />
      </g>
    </svg>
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
      <h2 id="pitch-title" className="sr-only">Pitch timeline</h2>
      <SessionBar />
      <p id="pitch-caption" hidden />
      <div className="timeline-frame">
        <canvas id="timeline" role="img" aria-label="Pitch timeline showing the reference melody, your detected pitch, and playback position" aria-describedby="timeline-hint" />
        <div className="legend" aria-label="Timeline legend">
          <span className="reference">Reference</span>
          <span className="voice">Your voice</span>
        </div>
      </div>
      <p id="timeline-hint" className="sr-only">Scroll over the timeline to zoom.</p>
      <div id="lyrics" className="lyrics" hidden aria-label="Lyrics">
        <div className="lyrics-window">
          <ol id="lyrics-lines" className="lyrics-lines" />
        </div>
      </div>
      <PitchFeedback />
      <Playback />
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

// The controls a singer reaches for mid-session stay on screen; device
// choice, loop times, reference volume and validation live in Settings.
function SessionBar() {
  return (
    <div className="session-bar">
      <div className="mode-tabs" role="group" aria-label="Session mode">
        <button type="button" id="practice" aria-pressed="true"><Headphones /><span>Practice</span></button>
        <button type="button" id="sing" aria-pressed="false" title="Sing the whole song for a pitch score"><MicVocal /><span>Sing-along</span></button>
      </div>
      <button className="chip mic-chip" id="mic" type="button" role="switch" aria-checked="false" aria-label="Microphone" data-state="off" disabled>
        <span className="mic-dot" aria-hidden="true" /><Mic /><span id="mic-chip-label">Mic off</span>
      </button>
      <div className="practice-quick" id="practice-quick">
        <label className="chip speed-chip" htmlFor="speed" title="Playback speed">
          <Gauge /><span className="sr-only">Playback speed</span>
          <select id="speed" defaultValue="1" disabled>
            <option value="1">1×</option>
            <option value="0.85">0.85×</option>
            <option value="0.7">0.7×</option>
          </select>
        </label>
        <label className="chip loop-chip" htmlFor="loop" title="Repeat a section: drag on the timeline to choose it">
          <input id="loop" type="checkbox" disabled /><Repeat2 /><span>Loop</span>
        </label>
      </div>
      <div className="timeline-tools">
        <div className="zoom" role="group" aria-label="Timeline zoom">
          <button type="button" className="icon-button" id="zoom-out" aria-label="Zoom out" title="Zoom out"><Minus /></button>
          <button type="button" className="icon-button" id="zoom-in" aria-label="Zoom in" title="Zoom in"><Plus /></button>
        </div>
        <button type="button" className="icon-button bordered" id="focus-mode" aria-pressed="false" aria-label="Fullscreen practice" title="Fullscreen practice">
          <Maximize2 className="enter-icon" /><Minimize2 className="exit-icon" />
        </button>
        <button className="icon-button bordered" id="open-settings" type="button" aria-haspopup="dialog" aria-controls="session-settings" aria-label="Session settings" title="Session settings">
          <SlidersHorizontal />
        </button>
      </div>
    </div>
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
      <p id="mode-description" className="mode-description" />
      <div className="mic-section">
        <div className="control-heading">
          <label htmlFor="mic-device"><Mic />Microphone input</label>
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
        <div className="loop-settings">
          <div className="control-heading"><span><Repeat2 />Loop section</span></div>
          <div className="loop-fields" id="loop-fields" hidden>
            <label>Start (sec)<input id="loop-start" type="number" min="0" step="0.1" defaultValue="0" /></label>
            <label>End (sec)<input id="loop-end" type="number" min="0" step="0.1" defaultValue="8" /></label>
            <p>Enter times here, or close settings and drag on the timeline to set your loop.</p>
          </div>
          <p className="loop-off-hint">Turn on Loop next to the timeline, then drag across the notes you want to repeat.</p>
        </div>
        <div>
          <div className="control-heading">
            <label htmlFor="lead-volume"><Volume2 />Reference volume</label>
            <output id="lead-value" htmlFor="lead-volume">60%</output>
          </div>
          <input id="lead-volume" type="range" min="0" max="100" defaultValue="60" disabled />
        </div>
      </div>
      <details className="diagnostics">
        <summary><Settings2 />Advanced: validation tools<ChevronDown /></summary>
        <div className="diagnostic-content">
          <p>Compare pitch, timing, and loop behavior with known recordings. Speed and scoring settings are provisional.</p>
          <label>Microphone delay correction (ms) <input id="mic-delay" type="number" min="-500" max="500" step="5" defaultValue="0" /></label>
          <p id="diagnostic-summary" />
          <button className="button secondary" id="export" type="button" disabled>Export validation report</button>
        </div>
      </details>
      <p id="settings-status" className="status" role="status" hidden />
    </dialog>
  );
}

function PitchFeedback() {
  return (
    <section className="panel feedback" aria-label="Live pitch feedback">
      <div><span id="target-label">Target note</span><b id="target">—</b></div>
      <div>Your voice<b id="voice">—</b></div>
      <strong>
        <span className="voice-wave" id="voice-wave" aria-hidden="true"><i /><i /><i /><i /><i /></span>
        <span id="guidance" aria-live="polite">Ready to listen</span>
      </strong>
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
        <strong id="result-score" className="result-score" />
      </div>
      <div className="result-explain">
        <h3 id="result-breakdown-title">How your score was worked out</h3>
        <div id="result-bar" className="result-bar" aria-hidden="true" />
        <ul id="result-breakdown" className="result-breakdown" />
        <p id="result-points" className="result-points" />
        <p id="result-footnote" className="result-footnote" />
      </div>
      <div id="result-tips-panel" className="result-tips">
        <h3>What to work on</h3>
        <ul id="result-tips" />
      </div>
      <div id="result-sections-heading" className="result-sections-heading">
        <h3>Section by section</h3>
        <p>Each card covers {SCORING.sectionSeconds} seconds of the song.</p>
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
          <div className="panel player" id="player">
            <CurrentSong onImport={onImport} />
            <Timeline />
          </div>
          <SessionResults />
          <div className="session-footer">
            <button className="button quiet" id="end-session" type="button" disabled><LogOut />End session</button>
          </div>
          <footer><ShieldCheck /><span>Session audio clears when you end a session or after 30 minutes of inactivity. Scores and target flags stay in this browser.</span></footer>
        </div>
      </main>
    </>
  );
}
