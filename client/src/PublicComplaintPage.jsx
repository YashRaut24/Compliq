import { useEffect, useRef, useState } from 'react'
import axios from 'axios'
import { API_BASE_URL, getRequestErrorMessage } from './api'
import { ThemeToggle } from './components/ThemeToggle'

const publicApi = axios.create({ baseURL: API_BASE_URL })

export function PublicComplaintPage({ slug, theme = 'light', onToggleTheme }) {
  const [business, setBusiness] = useState(null)
  const [loading, setLoading] = useState(true)
  const [loadError, setLoadError] = useState('')

  const [source, setSource] = useState('email')
  const [customerContact, setCustomerContact] = useState('')
  const [message, setMessage] = useState('')
  const [website, setWebsite] = useState('')
  const [captchaToken, setCaptchaToken] = useState('')
  const [submitting, setSubmitting] = useState(false)
  const [submitError, setSubmitError] = useState('')
  const [confirmation, setConfirmation] = useState(null)

  const turnstileContainerRef = useRef(null)
  const turnstileWidgetIdRef = useRef(null)

  useEffect(() => {
    const controller = new AbortController()

    async function loadBusiness() {
      setLoading(true)
      setLoadError('')
      try {
        const response = await publicApi.get(
          `/public/businesses/${encodeURIComponent(slug)}`,
          { signal: controller.signal },
        )
        if (!response.data?.business?.name) {
          throw new Error('This complaint form is unavailable.')
        }
        setBusiness(response.data.business)
      } catch (error) {
        if (controller.signal.aborted) return
        setLoadError(
          getRequestErrorMessage(
            error,
            'This complaint form link is invalid or currently disabled.',
          ),
        )
      } finally {
        if (!controller.signal.aborted) setLoading(false)
      }
    }

    loadBusiness()
    return () => controller.abort()
  }, [slug])

  const siteKey = business?.turnstileSiteKey || ''

  useEffect(() => {
    if (!siteKey || !turnstileContainerRef.current) return undefined

    let cancelled = false

    function mountWidget() {
      if (cancelled || !window.turnstile || !turnstileContainerRef.current) return
      if (turnstileWidgetIdRef.current !== null) return
      turnstileWidgetIdRef.current = window.turnstile.render(
        turnstileContainerRef.current,
        {
          sitekey: siteKey,
          callback: (token) => setCaptchaToken(token),
          'expired-callback': () => setCaptchaToken(''),
          'error-callback': () => setCaptchaToken(''),
        },
      )
    }

    if (window.turnstile) {
      mountWidget()
    } else {
      const script = document.createElement('script')
      script.src = 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit'
      script.async = true
      script.defer = true
      script.onload = mountWidget
      document.head.appendChild(script)
    }

    return () => {
      cancelled = true
      if (window.turnstile && turnstileWidgetIdRef.current !== null) {
        try {
          window.turnstile.remove(turnstileWidgetIdRef.current)
        } catch {
          // Ignore widget cleanup errors.
        }
        turnstileWidgetIdRef.current = null
      }
    }
  }, [siteKey])

  async function handleSubmit(event) {
    event.preventDefault()
    setSubmitting(true)
    setSubmitError('')

    try {
      const payload = {
        message: message.trim(),
        source,
        website,
      }
      if (customerContact.trim()) {
        payload.customerContact = customerContact.trim()
      }
      if (captchaToken) {
        payload.captchaToken = captchaToken
      }

      const response = await publicApi.post(
        `/public/businesses/${encodeURIComponent(slug)}/complaints`,
        payload,
      )
      setConfirmation({
        referenceId: response.data?.referenceId || '',
        message:
          response.data?.message ||
          'Thank you — your complaint has been received and our team will review it shortly.',
      })
      setMessage('')
      setCustomerContact('')
      setCaptchaToken('')
      if (window.turnstile && turnstileWidgetIdRef.current !== null) {
        window.turnstile.reset(turnstileWidgetIdRef.current)
      }
    } catch (error) {
      setSubmitError(
        getRequestErrorMessage(
          error,
          'Could not submit your complaint right now. Please try again.',
        ),
      )
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <div className="auth-shell public-form-shell">
      {onToggleTheme && (
        <div className="auth-theme-corner">
          <ThemeToggle theme={theme} onToggle={onToggleTheme} compact />
        </div>
      )}
      <div className="auth-card public-form-card">
        <div className="auth-brand">
          <span className="brand-mark">C</span>
          <span>compliq<span className="brand-period">.</span></span>
        </div>

        {loading ? (
          <div className="auth-status-card" role="status">
            <span className="loading-spinner" />
            <p>Loading complaint form…</p>
          </div>
        ) : loadError ? (
          <div className="auth-status-card" role="alert">
            <span className="feedback-icon">!</span>
            <h1>Form unavailable</h1>
            <p>{loadError}</p>
          </div>
        ) : confirmation ? (
          <div className="public-confirmation" role="status">
            <span className="public-check-icon" aria-hidden="true">✓</span>
            <h1>Complaint received</h1>
            <p>{confirmation.message}</p>
            {confirmation.referenceId && (
              <p className="public-reference">
                Reference ID: <code>#{confirmation.referenceId}</code>
              </p>
            )}
            <button
              type="button"
              className="secondary-button"
              onClick={() => setConfirmation(null)}
            >
              Submit another complaint
            </button>
          </div>
        ) : (
          <>
            <div className="auth-header">
              <h1>Contact {business.name}</h1>
              <p>
                {business.industry ? `${business.industry} · ` : ''}
                Share your issue below and our team will review it promptly.
              </p>
            </div>

            <form className="auth-form" onSubmit={handleSubmit}>
              <div className="form-field">
                <label htmlFor="public-source">Preferred reply channel</label>
                <select
                  id="public-source"
                  value={source}
                  onChange={(event) => setSource(event.target.value)}
                  disabled={submitting}
                >
                  <option value="email">Email</option>
                  <option value="whatsapp">WhatsApp</option>
                  <option value="other">Other</option>
                </select>
              </div>

              <div className="form-field">
                <label htmlFor="public-contact">
                  {source === 'whatsapp'
                    ? 'Your WhatsApp number'
                    : source === 'email'
                      ? 'Your email address'
                      : 'Email or WhatsApp number'}{' '}
                  <span className="optional-label">OPTIONAL</span>
                </label>
                <input
                  id="public-contact"
                  type="text"
                  value={customerContact}
                  onChange={(event) => setCustomerContact(event.target.value)}
                  placeholder={
                    source === 'whatsapp'
                      ? 'e.g. +91 98765 43210'
                      : source === 'email'
                        ? 'you@example.com'
                        : 'you@example.com or +91 98765 43210'
                  }
                  maxLength={254}
                  disabled={submitting}
                />
              </div>

              <div className="form-field">
                <label htmlFor="public-message">How can we help?</label>
                <textarea
                  id="public-message"
                  value={message}
                  onChange={(event) => setMessage(event.target.value)}
                  placeholder="Describe your issue, order number, or question…"
                  minLength={5}
                  maxLength={5000}
                  rows={5}
                  disabled={submitting}
                  required
                />
                <span className="field-hint">{message.length}/5000 characters</span>
              </div>

              {/* Honeypot field hidden from real users */}
              <div className="sr-only" aria-hidden="true">
                <label htmlFor="public-website">Website</label>
                <input
                  id="public-website"
                  type="text"
                  tabIndex={-1}
                  autoComplete="off"
                  value={website}
                  onChange={(event) => setWebsite(event.target.value)}
                />
              </div>

              {siteKey && (
                <div className="public-captcha" ref={turnstileContainerRef} />
              )}

              {submitError && (
                <p className="form-error" role="alert">
                  {submitError}
                </p>
              )}

              <button
                type="submit"
                className="submit-button auth-submit"
                disabled={submitting || message.trim().length < 5 || (Boolean(siteKey) && !captchaToken)}
              >
                {submitting ? 'Submitting…' : 'Submit complaint'}
              </button>
            </form>
          </>
        )}
      </div>
    </div>
  )
}
