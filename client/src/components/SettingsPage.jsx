import { useEffect, useState } from 'react'
import { api, getRequestErrorMessage, isBusiness, setStoredBusinessId } from '../api'
import { Icon } from './Icon'

export function SettingsPage({
  activeBusinessId,
  businesses,
  onBusinessSaved,
  user,
  onResendVerification,
  resendingVerification,
  onLogoutAllDevices,
}) {
  const initialBusiness = businesses.find((item) => item._id === activeBusinessId) || null
  const [loggingOutAll, setLoggingOutAll] = useState(false)
  const [securityError, setSecurityError] = useState('')
  const [inbound, setInbound] = useState(null)
  const [inboundLoading, setInboundLoading] = useState(false)
  const [inboundError, setInboundError] = useState('')
  const [showSecret, setShowSecret] = useState(false)
  const [rotatingSecret, setRotatingSecret] = useState(false)
  const [togglingForm, setTogglingForm] = useState(false)
  const [copiedKey, setCopiedKey] = useState('')
  const [team, setTeam] = useState({ role: 'owner', members: [], invites: [] })
  const [teamError, setTeamError] = useState('')
  const [inviteEmail, setInviteEmail] = useState('')
  const [inviteRole, setInviteRole] = useState('member')
  const [inviting, setInviting] = useState(false)
  const [lastInviteUrl, setLastInviteUrl] = useState('')
  const [businessId, setBusinessId] = useState(activeBusinessId)
  const [loadedBusinessId, setLoadedBusinessId] = useState(initialBusiness ? activeBusinessId : '')
  const [creatingNew, setCreatingNew] = useState(false)
  const [name, setName] = useState(initialBusiness?.name || '')
  const [industry, setIndustry] = useState(initialBusiness?.industry || '')
  const [refundPolicy, setRefundPolicy] = useState(initialBusiness?.refundPolicy || '')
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
    setBusinessId('')
    setLoadedBusinessId('')
    setName('')
    setIndustry('')
    setRefundPolicy('')
    setError('')
    setSuccess('')
  }

  const hasLoadedProfile = Boolean(loadedBusinessId && loadedBusinessId === businessId.trim())

  useEffect(() => {
    if (!loadedBusinessId || creatingNew) {
      return undefined
    }
    const controller = new AbortController()

    async function loadInboundConfig() {
      setInboundLoading(true)
      setInboundError('')
      try {
        const response = await api.get(
          `/businesses/${encodeURIComponent(loadedBusinessId)}/inbound-config`,
          { signal: controller.signal },
        )
        setInbound(response.data?.inbound || null)
      } catch (requestError) {
        if (controller.signal.aborted) return
        setInboundError(
          getRequestErrorMessage(requestError, 'Could not load inbound links and webhooks.'),
        )
      } finally {
        if (!controller.signal.aborted) setInboundLoading(false)
      }
    }

    loadInboundConfig()
    return () => controller.abort()
  }, [loadedBusinessId, creatingNew])

  useEffect(() => {
    if (!loadedBusinessId || creatingNew) {
      return undefined
    }
    const controller = new AbortController()

    async function loadTeam() {
      try {
        const response = await api.get(
          `/businesses/${encodeURIComponent(loadedBusinessId)}/team`,
          { signal: controller.signal },
        )
        setTeam({
          role: response.data?.role || 'owner',
          members: Array.isArray(response.data?.members) ? response.data.members : [],
          invites: Array.isArray(response.data?.invites) ? response.data.invites : [],
        })
      } catch {
        // Non-fatal.
      }
    }

    loadTeam()
    return () => controller.abort()
  }, [loadedBusinessId, creatingNew])

  async function handleSendInvite(event) {
    event.preventDefault()
    if (!loadedBusinessId || !inviteEmail.trim()) return
    setInviting(true)
    setTeamError('')
    setLastInviteUrl('')
    try {
      const response = await api.post(
        `/businesses/${encodeURIComponent(loadedBusinessId)}/invites`,
        { email: inviteEmail.trim(), role: inviteRole },
      )
      if (response.data?.invite) {
        setTeam((current) => ({
          ...current,
          invites: [response.data.invite, ...current.invites],
        }))
      }
      if (response.data?.inviteUrl) {
        setLastInviteUrl(response.data.inviteUrl)
      }
      setInviteEmail('')
    } catch (requestError) {
      setTeamError(getRequestErrorMessage(requestError, 'Could not send invite.'))
    } finally {
      setInviting(false)
    }
  }

  async function handleRevokeInvite(inviteId) {
    setTeamError('')
    try {
      await api.delete(
        `/businesses/${encodeURIComponent(loadedBusinessId)}/invites/${encodeURIComponent(inviteId)}`,
      )
      setTeam((current) => ({
        ...current,
        invites: current.invites.filter((item) => item.id !== inviteId),
      }))
    } catch (requestError) {
      setTeamError(getRequestErrorMessage(requestError, 'Could not revoke invite.'))
    }
  }

  async function handleRemoveMember(memberUserId) {
    setTeamError('')
    try {
      await api.delete(
        `/businesses/${encodeURIComponent(loadedBusinessId)}/members/${encodeURIComponent(memberUserId)}`,
      )
      setTeam((current) => ({
        ...current,
        members: current.members.filter((item) => item.id !== memberUserId),
      }))
    } catch (requestError) {
      setTeamError(getRequestErrorMessage(requestError, 'Could not remove member.'))
    }
  }

  async function copyValue(key, value) {
    if (!value) return
    try {
      await navigator.clipboard.writeText(value)
      setCopiedKey(key)
      window.setTimeout(() => setCopiedKey(''), 1800)
    } catch {
      setInboundError('Could not copy to clipboard.')
    }
  }

  async function handleTogglePublicForm() {
    if (!loadedBusinessId || !inbound) return
    setTogglingForm(true)
    setInboundError('')
    try {
      const nextEnabled = !inbound.publicFormEnabled
      await api.patch(`/businesses/${encodeURIComponent(loadedBusinessId)}`, {
        publicFormEnabled: nextEnabled,
      })
      setInbound((current) =>
        current ? { ...current, publicFormEnabled: nextEnabled } : current,
      )
    } catch (requestError) {
      setInboundError(
        getRequestErrorMessage(requestError, 'Could not update public form setting.'),
      )
    } finally {
      setTogglingForm(false)
    }
  }

  async function handleRotateSecret() {
    if (!loadedBusinessId) return
    setRotatingSecret(true)
    setInboundError('')
    try {
      const response = await api.post(
        `/businesses/${encodeURIComponent(loadedBusinessId)}/rotate-webhook-secret`,
      )
      setInbound(response.data?.inbound || null)
      setShowSecret(true)
    } catch (requestError) {
      setInboundError(
        getRequestErrorMessage(requestError, 'Could not rotate webhook secret.'),
      )
    } finally {
      setRotatingSecret(false)
    }
  }

  return (
    <div className="settings-content">
      <section className="settings-card">
        <div className="settings-card-heading">
          <div className="settings-icon"><Icon name="building" size={19} /></div>
          <div>
            <h2>Business profile</h2>
            <p>Manage the business profiles owned by your account.</p>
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
          <div className="settings-inbound-section">
            <div className="settings-inbound-header">
              <div>
                <h3>Inbound complaint intake</h3>
                <p>Share your public form link or connect email &amp; WhatsApp webhooks.</p>
              </div>
              {inbound && (
                <button
                  type="button"
                  className={`secondary-button ${inbound.publicFormEnabled ? 'inbound-toggle-on' : ''}`}
                  onClick={handleTogglePublicForm}
                  disabled={togglingForm}
                >
                  {togglingForm
                    ? 'Saving…'
                    : inbound.publicFormEnabled
                      ? 'Public form: ON'
                      : 'Public form: OFF'}
                </button>
              )}
            </div>

            {inboundLoading && (
              <p className="field-hint" role="status">Loading intake links…</p>
            )}
            {inboundError && (
              <p className="form-error" role="alert">{inboundError}</p>
            )}

            {inbound && !inboundLoading && (
              <div className="inbound-fields">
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
                    Send header <code>X-Webhook-Secret</code> with the secret below.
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
                    Use the secret below as the Meta verify token (or set <code>WHATSAPP_APP_SECRET</code> for HMAC signatures).
                  </span>
                </div>

                <div className="inbound-row">
                  <label>Webhook secret / verify token</label>
                  <div className="inbound-copy-group">
                    <code>
                      {showSecret
                        ? inbound.webhookSecret
                        : '••••••••••••••••••••••••'}
                    </code>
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
                      disabled={rotatingSecret}
                    >
                      {rotatingSecret ? 'Rotating…' : 'Rotate'}
                    </button>
                  </div>
                </div>
              </div>
            )}
          </div>
        )}

        {hasLoadedProfile && (
          <div className="settings-inbound-section">
            <div className="settings-inbound-header">
              <div>
                <h3>Team &amp; RBAC</h3>
                <p>Invite teammates, assign complaints, and manage workspace roles.</p>
              </div>
            </div>

            {team.members.length > 0 && (
              <ul className="team-list">
                {team.members.map((member) => (
                  <li key={member.id} className="team-row">
                    <div>
                      <strong>{member.name}</strong>
                      <span>{member.email}</span>
                    </div>
                    <div className="team-row-actions">
                      <span className="badge status-badge">
                        {member.role}
                      </span>
                      {team.role === 'owner' && !member.isPrimaryOwner && (
                        <button
                          type="button"
                          className="delete-button"
                          onClick={() => handleRemoveMember(member.id)}
                        >
                          Remove
                        </button>
                      )}
                    </div>
                  </li>
                ))}
              </ul>
            )}

            {team.role === 'owner' && (
              <form className="team-invite-form" onSubmit={handleSendInvite}>
                <input
                  type="email"
                  value={inviteEmail}
                  onChange={(event) => setInviteEmail(event.target.value)}
                  placeholder="teammate@company.com"
                  required
                  disabled={inviting}
                />
                <select
                  value={inviteRole}
                  onChange={(event) => setInviteRole(event.target.value)}
                  disabled={inviting}
                >
                  <option value="member">Member</option>
                  <option value="owner">Owner</option>
                </select>
                <button
                  type="submit"
                  className="submit-button"
                  disabled={inviting || !inviteEmail.trim()}
                >
                  {inviting ? 'Inviting…' : 'Send invite'}
                </button>
              </form>
            )}

            {lastInviteUrl && (
              <p className="field-hint">
                Dev invite link: <code>{lastInviteUrl}</code>
              </p>
            )}
            {teamError && <p className="form-error" role="alert">{teamError}</p>}

            {team.invites.length > 0 && (
              <ul className="team-list">
                {team.invites.map((invite) => (
                  <li key={invite.id} className="team-row">
                    <div>
                      <strong>{invite.email}</strong>
                      <span>Pending invite · {invite.role}</span>
                    </div>
                    <button
                      type="button"
                      className="secondary-button"
                      onClick={() => handleRevokeInvite(invite.id)}
                    >
                      Revoke
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </div>
        )}
      </section>

      <aside className="settings-note">
        <strong>Tenant isolation</strong>
        <p>Only businesses owned by your signed-in account appear in your workspace switcher, inbox, and dashboard.</p>

        {user && (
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
        )}
      </aside>
    </div>
  )
}
