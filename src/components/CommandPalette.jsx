import { useEffect, useMemo, useRef, useState } from 'react';
import { AnimatePresence, motion, useReducedMotion } from 'framer-motion';
import { CornerDownLeft, Search, X } from 'lucide-react';

function matchesCommand(command, query) {
  if (!query) return true;
  const haystack = [command.label, command.description, ...(command.keywords || [])]
    .filter(Boolean)
    .join(' ')
    .toLowerCase();
  return query.toLowerCase().split(/\s+/).filter(Boolean).every((term) => haystack.includes(term));
}

/**
 * Accessible, keyboard-first command palette. Commands are plain data supplied
 * by EditorRoom; this component only handles search, focus and navigation.
 */
export default function CommandPalette({ open, commands, onClose }) {
  const [query, setQuery] = useState('');
  const [activeIndex, setActiveIndex] = useState(0);
  const inputRef = useRef(null);
  const restoreFocusRef = useRef(null);
  const reduceMotion = useReducedMotion();

  const filteredCommands = useMemo(
    () => commands.filter((command) => matchesCommand(command, query.trim())),
    [commands, query],
  );

  useEffect(() => {
    if (!open) return undefined;
    restoreFocusRef.current = document.activeElement;
    setQuery('');
    setActiveIndex(0);
    const focusTimer = window.setTimeout(() => inputRef.current?.focus(), 0);
    return () => {
      window.clearTimeout(focusTimer);
      if (restoreFocusRef.current instanceof HTMLElement) restoreFocusRef.current.focus();
    };
  }, [open]);

  useEffect(() => {
    setActiveIndex(0);
  }, [query]);

  useEffect(() => {
    if (!open) return undefined;
    function handleKeyDown(event) {
      if (event.key === 'Escape') {
        event.preventDefault();
        onClose();
        return;
      }
      if (event.key === 'ArrowDown') {
        event.preventDefault();
        setActiveIndex((current) => filteredCommands.length
          ? (current + 1) % filteredCommands.length
          : 0);
        return;
      }
      if (event.key === 'ArrowUp') {
        event.preventDefault();
        setActiveIndex((current) => filteredCommands.length
          ? (current - 1 + filteredCommands.length) % filteredCommands.length
          : 0);
        return;
      }
      if (event.key === 'Enter') {
        const command = filteredCommands[activeIndex];
        if (!command || command.disabled) return;
        event.preventDefault();
        onClose();
        command.action();
      }
    }
    document.addEventListener('keydown', handleKeyDown);
    return () => document.removeEventListener('keydown', handleKeyDown);
  }, [activeIndex, filteredCommands, onClose, open]);

  function chooseCommand(command) {
    if (command.disabled) return;
    onClose();
    command.action();
  }

  return (
    <AnimatePresence>
      {open && (
        <motion.div
          className="command-palette-backdrop"
          initial={reduceMotion ? false : { opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={reduceMotion ? { opacity: 0 } : { opacity: 0 }}
          transition={{ duration: 0.18 }}
          onClick={onClose}
        >
          <motion.section
            className="command-palette"
            role="dialog"
            aria-modal="true"
            aria-label="Command palette"
            initial={reduceMotion ? false : { opacity: 0, y: -12, scale: 0.98 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={reduceMotion ? { opacity: 0 } : { opacity: 0, y: -8, scale: 0.98 }}
            transition={{ duration: 0.2, ease: [0.22, 1, 0.36, 1] }}
            onClick={(event) => event.stopPropagation()}
          >
            <div className="command-palette-search">
              <Search size={17} aria-hidden="true" />
              <input
                ref={inputRef}
                value={query}
                onChange={(event) => setQuery(event.target.value)}
                placeholder="Search commands…"
                aria-label="Search commands"
                autoComplete="off"
              />
              <button type="button" className="icon-button small" onClick={onClose} aria-label="Close command palette">
                <X size={15} />
              </button>
            </div>
            <div className="command-palette-list" role="listbox" aria-label="Available commands">
              {filteredCommands.length === 0 ? (
                <div className="command-palette-empty">No matching commands</div>
              ) : filteredCommands.map((command, index) => {
                const Icon = command.icon;
                return (
                  <button
                    type="button"
                    role="option"
                    aria-selected={index === activeIndex}
                    className={`command-palette-item ${index === activeIndex ? 'active' : ''}`}
                    key={command.id}
                    onMouseEnter={() => setActiveIndex(index)}
                    onClick={() => chooseCommand(command)}
                    disabled={command.disabled}
                  >
                    <span className="command-palette-item-icon">{Icon && <Icon size={16} />}</span>
                    <span className="command-palette-item-copy">
                      <strong>{command.label}</strong>
                      {command.description && <small>{command.description}</small>}
                    </span>
                    {command.shortcut && <kbd>{command.shortcut}</kbd>}
                  </button>
                );
              })}
            </div>
            <div className="command-palette-footer">
              <span><kbd>↑</kbd><kbd>↓</kbd> navigate</span>
              <span><CornerDownLeft size={12} /> select</span>
              <span><kbd>esc</kbd> close</span>
            </div>
          </motion.section>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
