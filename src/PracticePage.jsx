import YoutubeImport from './YoutubeImport.jsx';

export default function PracticePage({ onImport }) {
  return (
    <>
      <header className="site-header">
        <a className="brand" href="/" aria-label="Melynora home">
          <span className="brand-mark" aria-hidden="true"><i /><i /><i /><i /><i /></span>
          Melynora
        </a>
        <button className="button quiet" id="open-history" type="button">Score history</button>
      </header>

      <main>
        <div className="intro">
          <div>
            <h1>Singing practice</h1>
            <p>Follow the melody, practice a section, or sing through for a score.</p>
          </div>
          <div className="intro-actions">
            <div className="intro-load-row">
              <button className="button secondary" id="open-upload" type="button">
                <span aria-hidden="true">↑</span> Upload audio
              </button>
              <YoutubeImport onImport={onImport} />
            </div>
            <p className="youtube-hint">Use videos you own or have permission to download. Up to 15 minutes and 100 MB.</p>
          </div>
        </div>

        <section className="song" aria-label="Current song">
          <div className="song-icon" aria-hidden="true">♪</div>
          <div className="song-info">
            <h2 id="song-title">Preparing demo</h2>
            <p id="preparation" role="status" />
            <progress id="progress" max="1" hidden aria-label="Preparing reference audio" />
          </div>
          <button className="button quiet" id="try-demo" type="button" hidden>Load demo</button>
          <button className="button quiet" id="end-session" type="button" disabled>End session</button>
        </section>

        <div className="workspace">
          <section className="panel studio" aria-labelledby="pitch-title">
            <div className="studio-heading">
              <div>
                <h2 id="pitch-title">Pitch timeline</h2>
                <p id="pitch-caption">Follow the reference melody as the song plays.</p>
              </div>
              <div className="legend" aria-label="Timeline legend">
                <span><i className="target-dot" /> Reference</span>
                <span><i className="voice-dot" /> Your voice</span>
              </div>
            </div>
            <p id="timeline-hint">Scroll over the timeline to change the visible time range.</p>
            <label><input id="show-note-labels" type="checkbox" defaultChecked /> Show trail note names</label>
            <canvas id="timeline" role="img" aria-label="Pitch timeline showing the reference melody, your detected pitch, and playback position" />
            <label className="sr-only" htmlFor="position">Playback position</label>
            <input type="range" id="position" min="0" max="1" step="0.01" defaultValue="0" disabled />
            <div className="timeline-footer">
              <div className="timeline-actions">
                <span id="time" className="numbers">0:00 / 0:00</span>
                <button type="button" className="button secondary" id="reset-timeline" title="Pause and return to 0:00" disabled>Reset</button>
                <button className="button primary" type="button" id="play" disabled>▶ Play</button>
                <label className="master-volume timeline-volume" htmlFor="master-volume">
                  <span>Volume <output id="master-value" htmlFor="master-volume">100%</output></span>
                  <input id="master-volume" type="range" min="0" max="100" defaultValue="100" aria-label="Overall volume" />
                </label>
              </div>
              <div className="feedback" aria-label="Current pitch feedback">
                <span>Target <b id="target">–</b></span>
                <span>Voice <b id="voice">–</b></span>
                <strong id="guidance">Ready to listen</strong>
              </div>
              <div className="timeline-actions">
                <button type="button" className="button quiet" id="find-lyrics" hidden>Find lyrics</button>
                <button type="button" className="button quiet" id="sync-lyrics" hidden>Sync words</button>
                <button type="button" className="button quiet" id="flag" disabled>Flag target</button>
              </div>
            </div>
            <div id="lyrics" className="lyrics" hidden aria-label="Lyrics">
              <div className="lyrics-window">
                <ol id="lyrics-lines" className="lyrics-lines" />
              </div>
            </div>
          </section>

          <section className="panel controls" aria-labelledby="mode-title">
            <h2 id="mode-title">Session</h2>
            <div className="mode-tabs" role="group" aria-label="Session mode">
              <button type="button" id="practice" aria-pressed="true">Practice</button>
              <button type="button" id="sing" aria-pressed="false">Sing-along</button>
            </div>
            <button type="button" className="button secondary range-button" id="open-range">Vocal range test</button>
            <p className="mode-description" id="mode-description">Listen or repeat a section. Enable the mic for live feedback.</p>
            <div className="mic-section">
              <div className="control-heading">
                <label htmlFor="mic-device">Microphone</label>
              </div>
              <div className="mic-controls">
                <select id="mic-device" defaultValue="" disabled>
                  <option value="">Default input</option>
                </select>
                <button className="button quiet" id="mic" type="button" disabled>Enable mic</button>
              </div>
              <meter id="mic-level" min="0" max="1" value="0" aria-label="Microphone level" />
              <p id="mic-status" role="status">Headphones help keep playback out of the mic.</p>
            </div>
            <div id="practice-controls" className="practice-controls">
              <label className="check"><input id="loop" type="checkbox" disabled /> Repeat a section</label>
              <div className="loop-fields" id="loop-fields" hidden>
                <label>Start (sec)<input id="loop-start" type="number" min="0" step="0.1" defaultValue="0" /></label>
                <label>End (sec)<input id="loop-end" type="number" min="0" step="0.1" defaultValue="8" /></label>
              </div>
              <div className="control-heading">
                <label htmlFor="lead-volume">Reference volume</label>
                <output id="lead-value" htmlFor="lead-volume">60%</output>
              </div>
              <input id="lead-volume" type="range" min="0" max="100" defaultValue="60" disabled />
              <div className="control-heading">
                <label htmlFor="speed">Test playback speed</label>
                <select id="speed" defaultValue="1" disabled>
                  <option value="1">1×</option>
                  <option value="0.85">0.85×</option>
                  <option value="0.7">0.7×</option>
                </select>
              </div>
            </div>
            <p id="playback-status" className="status" role="status" hidden />
            <div className="transport">
              <button className="button secondary" type="button" id="finish" hidden>Finish</button>
            </div>
          </section>
        </div>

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
            <button type="button" className="button secondary" id="replay">Sing again</button>
          </div>
        </section>

        <details className="panel diagnostics">
          <summary>Validation tools</summary>
          <div className="diagnostic-content">
            <p>Compare pitch, timing, and loop behavior with known recordings. Speed and scoring settings are provisional.</p>
            <label>Microphone delay correction (ms) <input id="mic-delay" type="number" min="-500" max="500" step="5" defaultValue="0" /></label>
            <p id="diagnostic-summary" />
            <button className="button secondary" id="export" type="button" disabled>Export validation report</button>
          </div>
        </details>
        <footer>Audio stays in this tab and clears when the session ends or after 30 minutes of inactivity. Scores and target flags are saved in this browser.</footer>
      </main>
    </>
  );
}
