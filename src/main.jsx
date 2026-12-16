import { StrictMode, useEffect, useRef } from 'react';
import { createRoot } from 'react-dom/client';
import PracticePage from './PracticePage.jsx';
import SessionDialogs from './SessionDialogs.jsx';
import VocalRange from './VocalRange.jsx';
import YoutubeImport from './YoutubeImport.jsx';
import { mountPracticeSession } from './practice-session.js';
import './styles.css';

function App({ root }) {
  const dialogs = useRef(null);
  const session = useRef(null);

  useEffect(() => {
    const activeSession = mountPracticeSession(root, dialogs.current);
    session.current = activeSession;
    return () => {
      session.current = null;
      activeSession.dispose();
    };
  }, [root]);

  return (
    <>
      <PracticePage />
      <SessionDialogs actionsRef={dialogs} onUpload={(selection) => session.current?.loadSong(selection)} />
      <VocalRange onStart={() => session.current?.prepareRangeTest()} />
      <YoutubeImport onImport={(selection) => session.current?.loadSong(selection)} />
    </>
  );
}

const root = document.getElementById('root');
createRoot(root).render(
  <StrictMode>
    <App root={root} />
  </StrictMode>,
);
