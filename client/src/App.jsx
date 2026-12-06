import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import axios from 'axios'
import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  Legend,
  Pie,
  PieChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts'
import {
  api,
  getRequestErrorMessage,
  getStoredAuthToken,
  getStoredBusinessId,
  HEALTH_URL,
  isBusiness,
  isComplaint,
  isDashboardStats,
  isPagination,
  isUser,
  setStoredAuthToken,
  setStoredBusinessId,
  setUnauthorizedHandler,
} from './api'
import { AuthPage } from './AuthPage'
import { BulkCsvForm } from './BulkCsvForm'
import './App.css'

const categories = [
  { value: '', label: 'All categories' },
  { value: 'refund', label: 'Refund' },
  { value: 'delay', label: 'Delay' },
  { value: 'abuse', label: 'Abuse' },
  { value: 'other', label: 'Other' },
]

const urgencies = [
  { value: '', label: 'All priorities' },
  { value: 'urgent', label: 'Urgent' },
  { value: 'high', label: 'High' },
  { value: 'normal', label: 'Normal' },
  { value: 'low', label: 'Low' },
]

const statuses = [
  { value: '', label: 'All statuses' },
  { value: 'new', label: 'New' },
  { value: 'in_review', label: 'In review' },
  { value: 'resolved', label: 'Resolved' },
]

const categoryColors = ['#d3a66d', '#88a7c7', '#cd827a', '#9ca89c']

const sentiments = [
  { value: 'positive', label: 'Positive', color: '#6f9d73' },
  { value: 'neutral', label: 'Neutral', color: '#9ca89c' },
  { value: 'negative', label: 'Negative', color: '#cd827a' },
]

const COMPLAINTS_PAGE_SIZE = 20

const emptyPagination = {
  page: 1,
  limit: COMPLAINTS_PAGE_SIZE,
  total: 0,
  totalPages: 0,
  hasNextPage: false,
  hasPrevPage: false,
}

const chartTooltipStyle = {
  border: '1px solid #e7eae5',
  borderRadius: '8px',
  boxShadow: '0 6px 20px #24372d12',
  fontSize: '11px',
}

function Icon({ name, size = 18 }) {
  const common = {
    width: size,
    height: size,
    viewBox: '0 0 24 24',
    fill: 'none',
    stroke: 'currentColor',
    strokeWidth: 1.8,
    strokeLinecap: 'round',
    strokeLinejoin: 'round',
    'aria-hidden': true,
  }

  if (name === 'inbox') {
    return <svg {...common}><path d="M4 4h16l2 11h-6l-2 3h-4l-2-3H2L4 4Z" /><path d="M2 15h6l2 3h4l2-3h6" /></svg>
  }
  if (name === 'chart') {
    return <svg {...common}><path d="M4 19V5M4 19h17" /><path d="m7 15 4-4 3 2 6-7" /></svg>
  }
  if (name === 'building') {
    return <svg {...common}><rect x="4" y="3" width="16" height="18" rx="2" /><path d="M9 7h1m4 0h1M9 11h1m4 0h1M9 15h1m4 0h1M10 21v-3h4v3" /></svg>
  }
  if (name === 'search') {
    return <svg {...common}><circle cx="10.8" cy="10.8" r="6.8" /><path d="m16 16 4 4" /></svg>
  }
  if (name === 'refresh') {
    return <svg {...common}><path d="M20 7v5h-5M4 17v-5h5" /><path d="M5.5 9a7 7 0 0 1 11.6-2L20 12M4 12l2.9 5a7 7 0 0 0 11.6-2" /></svg>
  }
  if (name === 'arrow') {
    return <svg {...common}><path d="M7 17 17 7M7 7h10v10" /></svg>
  }
  return null
}

function formatDate(value) {
  if (!value) return 'Date unavailable'
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return 'Date unavailable'
  return new Intl.DateTimeFormat(undefined, {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  }).format(date)
}

function titleCase(value = '') {
  return value.replaceAll('_', ' ').replace(/\b\w/g, (letter) => letter.toUpperCase())
}

function DashboardPage({ activeBusinessId, activeBusinessName, onOpenSettings }) {
  const [stats, setStats] = useState(null)
  const [loading, setLoading] = useState(() => Boolean(activeBusinessId))
  const [error, setError] = useState('')
  const [refreshKey, setRefreshKey] = useState(0)

  useEffect(() => {
    if (!activeBusinessId) return undefined

    const controller = new AbortController()

    async function loadStats() {
      setLoading(true)
      setError('')
      try {
        const response = await api.get('/stats', {
          params: { businessId: activeBusinessId },
          signal: controller.signal,
        })
        if (!isDashboardStats(response.data)) {
          throw new Error('The server returned invalid dashboard statistics.')
        }
        setStats(response.data)
      } catch (requestError) {
        if (controller.signal.aborted) return
        setError(getRequestErrorMessage(
          requestError,
          'Could not load dashboard statistics. Check that the API server is running and try again.',
        ))
      } finally {
        if (!controller.signal.aborted) setLoading(false)
      }
    }

    loadStats()
    return () => controller.abort()
  }, [activeBusinessId, refreshKey])

  if (!activeBusinessId) {
    return (
      <div className="dashboard-content">
        <div className="feedback-state dashboard-empty">
          <div className="empty-icon"><Icon name="building" size={23} /></div>
          <h3>No business workspace selected</h3>
          <p>Create or select a business profile in Settings to view complaint statistics for that workspace.</p>
          <button type="button" className="text-button" onClick={onOpenSettings}>
            Go to Settings
          </button>
        </div>
      </div>
    )
  }

  const categoryData = categories.slice(1).map(({ value, label }) => ({
    name: label,
    count: stats?.byCategory?.[value] || 0,
  }))
  const priorityData = urgencies.slice(1).map(({ value, label }) => ({
    name: label,
    count: stats?.byPriority?.[value] || 0,
  }))
  const statusData = statuses.slice(1).map(({ value, label }) => ({
    name: label,
    count: stats?.byStatus?.[value] || 0,
  }))
  const sentimentData = sentiments.map(({ value, label, color }) => ({
    name: label,
    count: stats?.bySentiment?.[value] || 0,
    color,
  }))
  const hasComplaints = (stats?.total || 0) > 0

  return (
    <div className="dashboard-content">
      <div className="dashboard-toolbar">
        <p>Insights for {activeBusinessName || 'your active workspace'}.</p>
        <button
          type="button"
          className="refresh-button"
          onClick={() => setRefreshKey((key) => key + 1)}
          disabled={loading}
        >
          <Icon name="refresh" size={16} />
          <span>{loading ? 'Updating…' : 'Refresh data'}</span>
        </button>
      </div>

      {error ? (
        <div className="feedback-state dashboard-feedback" role="alert">
          <span className="feedback-icon">!</span>
          <h3>Dashboard data is unavailable</h3>
          <p>{error}</p>
          <button type="button" className="text-button" onClick={() => setRefreshKey((key) => key + 1)}>
            Try again
          </button>
        </div>
      ) : (
        <>
          <div className="stat-cards">
            <article className="stat-card">
              <span className="stat-label">TOTAL COMPLAINTS</span>
              <strong>{loading ? '—' : stats.total}</strong>
              <span className="stat-footnote">Recorded in this workspace</span>
            </article>
            <article className="stat-card stat-card-open">
              <span className="stat-label">NEEDS ATTENTION</span>
              <strong>{loading ? '—' : stats.unresolved}</strong>
              <span className="stat-footnote">New or in review</span>
            </article>
            <article className="stat-card stat-card-urgent">
              <span className="stat-label">URGENT PRIORITY</span>
              <strong>{loading ? '—' : stats.urgent}</strong>
              <span className="stat-footnote">Requires timely attention</span>
            </article>
            <article className="stat-card stat-card-resolved">
              <span className="stat-label">RESOLVED</span>
              <strong>{loading ? '—' : stats.byStatus.resolved}</strong>
              <span className="stat-footnote">Marked as resolved</span>
            </article>
          </div>

          {loading ? (
            <div className="feedback-state dashboard-loading" role="status">
              <span className="loading-spinner" />
              <h3>Loading dashboard</h3>
              <p>Preparing your complaint insights…</p>
            </div>
          ) : !hasComplaints ? (
            <div className="feedback-state dashboard-empty">
              <div className="empty-icon"><Icon name="chart" size={23} /></div>
              <h3>No insights yet</h3>
              <p>Charts will appear here after complaints have been added to this business workspace.</p>
            </div>
          ) : (
            <div className="dashboard-chart-grid">
              <section className="chart-card chart-card-category">
                <div className="chart-heading">
                  <div><h2>Complaints by category</h2><p>What customers are contacting you about</p></div>
                  <span className="chart-mark">01</span>
                </div>
                <div className="chart-area">
                  <ResponsiveContainer width="100%" height="100%">
                    <PieChart>
                      <Pie
                        data={categoryData}
                        dataKey="count"
                        nameKey="name"
                        innerRadius="57%"
                        outerRadius="79%"
                        paddingAngle={3}
                        stroke="none"
                      >
                        {categoryData.map((entry, index) => (
                          <Cell key={entry.name} fill={categoryColors[index]} />
                        ))}
                      </Pie>
                      <Tooltip contentStyle={chartTooltipStyle} />
                      <Legend iconType="circle" iconSize={7} />
                    </PieChart>
                  </ResponsiveContainer>
                  <div className="donut-total"><strong>{stats.total}</strong><span>total</span></div>
                </div>
              </section>

              <section className="chart-card">
                <div className="chart-heading">
                  <div><h2>Priority breakdown</h2><p>Current complaint urgency</p></div>
                  <span className="chart-mark">02</span>
                </div>
                <div className="chart-area">
                  <ResponsiveContainer width="100%" height="100%">
                    <BarChart data={priorityData} layout="vertical" margin={{ top: 8, right: 12, bottom: 4, left: 2 }}>
                      <CartesianGrid stroke="#edf0eb" horizontal={false} />
                      <XAxis type="number" allowDecimals={false} axisLine={false} tickLine={false} tick={{ fill: '#8b938d', fontSize: 10 }} />
                      <YAxis type="category" dataKey="name" axisLine={false} tickLine={false} tick={{ fill: '#68736b', fontSize: 10 }} width={58} />
                      <Tooltip contentStyle={chartTooltipStyle} cursor={{ fill: '#f5f7f3' }} />
                      <Bar dataKey="count" name="Complaints" fill="#809574" radius={[0, 5, 5, 0]} barSize={17} />
                    </BarChart>
                  </ResponsiveContainer>
                </div>
              </section>

              <section className="chart-card chart-card-status">
                <div className="chart-heading">
                  <div><h2>Resolution status</h2><p>Where each complaint stands</p></div>
                  <span className="chart-mark">03</span>
                </div>
                <div className="chart-area chart-area-status">
                  <ResponsiveContainer width="100%" height="100%">
                    <BarChart data={statusData} margin={{ top: 14, right: 8, bottom: 0, left: -18 }}>
                      <CartesianGrid stroke="#edf0eb" vertical={false} />
                      <XAxis dataKey="name" axisLine={false} tickLine={false} tick={{ fill: '#68736b', fontSize: 10 }} />
                      <YAxis allowDecimals={false} axisLine={false} tickLine={false} tick={{ fill: '#8b938d', fontSize: 10 }} />
                      <Tooltip contentStyle={chartTooltipStyle} cursor={{ fill: '#f5f7f3' }} />
                      <Bar dataKey="count" name="Complaints" fill="#9aab8f" radius={[5, 5, 0, 0]} barSize={35} />
                    </BarChart>
                  </ResponsiveContainer>
                </div>
              </section>

              <section className="chart-card">
                <div className="chart-heading">
                  <div><h2>Sentiment breakdown</h2><p>Customer emotional tone</p></div>
                  <span className="chart-mark">04</span>
                </div>
                <div className="chart-area chart-area-status">
                  <ResponsiveContainer width="100%" height="100%">
                    <BarChart data={sentimentData} margin={{ top: 14, right: 8, bottom: 0, left: -18 }}>
                      <CartesianGrid stroke="#edf0eb" vertical={false} />
                      <XAxis dataKey="name" axisLine={false} tickLine={false} tick={{ fill: '#68736b', fontSize: 10 }} />
                      <YAxis allowDecimals={false} axisLine={false} tickLine={false} tick={{ fill: '#8b938d', fontSize: 10 }} />
                      <Tooltip contentStyle={chartTooltipStyle} cursor={{ fill: '#f5f7f3' }} />
                      <Bar dataKey="count" name="Complaints" radius={[5, 5, 0, 0]} barSize={35}>
                        {sentimentData.map((entry) => (
                          <Cell key={entry.name} fill={entry.color} />
                        ))}
                      </Bar>
                    </BarChart>
                  </ResponsiveContainer>
                </div>
              </section>
            </div>
          )}
        </>
      )}
    </div>
  )
}

function SettingsPage({ activeBusinessId, businesses, onBusinessSaved }) {
  const initialBusiness = businesses.find((item) => item._id === activeBusinessId) || null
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
              {hasLoadedProfile && (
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
      </section>

      <aside className="settings-note">
        <strong>Tenant isolation</strong>
        <p>Only businesses owned by your signed-in account appear in your workspace switcher, inbox, and dashboard.</p>
      </aside>
    </div>
  )
}

function ComplaintCard({ complaint, onComplaintUpdated, onComplaintDeleted }) {
  const id = complaint._id || complaint.id
  const [editingReply, setEditingReply] = useState(false)
  const [replyDraft, setReplyDraft] = useState(complaint.replyDraft || '')
  const [savingReply, setSavingReply] = useState(false)
  const [replyActionLoading, setReplyActionLoading] = useState(false)
  const [replyError, setReplyError] = useState('')
  const [replyNotice, setReplyNotice] = useState('')
  const [copiedReply, setCopiedReply] = useState(false)

  const [triageSaving, setTriageSaving] = useState(false)
  const [triageError, setTriageError] = useState('')
  const [confirmingDelete, setConfirmingDelete] = useState(false)
  const [deleting, setDeleting] = useState(false)

  const replyStatus = complaint.replyStatus || 'draft'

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
            {id && <><span className="meta-divider" /><span className="complaint-id">#{String(id).slice(-6)}</span></>}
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
                {complaint.replyDraft && replyStatus !== 'sent' && (
                  <button
                    type="button"
                    className="reply-send-button"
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
              {replyError && <p className="form-error" role="alert">{replyError}</p>}
              {replyNotice && <p className="success-message" role="status">{replyNotice}</p>}
            </>
          )}
        </section>
      </div>
    </article>
  )
}

function App() {
  const [authStatus, setAuthStatus] = useState(() => (getStoredAuthToken() ? 'checking' : 'unauthenticated'))
  const [user, setUser] = useState(null)
  const [sessionError, setSessionError] = useState('')
  const [sessionCheckKey, setSessionCheckKey] = useState(0)

  const [health, setHealth] = useState({ state: 'checking', label: 'Checking system status…' })

  const [activePage, setActivePage] = useState('inbox')
  const [businesses, setBusinesses] = useState([])
  const [businessesLoading, setBusinessesLoading] = useState(false)
  const [businessesError, setBusinessesError] = useState('')
  const [activeBusinessId, setActiveBusinessId] = useState(getStoredBusinessId)

  const searchInputRef = useRef(null)
  const [complaints, setComplaints] = useState([])
  const [pagination, setPagination] = useState(emptyPagination)
  const [page, setPage] = useState(1)
  const [category, setCategory] = useState('')
  const [urgency, setUrgency] = useState('')
  const [status, setStatus] = useState('')
  const [search, setSearch] = useState('')
  const [debouncedSearch, setDebouncedSearch] = useState('')
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')
  const [refreshKey, setRefreshKey] = useState(0)

  const [submitMode, setSubmitMode] = useState(null)
  const [submitBusinessId, setSubmitBusinessId] = useState(getStoredBusinessId)
  const [newMessage, setNewMessage] = useState('')
  const [newSource, setNewSource] = useState('email')
  const [submitting, setSubmitting] = useState(false)
  const [submitError, setSubmitError] = useState('')
  const [submitSuccess, setSubmitSuccess] = useState('')

  const handleLogout = useCallback((notice = '') => {
    setStoredAuthToken('')
    setStoredBusinessId('')
    setUser(null)
    setAuthStatus('unauthenticated')
    setSessionError(notice)
    setBusinesses([])
    setActiveBusinessId('')
    setSubmitBusinessId('')
    setComplaints([])
    setPagination(emptyPagination)
    setPage(1)
    setSubmitMode(null)
    setSubmitError('')
    setSubmitSuccess('')
    setError('')
  }, [])

  useEffect(() => {
    setUnauthorizedHandler(() => {
      handleLogout('Your session expired. Please sign in again.')
    })
    return () => setUnauthorizedHandler(null)
  }, [handleLogout])

  useEffect(() => {
    const token = getStoredAuthToken()
    if (!token) return undefined

    const controller = new AbortController()

    async function verifySession() {
      setAuthStatus('checking')
      setSessionError('')
      try {
        const response = await api.get('/auth/me', { signal: controller.signal })
        if (!isUser(response.data?.user)) {
          throw new Error('Invalid session response from server.')
        }
        setUser(response.data.user)
        setAuthStatus('authenticated')
      } catch (requestError) {
        if (controller.signal.aborted) return
        if (requestError?.response?.status === 401) {
          setStoredAuthToken('')
          setUser(null)
          setAuthStatus('unauthenticated')
          return
        }
        setSessionError(
          getRequestErrorMessage(
            requestError,
            'Could not verify your session. Check that the API server is running.',
          ),
        )
        setAuthStatus('error')
      }
    }

    verifySession()
    return () => controller.abort()
  }, [sessionCheckKey])

  useEffect(() => {
    if (authStatus !== 'authenticated') return undefined

    let active = true
    let controller = new AbortController()

    async function checkHealth() {
      controller.abort()
      controller = new AbortController()
      try {
        const response = await axios.get(HEALTH_URL, {
          signal: controller.signal,
          validateStatus: (code) => code === 200 || code === 503,
        })
        if (!active) return
        if (response.status === 200 && response.data?.status === 'ok') {
          setHealth({ state: 'ok', label: 'All systems operational' })
        } else {
          setHealth({ state: 'degraded', label: 'Database disconnected' })
        }
      } catch {
        if (!active || controller.signal.aborted) return
        setHealth({ state: 'unreachable', label: 'API server unreachable' })
      }
    }

    checkHealth()
    const timer = window.setInterval(checkHealth, 30000)
    return () => {
      active = false
      controller.abort()
      window.clearInterval(timer)
    }
  }, [authStatus, refreshKey])

  useEffect(() => {
    if (authStatus !== 'authenticated') return undefined

    const controller = new AbortController()

    async function loadBusinesses() {
      setBusinessesLoading(true)
      setBusinessesError('')
      try {
        const response = await api.get('/businesses', { signal: controller.signal })
        const list = response.data?.businesses
        if (!Array.isArray(list) || !list.every(isBusiness)) {
          throw new Error('The server returned an invalid business list.')
        }
        setBusinesses(list)

        const storedId = getStoredBusinessId()
        const resolvedId = list.some((item) => item._id === storedId)
          ? storedId
          : list[0]?._id || ''

        setActiveBusinessId(resolvedId)
        setSubmitBusinessId(resolvedId)
        setStoredBusinessId(resolvedId)
      } catch (requestError) {
        if (controller.signal.aborted) return
        setBusinessesError(
          getRequestErrorMessage(requestError, 'Could not load your business workspaces.'),
        )
      } finally {
        if (!controller.signal.aborted) setBusinessesLoading(false)
      }
    }

    loadBusinesses()
    return () => controller.abort()
  }, [authStatus, refreshKey])

  useEffect(() => {
    const trimmed = search.trim()
    if (trimmed === debouncedSearch) return undefined

    const timer = window.setTimeout(() => {
      setDebouncedSearch(trimmed)
      setPage(1)
    }, 250)
    return () => window.clearTimeout(timer)
  }, [search, debouncedSearch])

  useEffect(() => {
    if (authStatus !== 'authenticated' || activePage !== 'inbox') return undefined

    function onKeyDown(event) {
      if (event.key !== '/' || event.metaKey || event.ctrlKey || event.altKey) return
      const target = event.target
      if (
        target instanceof HTMLElement &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT' ||
          target.isContentEditable)
      ) {
        return
      }
      event.preventDefault()
      searchInputRef.current?.focus()
    }

    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [authStatus, activePage])

  useEffect(() => {
    if (authStatus !== 'authenticated' || businessesLoading || !activeBusinessId) {
      return undefined
    }

    const controller = new AbortController()
    const params = {
      businessId: activeBusinessId,
      page,
      limit: COMPLAINTS_PAGE_SIZE,
    }
    if (category) params.category = category
    if (urgency) params.urgency = urgency
    if (status) params.status = status
    if (debouncedSearch) params.search = debouncedSearch

    async function loadComplaints() {
      setLoading(true)
      setError('')
      try {
        const response = await api.get('/complaints', {
          params,
          signal: controller.signal,
        })
        if (
          !Array.isArray(response.data?.complaints) ||
          !response.data.complaints.every(isComplaint) ||
          !isPagination(response.data?.pagination)
        ) {
          throw new Error('The server returned an invalid complaint list.')
        }
        setComplaints(response.data.complaints)
        setPagination(response.data.pagination)
      } catch (requestError) {
        if (controller.signal.aborted) return
        setError(getRequestErrorMessage(
          requestError,
          'Could not load complaints. Check that the API server is running and try again.',
        ))
      } finally {
        if (!controller.signal.aborted) setLoading(false)
      }
    }

    loadComplaints()
    return () => controller.abort()
  }, [
    authStatus,
    businessesLoading,
    activeBusinessId,
    category,
    urgency,
    status,
    debouncedSearch,
    page,
    refreshKey,
  ])

  const activeBusiness = useMemo(
    () => businesses.find((item) => item._id === activeBusinessId) || null,
    [businesses, activeBusinessId],
  )

  const activeFilterCount = [category, urgency, status].filter(Boolean).length

  function handleAuthenticated({ token, user: authenticatedUser }) {
    setStoredAuthToken(token)
    setUser(authenticatedUser)
    setSessionError('')
    setBusinessesLoading(true)
    setAuthStatus('authenticated')
    setActivePage('inbox')
  }

  function handleSelectBusiness(nextBusinessId) {
    setActiveBusinessId(nextBusinessId)
    setSubmitBusinessId(nextBusinessId)
    setStoredBusinessId(nextBusinessId)
    setComplaints([])
    setPagination(emptyPagination)
    setPage(1)
    setError('')
    setSubmitError('')
    setSubmitSuccess('')
  }

  function handleBusinessSaved(business) {
    setBusinesses((current) => {
      const exists = current.some((item) => item._id === business._id)
      if (exists) {
        return current.map((item) => (item._id === business._id ? business : item))
      }
      return [business, ...current]
    })
    setActiveBusinessId(business._id)
    setSubmitBusinessId(business._id)
    setStoredBusinessId(business._id)
    setPage(1)
  }

  async function submitComplaint(event) {
    event.preventDefault()
    setSubmitting(true)
    setSubmitError('')
    setSubmitSuccess('')

    try {
      await api.post('/complaints', {
        businessId: submitBusinessId.trim(),
        message: newMessage.trim(),
        source: newSource,
      })
      setNewMessage('')
      setSubmitMode(null)
      setSubmitSuccess('Complaint submitted. Its analysis and reply draft are ready.')
      if (submitBusinessId && submitBusinessId !== activeBusinessId) {
        handleSelectBusiness(submitBusinessId)
      }
      setPage(1)
      setRefreshKey((key) => key + 1)
    } catch (requestError) {
      setSubmitError(getRequestErrorMessage(requestError, 'Could not submit the complaint. Please try again.'))
    } finally {
      setSubmitting(false)
    }
  }

  function updateComplaintInList(updatedComplaint) {
    const updatedId = updatedComplaint._id || updatedComplaint.id
    setComplaints((current) =>
      current.map((complaint) =>
        (complaint._id || complaint.id) === updatedId ? updatedComplaint : complaint,
      ),
    )
  }

  function deleteComplaintFromList(deletedId) {
    const remainingOnPage = complaints.length - 1
    setComplaints((current) =>
      current.filter((complaint) => (complaint._id || complaint.id) !== deletedId),
    )
    setPagination((current) => ({
      ...current,
      total: Math.max(0, current.total - 1),
    }))
    if (remainingOnPage === 0 && page > 1) {
      setPage((currentPage) => Math.max(1, currentPage - 1))
    } else {
      setRefreshKey((key) => key + 1)
    }
  }

  if (authStatus === 'checking') {
    return (
      <div className="auth-shell">
        <div className="auth-card auth-status-card" role="status">
          <span className="loading-spinner" />
          <h1>Checking your session…</h1>
          <p>Verifying your workspace access.</p>
        </div>
      </div>
    )
  }

  if (authStatus === 'error') {
    return (
      <div className="auth-shell">
        <div className="auth-card auth-status-card" role="alert">
          <span className="feedback-icon">!</span>
          <h1>Unable to verify session</h1>
          <p>{sessionError}</p>
          <div className="auth-status-actions">
            <button
              type="button"
              className="submit-button"
              onClick={() => setSessionCheckKey((key) => key + 1)}
            >
              Try again
            </button>
            <button
              type="button"
              className="secondary-button"
              onClick={() => handleLogout()}
            >
              Sign out
            </button>
          </div>
        </div>
      </div>
    )
  }

  if (authStatus !== 'authenticated' || !user) {
    return (
      <>
        {sessionError && (
          <div className="session-banner" role="alert">
            {sessionError}
          </div>
        )}
        <AuthPage onAuthenticated={handleAuthenticated} />
      </>
    )
  }

  const workspaceName = activeBusiness?.name || (businessesLoading ? 'Loading…' : 'No workspace')
  const userInitial = (user.name || user.email || '?').trim().charAt(0).toUpperCase() || '?'

  return (
    <div className="app-shell">
      <aside className="sidebar">
        <a className="brand" href="/" aria-label="Compliq home">
          <span className="brand-mark">C</span>
          <span>compliq<span className="brand-period">.</span></span>
        </a>

        <div className="workspace-label">WORKSPACE</div>
        <div className="workspace-switcher">
          <span className="workspace-avatar">{workspaceName.charAt(0).toUpperCase() || 'W'}</span>
          {businesses.length > 0 ? (
            <label className="workspace-select-wrap">
              <span className="sr-only">Active business workspace</span>
              <select
                className="workspace-select"
                value={activeBusinessId}
                onChange={(event) => handleSelectBusiness(event.target.value)}
                disabled={businessesLoading}
              >
                {businesses.map((business) => (
                  <option key={business._id} value={business._id}>
                    {business.name}
                  </option>
                ))}
              </select>
              <span className="workspace-chevron" aria-hidden="true">⌄</span>
            </label>
          ) : (
            <button
              type="button"
              className="workspace-create-link"
              onClick={() => setActivePage('settings')}
            >
              <span className="workspace-name">{workspaceName}</span>
              <span className="workspace-action-hint">Set up</span>
            </button>
          )}
        </div>

        <div className="nav-label">MENU</div>
        <nav className="primary-nav" aria-label="Main navigation">
          <button
            className={`nav-item ${activePage === 'inbox' ? 'active' : ''}`}
            type="button"
            onClick={() => setActivePage('inbox')}
            aria-current={activePage === 'inbox' ? 'page' : undefined}
          >
            <Icon name="inbox" />
            <span>Inbox</span>
            <span className="nav-count">{pagination.total}</span>
          </button>
          <button
            className={`nav-item ${activePage === 'dashboard' ? 'active' : ''}`}
            type="button"
            onClick={() => setActivePage('dashboard')}
            aria-current={activePage === 'dashboard' ? 'page' : undefined}
          >
            <Icon name="chart" />
            <span>Dashboard</span>
          </button>
          <button
            className={`nav-item ${activePage === 'settings' ? 'active' : ''}`}
            type="button"
            onClick={() => setActivePage('settings')}
            aria-current={activePage === 'settings' ? 'page' : undefined}
          >
            <Icon name="building" />
            <span>Settings</span>
          </button>
        </nav>

        <div className="sidebar-bottom">
          <div className={`status-indicator status-${health.state}`} title={`API health: ${health.label}`}>
            <span />
            {health.label}
          </div>
          <div className="profile">
            <div className="profile-avatar">{userInitial}</div>
            <div className="profile-copy" title={user.email}>
              <strong>{user.name}</strong>
              <span>{titleCase(user.role)}</span>
            </div>
            <button
              type="button"
              className="signout-button"
              onClick={() => handleLogout()}
            >
              Sign out
            </button>
          </div>
        </div>
      </aside>

      <main className="main-content" id={activePage}>
        <header className="topbar">
          <div className="breadcrumb">
            <span>{activeBusiness ? activeBusiness.name : 'Workspace'}</span>
            <span className="breadcrumb-separator">/</span>
            <strong>{titleCase(activePage)}</strong>
          </div>
          <div className="topbar-right">
            <span className="today-label">{new Intl.DateTimeFormat(undefined, { weekday: 'short', month: 'short', day: 'numeric' }).format(new Date())}</span>
            <span className="user-avatar" title={user.email}>{userInitial}</span>
            <button
              type="button"
              className="mobile-signout-button"
              onClick={() => handleLogout()}
            >
              Sign out
            </button>
          </div>
        </header>

        <section className="inbox-content">
          <div className="page-heading">
            <div>
              <div className="eyebrow"><span className="eyebrow-line" /> {activePage === 'inbox' ? 'CUSTOMER CARE' : activePage === 'dashboard' ? 'WORKSPACE OVERVIEW' : 'WORKSPACE SETTINGS'}</div>
              <h1>{activePage === 'inbox' ? 'Complaint inbox' : activePage === 'dashboard' ? 'Dashboard' : 'Settings'}</h1>
              <p className="page-subtitle">
                {activePage === 'inbox'
                  ? 'A clear view of every customer concern in your active workspace.'
                  : activePage === 'dashboard'
                    ? 'A clear picture of customer concerns and how your team is responding.'
                    : 'Keep your business profiles up to date.'}
              </p>
            </div>
            {activePage === 'inbox' && (
              <button
                className="refresh-button"
                type="button"
                onClick={() => setRefreshKey((key) => key + 1)}
                disabled={loading || businessesLoading}
              >
                <Icon name="refresh" size={16} />
                <span>Refresh</span>
              </button>
            )}
          </div>

          {activePage === 'dashboard' ? (
            <DashboardPage
              key={activeBusinessId || 'none'}
              activeBusinessId={activeBusinessId}
              activeBusinessName={activeBusiness?.name || ''}
              onOpenSettings={() => setActivePage('settings')}
            />
          ) : activePage === 'settings' ? (
            <SettingsPage
              key={activeBusinessId || 'none'}
              activeBusinessId={activeBusinessId}
              businesses={businesses}
              onBusinessSaved={handleBusinessSaved}
            />
          ) : (
            <>
              <div className="submit-area">
                <div className="submit-area-top">
                  <div>
                    <strong>Have customer complaints to triage?</strong>
                    <span>
                      {businesses.length > 0
                        ? 'Submit a single complaint or upload a CSV batch for AI analysis.'
                        : 'Create a business profile in Settings before submitting complaints.'}
                    </span>
                  </div>
                  {businesses.length > 0 ? (
                    <div className="submit-area-buttons">
                      <button
                        type="button"
                        className="secondary-button"
                        onClick={() => {
                          setSubmitMode((mode) => (mode === 'bulk' ? null : 'bulk'))
                          setSubmitError('')
                          setSubmitSuccess('')
                        }}
                        aria-expanded={submitMode === 'bulk'}
                        aria-controls="complaint-bulk-form"
                      >
                        {submitMode === 'bulk' ? 'Close CSV upload' : 'Bulk CSV'}
                      </button>
                      <button
                        type="button"
                        className="submit-button"
                        onClick={() => {
                          setSubmitMode((mode) => (mode === 'single' ? null : 'single'))
                          setSubmitError('')
                          setSubmitSuccess('')
                        }}
                        aria-expanded={submitMode === 'single'}
                        aria-controls="complaint-submit-form"
                      >
                        {submitMode === 'single' ? 'Close form' : 'New complaint'}
                      </button>
                    </div>
                  ) : (
                    <button
                      type="button"
                      className="submit-button"
                      onClick={() => setActivePage('settings')}
                    >
                      Create business
                    </button>
                  )}
                </div>
                {submitSuccess && <p className="success-message submit-feedback" role="status">{submitSuccess}</p>}
                {submitMode === 'bulk' && businesses.length > 0 && activeBusinessId && (
                  <BulkCsvForm
                    activeBusinessId={activeBusinessId}
                    activeBusinessName={activeBusiness?.name || ''}
                    onUploadComplete={() => {
                      setPage(1)
                      setRefreshKey((key) => key + 1)
                    }}
                  />
                )}
                {submitMode === 'single' && businesses.length > 0 && (
                  <form id="complaint-submit-form" className="submit-form" onSubmit={submitComplaint}>
                    <div className="form-field">
                      <label htmlFor="business-id">Business</label>
                      <select
                        id="business-id"
                        value={submitBusinessId}
                        onChange={(event) => setSubmitBusinessId(event.target.value)}
                        required
                      >
                        {businesses.map((business) => (
                          <option key={business._id} value={business._id}>
                            {business.name}
                          </option>
                        ))}
                      </select>
                      <span className="field-hint">Only businesses owned by your account can be selected.</span>
                    </div>
                    <div className="form-field">
                      <label htmlFor="complaint-source">Source</label>
                      <select
                        id="complaint-source"
                        value={newSource}
                        onChange={(event) => setNewSource(event.target.value)}
                      >
                        <option value="email">Email</option>
                        <option value="whatsapp">WhatsApp</option>
                        <option value="other">Other</option>
                      </select>
                    </div>
                    <div className="form-field form-field-wide">
                      <label htmlFor="complaint-message">Customer message</label>
                      <textarea
                        id="complaint-message"
                        value={newMessage}
                        onChange={(event) => setNewMessage(event.target.value)}
                        placeholder="Paste the customer’s complaint here…"
                        maxLength={5000}
                        rows={4}
                        required
                      />
                      <span className="field-hint">{newMessage.length}/5000 characters</span>
                    </div>
                    {submitError && <p className="form-error form-field-wide" role="alert">{submitError}</p>}
                    <div className="submit-form-actions form-field-wide">
                      <span className="field-hint">The generated reply is a draft for your review.</span>
                      <button type="submit" className="submit-button" disabled={submitting || !newMessage.trim() || !submitBusinessId.trim()}>
                        {submitting ? 'Analyzing…' : 'Analyze complaint'}
                      </button>
                    </div>
                  </form>
                )}
              </div>

              <section className="inbox-panel" aria-label="Complaint list">
                <div className="panel-heading">
                  <div className="panel-title-group">
                    <h2>All complaints</h2>
                    <span className="total-pill">{loading || businessesLoading ? '…' : pagination.total}</span>
                  </div>
                  <label className="search-box">
                    <Icon name="search" size={17} />
                    <input
                      ref={searchInputRef}
                      type="search"
                      placeholder="Search complaints..."
                      value={search}
                      onChange={(event) => setSearch(event.target.value)}
                      aria-label="Search complaints"
                    />
                    <kbd>/</kbd>
                  </label>
                </div>

                <div className="filter-toolbar">
                  <div className="filter-label">
                    <span>FILTER BY</span>
                    {activeFilterCount > 0 && <span className="filter-count">{activeFilterCount} active</span>}
                  </div>
                  <div className="filter-controls">
                    <label className="select-wrap">
                      <span className="sr-only">Filter by category</span>
                      <select
                        value={category}
                        onChange={(event) => {
                          setCategory(event.target.value)
                          setPage(1)
                        }}
                      >
                        {categories.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}
                      </select>
                    </label>
                    <label className="select-wrap">
                      <span className="sr-only">Filter by urgency</span>
                      <select
                        value={urgency}
                        onChange={(event) => {
                          setUrgency(event.target.value)
                          setPage(1)
                        }}
                      >
                        {urgencies.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}
                      </select>
                    </label>
                    <label className="select-wrap">
                      <span className="sr-only">Filter by status</span>
                      <select
                        value={status}
                        onChange={(event) => {
                          setStatus(event.target.value)
                          setPage(1)
                        }}
                      >
                        {statuses.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}
                      </select>
                    </label>
                    {activeFilterCount > 0 && (
                      <button
                        className="clear-filters"
                        type="button"
                        onClick={() => {
                          setCategory('')
                          setUrgency('')
                          setStatus('')
                          setPage(1)
                        }}
                      >
                        Clear
                      </button>
                    )}
                  </div>
                </div>

                {businessesError ? (
                  <div className="feedback-state error-state" role="alert">
                    <span className="feedback-icon">!</span>
                    <h3>We couldn’t load your workspaces</h3>
                    <p>{businessesError}</p>
                    <button type="button" className="text-button" onClick={() => setRefreshKey((key) => key + 1)}>Try again</button>
                  </div>
                ) : businessesLoading || loading ? (
                  <div className="feedback-state" role="status">
                    <span className="loading-spinner" />
                    <h3>Loading complaints</h3>
                    <p>Fetching the latest from your workspace…</p>
                  </div>
                ) : !activeBusinessId ? (
                  <div className="feedback-state">
                    <div className="empty-icon"><Icon name="building" size={23} /></div>
                    <h3>No business profile yet</h3>
                    <p>Create a business profile in Settings to start organizing complaints for your workspace.</p>
                    <button type="button" className="text-button" onClick={() => setActivePage('settings')}>
                      Create business profile
                    </button>
                  </div>
                ) : error ? (
                  <div className="feedback-state error-state" role="alert">
                    <span className="feedback-icon">!</span>
                    <h3>We couldn’t load the inbox</h3>
                    <p>{error}</p>
                    <button type="button" className="text-button" onClick={() => setRefreshKey((key) => key + 1)}>Try again</button>
                  </div>
                ) : complaints.length === 0 ? (
                  <div className="feedback-state">
                    <div className="empty-icon"><Icon name="inbox" size={23} /></div>
                    <h3>{debouncedSearch || activeFilterCount ? 'No matching complaints' : 'Your inbox is clear'}</h3>
                    <p>{debouncedSearch || activeFilterCount ? 'Try adjusting your search or filters.' : 'New customer complaints for this business will show up here.'}</p>
                    {(search || debouncedSearch || activeFilterCount > 0) && (
                      <button
                        type="button"
                        className="text-button"
                        onClick={() => {
                          setSearch('')
                          setDebouncedSearch('')
                          setCategory('')
                          setUrgency('')
                          setStatus('')
                          setPage(1)
                        }}
                      >
                        Clear search and filters
                      </button>
                    )}
                  </div>
                ) : (
                  <div className="complaint-list">
                    {complaints.map((complaint) => (
                      <ComplaintCard
                        key={complaint._id || complaint.id}
                        complaint={complaint}
                        onComplaintUpdated={updateComplaintInList}
                        onComplaintDeleted={deleteComplaintFromList}
                      />
                    ))}
                  </div>
                )}

                {!businessesLoading && !loading && !error && complaints.length > 0 && (
                  <div className="list-footer">
                    <span>
                      Showing{' '}
                      <strong>
                        {(pagination.page - 1) * pagination.limit + 1}–
                        {(pagination.page - 1) * pagination.limit + complaints.length}
                      </strong>{' '}
                      of <strong>{pagination.total}</strong> complaint{pagination.total === 1 ? '' : 's'}
                      {debouncedSearch && <> matching <strong>“{debouncedSearch}”</strong></>}
                    </span>
                    {pagination.totalPages > 1 && (
                      <div className="pagination-controls">
                        <button
                          type="button"
                          className="secondary-button"
                          onClick={() => setPage((current) => Math.max(1, current - 1))}
                          disabled={!pagination.hasPrevPage}
                        >
                          Previous
                        </button>
                        <span className="pagination-page">
                          Page {pagination.page} of {pagination.totalPages}
                        </span>
                        <button
                          type="button"
                          className="secondary-button"
                          onClick={() => setPage((current) => current + 1)}
                          disabled={!pagination.hasNextPage}
                        >
                          Next
                        </button>
                      </div>
                    )}
                  </div>
                )}
              </section>
            </>
          )}
          <footer className="page-footer"><span>COMPLIQ</span><span>Customer conversations, handled thoughtfully.</span></footer>
        </section>
      </main>
    </div>
  )
}

export default App
