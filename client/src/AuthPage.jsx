import { useState } from 'react'
import { api, getRequestErrorMessage, isUser } from './api'

export function AuthPage({ onAuthenticated }) {
  const [mode, setMode] = useState('login')
  const [name, setName] = useState('')
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [submitting, setSubmitting] = useState(false)
  const [error, setError] = useState('')

  const isRegister = mode === 'register'

  function switchMode(nextMode) {
    setMode(nextMode)
    setError('')
  }

  async function handleSubmit(event) {
    event.preventDefault()
    setSubmitting(true)
    setError('')

    try {
      const endpoint = isRegister ? '/auth/register' : '/auth/login'
      const payload = isRegister
        ? { name: name.trim(), email: email.trim(), password }
        : { email: email.trim(), password }

      const response = await api.post(endpoint, payload)
      const token = response.data?.token
      const user = response.data?.user

      if (typeof token !== 'string' || !token || !isUser(user)) {
        throw new Error('The server returned an invalid authentication response.')
      }

      onAuthenticated({ token, user })
    } catch (requestError) {
      setError(
        getRequestErrorMessage(
          requestError,
          isRegister
            ? 'Could not create your account. Please try again.'
            : 'Could not sign in. Check your credentials and try again.',
        ),
      )
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <div className="auth-shell">
      <div className="auth-card">
        <div className="auth-brand">
          <span className="brand-mark">C</span>
          <span>compliq<span className="brand-period">.</span></span>
        </div>

        <div className="auth-header">
          <h1>{isRegister ? 'Create your workspace account' : 'Sign in to Compliq'}</h1>
          <p>
            {isRegister
              ? 'Register to manage your business profiles, complaints, and reply drafts.'
              : 'Access your isolated business workspaces and complaint inbox.'}
          </p>
        </div>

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
                placeholder="e.g. Maya Patel"
                maxLength={120}
                disabled={submitting}
                required
              />
            </div>
          )}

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

          <div className="form-field">
            <label htmlFor="auth-password">Password</label>
            <input
              id="auth-password"
              type="password"
              autoComplete={isRegister ? 'new-password' : 'current-password'}
              value={password}
              onChange={(event) => setPassword(event.target.value)}
              placeholder={isRegister ? 'At least 8 characters' : 'Enter your password'}
              minLength={isRegister ? 8 : 1}
              maxLength={128}
              disabled={submitting}
              required
            />
          </div>

          {error && (
            <p className="form-error" role="alert">
              {error}
            </p>
          )}

          <button type="submit" className="submit-button auth-submit" disabled={submitting}>
            {submitting
              ? isRegister
                ? 'Creating account…'
                : 'Signing in…'
              : isRegister
                ? 'Create account'
                : 'Sign in'}
          </button>
        </form>
      </div>
    </div>
  )
}
