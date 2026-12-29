import { forwardRef, useEffect, useImperativeHandle, useRef, useState } from 'react';
import * as Y from 'yjs';
import { WebsocketProvider } from 'y-websocket';
import { yCollab, ySyncAnnotation } from 'y-codemirror.next';
import * as decoding from 'lib0/decoding';
import * as encoding from 'lib0/encoding';
import { EditorState } from '@codemirror/state';
import { EditorView } from '@codemirror/view';
import { basicSetup } from 'codemirror';
import { javascript } from '@codemirror/lang-javascript';
import { python } from '@codemirror/lang-python';
import { cpp } from '@codemirror/lang-cpp';
import { HighlightStyle, syntaxHighlighting } from '@codemirror/language';
import { tags } from '@lezer/highlight';
import { MESSAGE_CONTROL } from '../../shared/protocol.js';

const codeHighlightTheme = HighlightStyle.define([
  { tag: [tags.keyword, tags.modifier], color: 'var(--violet)' },
  { tag: [tags.string, tags.special(tags.string)], color: 'var(--cyan)' },
  { tag: tags.comment, color: 'var(--faint)', fontStyle: 'italic' },
  { tag: [tags.function(tags.variableName), tags.function(tags.propertyName)], color: '#60A5FA' },
  { tag: [tags.number, tags.bool, tags.null], color: '#FBBF24' },
  { tag: [tags.typeName, tags.className], color: '#FBBF24' },
]);

function languageExtension(language) {
  if (language === 'Python') return python();
  if (language === 'C' || language === 'C++') return cpp();
  return javascript();
}

function editorTheme(theme) {
  return EditorView.theme({
    '&': { backgroundColor: 'transparent', color: 'var(--text)', height: '100%' },
    '.cm-content': { fontFamily: "'JetBrains Mono', monospace", caretColor: 'var(--violet)' },
    '.cm-gutters': { backgroundColor: 'transparent', color: 'var(--faint)', border: 'none' },
    '.cm-activeLine': { backgroundColor: 'rgba(124, 92, 255, 0.055)' },
    '.cm-activeLineGutter': { backgroundColor: 'transparent', color: 'var(--muted)' },
    '.cm-cursor': { borderLeftColor: 'var(--violet)' },
    '.cm-selectionBackground, &.cm-focused .cm-selectionBackground': { backgroundColor: 'rgba(124, 92, 255, 0.22) !important' },
    '.cm-tooltip': { backgroundColor: 'var(--panel)', color: 'var(--text)', border: '1px solid var(--border)' },
  }, { dark: theme === 'dark' });
}

function syncServerUrl() {
  const configured = (import.meta.env.VITE_WS_URL || '').trim().replace(/\/+$/, '');
  if (configured) return configured;
  // Default to the current origin. Vite proxies /sync to the Node server in
  // development; single-host production serves /sync from the same origin.
  const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
  return `${protocol}//${window.location.host}/sync`;
}

function colourWithAlpha(colour) {
  return /^#[0-9a-f]{6}$/i.test(colour) ? `${colour}33` : 'rgba(124, 92, 255, 0.20)';
}

function setAwarenessUser(provider, name, colour) {
  provider.awareness.setLocalStateField('user', {
    name,
    color: colour,
    colorLight: colourWithAlpha(colour),
  });
}

function awarenessParticipants(provider) {
  return Array.from(provider.awareness.getStates().entries())
    .filter(([, state]) => state.user?.name)
    .map(([clientId, state]) => ({
      id: clientId,
      name: state.user.name,
      colour: state.user.color || '#7C5CFF',
      typing: state.typing === true,
      local: clientId === provider.doc.clientID,
    }));
}

const CollaborativeEditor = forwardRef(function CollaborativeEditor({
  roomId,
  language,
  theme,
  userName,
  userColour,
  onStatusChange,
  onParticipantsChange,
  onCodeChange,
  onControlMessage,
  previewMode = false,
  previewOffline = false,
}, ref) {
  const containerRef = useRef(null);
  const viewRef = useRef(null);
  const providerRef = useRef(null);
  const undoManagersRef = useRef(new Map());
  const userRef = useRef({ name: userName, colour: userColour });
  const languageRef = useRef(language);
  const callbacksRef = useRef({ onStatusChange, onParticipantsChange, onCodeChange, onControlMessage });
  const typingTimerRef = useRef(null);
  const previewModeRef = useRef(previewMode);
  const previewOfflineRef = useRef(previewOffline);
  const [collab, setCollab] = useState(null);

  previewModeRef.current = previewMode;
  previewOfflineRef.current = previewOffline;
  callbacksRef.current = { onStatusChange, onParticipantsChange, onCodeChange, onControlMessage };
  userRef.current = { name: userName, colour: userColour };
  languageRef.current = language;

  function markTyping() {
    const provider = providerRef.current;
    if (!provider) return;
    provider.awareness.setLocalStateField('typing', true);
    window.clearTimeout(typingTimerRef.current);
    typingTimerRef.current = window.setTimeout(() => {
      if (providerRef.current === provider) provider.awareness.setLocalStateField('typing', false);
    }, 1200);
  }

  useImperativeHandle(ref, () => ({
    reconnect() {
      if (!previewModeRef.current) providerRef.current?.connect();
    },
    getCode(languageName) {
      if (languageName) {
        const provider = providerRef.current;
        // Before the first sync, an empty Y.Doc is not authoritative. Let the
        // parent use its starter/local snapshot instead of running an empty file.
        if (provider && !provider.synced && !previewModeRef.current) return null;
        return provider?.doc.getText(`codemirror:${languageName}`).toString() ?? null;
      }
      return viewRef.current?.state.doc.toString() || '';
    },
    getClientId() {
      return providerRef.current?.doc.clientID || null;
    },
    sendChat(text, author = {}) {
      const provider = providerRef.current;
      if (previewModeRef.current || !provider?.ws || provider.ws.readyState !== 1) return false;
      try {
        const encoder = encoding.createEncoder();
        encoding.writeVarUint(encoder, MESSAGE_CONTROL);
        encoding.writeVarString(encoder, JSON.stringify({
          type: 'chat',
          text,
          name: author.name,
          colour: author.colour,
        }));
        provider.ws.send(encoding.toUint8Array(encoder));
        return true;
      } catch {
        return false;
      }
    },
    focus() {
      viewRef.current?.focus();
    },
  }), []);

  // The provider owns the Y.Doc for the lifetime of a room. Language changes
  // only recreate the CodeMirror view, not the network connection.
  useEffect(() => {
    const ydoc = new Y.Doc();
    const provider = new WebsocketProvider(syncServerUrl(), roomId, ydoc, {
      connect: false,
      disableBc: true,
    });
    const undoManagers = undoManagersRef.current;
    let disposed = false;

    providerRef.current = provider;
    setAwarenessUser(provider, userRef.current.name, userRef.current.colour);

    const handleStatus = ({ status }) => {
      if (disposed) return;
      if (status === 'connected' && !provider.synced) {
        callbacksRef.current.onStatusChange('syncing');
      } else {
        callbacksRef.current.onStatusChange(status);
      }
    };
    const handleSync = (synced) => {
      if (disposed) return;
      callbacksRef.current.onStatusChange(synced ? 'connected' : 'syncing');
      callbacksRef.current.onParticipantsChange(awarenessParticipants(provider));
      if (viewRef.current) {
        callbacksRef.current.onCodeChange(languageRef.current, viewRef.current.state.doc.toString());
      }
    };
    const handleAwareness = () => {
      if (!disposed) callbacksRef.current.onParticipantsChange(awarenessParticipants(provider));
    };
    const handleControl = (_encoder, decoder) => {
      if (disposed) return;
      try {
        const payload = JSON.parse(decoding.readVarString(decoder));
        if (payload && typeof payload.type === 'string') callbacksRef.current.onControlMessage?.(payload);
      } catch {
        // Ignore malformed control payloads without interrupting Yjs sync.
      }
    };
    provider.messageHandlers[4] = handleControl;

    provider.on('status', handleStatus);
    provider.on('sync', handleSync);
    provider.awareness.on('change', handleAwareness);
    callbacksRef.current.onStatusChange(
      previewModeRef.current
        ? (previewOfflineRef.current ? 'disconnected' : 'connected')
        : 'connecting',
    );
    callbacksRef.current.onParticipantsChange(awarenessParticipants(provider));
    if (!previewModeRef.current) provider.connect();
    setCollab({ ydoc, provider });

    return () => {
      disposed = true;
      window.clearTimeout(typingTimerRef.current);
      delete provider.messageHandlers[4];
      provider.off('status', handleStatus);
      provider.off('sync', handleSync);
      provider.awareness.off('change', handleAwareness);
      if (viewRef.current) {
        viewRef.current.destroy();
        viewRef.current = null;
      }
      provider.destroy();
      ydoc.destroy();
      undoManagers.forEach((manager) => manager.destroy());
      undoManagers.clear();
      providerRef.current = null;
      setCollab(null);
    };
    // userName/userColour are intentionally read from userRef so editing a
    // display name does not tear down the document connection.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [roomId]);

  useEffect(() => {
    const provider = providerRef.current;
    if (provider) setAwarenessUser(provider, userName, userColour);
  }, [userName, userColour]);

  // Recreate only the editor surface when language or theme changes. The Y.Doc
  // and WebSocket provider remain alive, and each language has its own Y.Text.
  useEffect(() => {
    if (!collab || !containerRef.current) return undefined;
    const { ydoc, provider } = collab;
    const ytext = ydoc.getText(`codemirror:${language}`);
    let undoManager = undoManagersRef.current.get(language);
    if (!undoManager) {
      undoManager = new Y.UndoManager(ytext);
      undoManagersRef.current.set(language, undoManager);
    }

    const view = new EditorView({
      parent: containerRef.current,
      state: EditorState.create({
        doc: ytext.toString(),
        extensions: [
          basicSetup,
          languageExtension(language),
          editorTheme(theme),
          syntaxHighlighting(codeHighlightTheme),
          yCollab(ytext, provider.awareness, { undoManager }),
          EditorView.updateListener.of((update) => {
            if (update.docChanged) {
              const remoteTransaction = update.transactions.some(
                (transaction) => transaction.annotation(ySyncAnnotation),
              );
              if (!remoteTransaction) markTyping();
              callbacksRef.current.onCodeChange(language, update.state.doc.toString());
            }
          }),
        ],
      }),
    });

    viewRef.current = view;
    callbacksRef.current.onCodeChange(language, view.state.doc.toString());
    callbacksRef.current.onParticipantsChange(awarenessParticipants(provider));

    return () => {
      view.destroy();
      if (viewRef.current === view) viewRef.current = null;
    };
  }, [collab, language, theme]);

  return <div className="collaborative-editor" ref={containerRef} aria-label="Collaborative code editor" />;
});

export default CollaborativeEditor;
