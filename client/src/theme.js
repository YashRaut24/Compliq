export const THEME_KEY = 'compliq.theme'

export function getInitialTheme() {
  try {
    const saved = window.localStorage.getItem(THEME_KEY)
    if (saved === 'light' || saved === 'dark') return saved
  } catch {
    // Ignore storage access errors.
  }

  try {
    if (window.matchMedia?.('(prefers-color-scheme: dark)').matches) {
      return 'dark'
    }
  } catch {
    // Ignore matchMedia errors.
  }

  return 'light'
}

export function applyTheme(theme) {
  const normalized = theme === 'dark' ? 'dark' : 'light'
  try {
    document.documentElement.setAttribute('data-theme', normalized)
    window.localStorage.setItem(THEME_KEY, normalized)
  } catch {
    // Ignore DOM/storage access errors.
  }
  return normalized
}
