import { useState } from 'react';
import { motion } from 'framer-motion';
import { ArrowLeft, ArrowRight, Check, Link2, ShieldCheck, Users } from 'lucide-react';
import { Logo, ThemeToggle } from './Brand.jsx';

const colours = [
  { name: 'Violet', value: '#7C5CFF' },
  { name: 'Cyan', value: '#22D3EE' },
  { name: 'Pink', value: '#F472B6' },
  { name: 'Amber', value: '#FBBF24' },
  { name: 'Green', value: '#34D399' },
];

export default function NamePrompt({ joinMode, roomName, theme, onToggleTheme, onBack, onSubmit }) {
  const [name, setName] = useState('');
  const [colour, setColour] = useState(colours[0].value);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  async function submit(event) {
    event.preventDefault();
    if (!name.trim()) {
      setError('Add your name so your team knows who is editing.');
      return;
    }
    setBusy(true);
    setError('');
    try {
      await onSubmit(name.trim(), colour);
    } catch (submitError) {
      setError(submitError.message || 'Could not join this room. Please try again.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="name-page">
      <div className="ambient ambient-one" aria-hidden="true" />
      <div className="ambient ambient-two" aria-hidden="true" />
      <header className="simple-header">
        <Logo onClick={onBack} />
        <ThemeToggle theme={theme} onToggle={onToggleTheme} />
      </header>
      <main className="name-main">
        <motion.section
          className="name-card"
          initial={{ opacity: 0, y: 20, scale: 0.98 }}
          animate={{ opacity: 1, y: 0, scale: 1 }}
          transition={{ duration: 0.35, ease: [0.22, 1, 0.36, 1] }}
        >
          <div className="name-card-icon"><Users size={23} /></div>
          <span className="section-kicker">{joinMode ? 'YOU HAVE BEEN INVITED' : 'A FRESH START'}</span>
          <h1>{joinMode ? 'Join the conversation.' : 'Make it yours.'}</h1>
          <p className="name-description">
            {joinMode ? `You’re joining ${roomName}. Add your name and pick a colour for your cursor.` : 'Give your team a way to recognise you. No account, no password.'}
          </p>
          <form onSubmit={submit}>
            <label className="field-label" htmlFor="display-name">Your name</label>
            <input
              id="display-name"
              className={`text-input ${error ? 'input-error' : ''}`}
              value={name}
              onChange={(event) => { setName(event.target.value); setError(''); }}
              placeholder="e.g. Adarsh"
              autoComplete="name"
              autoFocus
              disabled={busy}
              maxLength={40}
            />
            {error && <p className="form-error" role="alert">{error}</p>}
            <span className="field-label colour-label">Cursor colour</span>
            <div className="colour-picker" role="group" aria-label="Cursor colour">
              {colours.map((option) => (
                <button
                  type="button"
                  key={option.value}
                  className={`colour-option ${colour === option.value ? 'selected' : ''}`}
                  style={{ '--colour-option': option.value }}
                  onClick={() => setColour(option.value)}
                  aria-label={option.name}
                  aria-pressed={colour === option.value}
                  title={option.name}
                >
                  {colour === option.value && <Check size={15} strokeWidth={3} />}
                </button>
              ))}
            </div>
            <motion.button
              type="submit"
              className="button button-primary name-submit"
              whileHover={busy ? undefined : { scale: 1.02 }}
              whileTap={busy ? undefined : { scale: 0.98 }}
              disabled={busy}
            >
              {busy ? 'Opening room…' : joinMode ? 'Join room' : 'Create my room'} <ArrowRight size={17} />
            </motion.button>
          </form>
          <button type="button" className="back-button" onClick={onBack}><ArrowLeft size={14} /> Back</button>
        </motion.section>
        <div className="name-assurance"><ShieldCheck size={15} /><span>No sign-up needed. Your name stays in this room.</span></div>
        {joinMode && <div className="invite-note"><Link2 size={14} /> Invite link validated for this room</div>}
      </main>
    </div>
  );
}
