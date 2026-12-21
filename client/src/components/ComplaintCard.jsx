import { useState } from 'react'
import { api, API_BASE_URL, getRequestErrorMessage, isComplaint } from '../api'
import {
  buildMailtoUrl,
  buildWhatsAppUrl,
  categories,
  DEFAULT_REPLY_TEMPLATES,
  formatDate,
  formatDurationMinutes,
  isValidEmail,
  normalizeWhatsAppPhone,
  REPLY_TONES,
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
  reply_regenerated: 'regenerated reply draft',
  reply_approved: 'approved reply draft',
  reply_sent: 'sent reply',
  reply_retried: 'retried reply delivery',
  note_added: 'added an internal note',
  thread_message_added: 'posted in conversation thread',
  complaint_reopened: 'reopened complaint',
  attachment_uploaded: 'uploaded attachment',
  complaint_deleted: 'deleted complaint',
}

export function ComplaintCard({
  complaint,
  deliveryCapabilities = { email: false, whatsapp: false },
  teamMembers = [],
  replyTemplates = [],
  selected = false,
  onToggleSelect,
  onComplaintUpdated,
  onComplaintDeleted,
}) {
  const id = complaint._id || complaint.id
  const [editingReply, setEditingReply] = useState(false)
  const [replyDraft, setReplyDraft] = useState(complaint.replyDraft || '')
  const [replyTone, setReplyTone] = useState('empathetic')
  const [regenerating, setRegenerating] = useState(false)
  const [savingReply, setSavingReply] = useState(false)
  const [replyActionLoading, setReplyActionLoading] = useState(false)
  const [replyError, setReplyError] = useState('')
  const [safetyViolation, setSafetyViolation] = useState(null)
  const [replyNotice, setReplyNotice] = useState('')
  const [copiedReply, setCopiedReply] = useState(false)

  const availableTemplates = (
    Array.isArray(replyTemplates) && replyTemplates.length > 0
      ? replyTemplates
      : DEFAULT_REPLY_TEMPLATES
  )
    .slice()
    .sort((a, b) => {
      const aMatch = a.issueType === complaint.issueType ? 0 : a.issueType === 'all' ? 1 : 2
      const bMatch = b.issueType === complaint.issueType ? 0 : b.issueType === 'all' ? 1 : 2
      return aMatch - bMatch
    })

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

  const [showThread, setShowThread] = useState(false)
  const [threadSender, setThreadSender] = useState('customer')
  const [threadBody, setThreadBody] = useState('')
  const [savingThread, setSavingThread] = useState(false)
  const [threadError, setThreadError] = useState('')
  const [threadNotice, setThreadNotice] = useState('')

  const [showAttachments, setShowAttachments] = useState(false)
  const [uploadingAttachment, setUploadingAttachment] = useState(false)
  const [attachmentError, setAttachmentError] = useState('')

  const internalNotes = Array.isArray(complaint.internalNotes)
    ? complaint.internalNotes
    : []
  const threadMessages = Array.isArray(complaint.thread) ? complaint.thread : []
  const attachments = Array.isArray(complaint.attachments)
    ? complaint.attachments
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

  async function handleAddThreadMessage(event) {
    event.preventDefault()
    if (!threadBody.trim()) return
    setSavingThread(true)
    setThreadError('')
    setThreadNotice('')
    try {
      const response = await api.post(`/complaints/${id}/thread`, {
        sender: threadSender,
        body: threadBody.trim(),
        channel: complaint.source || 'other',
      })
      if (isComplaint(response.data?.complaint)) {
        onComplaintUpdated(response.data.complaint)
      }
      setThreadBody('')
      if (response.data?.reopened) {
        setThreadNotice('Customer follow-up reopened this complaint (moved to In review).')
      }
    } catch (requestError) {
      setThreadError(getRequestErrorMessage(requestError, 'Could not add message to thread.'))
    } finally {
      setSavingThread(false)
    }
  }

  async function handleUploadAttachment(event) {
    const file = event.target.files?.[0]
    event.target.value = ''
    if (!file) return
    setUploadingAttachment(true)
    setAttachmentError('')
    try {
      const formData = new FormData()
      formData.append('file', file)
      const response = await api.post(`/complaints/${id}/attachments`, formData, {
        headers: { 'Content-Type': 'multipart/form-data' },
      })
      if (isComplaint(response.data?.complaint)) {
        onComplaintUpdated(response.data.complaint)
      }
    } catch (requestError) {
      setAttachmentError(
        getRequestErrorMessage(requestError, 'Could not upload attachment (PNG, JPEG, WebP, GIF, or PDF, max 5 MB).'),
      )
    } finally {
      setUploadingAttachment(false)
    }
  }

  async function handleDeleteAttachment(attachmentId) {
    setAttachmentError('')
    try {
      const response = await api.delete(`/complaints/${id}/attachments/${attachmentId}`)
      if (isComplaint(response.data?.complaint)) {
        onComplaintUpdated(response.data.complaint)
      }
    } catch (requestError) {
      setAttachmentError(getRequestErrorMessage(requestError, 'Could not delete attachment.'))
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

  function captureSafetyError(requestError, fallback) {
    const data = requestError?.response?.data
    if (data?.offendingPhrase) {
      setSafetyViolation({
        message: data.message || fallback,
        offendingPhrase: data.offendingPhrase,
      })
      setReplyError('')
      return
    }
    setSafetyViolation(null)
    setReplyError(getRequestErrorMessage(requestError, fallback))
  }

  async function saveReply(event) {
    event.preventDefault()
    setSavingReply(true)
    setReplyError('')
    setSafetyViolation(null)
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
      captureSafetyError(requestError, 'Could not save this reply. Please try again.')
    } finally {
      setSavingReply(false)
    }
  }

  async function regenerateReplyDraft() {
    setRegenerating(true)
    setReplyError('')
    setSafetyViolation(null)
    setReplyNotice('')
    try {
      const response = await api.post(`/complaints/${id}/reply/regenerate`, {
        tone: replyTone,
      })
      if (!isComplaint(response.data?.complaint)) {
        throw new Error('The server did not return a regenerated draft.')
      }
      onComplaintUpdated(response.data.complaint)
      setReplyDraft(response.data.complaint.replyDraft || '')
      setReplyNotice(
        response.data.usedFallback
          ? 'Draft reset to a safe policy fallback.'
          : `Regenerated draft (${titleCase(replyTone)} tone).`,
      )
    } catch (requestError) {
      captureSafetyError(requestError, 'Could not regenerate reply draft.')
    } finally {
      setRegenerating(false)
    }
  }

  async function approveReply() {
    setReplyActionLoading(true)
    setReplyError('')
    setSafetyViolation(null)
    setReplyNotice('')
    try {
      const response = await api.post(`/complaints/${id}/reply/approve`)
      if (!isComplaint(response.data?.complaint)) {
        throw new Error('The server did not confirm reply approval.')
      }
      onComplaintUpdated(response.data.complaint)
      setReplyNotice('Reply approved and ready to send.')
    } catch (requestError) {
      captureSafetyError(requestError, 'Could not approve this reply.')
    } finally {
      setReplyActionLoading(false)
    }
  }

  async function sendReply() {
    setReplyActionLoading(true)
    setReplyError('')
    setSafetyViolation(null)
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
      captureSafetyError(requestError, 'Could not mark reply as sent.')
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
    <article className={`complaint-card ${selected ? 'is-selected' : ''}`}>
      <div className="card-main">
        <div className="card-topline">
          <div className="badge-list">
            {typeof onToggleSelect === 'function' && (
              <label className="complaint-select-wrap" title="Select complaint">
                <input
                  type="checkbox"
                  checked={selected}
                  onChange={() => onToggleSelect(id)}
                  aria-label={`Select complaint ${shortId || ''}`}
                />
              </label>
            )}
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
            {complaint.reopenedAt && complaint.status !== 'resolved' && (
              <span className="badge reopened-badge">Reopened</span>
            )}
            {complaint.sla?.isOverdue && complaint.status !== 'resolved' && (
              <span
                className="badge badge-overdue"
                title={
                  complaint.sla.breachedKind === 'response'
                    ? `First response was due ${formatDate(complaint.sla.responseDueAt)}`
                    : `Resolution was due ${formatDate(complaint.sla.resolutionDueAt)}`
                }
              >
                Overdue · {complaint.sla.breachedKind === 'response' ? 'Reply' : 'Resolve'}
              </span>
            )}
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
            {complaint.sla?.firstResponseMinutes !== null &&
              complaint.sla?.firstResponseMinutes !== undefined && (
                <>
                  <span className="meta-divider" />
                  <span className="sla-meta-tag">
                    1st reply {formatDurationMinutes(complaint.sla.firstResponseMinutes)}
                  </span>
                </>
              )}
            {complaint.sla?.resolutionMinutes !== null &&
              complaint.sla?.resolutionMinutes !== undefined && (
                <>
                  <span className="meta-divider" />
                  <span className="sla-meta-tag">
                    Resolved {formatDurationMinutes(complaint.sla.resolutionMinutes)}
                  </span>
                </>
              )}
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
                <select
                  aria-label="Reply tone"
                  className="reply-tone-select"
                  value={replyTone}
                  disabled={regenerating || replyActionLoading}
                  onChange={(event) => setReplyTone(event.target.value)}
                >
                  {REPLY_TONES.map((tone) => (
                    <option key={tone.value} value={tone.value}>
                      {tone.label}
                    </option>
                  ))}
                </select>
                <button
                  type="button"
                  className="reply-edit-button"
                  onClick={regenerateReplyDraft}
                  disabled={regenerating || replyActionLoading}
                >
                  {regenerating ? 'Generating…' : 'Regenerate draft'}
                </button>
                <button
                  type="button"
                  className="reply-edit-button"
                  onClick={() => {
                    setReplyDraft(complaint.replyDraft || '')
                    setReplyError('')
                    setSafetyViolation(null)
                    setReplyNotice('')
                    setEditingReply(true)
                  }}
                  disabled={replyActionLoading || regenerating}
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
              <div className="template-picker-row">
                <label htmlFor={`tpl-${id}`}>Insert template</label>
                <select
                  id={`tpl-${id}`}
                  className="template-select"
                  defaultValue=""
                  onChange={(event) => {
                    const selected = availableTemplates[Number(event.target.value)]
                    if (selected) {
                      setReplyDraft(selected.body)
                      setSafetyViolation(null)
                      setReplyError('')
                    }
                    event.target.value = ''
                  }}
                >
                  <option value="">Choose saved template…</option>
                  {availableTemplates.map((tpl, index) => (
                    <option key={tpl._id || tpl.title || index} value={index}>
                      {tpl.title}{tpl.issueType && tpl.issueType !== 'all' ? ` (${titleCase(tpl.issueType)})` : ''}
                    </option>
                  ))}
                </select>
              </div>
              <textarea
                value={replyDraft}
                onChange={(event) => {
                  setReplyDraft(event.target.value)
                  if (safetyViolation) setSafetyViolation(null)
                }}
                maxLength={2000}
                rows={3}
                required
                aria-label="Edit reply draft"
              />
              {safetyViolation && (
                <div className="safety-violation-box" role="alert">
                  <strong>Policy safety check blocked this reply</strong>
                  <p>
                    {safetyViolation.message}{' '}
                    <mark className="safety-flagged-phrase">
                      &ldquo;{safetyViolation.offendingPhrase}&rdquo;
                    </mark>
                  </p>
                </div>
              )}
              {replyError && <p className="form-error" role="alert">{replyError}</p>}
              <div className="reply-form-actions">
                <span className="character-count">{replyDraft.length}/2000</span>
                <button
                  type="button"
                  className="secondary-button"
                  onClick={() => {
                    setEditingReply(false)
                    setSafetyViolation(null)
                  }}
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
              {safetyViolation && (
                <div className="safety-violation-box" role="alert">
                  <strong>Policy safety check blocked this reply</strong>
                  <p>
                    {safetyViolation.message}{' '}
                    <mark className="safety-flagged-phrase">
                      &ldquo;{safetyViolation.offendingPhrase}&rdquo;
                    </mark>
                  </p>
                </div>
              )}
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
            className={`collab-toggle ${showThread ? 'active' : ''}`}
            onClick={() => setShowThread((open) => !open)}
          >
            Thread ({threadMessages.length})
          </button>
          <button
            type="button"
            className={`collab-toggle ${showAttachments ? 'active' : ''}`}
            onClick={() => setShowAttachments((open) => !open)}
          >
            Attachments ({attachments.length})
          </button>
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

        {showThread && (
          <section className="collab-panel" aria-label="Conversation thread">
            <span className="reply-label">CONVERSATION THREAD</span>
            {threadMessages.length === 0 ? (
              <p className="reply-placeholder">No follow-up messages yet.</p>
            ) : (
              <ul className="thread-list">
                {threadMessages.map((entry, idx) => (
                  <li
                    key={entry._id || idx}
                    className={`thread-bubble thread-${entry.sender}`}
                  >
                    <div className="note-meta">
                      <strong>
                        {entry.sender === 'customer' ? 'Customer' : 'Team'} · {entry.authorName || ''}
                      </strong>
                      <span>{titleCase(entry.channel || 'other')} · {formatDate(entry.createdAt)}</span>
                    </div>
                    <p>{entry.body}</p>
                  </li>
                ))}
              </ul>
            )}
            <form className="thread-form" onSubmit={handleAddThreadMessage}>
              <div className="thread-form-row">
                <select
                  aria-label="Message sender"
                  value={threadSender}
                  onChange={(event) => setThreadSender(event.target.value)}
                  disabled={savingThread}
                >
                  <option value="customer">Customer follow-up</option>
                  <option value="team">Team reply</option>
                </select>
                <span className="field-hint">
                  {threadSender === 'customer' && complaint.status === 'resolved'
                    ? 'Posting a customer follow-up will automatically reopen this complaint.'
                    : 'Track multi-turn follow-ups on this ticket.'}
                </span>
              </div>
              <textarea
                value={threadBody}
                onChange={(event) => setThreadBody(event.target.value)}
                placeholder="Paste customer follow-up or record your team reply…"
                rows={2}
                maxLength={5000}
                disabled={savingThread}
              />
              <div className="reply-form-actions">
                <button
                  type="submit"
                  className="secondary-button"
                  disabled={savingThread || !threadBody.trim()}
                >
                  {savingThread ? 'Posting…' : 'Add to thread'}
                </button>
              </div>
            </form>
            {threadError && <p className="form-error" role="alert">{threadError}</p>}
            {threadNotice && <p className="success-message" role="status">{threadNotice}</p>}
          </section>
        )}

        {showAttachments && (
          <section className="collab-panel" aria-label="Attachments">
            <span className="reply-label">SCREENSHOTS &amp; ATTACHMENTS (MAX 5 MB)</span>
            {attachments.length === 0 ? (
              <p className="reply-placeholder">No files attached yet.</p>
            ) : (
              <div className="attachments-grid">
                {attachments.map((att) => {
                  const fileUrl = `${API_BASE_URL}/complaints/${id}/attachments/${att._id}`
                  const isImage = att.mimeType?.startsWith('image/')
                  return (
                    <div key={att._id} className="attachment-card">
                      {isImage ? (
                        <a href={fileUrl} target="_blank" rel="noopener noreferrer">
                          <img
                            src={fileUrl}
                            alt={att.originalName}
                            className="attachment-thumb"
                          />
                        </a>
                      ) : (
                        <a
                          href={fileUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="attachment-pdf-link"
                        >
                          PDF
                        </a>
                      )}
                      <div className="attachment-meta">
                        <span title={att.originalName}>{att.originalName}</span>
                        <button
                          type="button"
                          className="contact-edit-trigger"
                          onClick={() => handleDeleteAttachment(att._id)}
                        >
                          Remove
                        </button>
                      </div>
                    </div>
                  )
                })}
              </div>
            )}
            <label className="attachment-upload-label">
              <span>{uploadingAttachment ? 'Uploading…' : '+ Attach image or PDF'}</span>
              <input
                type="file"
                accept="image/png,image/jpeg,image/webp,image/gif,application/pdf"
                disabled={uploadingAttachment}
                onChange={handleUploadAttachment}
                className="sr-only"
              />
            </label>
            {attachmentError && <p className="form-error" role="alert">{attachmentError}</p>}
          </section>
        )}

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
