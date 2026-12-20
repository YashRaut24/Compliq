import { Icon } from './Icon'

export function ThemeToggle({ theme, onToggle, compact = false }) {
  const isDark = theme === 'dark'
  return (
    <button
      type="button"
      className={`theme-toggle ${compact ? 'theme-toggle-compact' : ''}`}
      onClick={onToggle}
      aria-label={`Switch to ${isDark ? 'light' : 'dark'} mode`}
      title={`Switch to ${isDark ? 'light' : 'dark'} mode`}
    >
      <Icon name={isDark ? 'sun' : 'moon'} size={15} />
      {!compact && <span>{isDark ? 'Light' : 'Dark'}</span>}
    </button>
  )
}
