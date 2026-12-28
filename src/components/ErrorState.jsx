import { motion } from 'framer-motion';
import { ArrowLeft, FileQuestion, RefreshCw } from 'lucide-react';
import { Logo, ThemeToggle } from './Brand.jsx';

export default function ErrorState({ type = 'not-found', theme, onToggleTheme, onHome, onCreate, onRetry }) {
  const isOffline = type === 'offline';
  return (
    <div className="error-page">
      <div className="ambient ambient-one" aria-hidden="true" />
      <header className="simple-header">
        <Logo onClick={onHome} />
        <ThemeToggle theme={theme} onToggle={onToggleTheme} />
      </header>
      <main className="error-main">
        <motion.div className="error-card" initial={{ opacity: 0, y: 18 }} animate={{ opacity: 1, y: 0 }}>
          <div className={`error-illustration ${isOffline ? 'error-offline' : ''}`}>
            {isOffline ? <RefreshCw size={32} /> : <FileQuestion size={32} />}
            <span className="error-orbit" />
          </div>
          <span className="section-kicker">{isOffline ? 'CONNECTION INTERRUPTED' : 'ROOM NOT FOUND'}</span>
          <h1>{isOffline ? 'We lost the thread.' : 'This room isn’t here.'}</h1>
          <p>
            {isOffline
              ? 'Your changes are safe for now. Check your connection and try reconnecting.'
              : 'The link may be incorrect, or the room may have expired. Head home and create a fresh space.'}
          </p>
          <div className="error-actions">
            {isOffline ? (
              <button type="button" className="button button-primary" onClick={onRetry}><RefreshCw size={16} /> Try again</button>
            ) : (
              <button type="button" className="button button-primary" onClick={onHome}><ArrowLeft size={16} /> Back to home</button>
            )}
            <button type="button" className="button button-secondary" onClick={onCreate}>Create a new room</button>
          </div>
        </motion.div>
      </main>
    </div>
  );
}

