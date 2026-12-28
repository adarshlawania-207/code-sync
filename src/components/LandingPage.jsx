import { useEffect, useState } from 'react';
import { motion, useReducedMotion } from 'framer-motion';
import {
  ArrowRight,
  Braces,
  Check,
  ChevronRight,
  Link2,
  MousePointer2,
  Play,
  Sparkles,
  Users,
  Zap,
} from 'lucide-react';
import { Logo, ThemeToggle } from './Brand.jsx';

const wordVariants = {
  hidden: { opacity: 0, y: 22 },
  visible: { opacity: 1, y: 0, transition: { duration: 0.45, ease: [0.22, 1, 0.36, 1] } },
};

const demoLines = [
  'const team = ["Maya", "Arjun"];',
  '',
  'async function ship(idea) {',
  '  const better = await idea.refine();',
  '  return better;',
  '}',
];

function highlightDemoLine(line) {
  const parts = line.split(/(\/\/.*$|".*?"|\b(?:const|async|function|await|return)\b)/g);
  return parts.map((part, index) => {
    if (!part) return null;
    let className = '';
    if (part.startsWith('//')) className = 'demo-comment';
    else if (part.startsWith('"')) className = 'demo-string';
    else if (/^(const|async|function|await|return)$/.test(part)) className = 'demo-keyword';
    return (
      <span className={className} key={`${part}-${index}`}>
        {part}
      </span>
    );
  });
}

function DemoEditor() {
  const reduceMotion = useReducedMotion();
  const [step, setStep] = useState(0);

  useEffect(() => {
    if (reduceMotion) return undefined;
    const timer = window.setInterval(() => setStep((current) => (current + 1) % 4), 1700);
    return () => window.clearInterval(timer);
  }, [reduceMotion]);

  const phase = reduceMotion ? 2 : step;
  const activeUser = phase % 2;
  const activeLine = activeUser === 0 ? 3 : 4;
  const lines = demoLines.map((line, index) => {
    if (index === 3 && phase >= 1) return `${line} // make it better`;
    if (index === 4 && phase >= 2) return `${line} // ship it!`;
    if (index === 0 && phase === 3) return 'const team = ["Maya", "Arjun", "you"];';
    return line;
  });

  return (
    <motion.div
      className="demo-wrap"
      initial={{ opacity: 0, y: 28, rotate: 1.5 }}
      animate={{ opacity: 1, y: 0, rotate: 0 }}
      transition={{ duration: 0.7, delay: 0.25, ease: [0.22, 1, 0.36, 1] }}
    >
      <div className="demo-glow" aria-hidden="true" />
      <div className="demo-window">
        <div className="window-topbar">
          <div className="window-dots" aria-hidden="true">
            <span />
            <span />
            <span />
          </div>
          <span className="window-file-name">pair-programming.js</span>
          <span className="live-badge"><span /> LIVE</span>
        </div>
        <div className="demo-tabbar">
          <span className="demo-tab"><Braces size={13} /> main.js</span>
          <span className="demo-tab-meta">JavaScript</span>
        </div>
        <div className="demo-code" aria-label="Animated collaborative code editor demo">
          {lines.map((line, index) => (
            <div className="demo-code-line" key={index}>
              <span className="demo-line-number">{index + 1}</span>
              <code>{highlightDemoLine(line)}</code>
              {index === activeLine && (
                <motion.span
                  key={`${phase}-${activeUser}`}
                  className={`demo-cursor ${activeUser === 0 ? 'cursor-maya' : 'cursor-arjun'}`}
                  initial={reduceMotion ? false : { opacity: 0, scale: 0.75 }}
                  animate={{ opacity: 1, scale: 1 }}
                  transition={{ duration: 0.2 }}
                >
                  <MousePointer2 size={13} fill="currentColor" />
                  <span>{activeUser === 0 ? 'Maya' : 'Arjun'}</span>
                </motion.span>
              )}
            </div>
          ))}
        </div>
        <div className="demo-statusbar">
          <span><span className="status-dot" /> 2 collaborators</span>
          <span>All changes saved <Check size={12} /></span>
        </div>
      </div>
      <motion.div
        className="floating-sync-card"
        animate={reduceMotion ? undefined : { y: [0, -7, 0] }}
        transition={{ duration: 4, repeat: Infinity, ease: 'easeInOut' }}
      >
        <span className="floating-icon"><Zap size={15} /></span>
        <span><strong>Instant sync</strong><small>Every keystroke, together</small></span>
      </motion.div>
      <div className="demo-caption"><span className="caption-line" /> A little magic, in every keystroke</div>
    </motion.div>
  );
}

function FeatureCard({ icon: Icon, title, description, tag, className, delay }) {
  return (
    <motion.article
      className={`feature-card ${className}`}
      initial={{ opacity: 0, y: 28 }}
      whileInView={{ opacity: 1, y: 0 }}
      viewport={{ once: true, amount: 0.35 }}
      transition={{ duration: 0.5, delay }}
    >
      <div className="feature-card-top">
        <span className="feature-icon"><Icon size={20} /></span>
        <span className="feature-tag">{tag}</span>
      </div>
      <h3>{title}</h3>
      <p>{description}</p>
      <span className="feature-link">Made for flow <ChevronRight size={14} /></span>
    </motion.article>
  );
}

export default function LandingPage({ onCreate, onJoin, theme, onToggleTheme, initialError = '' }) {
  const [joinLink, setJoinLink] = useState('');
  const [joinError, setJoinError] = useState('');
  const [createError, setCreateError] = useState(initialError);
  const [busy, setBusy] = useState('');

  useEffect(() => setCreateError(initialError), [initialError]);

  async function handleCreate() {
    if (busy) return;
    setBusy('create');
    setCreateError('');
    try {
      await onCreate();
    } catch (error) {
      setCreateError(error.message || 'Could not create a room. Please try again.');
    } finally {
      setBusy('');
    }
  }

  async function submitJoin(event) {
    event.preventDefault();
    if (!joinLink.trim()) {
      setJoinError('Paste a room link to join.');
      return;
    }
    if (busy) return;
    setBusy('join');
    setJoinError('');
    setCreateError('');
    try {
      await onJoin(joinLink.trim());
    } catch (error) {
      setJoinError(error.message || 'Could not open this room. Please try again.');
    } finally {
      setBusy('');
    }
  }

  return (
    <div className="landing-page">
      <div className="ambient ambient-one" aria-hidden="true" />
      <div className="ambient ambient-two" aria-hidden="true" />
      <header className="landing-header">
        <Logo />
        <nav className="landing-nav" aria-label="Main navigation">
          <a href="#features">Features</a>
          <a href="#how-it-works">How it works</a>
          <a href="#about">About</a>
        </nav>
        <div className="header-actions">
          <ThemeToggle theme={theme} onToggle={onToggleTheme} />
          <button type="button" className="button button-quiet header-join" onClick={() => document.getElementById('room-link')?.focus()}>
            Join a room <ArrowRight size={15} />
          </button>
        </div>
      </header>

      <main>
        <section className="hero-section">
          <div className="hero-copy">
            <motion.div className="eyebrow" initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.4 }}>
              <span className="eyebrow-icon"><Sparkles size={13} /></span>
              REAL-TIME COLLABORATION, WITHOUT THE FRICTION
            </motion.div>
            <motion.h1
              initial="hidden"
              animate="visible"
              variants={{ visible: { transition: { staggerChildren: 0.09 } } }}
              aria-label="Code together. Ship faster."
            >
              <span className="headline-line">
                <motion.span variants={wordVariants}>Code</motion.span>{' '}
                <motion.span variants={wordVariants} className="text-gradient">together.</motion.span>
              </span>
              <span className="headline-line">
                <motion.span variants={wordVariants}>Ship</motion.span>{' '}
                <motion.span variants={wordVariants}>faster.</motion.span>
              </span>
            </motion.h1>
            <motion.p
              className="hero-description"
              initial={{ opacity: 0, y: 12 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ delay: 0.4, duration: 0.45 }}
            >
              A shared editor for you and your team. Write, run, and ship ideas together — no sign-up required.
            </motion.p>
            <motion.div
              className="hero-actions"
              initial={{ opacity: 0, y: 12 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ delay: 0.5, duration: 0.45 }}
            >
              <motion.button
                type="button"
                className="button button-primary create-room-button"
                onClick={handleCreate}
                whileHover={busy ? undefined : { scale: 1.025 }}
                whileTap={busy ? undefined : { scale: 0.98 }}
                disabled={Boolean(busy)}
              >
                {busy === 'create' ? 'Creating room…' : 'Create a room'} <ArrowRight size={17} />
              </motion.button>
              <form className="join-form" onSubmit={submitJoin}>
                <div className={`join-input-wrap ${joinError ? 'input-error' : ''}`}>
                  <Link2 size={16} />
                  <input
                    id="room-link"
                    value={joinLink}
                    onChange={(event) => { setJoinLink(event.target.value); setJoinError(''); }}
                    placeholder="Paste a room link"
                    aria-label="Room link"
                  />
                </div>
                <button type="submit" className="button button-secondary join-button" disabled={Boolean(busy)}>{busy === 'join' ? 'Checking…' : 'Join'}</button>
              </form>
            </motion.div>
            {createError && <p className="form-error" role="alert">{createError}</p>}
            {joinError && <p className="form-error" role="alert">{joinError}</p>}
            <motion.div
              className="hero-proof"
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              transition={{ delay: 0.65, duration: 0.5 }}
            >
              <div className="proof-avatars" aria-hidden="true">
                <span style={{ background: '#7C5CFF' }}>A</span>
                <span style={{ background: '#22D3EE' }}>M</span>
                <span style={{ background: '#F472B6' }}>J</span>
              </div>
              <p><strong>Made for the way you build.</strong><br />Pair programming, interviews & happy accidents.</p>
            </motion.div>
          </div>
          <DemoEditor />
        </section>

        <section className="features-section" id="features">
          <div className="section-heading">
            <div>
              <span className="section-kicker">ONE SHARED SPACE</span>
              <h2>Less coordinating.<br />More creating.</h2>
            </div>
            <p>Everything your team needs to turn a blank file into something brilliant.</p>
          </div>
          <div className="feature-grid">
            <FeatureCard
              icon={MousePointer2}
              title="See every cursor"
              description="Work side by side with live cursors, selections, and colours that make everyone feel present."
              tag="LIVE PRESENCE"
              className="feature-violet"
              delay={0}
            />
            <FeatureCard
              icon={Play}
              title="Run without leaving"
              description="Test your code in a safe, sandboxed environment and get results in seconds."
              tag="SAFE EXECUTION"
              className="feature-cyan"
              delay={0.1}
            />
            <FeatureCard
              icon={Users}
              title="Always in sync"
              description="Share one link, invite your favourite people, and pick up right where you left off."
              tag="ZERO FRICTION"
              className="feature-pink"
              delay={0.2}
            />
          </div>
        </section>

        <section className="how-section" id="how-it-works">
          <div className="how-card">
            <div className="how-copy">
              <span className="section-kicker">FROM BLANK PAGE TO BUILD</span>
              <h2>One link is all<br />you need.</h2>
              <p>No accounts. No setup marathons. Just open a room and make something together.</p>
              <button type="button" className="text-button" onClick={handleCreate} disabled={Boolean(busy)}>Start building <ArrowRight size={15} /></button>
            </div>
            <div className="how-steps">
              <div className="how-step"><span>01</span><div><strong>Create your room</strong><p>Give your next big idea a home.</p></div></div>
              <div className="how-step"><span>02</span><div><strong>Share the link</strong><p>Your team joins with just a name.</p></div></div>
              <div className="how-step"><span>03</span><div><strong>Make it real</strong><p>Write, run, and refine together.</p></div></div>
            </div>
          </div>
        </section>
      </main>

      <footer className="landing-footer" id="about">
        <Logo />
        <p>Made for people who build together.</p>
        <span>© 2026 CodeSync</span>
      </footer>
    </div>
  );
}
