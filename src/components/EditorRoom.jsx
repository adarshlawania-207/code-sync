import { useEffect, useRef, useState } from 'react';
import { AnimatePresence, motion, useReducedMotion } from 'framer-motion';
import {
  Check,
  CheckCircle2,
  ChevronDown,
  Cloud,
  Command as CommandIcon,
  Download,
  FileCode2,
  Loader2,
  MessageSquare,
  Moon,
  PanelRightClose,
  Play,
  Send,
  Share2,
  Sun,
  Terminal,
  Wifi,
  WifiOff,
  X,
  XCircle,
} from 'lucide-react';
import { Logo, ThemeToggle } from './Brand.jsx';
import CollaborativeEditor from './CollaborativeEditor.jsx';
import CommandPalette from './CommandPalette.jsx';
import { fileNames, starterCode } from '../../shared/documents.js';
import { CHAT_HISTORY_LIMIT, CHAT_MAX_CHARACTERS } from '../../shared/protocol.js';
import * as api from '../api.js';

function Avatar({ name, colour, className = '' }) {
  const reduceMotion = useReducedMotion();
  return (
    <motion.span
      layout
      className={`avatar ${className}`}
      style={{ '--avatar-colour': colour }}
      title={name}
      aria-label={name}
      initial={reduceMotion ? false : { opacity: 0, scale: 0.65 }}
      animate={{ opacity: 1, scale: 1 }}
      exit={reduceMotion ? { opacity: 0 } : { opacity: 0, scale: 0.65 }}
      transition={reduceMotion ? { duration: 0 } : { type: 'spring', stiffness: 420, damping: 28 }}
    >
      {name.trim().charAt(0).toUpperCase() || '?'}
    </motion.span>
  );
}

function OutputLine({ line }) {
  const reduceMotion = useReducedMotion();
  return (
    <motion.div
      className={`output-line output-${line.type || 'text'}`}
      initial={reduceMotion ? false : { opacity: 0, y: 5 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.18 }}
    >
      {line.type === 'success' && <CheckCircle2 size={14} />}
      {line.type === 'error' && <XCircle size={14} />}
      <span>{line.text}</span>
    </motion.div>
  );
}

function linesFromText(text, type = 'text') {
  if (!text) return [];
  const lines = text.replace(/\r\n/g, '\n').split('\n');
  if (lines.at(-1) === '') lines.pop();
  return lines.map((line) => ({ type, text: line }));
}

function formatSeconds(value) {
  if (value == null || value === '') return 'unknown';
  const number = Number(value);
  return Number.isFinite(number) ? `${number.toFixed(3)} s` : 'unknown';
}

function normalizeChatMessage(value) {
  if (!value || typeof value.id !== 'string' || typeof value.text !== 'string' || typeof value.name !== 'string') return null;
  const at = typeof value.at === 'string' && !Number.isNaN(Date.parse(value.at))
    ? value.at
    : new Date().toISOString();
  return {
    id: value.id,
    name: value.name.replace(/[\u0000-\u001f\u007f]/g, '').trim().slice(0, 40) || 'Guest',
    colour: typeof value.colour === 'string' && /^#[0-9a-f]{6}$/i.test(value.colour) ? value.colour : '#7C5CFF',
    text: value.text.slice(0, CHAT_MAX_CHARACTERS),
    at,
  };
}

function mergeChatMessages(current, incoming) {
  const byId = new Map();
  [...incoming, ...current].forEach((item) => byId.set(item.id, item));
  return Array.from(byId.values())
    .sort((a, b) => Date.parse(a.at) - Date.parse(b.at))
    .slice(-CHAT_HISTORY_LIMIT * 2);
}

function formatChatTime(value) {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '';
  return date.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
}

export default function EditorRoom({
  roomId,
  roomName,
  userName,
  userColour,
  theme,
  onToggleTheme,
  onExit,
  initialState = 'editor',
  previewMode = false,
}) {
  const reduceMotion = useReducedMotion();
  const [language, setLanguage] = useState('JavaScript');
  const [codeByLanguage, setCodeByLanguage] = useState(starterCode);
  const [chatOpen, setChatOpen] = useState(() => typeof window === 'undefined' || window.innerWidth > 700);
  const [chatMessages, setChatMessages] = useState([]);
  const [notices, setNotices] = useState([]);
  const [message, setMessage] = useState('');
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [saveStatus, setSaveStatus] = useState('saving');
  const [executionMode, setExecutionMode] = useState('sandbox');
  const [outputOpen, setOutputOpen] = useState(true);
  const [outputHeight, setOutputHeight] = useState(178);
  const [runStatus, setRunStatus] = useState(initialState === 'execution-error' ? 'error' : 'idle');
  const [syncStatus, setSyncStatus] = useState('connecting');
  const [participants, setParticipants] = useState(() => [{ id: 'local', name: userName, colour: userColour, local: true, typing: false }]);
  const [previewOffline, setPreviewOffline] = useState(initialState === 'offline');
  const [toast, setToast] = useState('');
  const runIdRef = useRef(0);
  const runInFlightRef = useRef(false);
  const toastTimer = useRef(null);
  const pendingChatRef = useRef('');
  const chatInputRef = useRef(null);
  const chatScrollRef = useRef(null);
  const collaborativeRef = useRef(null);
  const connectionLost = previewOffline || syncStatus === 'disconnected';
  const code = codeByLanguage[language];
  const fileName = fileNames[language];
  const typingParticipants = participants.filter((participant) => participant.typing && !participant.local);
  const typingLabel = typingParticipants.length === 1
    ? `${typingParticipants[0].name} is typing`
    : typingParticipants.length > 1
      ? `${typingParticipants[0].name} and ${typingParticipants.length - 1} other${typingParticipants.length === 2 ? '' : 's'} are typing`
      : '';

  const initialOutput = initialState === 'execution-error'
    ? [
        { type: 'error', text: 'Execution failed: the sandbox could not start.' },
        { type: 'meta', text: 'Try Run again, or check the execution service.' },
      ]
    : [];
  const [outputLines, setOutputLines] = useState(initialOutput);

  useEffect(() => () => {
    runIdRef.current += 1;
    runInFlightRef.current = false;
    window.clearTimeout(toastTimer.current);
  }, []);

  useEffect(() => {
    function handleKeyboardShortcut(event) {
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'k') {
        event.preventDefault();
        setPaletteOpen((current) => !current);
      }
    }
    window.addEventListener('keydown', handleKeyboardShortcut);
    return () => window.removeEventListener('keydown', handleKeyboardShortcut);
  }, []);

  useEffect(() => {
    if (!chatOpen || !chatScrollRef.current) return;
    chatScrollRef.current.scrollTop = chatScrollRef.current.scrollHeight;
  }, [chatMessages, notices, typingLabel, chatOpen]);

  function handleSyncStatus(status) {
    setSyncStatus(status);
  }

  function handleCodeChange(languageName, value) {
    const changed = codeByLanguage[languageName] !== value;
    setCodeByLanguage((current) => {
      if (current[languageName] === value) return current;
      return { ...current, [languageName]: value };
    });
    if (changed && !previewMode) setSaveStatus('saving');
  }

  function handleControlMessage(payload) {
    if (!payload || typeof payload !== 'object') return;
    if (payload.type === 'save') {
      setSaveStatus(payload.status === 'saved' ? 'saved' : payload.status === 'error' ? 'error' : 'saving');
      return;
    }
    if (payload.type === 'chat-history') {
      if (!Array.isArray(payload.messages)) return;
      const incoming = payload.messages.map(normalizeChatMessage).filter(Boolean);
      setChatMessages((current) => mergeChatMessages(current, incoming));
      return;
    }
    if (payload.type === 'chat') {
      const item = normalizeChatMessage(payload);
      if (!item) return;
      setChatMessages((current) => mergeChatMessages(current, [item]));
      if (pendingChatRef.current === item.text) pendingChatRef.current = '';
      return;
    }
    if (payload.type === 'chat-error') {
      if (pendingChatRef.current) {
        setMessage(pendingChatRef.current);
        pendingChatRef.current = '';
      }
      notify(payload.message || 'The chat message could not be sent.');
      return;
    }
    if (payload.type !== 'presence' || !payload.name) return;
    if (payload.event !== 'joined' && payload.event !== 'left') return;
    const text = `${payload.name} ${payload.event === 'joined' ? 'joined' : 'left'} the room`;
    setNotices((current) => [
      ...current.slice(-49),
      { id: `presence-${payload.clientId}-${payload.event}-${payload.at || Date.now()}`, type: 'notice', text },
    ]);
  }

  function reconnect() {
    setPreviewOffline(false);
    if (previewMode) {
      setSyncStatus('connected');
      notify('Preview reconnected');
      return;
    }
    setSyncStatus('connecting');
    collaborativeRef.current?.reconnect();
  }

  function notify(text) {
    setToast(text);
    window.clearTimeout(toastTimer.current);
    toastTimer.current = window.setTimeout(() => setToast(''), 2400);
  }

  async function runCode() {
    if (runInFlightRef.current) return;
    if (previewMode) {
      setOutputOpen(true);
      setOutputLines([{ type: 'meta', text: 'Preview only. Create a real room to run code in the hosted sandbox.' }]);
      return;
    }

    const requestedLanguage = language;
    const currentCode = collaborativeRef.current?.getCode(requestedLanguage)
      ?? codeByLanguage[requestedLanguage]
      ?? '';
    const runId = ++runIdRef.current;
    runInFlightRef.current = true;
    setRunStatus('running');
    setExecutionMode('sandbox');
    setOutputLines([{ type: 'meta', text: `Running ${requestedLanguage} in a hosted sandbox…` }]);
    setOutputOpen(true);

    try {
      const { result } = await api.executeCode(requestedLanguage, currentCode);
      if (runId !== runIdRef.current) return;
      setExecutionMode(result.mode === 'guest' ? 'guest' : 'sandbox');
      const lines = [
        ...linesFromText(result.output),
        ...linesFromText(result.error, 'error'),
      ];
      if (lines.length === 0) {
        lines.push({
          type: result.status === 'success' ? 'success' : 'error',
          text: result.status === 'success' ? 'Program completed with no output.' : 'Program exited with an error.',
        });
      }
      const duration = result.totalSeconds != null
        ? `Total ${formatSeconds(result.totalSeconds)}`
        : `Run ${formatSeconds(result.timeSeconds)}`;
      lines.push({
        type: 'meta',
        text: `Exit code ${result.exitCode} · ${duration} · ${result.mode === 'guest' ? 'Guest sandbox' : 'Sandboxed execution'}`,
      });
      if (result.truncated) lines.push({ type: 'meta', text: 'Output was truncated by the execution service.' });
      setOutputLines(lines);
      setRunStatus(result.status === 'success' ? 'success' : 'error');
    } catch (error) {
      if (runId !== runIdRef.current) return;
      setRunStatus('error');
      setOutputLines([
        { type: 'error', text: error.message || 'Execution failed.' },
        { type: 'meta', text: 'The app server did not execute the code; the hosted sandbox did not return a result.' },
      ]);
    } finally {
      if (runId === runIdRef.current) runInFlightRef.current = false;
    }
  }

  function changeLanguage(nextLanguage) {
    // Invalidate an in-flight result so it cannot appear in another language's
    // output panel. The editor remains editable while a run is in progress.
    runIdRef.current += 1;
    runInFlightRef.current = false;
    setRunStatus('idle');
    setOutputLines([]);
    setLanguage(nextLanguage);
    notify(`${nextLanguage} workspace loaded`);
  }

  function sendMessage(event) {
    event.preventDefault();
    const text = message.trim();
    if (!text) return;

    if (previewMode) {
      // Static previews remain socket-free; only this local demo echo is allowed.
      const item = normalizeChatMessage({
        id: globalThis.crypto?.randomUUID?.() || `preview-${Date.now()}`,
        name: userName,
        colour: userColour,
        text,
        at: new Date().toISOString(),
      });
      if (item) setChatMessages((current) => mergeChatMessages(current, [item]));
      setMessage('');
      return;
    }

    const sent = collaborativeRef.current?.sendChat(text, { name: userName, colour: userColour });
    if (!sent) {
      notify('Reconnect to the room before sending chat.');
      return;
    }
    pendingChatRef.current = text;
    setMessage('');
  }

  async function shareRoom() {
    const shareUrl = window.location.href;
    try {
      await navigator.clipboard.writeText(shareUrl);
      notify('Room link copied to clipboard');
    } catch {
      notify('Room link ready to share');
    }
  }

  function downloadCode() {
    const currentCode = collaborativeRef.current?.getCode() ?? code;
    const url = URL.createObjectURL(new Blob([currentCode], { type: 'text/plain;charset=utf-8' }));
    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.download = fileName;
    anchor.click();
    URL.revokeObjectURL(url);
    notify(`${fileName} downloaded`);
  }

  function startResize(event) {
    event.preventDefault();
    const startY = event.clientY;
    const startHeight = outputHeight;
    function onMove(moveEvent) {
      setOutputHeight(Math.min(360, Math.max(112, startHeight + startY - moveEvent.clientY)));
    }
    function onUp() {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
    }
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
  }

  const runLabel = runStatus === 'running' ? 'Running' : runStatus === 'success' ? 'Ran' : runStatus === 'error' ? 'Retry' : 'Run';
  const statusLabel = syncStatus === 'connected'
    ? 'Connected'
    : syncStatus === 'syncing'
      ? 'Syncing…'
      : syncStatus === 'disconnected'
        ? 'Offline'
        : 'Connecting…';

  const commands = [
    {
      id: 'run',
      label: runStatus === 'running' ? 'Running code…' : 'Run code',
      description: `Execute the current ${language} workspace in the hosted sandbox`,
      icon: runStatus === 'running' ? Loader2 : Play,
      action: runCode,
      disabled: runStatus === 'running',
    },
    ...Object.keys(starterCode).map((option) => ({
      id: `language-${option}`,
      label: `Switch to ${option}`,
      description: `Open the independent ${option} workspace`,
      icon: FileCode2,
      keywords: ['language', option, fileNames[option]],
      action: () => changeLanguage(option),
    })),
    {
      id: 'chat',
      label: chatOpen ? 'Hide room chat' : 'Show room chat',
      description: 'Toggle the collaborative conversation panel',
      icon: MessageSquare,
      action: () => {
        setChatOpen((current) => !current);
        if (!chatOpen) window.setTimeout(() => chatInputRef.current?.focus(), 220);
      },
    },
    {
      id: 'theme',
      label: `Switch to ${theme === 'dark' ? 'light' : 'dark'} theme`,
      description: 'Change the editor colour theme',
      icon: theme === 'dark' ? Sun : Moon,
      action: onToggleTheme,
    },
    {
      id: 'share',
      label: 'Copy room link',
      description: 'Share this room with another guest',
      icon: Share2,
      action: shareRoom,
    },
    {
      id: 'download',
      label: 'Download current code',
      description: `Save ${fileName} to your device`,
      icon: Download,
      action: downloadCode,
    },
    {
      id: 'output',
      label: outputOpen ? 'Hide output panel' : 'Show output panel',
      description: 'Toggle execution results below the editor',
      icon: Terminal,
      action: () => setOutputOpen((current) => !current),
    },
    {
      id: 'clear-output',
      label: 'Clear output',
      description: 'Remove the current execution results',
      icon: XCircle,
      action: () => {
        setOutputLines([]);
        setRunStatus('idle');
      },
    },
    {
      id: 'reconnect',
      label: 'Reconnect to room',
      description: 'Reopen the live synchronization connection',
      icon: Wifi,
      action: reconnect,
    },
    {
      id: 'focus-editor',
      label: 'Focus code editor',
      description: 'Return keyboard focus to the current language',
      icon: FileCode2,
      action: () => collaborativeRef.current?.focus(),
    },
  ];

  return (
    <motion.div
      className="editor-app"
      initial={reduceMotion ? false : { opacity: 0, scale: 0.985, y: 10 }}
      animate={{ opacity: 1, scale: 1, y: 0 }}
      transition={{ duration: 0.24, ease: [0.22, 1, 0.36, 1] }}
    >
      <header className="editor-topbar">
        <div className="editor-topbar-left">
          <Logo onClick={onExit} className="editor-logo" />
          <span className="topbar-divider" />
          <div className="room-identity">
            <span className="room-name">{roomName}</span>
            <span className={`save-state ${saveStatus}`}>
              <Cloud size={12} /> {previewMode ? 'Preview session' : saveStatus === 'saved' ? 'Saved' : saveStatus === 'error' ? 'Save failed' : 'Saving…'}
            </span>
          </div>
        </div>
        <div className="editor-top-actions">
          <label className="language-select">
            <FileCode2 size={15} />
            <select value={language} onChange={(event) => changeLanguage(event.target.value)} aria-label="Programming language">
              {Object.keys(starterCode).map((option) => <option key={option} value={option}>{option}</option>)}
            </select>
            <ChevronDown size={13} />
          </label>
          <div className="avatar-stack" aria-label="Room participants">
            <AnimatePresence initial={false}>
              {participants.length > 0
                ? participants.slice(0, 4).map((participant) => (
                    <Avatar key={participant.id} name={participant.name} colour={participant.colour} />
                  ))
                : <Avatar key="local-user" name={userName} colour={userColour} />}
            </AnimatePresence>
            {participants.length > 4 && <span className="avatar avatar-more">+{participants.length - 4}</span>}
          </div>
          <button
            type="button"
            className={`icon-button chat-toggle ${chatOpen ? 'active' : ''}`}
            onClick={() => setChatOpen((current) => !current)}
            aria-label={chatOpen ? 'Hide room chat' : 'Show room chat'}
            title="Room chat"
          >
            <MessageSquare size={17} />
          </button>
          <button type="button" className="button button-secondary share-button" onClick={shareRoom}><Share2 size={15} /><span>Share</span></button>
          <motion.button
            type="button"
            className={`button button-run run-button run-${runStatus}`}
            onClick={runCode}
            aria-label={runLabel}
            title="Run in hosted sandbox"
            animate={runStatus === 'error' ? { x: [0, -5, 5, -3, 3, 0] } : {}}
            transition={{ duration: 0.35 }}
          >
            {runStatus === 'running' ? <Loader2 size={15} className="spin" /> : runStatus === 'success' ? <Check size={15} /> : runStatus === 'error' ? <XCircle size={15} /> : <Play size={15} fill="currentColor" />}
            <span>{runLabel}</span>
          </motion.button>
          <ThemeToggle theme={theme} onToggle={onToggleTheme} />
        </div>
      </header>

      <AnimatePresence>
        {connectionLost && (
          <motion.div className="connection-banner" initial={{ opacity: 0, height: 0 }} animate={{ opacity: 1, height: 'auto' }} exit={{ opacity: 0, height: 0 }}>
            <WifiOff size={15} /><span>Connection lost. Reconnect to sync your changes.</span>
            <button type="button" onClick={() => { reconnect(); notify('Reconnecting to the room'); }}>Reconnect</button>
          </motion.div>
        )}
      </AnimatePresence>

      <div className="editor-body">
        <div className="editor-column">
          <section className="editor-main" aria-label="Code editor">
            <div className="editor-tabbar">
              <div className="file-tab"><FileCode2 size={14} /><span>{fileName}</span><span className="file-dot" /></div>
              <div className="editor-tab-actions">
                <span className="editor-live-label"><span className="status-dot" /> {syncStatus === 'connected' ? 'Live sync' : 'Live session'}</span>
                <button type="button" className="icon-button small command-palette-button" onClick={() => setPaletteOpen(true)} title="Command palette (Ctrl+K)" aria-label="Open command palette"><CommandIcon size={15} /></button>
                <button type="button" className="icon-button small" onClick={downloadCode} title="Download code" aria-label="Download code"><Download size={15} /></button>
              </div>
            </div>
            <div className="code-editor-wrap">
              <CollaborativeEditor
                ref={collaborativeRef}
                roomId={roomId}
                language={language}
                theme={theme}
                userName={userName}
                userColour={userColour}
                onStatusChange={handleSyncStatus}
                onParticipantsChange={setParticipants}
                onCodeChange={handleCodeChange}
                onControlMessage={handleControlMessage}
                previewMode={previewMode}
                previewOffline={previewOffline}
              />
            </div>
            <div className="editor-statusbar">
              <span className={`connection-status ${syncStatus}`}><span className="status-dot" /> {statusLabel}</span>
              <span>{language} · UTF-8</span>
              <button type="button" className="command-hint" onClick={() => setPaletteOpen(true)} aria-label="Open command palette"><CommandIcon size={12} /> Ctrl K <span>for commands</span></button>
            </div>
          </section>

          <section className="output-panel" style={{ height: outputOpen ? outputHeight : 43 }} aria-label="Code output">
            <div className="output-header">
              <button type="button" className="output-title" onClick={() => setOutputOpen((current) => !current)} aria-expanded={outputOpen}>
                <Terminal size={14} /><span>Output</span><ChevronDown size={13} className={outputOpen ? 'chevron-open' : ''} />
              </button>
              <div className="output-header-actions">
                <span className="output-badge">{previewMode ? 'PREVIEW' : executionMode === 'guest' ? 'GUEST' : 'SANDBOX'}</span>
                {runStatus === 'running' && <span className="output-running"><Loader2 size={12} className="spin" /> Running</span>}
                {runStatus === 'success' && <span className="output-success"><Check size={12} /> Completed</span>}
                {runStatus === 'error' && <span className="output-error"><XCircle size={12} /> Failed</span>}
                <button type="button" className="icon-button small" onClick={() => { setOutputLines([]); setRunStatus('idle'); }} aria-label="Clear output" title="Clear output"><X size={14} /></button>
              </div>
            </div>
            {outputOpen && (
              <>
                <div
                  className="output-resizer"
                  onPointerDown={startResize}
                  role="separator"
                  aria-label="Resize output panel"
                  aria-orientation="horizontal"
                  title="Drag to resize"
                />
                <div className="output-content">
                  {outputLines.length > 0 ? outputLines.map((line, index) => <OutputLine line={line} key={`${line.text}-${index}`} />) : (
                    <div className="output-empty"><Terminal size={17} /><span>Run your code to see output here.</span><small>Hosted sandbox results, errors, and timing will appear in this panel.</small></div>
                  )}
                </div>
              </>
            )}
          </section>
        </div>

        <AnimatePresence>
          {chatOpen && (
            <motion.aside
              className="chat-panel"
              initial={{ opacity: 0, x: 24 }}
              animate={{ opacity: 1, x: 0 }}
              exit={{ opacity: 0, x: 24 }}
              transition={{ duration: 0.2 }}
              aria-label="Room chat"
            >
              <div className="chat-header">
                <div><MessageSquare size={15} /><span>Room chat</span><span className="chat-count">{participants.length}</span></div>
                <button type="button" className="icon-button small" onClick={() => setChatOpen(false)} aria-label="Close chat"><PanelRightClose size={16} /></button>
              </div>
              <div className="chat-messages" ref={chatScrollRef} role="log" aria-live="polite">
                <div className="chat-day"><span>Room conversation</span></div>
                <AnimatePresence initial={false}>
                  {notices.map((item) => (
                    <motion.div className="chat-notice" key={item.id} initial={{ opacity: 0 }} animate={{ opacity: 1 }}>{item.text}</motion.div>
                  ))}
                </AnimatePresence>
                {chatMessages.length === 0 && notices.length === 0 ? (
                  <div className="chat-empty"><MessageSquare size={17} /><span>Start the conversation. Messages are plain text and visible to everyone in this room.</span></div>
                ) : (
                  <AnimatePresence initial={false}>
                    {chatMessages.map((item) => (
                      <motion.div className="chat-message" key={item.id} initial={{ opacity: 0, y: 5 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.18 }}>
                        <Avatar name={item.name} colour={item.colour} />
                        <div className="chat-message-body">
                          <div className="chat-message-meta">
                            <strong style={{ color: item.colour }}>{item.name}</strong>
                            <span>{formatChatTime(item.at)}</span>
                          </div>
                          <p>{item.text}</p>
                        </div>
                      </motion.div>
                    ))}
                  </AnimatePresence>
                )}
                {typingParticipants.length > 0 && (
                  <div className="typing-indicator"><span className="typing-dots"><i /><i /><i /></span> {typingLabel}</div>
                )}
              </div>
              <form className="chat-composer" onSubmit={sendMessage}>
                <input
                  ref={chatInputRef}
                  value={message}
                  onChange={(event) => setMessage(event.target.value)}
                  placeholder="Message the room…"
                  aria-label="Chat message"
                  maxLength={CHAT_MAX_CHARACTERS}
                  autoComplete="off"
                />
                <button type="submit" className="send-button" disabled={!message.trim()} aria-label="Send message"><Send size={15} /></button>
              </form>
              <div className="chat-footnote">{previewMode ? 'Preview chat is local · no messages leave this page' : 'Messages are saved with the room'}</div>
            </motion.aside>
          )}
        </AnimatePresence>
      </div>

      <AnimatePresence>
        {toast && <motion.div className="toast" role="status" initial={{ opacity: 0, y: 12, scale: 0.97 }} animate={{ opacity: 1, y: 0, scale: 1 }} exit={{ opacity: 0, y: 8 }}><CheckCircle2 size={15} />{toast}</motion.div>}
      </AnimatePresence>

      <CommandPalette open={paletteOpen} commands={commands} onClose={() => setPaletteOpen(false)} />
    </motion.div>
  );
}
