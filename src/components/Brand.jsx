import { Code2, Moon, Sun } from 'lucide-react';

export function Logo({ onClick, className = '' }) {
  const content = (
    <>
      <span className="logo-mark" aria-hidden="true">
        <Code2 size={19} strokeWidth={2.4} />
        <span className="logo-mark-dot" />
      </span>
      <span className="logo-word">
        Code<span>Sync</span>
      </span>
    </>
  );

  if (onClick) {
    return (
      <button type="button" className={`logo logo-button ${className}`} onClick={onClick} aria-label="CodeSync home">
        {content}
      </button>
    );
  }

  return <div className={`logo ${className}`}>{content}</div>;
}

export function ThemeToggle({ theme, onToggle, className = '' }) {
  const isDark = theme === 'dark';
  return (
    <button
      type="button"
      className={`icon-button theme-toggle ${className}`}
      onClick={onToggle}
      aria-label={`Switch to ${isDark ? 'light' : 'dark'} theme`}
      title={`Switch to ${isDark ? 'light' : 'dark'} theme`}
    >
      {isDark ? <Sun size={17} /> : <Moon size={17} />}
    </button>
  );
}
