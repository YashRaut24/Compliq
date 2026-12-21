import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { api, getRequestErrorMessage, isBusiness, isUser, setStoredBusinessId } from '../api'
import { Icon } from './Icon'

const DEFAULT_SLA_FORM = {
  alertsEnabled: true,
  alertEmail: '',
  firstResponseMinutes: { urgent: 30, high: 120, normal: 480, low: 1440 },
  resolutionMinutes: { urgent: 120, high: 480, normal: 1440, low: 4320 },
}

function buildSlaState(slaConfig) {
  return {
    alertsEnabled: slaConfig?.alertsEnabled !== false,
    alertEmail: slaConfig?.alertEmail || '',
    firstResponseMinutes: {
      urgent: slaConfig?.firstResponseMinutes?.urgent ?? DEFAULT_SLA_FORM.firstResponseMinutes.urgent,
      high: slaConfig?.firstResponseMinutes?.high ?? DEFAULT_SLA_FORM.firstResponseMinutes.high,
      normal: slaConfig?.firstResponseMinutes?.normal ?? DEFAULT_SLA_FORM.firstResponseMinutes.normal,
      low: slaConfig?.firstResponseMinutes?.low ?? DEFAULT_SLA_FORM.firstResponseMinutes.low,
    },
    resolutionMinutes: {
      urgent: slaConfig?.resolutionMinutes?.urgent ?? DEFAULT_SLA_FORM.resolutionMinutes.urgent,
      high: slaConfig?.resolutionMinutes?.high ?? DEFAULT_SLA_FORM.resolutionMinutes.high,
      normal: slaConfig?.resolutionMinutes?.normal ?? DEFAULT_SLA_FORM.resolutionMinutes.normal,
      low: slaConfig?.resolutionMinutes?.low ?? DEFAULT_SLA_FORM.resolutionMinutes.low,
    },
  }
}

export function SettingsPage({
  activeBusinessId,
  businesses,
  onBusinessSaved,
  onBusinessDeleted,
  user,
  onUserUpdated,
  onResendVerification,
  resendingVerification,
  onLogoutAllDevices,
}) {
  const initialBusiness = businesses.find((item) => item._id === activeBusinessId) || null
  const [loggingOutAll, setLoggingOutAll] = useState(false)
  const [securityError, setSecurityError] = useState('')
  const [confirmingDelete, setConfirmingDelete] = useState(false)
  const [deletingBusiness, setDeletingBusiness] = useState(false)

  const [profileName, setProfileName] = useState(user?.name || '')
  const [savingProfile, setSavingProfile] = useState(false)
  const [profileError, setProfileError] = useState('')
  const [profileSuccess, setProfileSuccess] = useState('')

  const [currentPassword, setCurrentPassword] = useState('')
  const [newPassword, setNewPassword] = useState('')
  const [confirmNewPassword, setConfirmNewPassword] = useState('')
  const [changingPassword, setChangingPassword] = useState(false)
  const [passwordError, setPasswordError] = useState('')
  const [passwordSuccess, setPasswordSuccess] = useState('')

  const [sendingReset, setSendingReset] = useState(false)
  const [resetNotice, setResetNotice] = useState('')
  const [businessId, setBusinessId] = useState(activeBusinessId)
  const [loadedBusinessId, setLoadedBusinessId] = useState(initialBusiness ? activeBusinessId : '')
  const [creatingNew, setCreatingNew] = useState(false)
  const [name, setName] = useState(initialBusiness?.name || '')
  const [industry, setIndustry] = useState(initialBusiness?.industry || '')
  const [refundPolicy, setRefundPolicy] = useState(initialBusiness?.refundPolicy || '')
  const [slaConfig, setSlaConfig] = useState(() => buildSlaState(initialBusiness?.slaConfig))
  const [replyTemplates, setReplyTemplates] = useState(() =>
    Array.isArray(initialBusiness?.replyTemplates) ? initialBusiness.replyTemplates : [],
  )
  const [newTplTitle, setNewTplTitle] = useState('')
  const [newTplIssueType, setNewTplIssueType] = useState('all')
  const [newTplBody, setNewTplBody] = useState('')
  const [loading, setLoading] = useState(false)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const [success, setSuccess] = useState('')

  useEffect(() => {
    if (creatingNew || !activeBusinessId || activeBusinessId === loadedBusinessId) return undefined
    if (businesses.some((item) => item._id === activeBusinessId)) return undefined

    const controller = new AbortController()
    async function loadActiveBusiness() {
      setLoading(true)
      setError('')
      try {
        const response = await api.get(
          `/businesses/${encodeURIComponent(activeBusinessId)}`,
          { signal: controller.signal },
        )
        if (!isBusiness(response.data?.business)) {
          throw new Error('The server returned an invalid business profile.')
        }
        setName(response.data.business.name)
        setIndustry(response.data.business.industry || '')
        setRefundPolicy(response.data.business.refundPolicy || '')
        setSlaConfig(buildSlaState(response.data.business.slaConfig))
        setReplyTemplates(
          Array.isArray(response.data.business.replyTemplates)
            ? response.data.business.replyTemplates
            : [],
        )
        setBusinessId(activeBusinessId)
        setLoadedBusinessId(activeBusinessId)
      } catch (requestError) {
        if (controller.signal.aborted) return
        setError(getRequestErrorMessage(requestError, 'Could not load this business profile.'))
      } finally {
        if (!controller.signal.aborted) setLoading(false)
      }
    }

    loadActiveBusiness()
    return () => controller.abort()
  }, [activeBusinessId, businesses, creatingNew, loadedBusinessId])

  async function loadBusiness(id = businessId) {
    const requestedId = id.trim()
    if (!requestedId) {
      setError('Enter a business ID to load its profile.')
      return
    }

    setLoading(true)
    setError('')
    setSuccess('')
    try {
      const response = await api.get(`/businesses/${encodeURIComponent(requestedId)}`)
      if (!isBusiness(response.data?.business)) {
        throw new Error('The server returned an invalid business profile.')
      }
      setCreatingNew(false)
      setName(response.data.business.name)
      setIndustry(response.data.business.industry || '')
      setRefundPolicy(response.data.business.refundPolicy || '')
      setSlaConfig(buildSlaState(response.data.business.slaConfig))
      setReplyTemplates(
        Array.isArray(response.data.business.replyTemplates)
          ? response.data.business.replyTemplates
          : [],
      )
      setBusinessId(requestedId)
      setLoadedBusinessId(requestedId)
      onBusinessSaved(response.data.business)
      setSuccess('Business profile loaded.')
    } catch (requestError) {
      setError(getRequestErrorMessage(requestError, 'Could not load this business profile.'))
    } finally {
      setLoading(false)
    }
  }

  async function saveBusiness(event) {
    event.preventDefault()
    setSaving(true)
    setError('')
    setSuccess('')

    try {
      const payload = {
        name: name.trim(),
        industry: industry.trim(),
        refundPolicy: refundPolicy.trim(),
        slaConfig: {
          alertsEnabled: Boolean(slaConfig.alertsEnabled),
          alertEmail: slaConfig.alertEmail.trim(),
          firstResponseMinutes: {
            urgent: Number(slaConfig.firstResponseMinutes.urgent) || 30,
            high: Number(slaConfig.firstResponseMinutes.high) || 120,
            normal: Number(slaConfig.firstResponseMinutes.normal) || 480,
            low: Number(slaConfig.firstResponseMinutes.low) || 1440,
          },
          resolutionMinutes: {
            urgent: Number(slaConfig.resolutionMinutes.urgent) || 120,
            high: Number(slaConfig.resolutionMinutes.high) || 480,
            normal: Number(slaConfig.resolutionMinutes.normal) || 1440,
            low: Number(slaConfig.resolutionMinutes.low) || 4320,
          },
        },
        replyTemplates: replyTemplates.map((tpl) => ({
          title: tpl.title.trim(),
          issueType: tpl.issueType || 'all',
          body: tpl.body.trim(),
        })),
      }
      const response = loadedBusinessId && loadedBusinessId === businessId.trim()
        ? await api.patch(`/businesses/${encodeURIComponent(loadedBusinessId)}`, payload)
        : await api.post('/businesses', payload)
      const business = response.data?.business
      if (!isBusiness(business)) {
        throw new Error('The server returned an invalid business profile.')
      }
      const savedId = business._id
      let successMessage = 'Business profile saved.'

      if (!setStoredBusinessId(savedId)) {
        successMessage = 'Profile saved, but this browser could not remember the selected business.'
      }

      setCreatingNew(false)
      setBusinessId(savedId)
      setLoadedBusinessId(savedId)
      setName(business.name)
      setIndustry(business.industry || '')
      setRefundPolicy(business.refundPolicy || '')
      setSlaConfig(buildSlaState(business.slaConfig))
      setReplyTemplates(
        Array.isArray(business.replyTemplates) ? business.replyTemplates : [],
      )
      onBusinessSaved(business)
      setError('')
      setSuccess(successMessage)
    } catch (requestError) {
      setError(getRequestErrorMessage(requestError, 'Could not save this business profile.'))
    } finally {
      setSaving(false)
    }
  }

  function startNewProfile() {
    setCreatingNew(true)
    setConfirmingDelete(false)
    setBusinessId('')
    setLoadedBusinessId('')
    setName('')
    setIndustry('')
    setRefundPolicy('')
    setSlaConfig(buildSlaState(null))
    setReplyTemplates([])
    setNewTplTitle('')
    setNewTplIssueType('all')
    setNewTplBody('')
    setError('')
    setSuccess('')
  }

  async function handleDeleteBusiness() {
    if (!loadedBusinessId) return
    setDeletingBusiness(true)
    setError('')
    setSuccess('')
    try {
      await api.delete(`/businesses/${encodeURIComponent(loadedBusinessId)}`)
      const deletedId = loadedBusinessId
      setConfirmingDelete(false)
      setBusinessId('')
      setLoadedBusinessId('')
      setName('')
      setIndustry('')
      setRefundPolicy('')
      setSlaConfig(buildSlaState(null))
      if (onBusinessDeleted) onBusinessDeleted(deletedId)
      setSuccess('Business profile deleted.')
    } catch (requestError) {
      setError(getRequestErrorMessage(requestError, 'Could not delete this business profile.'))
    } finally {
      setDeletingBusiness(false)
    }
  }

  async function handleSaveProfile(event) {
    event.preventDefault()
    const trimmed = profileName.trim()
    if (!trimmed) {
      setProfileError('Name cannot be empty.')
      return
    }
    setSavingProfile(true)
    setProfileError('')
    setProfileSuccess('')
    try {
      const response = await api.patch('/auth/me', { name: trimmed })
      if (isUser(response.data?.user) && onUserUpdated) {
        onUserUpdated(response.data.user)
      }
      setProfileName(response.data?.user?.name || trimmed)
      setProfileSuccess('Profile name updated.')
    } catch (requestError) {
      setProfileError(getRequestErrorMessage(requestError, 'Could not update profile name.'))
    } finally {
      setSavingProfile(false)
    }
  }

  async function handleChangePassword(event) {
    event.preventDefault()
    setPasswordError('')
    setPasswordSuccess('')
    if (newPassword !== confirmNewPassword) {
      setPasswordError('New passwords do not match.')
      return
    }
    setChangingPassword(true)
    try {
      const response = await api.post('/auth/change-password', {
        currentPassword,
        newPassword,
      })
      setCurrentPassword('')
      setNewPassword('')
      setConfirmNewPassword('')
      if (isUser(response.data?.user) && onUserUpdated) {
        onUserUpdated(response.data.user)
      }
      setPasswordSuccess(
        response.data?.message || 'Password updated. Other devices have been signed out.',
      )
    } catch (requestError) {
      setPasswordError(getRequestErrorMessage(requestError, 'Could not change password.'))
    } finally {
      setChangingPassword(false)
    }
  }

  async function handleSendPasswordReset() {
    if (!user?.email) return
    setSendingReset(true)
    setResetNotice('')
    setPasswordError('')
    try {
      const response = await api.post('/auth/forgot-password', { email: user.email })
      setResetNotice(
        response.data?.message || 'If an account exists for that email, a reset link has been sent.',
      )
    } catch (requestError) {
      setPasswordError(getRequestErrorMessage(requestError, 'Could not request password reset.'))
    } finally {
      setSendingReset(false)
    }
  }

  const hasLoadedProfile = Boolean(loadedBusinessId && loadedBusinessId === businessId.trim())

  return (
    <div className="settings-content">
      <section className="settings-card">
        <div className="settings-card-heading">
          <div className="settings-icon"><Icon name="building" size={19} /></div>
          <div>
            <h2>Business profile</h2>
            <p>Manage the business profiles and AI refund policy for your account.</p>
          </div>
        </div>

        {loading && (
          <div className="settings-loading" role="status">
            <span className="loading-spinner" />
            <span>Loading business profile…</span>
          </div>
        )}
        {!loading && !activeBusinessId && !hasLoadedProfile && (
          <div className="settings-empty-state">
            <div className="empty-icon"><Icon name="building" size={20} /></div>
            <div>
              <strong>No business profile selected</strong>
              <p>Create your first business profile below to start receiving and triaging complaints.</p>
            </div>
          </div>
        )}

        <form className="settings-form" onSubmit={saveBusiness}>
          <div className="settings-id-row">
            <div className="form-field">
              <label htmlFor="settings-business-id">Business ID</label>
              <input
                id="settings-business-id"
                value={businessId}
                disabled={loading || saving}
                onChange={(event) => {
                  setBusinessId(event.target.value)
                  setError('')
                  setSuccess('')
                }}
                placeholder="Leave blank to create a business profile"
                aria-describedby="settings-id-help"
              />
              <span className="field-hint" id="settings-id-help">
                {activeBusinessId
                  ? 'You can also switch between your businesses from the sidebar workspace menu.'
                  : 'Leave blank to create a new business owned by your account.'}
              </span>
            </div>
            <button
              type="button"
              className="secondary-button load-business-button"
              onClick={() => loadBusiness()}
              disabled={loading || !businessId.trim()}
            >
              {loading ? 'Loading…' : 'Load profile'}
            </button>
          </div>

          <div className="form-field">
            <label htmlFor="settings-business-name">Business name</label>
            <input
              id="settings-business-name"
              value={name}
              disabled={loading || saving}
              onChange={(event) => setName(event.target.value)}
              placeholder="e.g. Northside Family Clinic"
              maxLength={120}
              required
            />
          </div>

          <div className="form-field">
            <label htmlFor="settings-business-industry">Industry <span className="optional-label">OPTIONAL</span></label>
            <input
              id="settings-business-industry"
              value={industry}
              disabled={loading || saving}
              onChange={(event) => setIndustry(event.target.value)}
              placeholder="e.g. Healthcare, retail, hospitality"
              maxLength={120}
            />
          </div>

          <div className="form-field">
            <label htmlFor="settings-business-refund-policy">Refund policy <span className="optional-label">OPTIONAL</span></label>
            <textarea
              id="settings-business-refund-policy"
              value={refundPolicy}
              disabled={loading || saving}
              onChange={(event) => setRefundPolicy(event.target.value)}
              placeholder="e.g. Full refunds are available within 14 days for unused items with a receipt. Leave blank to require manual team review."
              maxLength={2000}
              rows={3}
            />
            <span className="field-hint">
              {refundPolicy.length}/2000 characters · Guides AI reply drafts and reply safety checks for this business.
            </span>
          </div>

          <fieldset className="sla-settings-fieldset">
            <legend>SLA targets &amp; alerts</legend>
            <label className="sla-checkbox-row">
              <input
                type="checkbox"
                checked={slaConfig.alertsEnabled}
                disabled={loading || saving}
                onChange={(event) =>
                  setSlaConfig((prev) => ({
                    ...prev,
                    alertsEnabled: event.target.checked,
                  }))
                }
              />
              <span>Send in-app &amp; email alerts for urgent, abuse, and overdue complaints</span>
            </label>

            <div className="form-field">
              <label htmlFor="settings-sla-email">
                Alert email <span className="optional-label">OPTIONAL</span>
              </label>
              <input
                id="settings-sla-email"
                type="email"
                value={slaConfig.alertEmail}
                disabled={loading || saving || !slaConfig.alertsEnabled}
                onChange={(event) =>
                  setSlaConfig((prev) => ({
                    ...prev,
                    alertEmail: event.target.value,
                  }))
                }
                placeholder={user?.email || 'Defaults to account owner email'}
                maxLength={254}
              />
            </div>

            <div className="sla-targets-grid">
              {['urgent', 'high', 'normal', 'low'].map((priority) => (
                <div key={priority} className="sla-target-col">
                  <span className="sla-target-label">{priority.toUpperCase()}</span>
                  <div className="form-field">
                    <label htmlFor={`sla-resp-${priority}`}>1st reply (min)</label>
                    <input
                      id={`sla-resp-${priority}`}
                      type="number"
                      min={1}
                      max={43200}
                      value={slaConfig.firstResponseMinutes[priority]}
                      disabled={loading || saving}
                      onChange={(event) =>
                        setSlaConfig((prev) => ({
                          ...prev,
                          firstResponseMinutes: {
                            ...prev.firstResponseMinutes,
                            [priority]: event.target.value,
                          },
                        }))
                      }
                    />
                  </div>
                  <div className="form-field">
                    <label htmlFor={`sla-res-${priority}`}>Resolve (min)</label>
                    <input
                      id={`sla-res-${priority}`}
                      type="number"
                      min={1}
                      max={43200}
                      value={slaConfig.resolutionMinutes[priority]}
                      disabled={loading || saving}
                      onChange={(event) =>
                        setSlaConfig((prev) => ({
                          ...prev,
                          resolutionMinutes: {
                            ...prev.resolutionMinutes,
                            [priority]: event.target.value,
                          },
                        }))
                      }
                    />
                  </div>
                </div>
              ))}
            </div>
          </fieldset>

          <fieldset className="template-manager">
            <legend>Saved reply templates</legend>
            {replyTemplates.length === 0 ? (
              <p className="field-hint">
                No custom templates yet. Starter templates are available in the Inbox until you add your own.
              </p>
            ) : (
              <div className="template-list">
                {replyTemplates.map((tpl, index) => (
                  <div key={tpl._id || `${tpl.title}-${index}`} className="template-item">
                    <div>
                      <strong>
                        {tpl.title} · {(tpl.issueType || 'all').toUpperCase()}
                      </strong>
                      <p>{tpl.body}</p>
                    </div>
                    <button
                      type="button"
                      className="text-button"
                      onClick={() =>
                        setReplyTemplates((items) =>
                          items.filter((_, itemIndex) => itemIndex !== index),
                        )
                      }
                      disabled={saving || loading}
                    >
                      Remove
                    </button>
                  </div>
                ))}
              </div>
            )}
            <div className="template-add-row">
              <div className="form-field">
                <label htmlFor="new-tpl-title">Template title</label>
                <input
                  id="new-tpl-title"
                  type="text"
                  value={newTplTitle}
                  onChange={(event) => setNewTplTitle(event.target.value)}
                  placeholder="e.g. Refund review acknowledgement"
                  maxLength={80}
                  disabled={saving || loading}
                />
              </div>
              <div className="form-field">
                <label htmlFor="new-tpl-category">Category</label>
                <select
                  id="new-tpl-category"
                  value={newTplIssueType}
                  onChange={(event) => setNewTplIssueType(event.target.value)}
                  disabled={saving || loading}
                >
                  <option value="all">All issues</option>
                  <option value="refund">Refund</option>
                  <option value="delay">Delay</option>
                  <option value="abuse">Abuse</option>
                  <option value="other">Other</option>
                </select>
              </div>
            </div>
            <div className="form-field">
              <label htmlFor="new-tpl-body">Template message</label>
              <textarea
                id="new-tpl-body"
                rows={2}
                value={newTplBody}
                onChange={(event) => setNewTplBody(event.target.value)}
                placeholder="Write a policy-safe response teams can insert in one click…"
                maxLength={2000}
                disabled={saving || loading}
              />
            </div>
            <div>
              <button
                type="button"
                className="secondary-button"
                disabled={
                  saving ||
                  loading ||
                  !newTplTitle.trim() ||
                  !newTplBody.trim() ||
                  replyTemplates.length >= 30
                }
                onClick={() => {
                  setReplyTemplates((items) => [
                    ...items,
                    {
                      title: newTplTitle.trim(),
                      issueType: newTplIssueType,
                      body: newTplBody.trim(),
                    },
                  ])
                  setNewTplTitle('')
                  setNewTplIssueType('all')
                  setNewTplBody('')
                }}
              >
                Add template
              </button>
            </div>
          </fieldset>

          {error && <p className="form-error" role="alert">{error}</p>}
          {success && <p className="success-message" role="status">{success}</p>}

          <div className="settings-form-actions">
            <span className="field-hint">
              {hasLoadedProfile ? 'Editing the loaded business profile.' : 'Saving without an ID creates a new business.'}
            </span>
            <div>
              {(hasLoadedProfile || Boolean(businessId.trim())) && (
                <button type="button" className="text-button" onClick={startNewProfile}>
                  Create new profile
                </button>
              )}
              <button
                type="submit"
                className="submit-button"
                disabled={saving || loading || (Boolean(businessId.trim()) && !hasLoadedProfile)}
              >
                {saving ? 'Saving…' : hasLoadedProfile ? 'Save changes' : 'Create profile'}
              </button>
            </div>
          </div>
        </form>

        {hasLoadedProfile && (
          <>
            <div className="settings-quick-links">
              <Link to="/inbound" className="quick-link-card">
                <Icon name="link" size={17} />
                <div>
                  <strong>Inbound &amp; webhooks</strong>
                  <span>Public form link, Email &amp; WhatsApp webhooks</span>
                </div>
              </Link>
              <Link to="/team" className="quick-link-card">
                <Icon name="users" size={17} />
                <div>
                  <strong>Team &amp; roles</strong>
                  <span>Invite teammates and manage RBAC permissions</span>
                </div>
              </Link>
            </div>

            <div className="settings-danger-zone">
              <div>
                <strong>Delete business profile</strong>
                <p>Permanently deletes this business along with all of its complaints, alerts, and team invites.</p>
              </div>
              {confirmingDelete ? (
                <div className="settings-danger-actions">
                  <button
                    type="button"
                    className="secondary-button"
                    onClick={() => setConfirmingDelete(false)}
                    disabled={deletingBusiness}
                  >
                    Cancel
                  </button>
                  <button
                    type="button"
                    className="danger-button"
                    onClick={handleDeleteBusiness}
                    disabled={deletingBusiness}
                  >
                    {deletingBusiness ? 'Deleting…' : 'Confirm delete'}
                  </button>
                </div>
              ) : (
                <button
                  type="button"
                  className="danger-button"
                  onClick={() => setConfirmingDelete(true)}
                  disabled={saving || loading}
                >
                  Delete business
                </button>
              )}
            </div>
          </>
        )}
      </section>

      <aside className="settings-note">
        <strong>Tenant isolation</strong>
        <p>Only businesses owned by your signed-in account appear in your workspace switcher, inbox, and dashboard.</p>

        {user && (
          <>
            <form className="settings-security-section" onSubmit={handleSaveProfile}>
              <strong>Your profile</strong>
              <div className="form-field">
                <label htmlFor="settings-profile-name">Display name</label>
                <input
                  id="settings-profile-name"
                  type="text"
                  value={profileName}
                  onChange={(event) => {
                    setProfileName(event.target.value)
                    setProfileError('')
                    setProfileSuccess('')
                  }}
                  maxLength={120}
                  disabled={savingProfile}
                  required
                />
              </div>
              {profileError && <p className="form-error" role="alert">{profileError}</p>}
              {profileSuccess && <p className="success-message" role="status">{profileSuccess}</p>}
              <button
                type="submit"
                className="secondary-button settings-security-btn"
                disabled={savingProfile || profileName.trim() === (user.name || '')}
              >
                {savingProfile ? 'Saving…' : 'Save name'}
              </button>
            </form>

            <form className="settings-security-section" onSubmit={handleChangePassword}>
              <strong>Change password</strong>
              <div className="form-field">
                <label htmlFor="settings-current-password">Current password</label>
                <input
                  id="settings-current-password"
                  type="password"
                  autoComplete="current-password"
                  value={currentPassword}
                  onChange={(event) => setCurrentPassword(event.target.value)}
                  disabled={changingPassword}
                  required
                />
              </div>
              <div className="form-field">
                <label htmlFor="settings-new-password">New password</label>
                <input
                  id="settings-new-password"
                  type="password"
                  autoComplete="new-password"
                  minLength={8}
                  value={newPassword}
                  onChange={(event) => setNewPassword(event.target.value)}
                  disabled={changingPassword}
                  required
                />
              </div>
              <div className="form-field">
                <label htmlFor="settings-confirm-password">Confirm new password</label>
                <input
                  id="settings-confirm-password"
                  type="password"
                  autoComplete="new-password"
                  minLength={8}
                  value={confirmNewPassword}
                  onChange={(event) => setConfirmNewPassword(event.target.value)}
                  disabled={changingPassword}
                  required
                />
              </div>
              {passwordError && <p className="form-error" role="alert">{passwordError}</p>}
              {passwordSuccess && <p className="success-message" role="status">{passwordSuccess}</p>}
              {resetNotice && <p className="success-message" role="status">{resetNotice}</p>}
              <button
                type="submit"
                className="secondary-button settings-security-btn"
                disabled={changingPassword}
              >
                {changingPassword ? 'Updating…' : 'Update password'}
              </button>
              <button
                type="button"
                className="text-button settings-reset-link"
                onClick={handleSendPasswordReset}
                disabled={sendingReset}
              >
                {sendingReset ? 'Sending reset link…' : 'Forgot password? Send reset link'}
              </button>
            </form>

            <div className="settings-security-section">
              <strong>Account security</strong>
            <p>
              Email status:{' '}
              <span className={user.emailVerified ? 'security-verified' : 'security-unverified'}>
                {user.emailVerified ? 'Verified' : 'Unverified'}
              </span>
            </p>
            {!user.emailVerified && onResendVerification && (
              <button
                type="button"
                className="secondary-button settings-security-btn"
                onClick={onResendVerification}
                disabled={resendingVerification}
              >
                {resendingVerification ? 'Sending…' : 'Resend verification email'}
              </button>
            )}
            {onLogoutAllDevices && (
              <button
                type="button"
                className="secondary-button settings-security-btn"
                disabled={loggingOutAll}
                onClick={async () => {
                  setLoggingOutAll(true)
                  setSecurityError('')
                  try {
                    await onLogoutAllDevices()
                  } catch (err) {
                    setSecurityError(
                      getRequestErrorMessage(err, 'Could not sign out from all devices.'),
                    )
                    setLoggingOutAll(false)
                  }
                }}
              >
                {loggingOutAll ? 'Signing out…' : 'Sign out all devices'}
              </button>
            )}
            {securityError && (
              <p className="form-error" role="alert">
                {securityError}
              </p>
            )}
            </div>
          </>
        )}
      </aside>
    </div>
  )
}
