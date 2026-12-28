import { useEffect, useState } from 'react';
import { AnimatePresence, LayoutGroup, motion, useReducedMotion } from 'framer-motion';
import LandingPage from './components/LandingPage.jsx';
import NamePrompt from './components/NamePrompt.jsx';
import EditorRoom from './components/EditorRoom.jsx';
import ErrorState from './components/ErrorState.jsx';
import * as api from './api.js';

const roomIdPattern = /^[A-Za-z0-9_-]{6,80}$/;
const previewRoomId = 'demo-room';

function queryParams() {
  return new URLSearchParams(window.location.search);
}

function isValidRoomId(value) {
  return typeof value === 'string' && roomIdPattern.test(value);
}

function getInitialTheme() {
  try {
    return window.localStorage.getItem('codesync-theme') || 'dark';
  } catch {
    return 'dark';
  }
}

function getInitialRoomId() {
  const room = queryParams().get('room');
  if (isValidRoomId(room)) return room;
  const state = queryParams().get('state');
  return state === 'offline' || state === 'execution-error' ? previewRoomId : null;
}

function getInitialScreen() {
  const params = queryParams();
  const state = params.get('state');
  if (state === 'not-found') return 'not-found';
  if (state === 'offline' || state === 'execution-error') return 'editor';
  if (isValidRoomId(params.get('room'))) return 'name';
  return 'landing';
}

function roomIdFromLink(link) {
  try {
    const url = new URL(link, window.location.origin);
    const queryRoom = url.searchParams.get('room');
    if (isValidRoomId(queryRoom)) return queryRoom;
    const candidate = url.pathname.split('/').filter(Boolean).at(-1);
    if (isValidRoomId(candidate)) return candidate;
  } catch {
    const candidate = link.trim().split(/[/?#]/).filter(Boolean).at(-1);
    if (isValidRoomId(candidate)) return candidate;
  }
  return null;
}

function updateRoomUrl(roomId) {
  const url = new URL(window.location.href);
  url.searchParams.set('room', roomId);
  url.searchParams.delete('state');
  window.history.replaceState({}, '', `${url.pathname}${url.search}`);
}

export default function App() {
  const [theme, setTheme] = useState(getInitialTheme);
  const [screen, setScreen] = useState(getInitialScreen);
  const [joinMode, setJoinMode] = useState(() => isValidRoomId(queryParams().get('room')));
  const [roomId, setRoomId] = useState(getInitialRoomId);
  const [roomName, setRoomName] = useState(() => (isValidRoomId(queryParams().get('room')) ? 'Shared room' : 'Design sprint'));
  const [user, setUser] = useState({ name: 'You', colour: '#7C5CFF' });
  const [actionError, setActionError] = useState('');

  useEffect(() => {
    document.documentElement.dataset.theme = theme;
    document.querySelector('meta[name="theme-color"]')?.setAttribute('content', theme === 'dark' ? '#0B0F1A' : '#F5F7FB');
    try {
      window.localStorage.setItem('codesync-theme', theme);
    } catch {
      // The theme still works when storage is unavailable.
    }
  }, [theme]);

  // A shared URL is validated against PostgreSQL before the name prompt is
  // presented. StrictMode's development remount is handled by this cancellation.
  useEffect(() => {
    const requestedRoom = queryParams().get('room');
    if (!isValidRoomId(requestedRoom)) return undefined;
    let active = true;
    api.getRoom(requestedRoom)
      .then(({ room }) => {
        if (!active) return;
        setRoomId(room.id);
        setRoomName(room.name);
      })
      .catch((error) => {
        if (!active) return;
        if (error.status === 404) setScreen('not-found');
        else {
          setActionError(error.message);
          setScreen('offline');
        }
      });
    return () => { active = false; };
  }, []);

  function goHome() {
    window.history.replaceState({}, '', window.location.pathname);
    setScreen('landing');
    setJoinMode(false);
    setRoomId(null);
    setRoomName('Design sprint');
    setActionError('');
  }

  async function createRoom() {
    setActionError('');
    const { room } = await api.createRoom();
    setRoomId(room.id);
    setJoinMode(false);
    setRoomName(room.name);
    updateRoomUrl(room.id);
    setScreen('name');
    return room;
  }

  async function joinRoom(link) {
    const id = roomIdFromLink(link);
    if (!id) throw new Error('Paste a valid CodeSync room link.');
    const { room } = await api.getRoom(id);
    setRoomId(room.id);
    setJoinMode(true);
    setRoomName(room.name);
    updateRoomUrl(room.id);
    setScreen('name');
    return room;
  }

  async function enterRoom(name, colour) {
    if (!roomId || roomId === previewRoomId) throw new Error('This preview room is not available.');
    const { room, user: joinedUser } = await api.joinRoom(roomId, name, colour);
    setUser(joinedUser);
    setRoomName(room.name);
    updateRoomUrl(room.id);
    setScreen('editor');
  }

  function createFromError() {
    createRoom().catch((error) => {
      setActionError(error.message);
      setScreen('landing');
    });
  }

  const toggleTheme = () => setTheme((current) => (current === 'dark' ? 'light' : 'dark'));
  const reduceMotion = useReducedMotion();

  let content;
  if (screen === 'not-found') {
    content = <ErrorState type="not-found" theme={theme} onToggleTheme={toggleTheme} onHome={goHome} onCreate={createFromError} />;
  } else if (screen === 'offline') {
    content = <ErrorState type="offline" theme={theme} onToggleTheme={toggleTheme} onHome={goHome} onCreate={createFromError} onRetry={() => window.location.reload()} />;
  } else if (screen === 'name') {
    content = (
      <NamePrompt
        joinMode={joinMode}
        roomName={roomName}
        theme={theme}
        onToggleTheme={toggleTheme}
        onBack={goHome}
        onSubmit={enterRoom}
      />
    );
  } else if (screen === 'editor' && roomId) {
    content = (
      <EditorRoom
        roomId={roomId}
        roomName={roomName}
        userName={user.name}
        userColour={user.colour}
        theme={theme}
        onToggleTheme={toggleTheme}
        onExit={goHome}
        initialState={roomId === previewRoomId ? (queryParams().get('state') || 'editor') : 'editor'}
        previewMode={roomId === previewRoomId}
      />
    );
  } else {
    content = <LandingPage onCreate={createRoom} onJoin={joinRoom} theme={theme} onToggleTheme={toggleTheme} initialError={actionError} />;
  }

  return (
    <LayoutGroup>
      <AnimatePresence mode="wait" initial={false}>
        <motion.div
          key={`${screen}:${roomId || 'home'}`}
          className="screen-transition"
          initial={reduceMotion ? false : {
            opacity: 0,
            scale: screen === 'editor' ? 0.96 : 0.99,
            y: screen === 'editor' ? 12 : 0,
          }}
          animate={{ opacity: 1, scale: 1, y: 0 }}
          exit={reduceMotion ? { opacity: 0 } : { opacity: 0, scale: 0.99 }}
          transition={{ duration: 0.22, ease: [0.22, 1, 0.36, 1] }}
        >
          {content}
        </motion.div>
      </AnimatePresence>
    </LayoutGroup>
  );
}
