import { useState } from 'react'
import { Link } from 'react-router-dom'
import { api, getRequestErrorMessage, isUser } from './api'
import { ThemeToggle } from './components/ThemeToggle'

export function AuthPage({
  onAuthenticated,
  initialMode = 'login',
  initialResetToken = '',
  onResetTokenConsumed,
  theme = 'light',
  onToggleTheme,
}) {
  const [mode, setMode] = useState(() => (initialResetToken ? 'reset' : initialMode))
  const [resetToken, setResetToken] = useState(initialResetToken)
  const [name, setName] = useState('')
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [confirmPassword, setConfirmPassword] = useState('')
  const [submitting, setSubmitting] = useState(false)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')

  const isRegister = mode === 'register'
  const isForgot = mode === 'forgot'
  const isReset = mode === 'reset'

  function switchMode(nextMode) {
    setMode(nextMode)
    setError('')
    setNotice('')
    if (nextMode !== 'reset') {
      setPassword('')
      setConfirmPassword('')
      if (resetToken) {
        setResetToken('')
        onResetTokenConsumed?.()
      }
    }
  }

  async function handleSubmit(event) {
    event.preventDefault()
    setSubmitting(true)
    setError('')
    setNotice('')

    try {
      if (isForgot) {
        const response = await api.post('/auth/forgot-password', {
          email: email.trim(),
        })
        setNotice(
          response.data?.message ||
            'If an account exists for that email, a password reset link has been sent.',
        )
        return
      }

      if (isReset) {
        if (password !== confirmPassword) {
          setError('Passwords do not match.')
          return
        }
        const response = await api.post('/auth/reset-password', {
          token: resetToken,
          password,
        })
        setPassword('')
        setConfirmPassword('')
        setResetToken('')
        onResetTokenConsumed?.()
        setMode('login')
        setNotice(
          response.data?.message ||
            'Password updated. Please sign in with your new password.',
        )
        return
      }

      const endpoint = isRegister ? '/auth/register' : '/auth/login'
      const payload = isRegister
        ? { name: name.trim(), email: email.trim(), password }
        : { email: email.trim(), password }

      const response = await api.post(endpoint, payload)
      const user = response.data?.user

      if (!isUser(user)) {
        throw new Error('The server returned an invalid authentication response.')
      }

      onAuthenticated({ user })
    } catch (requestError) {
      const fallback = isForgot
        ? 'Could not process your reset request. Please try again.'
        : isReset
          ? 'Could not reset your password. Please request a new link.'
          : isRegister
            ? 'Could not create your account. Please try again.'
            : 'Could not sign in. Check your credentials and try again.'
      setError(getRequestErrorMessage(requestError, fallback))
    } finally {
      setSubmitting(false)
    }
  }

  const heading = isForgot
    ? 'Reset your password'
    : isReset
      ? 'Choose a new password'
      : isRegister
        ? 'Create your workspace account'
        : 'Sign in to Compliq'

  const subtitle = isForgot
    ? 'Enter your account email and we will send you a password reset link.'
    : isReset
      ? 'Enter a new password for your account. All existing sessions will be signed out.'
      : isRegister
        ? 'Register to manage your business profiles, complaints, and reply drafts.'
        : 'Access your isolated business workspaces and complaint inbox.'

  return (
    <div className="auth-shell">
      <div className="auth-top-bar">
        <Link to="/" className="auth-back-home">
          <span aria-hidden="true">←</span>
          <span>Back to home</span>
        </Link>
        {onToggleTheme && (
          <ThemeToggle theme={theme} onToggle={onToggleTheme} compact />
        )}
      </div>
      <div className="auth-card">
        <Link to="/" className="auth-brand" style={{ textDecoration: 'none' }}>
          <span className="brand-mark">C</span>
          <span>compliq<span className="brand-period">.</span></span>
        </Link>

        <div className="auth-header">
          <h1>{heading}</h1>
          <p>{subtitle}</p>
        </div>

        {!isForgot && !isReset && (
          <div className="auth-tabs" role="tablist" aria-label="Authentication mode">
            <button
              type="button"
              role="tab"
              aria-selected={!isRegister}
              className={`auth-tab ${!isRegister ? 'active' : ''}`}
              onClick={() => switchMode('login')}
              disabled={submitting}
            >
              Sign in
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={isRegister}
              className={`auth-tab ${isRegister ? 'active' : ''}`}
              onClick={() => switchMode('register')}
              disabled={submitting}
            >
              Create account
            </button>
          </div>
        )}

        <form className="auth-form" onSubmit={handleSubmit}>
          {isRegister && (
            <div className="form-field">
              <label htmlFor="auth-name">Full name</label>
              <input
                id="auth-name"
                type="text"
                autoComplete="name"
                value={name}
                onChange={(event) => setName(event.target.value)}
                placeholder="e.g. Rohan Mehta"
                maxLength={120}
                disabled={submitting}
                required
              />
            </div>
          )}

          {!isReset && (
            <div className="form-field">
              <label htmlFor="auth-email">Work email</label>
              <input
                id="auth-email"
                type="email"
                autoComplete="email"
                value={email}
                onChange={(event) => setEmail(event.target.value)}
                placeholder="you@company.com"
                maxLength={254}
                disabled={submitting}
                required
              />
            </div>
          )}

          {!isForgot && (
            <div className="form-field">
              <div className="auth-password-label-row">
                <label htmlFor="auth-password">
                  {isReset ? 'New password' : 'Password'}
                </label>
                {!isRegister && !isReset && (
                  <button
                    type="button"
                    className="auth-inline-link"
                    onClick={() => switchMode('forgot')}
                    disabled={submitting}
                  >
                    Forgot password?
                  </button>
                )}
              </div>
              <input
                id="auth-password"
                type="password"
                autoComplete={isRegister || isReset ? 'new-password' : 'current-password'}
                value={password}
                onChange={(event) => setPassword(event.target.value)}
                placeholder={isRegister || isReset ? 'At least 8 characters' : 'Enter your password'}
                minLength={isRegister || isReset ? 8 : 1}
                maxLength={128}
                disabled={submitting}
                required
              />
            </div>
          )}

          {isReset && (
            <div className="form-field">
              <label htmlFor="auth-confirm-password">Confirm new password</label>
              <input
                id="auth-confirm-password"
                type="password"
                autoComplete="new-password"
                value={confirmPassword}
                onChange={(event) => setConfirmPassword(event.target.value)}
                placeholder="Re-enter your new password"
                minLength={8}
                maxLength={128}
                disabled={submitting}
                required
              />
            </div>
          )}

          {error && (
            <p className="form-error" role="alert">
              {error}
            </p>
          )}
          {notice && (
            <p className="success-message" role="status">
              {notice}
            </p>
          )}

          <button type="submit" className="submit-button auth-submit" disabled={submitting}>
            {submitting
              ? isForgot
                ? 'Sending reset link…'
                : isReset
                  ? 'Updating password…'
                  : isRegister
                    ? 'Creating account…'
                    : 'Signing in…'
              : isForgot
                ? 'Send reset link'
                : isReset
                  ? 'Reset password'
                  : isRegister
                    ? 'Create account'
                    : 'Sign in'}
          </button>

          {(isForgot || isReset) && (
            <button
              type="button"
              className="text-button auth-back-link"
              onClick={() => switchMode('login')}
              disabled={submitting}
            >
              Back to sign in
            </button>
          )}
        </form>
      </div>
    </div>
  )
}
