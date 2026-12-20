import { useState } from 'react'
import { api, getRequestErrorMessage, isComplaint } from '../api'
import {
  buildMailtoUrl,
  buildWhatsAppUrl,
  categories,
  formatDate,
  isValidEmail,
  normalizeWhatsAppPhone,
  statuses,
  titleCase,
  urgencies,
} from '../constants'

const DELIVERY_STATUS_LABELS = {
  queued: 'Queued (retrying)',
  sent: 'Sent via API',
  delivered: 'Delivered',
  read: 'Read',
  bounced: 'Bounced',
  failed: 'Delivery failed',
}

const ACTIVITY_LABELS = {
  complaint_created: 'created complaint',
  triage_updated: 'updated triage',
  assigned: 'changed assignment',
  reply_edited: 'edited reply draft',
  reply_approved: 'approved reply draft',
  reply_sent: 'sent reply',
  reply_retried: 'retried reply delivery',
  note_added: 'added an internal note',
  complaint_deleted: 'deleted complaint',
}

export function ComplaintCard({
  complaint,
  deliveryCapabilities = { email: false, whatsapp: false },
  teamMembers = [],
  onComplaintUpdated,
  onComplaintDeleted,
}) {
  const id = complaint._id || complaint.id
  const [editingReply, setEditingReply] = useState(false)
  const [replyDraft, setReplyDraft] = useState(complaint.replyDraft || '')
  const [savingReply, setSavingReply] = useState(false)
  const [replyActionLoading, setReplyActionLoading] = useState(false)
  const [replyError, setReplyError] = useState('')
  const [replyNotice, setReplyNotice] = useState('')
  const [copiedReply, setCopiedReply] = useState(false)

  const [editingContact, setEditingContact] = useState(false)
  const [contactDraft, setContactDraft] = useState(complaint.customerContact || '')
  const [savingContact, setSavingContact] = useState(false)

  const [triageSaving, setTriageSaving] = useState(false)
  const [triageError, setTriageError] = useState('')
  const [confirmingDelete, setConfirmingDelete] = useState(false)
  const [deleting, setDeleting] = useState(false)

  const [assigning, setAssigning] = useState(false)
  const [showNotes, setShowNotes] = useState(false)
  const [noteText, setNoteText] = useState('')
  const [savingNote, setSavingNote] = useState(false)
  const [noteError, setNoteError] = useState('')
  const [showActivity, setShowActivity] = useState(false)
  const [activity, setActivity] = useState([])
  const [activityLoading, setActivityLoading] = useState(false)
  const [activityError, setActivityError] = useState('')

  const internalNotes = Array.isArray(complaint.internalNotes)
    ? complaint.internalNotes
    : []

  const replyStatus = complaint.replyStatus || 'draft'
  const deliveryStatus = complaint.replyDeliveryStatus || 'none'
  const contact = (complaint.customerContact || '').trim()
  const hasValidEmail = isValidEmail(contact)
  const normalizedPhone = normalizeWhatsAppPhone(contact)
  const canLiveSendEmail = Boolean(deliveryCapabilities.email && hasValidEmail)
  const canLiveSendWhatsApp = Boolean(deliveryCapabilities.whatsapp && normalizedPhone)
  const liveChannel =
    complaint.source === 'whatsapp' && canLiveSendWhatsApp
      ? 'whatsapp'
      : complaint.source === 'email' && canLiveSendEmail
        ? 'email'
        : canLiveSendEmail
          ? 'email'
          : canLiveSendWhatsApp
            ? 'whatsapp'
            : ''
  const shortId = id ? String(id).slice(-6) : ''
  const mailtoSubject = `Re: Your ${titleCase(complaint.issueType || 'other')} inquiry${shortId ? ` (#${shortId})` : ''}`
  const mailtoUrl = buildMailtoUrl({
    to: contact,
    subject: mailtoSubject,
    body: complaint.replyDraft || '',
  })
  const whatsAppUrl = buildWhatsAppUrl({
    phone: contact,
    text: complaint.replyDraft || '',
  })

  async function updateTriageField(field, value) {
    setTriageSaving(true)
    setTriageError('')
    try {
      const response = await api.patch(`/complaints/${id}`, { [field]: value })
      if (!isComplaint(response.data?.complaint)) {
        throw new Error('The server did not confirm the complaint update.')
      }
      onComplaintUpdated(response.data.complaint)
    } catch (requestError) {
      setTriageError(getRequestErrorMessage(requestError, 'Could not update complaint.'))
    } finally {
      setTriageSaving(false)
    }
  }

  async function saveContact(event) {
    event.preventDefault()
    setSavingContact(true)
    setTriageError('')
    try {
      const response = await api.patch(`/complaints/${id}`, {
        customerContact: contactDraft.trim(),
      })
      if (!isComplaint(response.data?.complaint)) {
        throw new Error('The server did not confirm the contact update.')
      }
      onComplaintUpdated(response.data.complaint)
      setEditingContact(false)
    } catch (requestError) {
      setTriageError(getRequestErrorMessage(requestError, 'Could not save customer contact.'))
    } finally {
      setSavingContact(false)
    }
  }

  function handleEmailLaunch() {
    setReplyError('')
    if (replyStatus === 'sent') return
    setReplyNotice(
      hasValidEmail
        ? `Opened your email app addressed to ${contact} — click "Mark sent & resolve" after sending.`
        : 'Opened your email app with the reply draft — add the recipient email and click "Mark sent & resolve" after sending.',
    )
  }

  function handleWhatsAppLaunch() {
    setReplyError('')
    if (replyStatus === 'sent') return
    setReplyNotice(
      normalizedPhone
        ? `Opened WhatsApp for ${contact} — click "Mark sent & resolve" after sending.`
        : 'Opened WhatsApp with your reply draft — choose a contact (or save a phone number with country code) and click "Mark sent & resolve" after sending.',
    )
  }

  async function handleAssign(nextUserId) {
    setAssigning(true)
    setTriageError('')
    try {
      const response = await api.post(`/complaints/${id}/assign`, {
        assignedTo: nextUserId || null,
      })
      if (isComplaint(response.data?.complaint)) {
        onComplaintUpdated(response.data.complaint)
      }
    } catch (requestError) {
      setTriageError(getRequestErrorMessage(requestError, 'Could not assign complaint.'))
    } finally {
      setAssigning(false)
    }
  }

  async function handleAddNote(event) {
    event.preventDefault()
    if (!noteText.trim()) return
    setSavingNote(true)
    setNoteError('')
    try {
      const response = await api.post(`/complaints/${id}/notes`, {
        text: noteText.trim(),
      })
      if (isComplaint(response.data?.complaint)) {
        onComplaintUpdated(response.data.complaint)
      }
      setNoteText('')
    } catch (requestError) {
      setNoteError(getRequestErrorMessage(requestError, 'Could not add internal note.'))
    } finally {
      setSavingNote(false)
    }
  }

  async function toggleActivity() {
    const nextOpen = !showActivity
    setShowActivity(nextOpen)
    if (!nextOpen) return
    setActivityLoading(true)
    setActivityError('')
    try {
      const response = await api.get(`/complaints/${id}/activity`)
      setActivity(Array.isArray(response.data?.activity) ? response.data.activity : [])
    } catch (requestError) {
      setActivityError(getRequestErrorMessage(requestError, 'Could not load activity log.'))
    } finally {
      setActivityLoading(false)
    }
  }

  async function deleteComplaint() {
    setDeleting(true)
    setTriageError('')
    try {
      await api.delete(`/complaints/${id}`)
      onComplaintDeleted(id)
    } catch (requestError) {
      setTriageError(getRequestErrorMessage(requestError, 'Could not delete complaint.'))
      setDeleting(false)
      setConfirmingDelete(false)
    }
  }

  async function saveReply(event) {
    event.preventDefault()
    setSavingReply(true)
    setReplyError('')
    setReplyNotice('')

    try {
      const response = await api.patch(
        `/complaints/${id}/reply`,
        { replyDraft },
      )
      if (!isComplaint(response.data?.complaint) || typeof response.data.complaint.replyDraft !== 'string') {
        throw new Error('The server did not confirm the saved reply draft.')
      }
      onComplaintUpdated(response.data.complaint)
      setEditingReply(false)
      setReplyNotice('Draft saved.')
    } catch (requestError) {
      setReplyError(getRequestErrorMessage(requestError, 'Could not save this reply. Please try again.'))
    } finally {
      setSavingReply(false)
    }
  }

  async function approveReply() {
    setReplyActionLoading(true)
    setReplyError('')
    setReplyNotice('')
    try {
      const response = await api.post(`/complaints/${id}/reply/approve`)
      if (!isComplaint(response.data?.complaint)) {
        throw new Error('The server did not confirm reply approval.')
      }
      onComplaintUpdated(response.data.complaint)
      setReplyNotice('Reply approved and ready to send.')
    } catch (requestError) {
      setReplyError(getRequestErrorMessage(requestError, 'Could not approve this reply.'))
    } finally {
      setReplyActionLoading(false)
    }
  }

  async function sendReply() {
    setReplyActionLoading(true)
    setReplyError('')
    setReplyNotice('')
    try {
      const channel = complaint.source || 'other'
      const response = await api.post(`/complaints/${id}/reply/send`, {
        channel,
        markResolved: true,
        mode: 'recorded',
      })
      if (!isComplaint(response.data?.complaint)) {
        throw new Error('The server did not confirm reply delivery.')
      }
      onComplaintUpdated(response.data.complaint)
      setReplyNotice(`Marked as sent via ${titleCase(channel)} and resolved.`)
    } catch (requestError) {
      setReplyError(getRequestErrorMessage(requestError, 'Could not mark this reply as sent.'))
    } finally {
      setReplyActionLoading(false)
    }
  }

  async function sendReplyLive() {
    if (!liveChannel) return
    setReplyActionLoading(true)
    setReplyError('')
    setReplyNotice('')
    try {
      const response = await api.post(`/complaints/${id}/reply/send`, {
        channel: liveChannel,
        markResolved: true,
        mode: 'live',
      })
      if (isComplaint(response.data?.complaint)) {
        onComplaintUpdated(response.data.complaint)
      }
      if (response.status === 202) {
        setReplyNotice(response.data?.message || 'Temporary issue — retry scheduled automatically.')
      } else {
        setReplyNotice(`Reply sent via ${titleCase(liveChannel)} API.`)
      }
    } catch (requestError) {
      if (isComplaint(requestError?.response?.data?.complaint)) {
        onComplaintUpdated(requestError.response.data.complaint)
      }
      setReplyError(getRequestErrorMessage(requestError, 'Live delivery failed.'))
    } finally {
      setReplyActionLoading(false)
    }
  }

  async function retryDelivery() {
    setReplyActionLoading(true)
    setReplyError('')
    setReplyNotice('')
    try {
      const response = await api.post(`/complaints/${id}/reply/retry`)
      if (isComplaint(response.data?.complaint)) {
        onComplaintUpdated(response.data.complaint)
      }
      if (response.status === 202) {
        setReplyNotice(response.data?.message || 'Retry scheduled automatically.')
      } else {
        setReplyNotice('Reply delivered successfully on retry.')
      }
    } catch (requestError) {
      if (isComplaint(requestError?.response?.data?.complaint)) {
        onComplaintUpdated(requestError.response.data.complaint)
      }
      setReplyError(getRequestErrorMessage(requestError, 'Retry delivery failed.'))
    } finally {
      setReplyActionLoading(false)
    }
  }

  async function copyReply() {
    if (!complaint.replyDraft) return
    try {
      await navigator.clipboard.writeText(complaint.replyDraft)
      setCopiedReply(true)
      window.setTimeout(() => setCopiedReply(false), 1800)
    } catch {
      setReplyError('Could not copy reply to clipboard.')
    }
  }

  return (
    <article className="complaint-card">
      <div className="card-main">
        <div className="card-topline">
          <div className="badge-list">
            <span className={`badge category-badge category-${complaint.issueType || 'other'}`}>
              {titleCase(complaint.issueType || 'other')}
            </span>
            <span className={`badge priority-badge priority-${complaint.priority || 'normal'}`}>
              <span className="priority-dot" />
              {titleCase(complaint.priority || 'normal')} priority
            </span>
            <span className={`badge status-badge status-${complaint.status || 'new'}`}>
              {titleCase(complaint.status || 'new')}
            </span>
          </div>
          <span className="complaint-date">{formatDate(complaint.createdAt)}</span>
        </div>

        <p className="complaint-message">{complaint.message || 'No complaint message provided.'}</p>

        <div className="card-footer">
          <div className="complaint-meta">
            <span className="source-label">{titleCase(complaint.source || 'other')}</span>
            <span className="meta-divider" />
            <span className={`sentiment sentiment-${complaint.sentiment || 'neutral'}`}>
              {titleCase(complaint.sentiment || 'neutral')} sentiment
            </span>
            {id && <><span className="meta-divider" /><span className="complaint-id">#{shortId}</span></>}
            <span className="meta-divider" />
            {contact ? (
              <span className="complaint-contact" title="Saved customer contact">
                {contact}
              </span>
            ) : null}
            <button
              type="button"
              className="contact-edit-trigger"
              onClick={() => {
                setContactDraft(contact)
                setTriageError('')
                setEditingContact((open) => !open)
              }}
              disabled={savingContact || deleting}
            >
              {editingContact ? 'Close' : contact ? 'Edit contact' : '+ Add contact'}
            </button>
          </div>

          <div className="card-triage-controls">
            <label className="triage-select-wrap">
              <span className="sr-only">Complaint category</span>
              <select
                aria-label="Complaint category"
                value={complaint.issueType || 'other'}
                disabled={triageSaving || deleting}
                onChange={(event) => updateTriageField('issueType', event.target.value)}
              >
                {categories.slice(1).map((option) => (
                  <option key={option.value} value={option.value}>
                    {option.label}
                  </option>
                ))}
              </select>
            </label>
            <label className="triage-select-wrap">
              <span className="sr-only">Complaint priority</span>
              <select
                aria-label="Complaint priority"
                value={complaint.priority || 'normal'}
                disabled={triageSaving || deleting}
                onChange={(event) => updateTriageField('priority', event.target.value)}
              >
                {urgencies.slice(1).map((option) => (
                  <option key={option.value} value={option.value}>
                    {option.label}
                  </option>
                ))}
              </select>
            </label>
            <label className="triage-select-wrap">
              <span className="sr-only">Assign complaint</span>
              <select
                aria-label="Assign complaint"
                value={complaint.assignedTo ? String(complaint.assignedTo) : ''}
                disabled={assigning || deleting}
                onChange={(event) => handleAssign(event.target.value)}
              >
                <option value="">Unassigned</option>
                {teamMembers.map((member) => (
                  <option key={member.id} value={member.id}>
                    {member.name}
                  </option>
                ))}
              </select>
            </label>
            <label className="triage-select-wrap">
              <span className="sr-only">Complaint status</span>
              <select
                aria-label="Complaint status"
                value={complaint.status || 'new'}
                disabled={triageSaving || deleting}
                onChange={(event) => updateTriageField('status', event.target.value)}
              >
                {statuses.slice(1).map((option) => (
                  <option key={option.value} value={option.value}>
                    {option.label}
                  </option>
                ))}
              </select>
            </label>

            {confirmingDelete ? (
              <div className="delete-confirm-group">
                <button
                  type="button"
                  className="danger-button"
                  onClick={deleteComplaint}
                  disabled={deleting}
                >
                  {deleting ? 'Deleting…' : 'Confirm'}
                </button>
                <button
                  type="button"
                  className="text-button"
                  onClick={() => setConfirmingDelete(false)}
                  disabled={deleting}
                >
                  Cancel
                </button>
              </div>
            ) : (
              <button
                type="button"
                className="delete-button"
                onClick={() => setConfirmingDelete(true)}
                disabled={triageSaving || deleting}
              >
                Delete
              </button>
            )}
          </div>
        </div>
        {editingContact && (
          <form className="contact-edit-form" onSubmit={saveContact}>
            <input
              type="text"
              value={contactDraft}
              onChange={(event) => setContactDraft(event.target.value)}
              placeholder="Customer email (e.g. a@b.com) or WhatsApp (+91 98765 43210)"
              maxLength={254}
              aria-label="Customer email or WhatsApp number"
              disabled={savingContact}
            />
            <button
              type="button"
              className="secondary-button"
              onClick={() => setEditingContact(false)}
              disabled={savingContact}
            >
              Cancel
            </button>
            <button
              type="submit"
              className="submit-button"
              disabled={savingContact}
            >
              {savingContact ? 'Saving…' : 'Save contact'}
            </button>
          </form>
        )}
        {triageError && <p className="form-error triage-error" role="alert">{triageError}</p>}

        <section className="reply-editor" aria-label="Reply draft">
          <div className="reply-editor-heading">
            <div className="reply-heading-left">
              <span className="reply-label">REPLY DRAFT</span>
              <span className={`badge reply-status-badge reply-status-${replyStatus}`}>
                {replyStatus === 'sent'
                  ? `Sent via ${titleCase(complaint.replySentChannel || complaint.source || 'other')}`
                  : titleCase(replyStatus)}
              </span>
              {DELIVERY_STATUS_LABELS[deliveryStatus] && (
                <span className={`badge delivery-status-badge delivery-${deliveryStatus}`}>
                  {DELIVERY_STATUS_LABELS[deliveryStatus]}
                  {complaint.replyDeliveryAttempts > 1
                    ? ` · ${complaint.replyDeliveryAttempts} tries`
                    : ''}
                </span>
              )}
              {replyStatus === 'sent' && complaint.replySentAt && (
                <span className="reply-timestamp">{formatDate(complaint.replySentAt)}</span>
              )}
              {replyStatus === 'approved' && complaint.replyApprovedAt && (
                <span className="reply-timestamp">Approved {formatDate(complaint.replyApprovedAt)}</span>
              )}
            </div>
            {!editingReply && (
              <div className="reply-heading-actions">
                {complaint.replyDraft && (
                  <button
                    type="button"
                    className="reply-edit-button"
                    onClick={copyReply}
                    disabled={replyActionLoading}
                  >
                    {copiedReply ? 'Copied' : 'Copy'}
                  </button>
                )}
                <button
                  type="button"
                  className="reply-edit-button"
                  onClick={() => {
                    setReplyDraft(complaint.replyDraft || '')
                    setReplyError('')
                    setReplyNotice('')
                    setEditingReply(true)
                  }}
                  disabled={replyActionLoading}
                >
                  {complaint.replyDraft ? 'Edit draft' : 'Add draft'}
                </button>
                {complaint.replyDraft && (
                  <>
                    <a
                      href={mailtoUrl}
                      className={`reply-channel-button ${complaint.source === 'email' ? 'reply-channel-primary' : ''}`}
                      onClick={handleEmailLaunch}
                    >
                      Email
                    </a>
                    <a
                      href={whatsAppUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className={`reply-channel-button reply-channel-whatsapp ${complaint.source === 'whatsapp' ? 'reply-channel-primary' : ''}`}
                      onClick={handleWhatsAppLaunch}
                    >
                      WhatsApp
                    </a>
                  </>
                )}
                {complaint.replyDraft && replyStatus === 'draft' && (
                  <button
                    type="button"
                    className="reply-edit-button"
                    onClick={approveReply}
                    disabled={replyActionLoading}
                  >
                    {replyActionLoading ? 'Working…' : 'Approve'}
                  </button>
                )}
                {complaint.replyDraft && replyStatus !== 'sent' && liveChannel && (
                  <button
                    type="button"
                    className="reply-send-button"
                    onClick={sendReplyLive}
                    disabled={replyActionLoading}
                  >
                    {replyActionLoading ? 'Sending…' : `Send via ${titleCase(liveChannel)} API`}
                  </button>
                )}
                {complaint.replyDraft && (deliveryStatus === 'failed' || deliveryStatus === 'bounced') && (
                  <button
                    type="button"
                    className="reply-edit-button"
                    onClick={retryDelivery}
                    disabled={replyActionLoading}
                  >
                    {replyActionLoading ? 'Retrying…' : 'Retry delivery'}
                  </button>
                )}
                {complaint.replyDraft && replyStatus !== 'sent' && (
                  <button
                    type="button"
                    className={liveChannel ? 'reply-edit-button' : 'reply-send-button'}
                    onClick={sendReply}
                    disabled={replyActionLoading}
                  >
                    {replyActionLoading ? 'Sending…' : 'Mark sent & resolve'}
                  </button>
                )}
              </div>
            )}
          </div>
          {editingReply ? (
            <form className="reply-edit-form" onSubmit={saveReply}>
              <textarea
                value={replyDraft}
                onChange={(event) => setReplyDraft(event.target.value)}
                maxLength={2000}
                rows={3}
                required
                aria-label="Edit reply draft"
              />
              {replyError && <p className="form-error" role="alert">{replyError}</p>}
              <div className="reply-form-actions">
                <span className="character-count">{replyDraft.length}/2000</span>
                <button
                  type="button"
                  className="secondary-button"
                  onClick={() => setEditingReply(false)}
                  disabled={savingReply}
                >
                  Cancel
                </button>
                <button type="submit" className="submit-button" disabled={savingReply || !replyDraft.trim()}>
                  {savingReply ? 'Saving…' : 'Save draft'}
                </button>
              </div>
            </form>
          ) : (
            <>
              {complaint.replyDraft
                ? <p className="reply-draft-text">{complaint.replyDraft}</p>
                : <p className="reply-placeholder">No reply draft yet.</p>}
              {complaint.replyDeliveryError && (deliveryStatus === 'failed' || deliveryStatus === 'bounced' || deliveryStatus === 'queued') && (
                <p className="form-error delivery-error-text" role="alert">
                  Delivery note: {complaint.replyDeliveryError}
                </p>
              )}
              {replyError && <p className="form-error" role="alert">{replyError}</p>}
              {replyNotice && <p className="success-message" role="status">{replyNotice}</p>}
            </>
          )}
        </section>

        <div className="collab-toolbar">
          <button
            type="button"
            className={`collab-toggle ${showNotes ? 'active' : ''}`}
            onClick={() => setShowNotes((open) => !open)}
          >
            Internal notes ({internalNotes.length})
          </button>
          <button
            type="button"
            className={`collab-toggle ${showActivity ? 'active' : ''}`}
            onClick={toggleActivity}
          >
            Activity log
          </button>
        </div>

        {showNotes && (
          <section className="collab-panel" aria-label="Internal notes">
            <span className="reply-label">INTERNAL TEAM NOTES · NOT SENT TO CUSTOMER</span>
            {internalNotes.length === 0 ? (
              <p className="reply-placeholder">No internal notes yet.</p>
            ) : (
              <ul className="notes-list">
                {internalNotes.map((note, idx) => (
                  <li key={note._id || idx} className="note-item">
                    <div className="note-meta">
                      <strong>{note.authorName || 'Team member'}</strong>
                      <span>{formatDate(note.createdAt)}</span>
                    </div>
                    <p>{note.text}</p>
                  </li>
                ))}
              </ul>
            )}
            <form className="note-form" onSubmit={handleAddNote}>
              <input
                type="text"
                value={noteText}
                onChange={(event) => setNoteText(event.target.value)}
                placeholder="Add a private note for your team…"
                maxLength={2000}
                disabled={savingNote}
              />
              <button
                type="submit"
                className="secondary-button"
                disabled={savingNote || !noteText.trim()}
              >
                {savingNote ? 'Adding…' : 'Add note'}
              </button>
            </form>
            {noteError && <p className="form-error" role="alert">{noteError}</p>}
          </section>
        )}

        {showActivity && (
          <section className="collab-panel" aria-label="Activity log">
            <span className="reply-label">AUDIT &amp; ACTIVITY LOG</span>
            {activityLoading ? (
              <p className="field-hint">Loading activity…</p>
            ) : activityError ? (
              <p className="form-error" role="alert">{activityError}</p>
            ) : activity.length === 0 ? (
              <p className="reply-placeholder">No recorded actions yet.</p>
            ) : (
              <ul className="activity-list">
                {activity.map((item) => (
                  <li key={item.id} className="activity-item">
                    <strong>{item.actorName}</strong>{' '}
                    <span>{ACTIVITY_LABELS[item.action] || item.action}</span>
                    {item.details?.assignedToName && (
                      <span> → {item.details.assignedToName}</span>
                    )}
                    <span className="activity-time">{formatDate(item.createdAt)}</span>
                  </li>
                ))}
              </ul>
            )}
          </section>
        )}
      </div>
    </article>
  )
}
