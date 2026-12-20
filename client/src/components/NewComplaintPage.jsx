import { useState } from 'react'
import { api, getRequestErrorMessage } from '../api'
import { Icon } from './Icon'

export function NewComplaintPage({
  businesses,
  activeBusinessId,
  onComplaintCreated,
  onOpenSettings,
  onOpenInbox,
}) {
  const [businessId, setBusinessId] = useState(
    activeBusinessId || businesses[0]?._id || '',
  )
  const [source, setSource] = useState('email')
  const [customerContact, setCustomerContact] = useState('')
  const [message, setMessage] = useState('')
  const [submitting, setSubmitting] = useState(false)
  const [error, setError] = useState('')
  const [success, setSuccess] = useState('')

  const effectiveBusinessId =
    businesses.some((b) => b._id === businessId)
      ? businessId
      : activeBusinessId || businesses[0]?._id || ''

  if (businesses.length === 0) {
    return (
      <div className="feedback-state dashboard-empty">
        <div className="empty-icon"><Icon name="building" size={23} /></div>
        <h3>Create a business profile first</h3>
        <p>You need at least one business workspace before submitting complaints for AI analysis.</p>
        <button type="button" className="submit-button" onClick={onOpenSettings}>
          Go to Settings
        </button>
      </div>
    )
  }

  async function handleSubmit(event) {
    event.preventDefault()
    setSubmitting(true)
    setError('')
    setSuccess('')

    try {
      const payload = {
        businessId: effectiveBusinessId,
        message: message.trim(),
        source,
      }
      if (customerContact.trim()) {
        payload.customerContact = customerContact.trim()
      }
      await api.post('/complaints', payload)
      setMessage('')
      setCustomerContact('')
      setSuccess('Complaint submitted. Its analysis and reply draft are ready.')
      onComplaintCreated?.(effectiveBusinessId)
    } catch (requestError) {
      setError(
        getRequestErrorMessage(
          requestError,
          'Could not submit the complaint. Please try again.',
        ),
      )
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <div className="feature-page-grid">
      <section className="settings-card">
        <div className="settings-card-heading">
          <div className="settings-icon"><Icon name="plus" size={19} /></div>
          <div>
            <h2>Submit a complaint</h2>
            <p>Paste a customer message for instant AI classification, priority scoring, and a policy-checked reply draft.</p>
          </div>
        </div>

        <form id="complaint-submit-form" className="settings-form" onSubmit={handleSubmit}>
          <div className="feature-form-row">
            <div className="form-field">
              <label htmlFor="business-id">Business</label>
              <select
                id="business-id"
                value={effectiveBusinessId}
                onChange={(event) => setBusinessId(event.target.value)}
                disabled={submitting}
                required
              >
                {businesses.map((business) => (
                  <option key={business._id} value={business._id}>
                    {business.name}
                  </option>
                ))}
              </select>
            </div>
            <div className="form-field">
              <label htmlFor="complaint-source">Source</label>
              <select
                id="complaint-source"
                value={source}
                onChange={(event) => setSource(event.target.value)}
                disabled={submitting}
              >
                <option value="email">Email</option>
                <option value="whatsapp">WhatsApp</option>
                <option value="other">Other</option>
              </select>
            </div>
          </div>

          <div className="form-field">
            <label htmlFor="complaint-contact">
              Customer email or WhatsApp <span className="optional-label">OPTIONAL</span>
            </label>
            <input
              id="complaint-contact"
              type="text"
              value={customerContact}
              onChange={(event) => setCustomerContact(event.target.value)}
              placeholder={
                source === 'whatsapp'
                  ? 'e.g. +91 98765 43210 (include country code)'
                  : source === 'email'
                    ? 'e.g. customer@example.com'
                    : 'e.g. customer@example.com or +91 98765 43210'
              }
              maxLength={254}
              disabled={submitting}
            />
            <span className="field-hint">
              Used for one-click Email/WhatsApp links and live API delivery.
            </span>
          </div>

          <div className="form-field">
            <label htmlFor="complaint-message">Customer message</label>
            <textarea
              id="complaint-message"
              value={message}
              onChange={(event) => setMessage(event.target.value)}
              placeholder="Paste the customer’s complaint here…"
              maxLength={5000}
              rows={6}
              disabled={submitting}
              required
            />
            <span className="field-hint">{message.length}/5000 characters</span>
          </div>

          {error && <p className="form-error" role="alert">{error}</p>}
          {success && (
            <div className="feature-success-row" role="status">
              <p className="success-message">{success}</p>
              <button type="button" className="text-button" onClick={onOpenInbox}>
                View in Inbox →
              </button>
            </div>
          )}

          <div className="settings-form-actions">
            <span className="field-hint">Drafts are automatically checked against your refund policy.</span>
            <button
              type="submit"
              className="submit-button"
              disabled={submitting || !message.trim() || !effectiveBusinessId}
            >
              {submitting ? 'Analyzing…' : 'Analyze complaint'}
            </button>
          </div>
        </form>
      </section>

      <aside className="settings-note">
        <strong>What the AI checks</strong>
        <p>Every submission is categorized as Refund, Delay, Abuse, or Other, scored Low to Urgent priority, tagged for sentiment, and verified against your business refund policy before drafting a reply.</p>
      </aside>
    </div>
  )
}
