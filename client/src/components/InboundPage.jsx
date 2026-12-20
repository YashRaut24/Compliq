import { useEffect, useState } from 'react'
import { api, getRequestErrorMessage } from '../api'
import { Icon } from './Icon'

export function InboundPage({
  activeBusinessId,
  activeBusinessName,
  onOpenSettings,
}) {
  const [inbound, setInbound] = useState(null)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')
  const [showSecret, setShowSecret] = useState(false)
  const [rotating, setRotating] = useState(false)
  const [toggling, setToggling] = useState(false)
  const [copiedKey, setCopiedKey] = useState('')

  useEffect(() => {
    if (!activeBusinessId) return undefined
    const controller = new AbortController()

    async function load() {
      setLoading(true)
      setError('')
      try {
        const response = await api.get(
          `/businesses/${encodeURIComponent(activeBusinessId)}/inbound-config`,
          { signal: controller.signal },
        )
        setInbound(response.data?.inbound || null)
      } catch (err) {
        if (controller.signal.aborted) return
        setError(getRequestErrorMessage(err, 'Could not load inbound intake settings.'))
      } finally {
        if (!controller.signal.aborted) setLoading(false)
      }
    }

    load()
    return () => controller.abort()
  }, [activeBusinessId])

  if (!activeBusinessId) {
    return (
      <div className="feedback-state dashboard-empty">
        <div className="empty-icon"><Icon name="link" size={23} /></div>
        <h3>No workspace selected</h3>
        <p>Create a business profile in Settings to get your shareable complaint form link and webhooks.</p>
        <button type="button" className="submit-button" onClick={onOpenSettings}>
          Go to Settings
        </button>
      </div>
    )
  }

  async function copyValue(key, value) {
    if (!value) return
    try {
      await navigator.clipboard.writeText(value)
      setCopiedKey(key)
      window.setTimeout(() => setCopiedKey(''), 1800)
    } catch {
      setError('Could not copy to clipboard.')
    }
  }

  async function handleToggleForm() {
    if (!inbound) return
    setToggling(true)
    setError('')
    try {
      const next = !inbound.publicFormEnabled
      await api.patch(`/businesses/${encodeURIComponent(activeBusinessId)}`, {
        publicFormEnabled: next,
      })
      setInbound((prev) => (prev ? { ...prev, publicFormEnabled: next } : prev))
    } catch (err) {
      setError(getRequestErrorMessage(err, 'Could not update public form setting.'))
    } finally {
      setToggling(false)
    }
  }

  async function handleRotateSecret() {
    setRotating(true)
    setError('')
    try {
      const response = await api.post(
        `/businesses/${encodeURIComponent(activeBusinessId)}/rotate-webhook-secret`,
      )
      setInbound(response.data?.inbound || null)
      setShowSecret(true)
    } catch (err) {
      setError(getRequestErrorMessage(err, 'Could not rotate webhook secret.'))
    } finally {
      setRotating(false)
    }
  }

  return (
    <div className="feature-page-grid">
      <section className="settings-card">
        <div className="settings-card-heading">
          <div className="settings-icon"><Icon name="link" size={19} /></div>
          <div style={{ flex: 1 }}>
            <h2>Inbound intake &amp; webhooks</h2>
            <p>Let customers submit complaints directly to {activeBusinessName || 'your workspace'}.</p>
          </div>
          {inbound && (
            <button
              type="button"
              className={`secondary-button ${inbound.publicFormEnabled ? 'inbound-toggle-on' : ''}`}
              onClick={handleToggleForm}
              disabled={toggling}
            >
              {toggling
                ? 'Saving…'
                : inbound.publicFormEnabled
                  ? 'Public form: ON'
                  : 'Public form: OFF'}
            </button>
          )}
        </div>

        {loading && (
          <div className="settings-loading" role="status">
            <span className="loading-spinner" />
            <span>Loading intake endpoints…</span>
          </div>
        )}
        {error && <p className="form-error" role="alert">{error}</p>}

        {inbound && !loading && (
          <div className="inbound-fields" style={{ marginTop: 18 }}>
            <div className="inbound-row">
              <label>Public complaint form URL</label>
              <div className="inbound-copy-group">
                <code>{inbound.publicFormUrl}</code>
                <button
                  type="button"
                  className="secondary-button"
                  onClick={() => copyValue('form', inbound.publicFormUrl)}
                >
                  {copiedKey === 'form' ? 'Copied' : 'Copy'}
                </button>
                <a
                  className="secondary-button"
                  href={inbound.publicFormUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                >
                  Open
                </a>
              </div>
              <span className="field-hint">
                Rate-limited with hidden honeypot protection and optional Cloudflare Turnstile CAPTCHA.
              </span>
            </div>

            <div className="inbound-row">
              <label>Email forwarding webhook (POST)</label>
              <div className="inbound-copy-group">
                <code>{inbound.emailWebhookUrl}</code>
                <button
                  type="button"
                  className="secondary-button"
                  onClick={() => copyValue('email', inbound.emailWebhookUrl)}
                >
                  {copiedKey === 'email' ? 'Copied' : 'Copy'}
                </button>
              </div>
              <span className="field-hint">
                Pass <code>X-Webhook-Secret</code>. Replies referencing <code>#&lt;6-char ID&gt;</code> automatically thread &amp; reopen resolved complaints.
              </span>
            </div>

            <div className="inbound-row">
              <label>WhatsApp Business webhook (GET verify / POST events)</label>
              <div className="inbound-copy-group">
                <code>{inbound.whatsappWebhookUrl}</code>
                <button
                  type="button"
                  className="secondary-button"
                  onClick={() => copyValue('wa', inbound.whatsappWebhookUrl)}
                >
                  {copiedKey === 'wa' ? 'Copied' : 'Copy'}
                </button>
              </div>
              <span className="field-hint">
                Validates Meta <code>X-Hub-Signature-256</code> HMAC signatures and handles both inbound text messages and delivery status updates.
              </span>
            </div>

            <div className="inbound-row">
              <label>Webhook secret / verify token</label>
              <div className="inbound-copy-group">
                <code>{showSecret ? inbound.webhookSecret : '••••••••••••••••••••••••'}</code>
                <button
                  type="button"
                  className="secondary-button"
                  onClick={() => setShowSecret((v) => !v)}
                >
                  {showSecret ? 'Hide' : 'Show'}
                </button>
                <button
                  type="button"
                  className="secondary-button"
                  onClick={() => copyValue('secret', inbound.webhookSecret)}
                >
                  {copiedKey === 'secret' ? 'Copied' : 'Copy'}
                </button>
                <button
                  type="button"
                  className="secondary-button"
                  onClick={handleRotateSecret}
                  disabled={rotating}
                >
                  {rotating ? 'Rotating…' : 'Rotate'}
                </button>
              </div>
            </div>
          </div>
        )}
      </section>

      <aside className="settings-note">
        <strong>Deduplication built in</strong>
        <p>Retried webhook deliveries from Resend or Meta are deduplicated automatically using the provider message ID so you never get duplicate tickets.</p>
      </aside>
    </div>
  )
}
