import { useEffect, useState } from 'react'
import { api, getRequestErrorMessage } from '../api'
import { Icon } from './Icon'

export function TeamPage({
  activeBusinessId,
  activeBusinessName,
  onOpenSettings,
  onTeamChanged,
}) {
  const [team, setTeam] = useState({ role: 'owner', members: [], invites: [] })
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')
  const [inviteEmail, setInviteEmail] = useState('')
  const [inviteRole, setInviteRole] = useState('member')
  const [inviting, setInviting] = useState(false)
  const [lastInviteUrl, setLastInviteUrl] = useState('')

  useEffect(() => {
    if (!activeBusinessId) return undefined
    const controller = new AbortController()

    async function loadTeam() {
      setLoading(true)
      setError('')
      try {
        const response = await api.get(
          `/businesses/${encodeURIComponent(activeBusinessId)}/team`,
          { signal: controller.signal },
        )
        setTeam({
          role: response.data?.role || 'owner',
          members: Array.isArray(response.data?.members) ? response.data.members : [],
          invites: Array.isArray(response.data?.invites) ? response.data.invites : [],
        })
      } catch (err) {
        if (controller.signal.aborted) return
        setError(getRequestErrorMessage(err, 'Could not load team members.'))
      } finally {
        if (!controller.signal.aborted) setLoading(false)
      }
    }

    loadTeam()
    return () => controller.abort()
  }, [activeBusinessId])

  if (!activeBusinessId) {
    return (
      <div className="feedback-state dashboard-empty">
        <div className="empty-icon"><Icon name="users" size={23} /></div>
        <h3>No workspace selected</h3>
        <p>Create a business profile in Settings before inviting team members.</p>
        <button type="button" className="submit-button" onClick={onOpenSettings}>
          Go to Settings
        </button>
      </div>
    )
  }

  async function handleSendInvite(event) {
    event.preventDefault()
    if (!inviteEmail.trim()) return
    setInviting(true)
    setError('')
    setLastInviteUrl('')
    try {
      const response = await api.post(
        `/businesses/${encodeURIComponent(activeBusinessId)}/invites`,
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
    } catch (err) {
      setError(getRequestErrorMessage(err, 'Could not send invite.'))
    } finally {
      setInviting(false)
    }
  }

  async function handleRevokeInvite(inviteId) {
    setError('')
    try {
      await api.delete(
        `/businesses/${encodeURIComponent(activeBusinessId)}/invites/${encodeURIComponent(inviteId)}`,
      )
      setTeam((current) => ({
        ...current,
        invites: current.invites.filter((item) => item.id !== inviteId),
      }))
    } catch (err) {
      setError(getRequestErrorMessage(err, 'Could not revoke invite.'))
    }
  }

  async function handleRemoveMember(memberUserId) {
    setError('')
    try {
      await api.delete(
        `/businesses/${encodeURIComponent(activeBusinessId)}/members/${encodeURIComponent(memberUserId)}`,
      )
      setTeam((current) => ({
        ...current,
        members: current.members.filter((item) => item.id !== memberUserId),
      }))
      onTeamChanged?.()
    } catch (err) {
      setError(getRequestErrorMessage(err, 'Could not remove member.'))
    }
  }

  return (
    <div className="feature-page-grid">
      <section className="settings-card">
        <div className="settings-card-heading">
          <div className="settings-icon"><Icon name="users" size={19} /></div>
          <div>
            <h2>Team &amp; roles</h2>
            <p>Manage who can triage complaints and respond for {activeBusinessName || 'your workspace'}.</p>
          </div>
        </div>

        {loading && (
          <div className="settings-loading" role="status">
            <span className="loading-spinner" />
            <span>Loading team…</span>
          </div>
        )}
        {error && <p className="form-error" role="alert" style={{ marginTop: 12 }}>{error}</p>}

        {!loading && (
          <div className="settings-inbound-section" style={{ marginTop: 16, paddingTop: 0, borderTop: 0 }}>
            <span className="reply-label">ACTIVE MEMBERS ({team.members.length})</span>
            <ul className="team-list">
              {team.members.map((member) => (
                <li key={member.id} className="team-row">
                  <div>
                    <strong>{member.name}</strong>
                    <span>{member.email}</span>
                  </div>
                  <div className="team-row-actions">
                    <span className="badge status-badge">{member.role}</span>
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

            {team.role === 'owner' && (
              <>
                <span className="reply-label" style={{ marginTop: 8 }}>INVITE A TEAMMATE</span>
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
              </>
            )}

            {lastInviteUrl && (
              <p className="field-hint">
                Dev invite link: <code>{lastInviteUrl}</code>
              </p>
            )}

            {team.invites.length > 0 && (
              <>
                <span className="reply-label" style={{ marginTop: 8 }}>
                  PENDING INVITES ({team.invites.length})
                </span>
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
              </>
            )}
          </div>
        )}
      </section>

      <aside className="settings-note">
        <strong>Role permissions</strong>
        <p><strong>Owners</strong> can invite/remove members, rotate webhook secrets, and configure business policies. <strong>Members</strong> can triage complaints, add internal notes, and manage replies.</p>
      </aside>
    </div>
  )
}
