import { useEffect, useState } from 'react'
import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  Legend,
  Line,
  LineChart,
  Pie,
  PieChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts'
import { api, getRequestErrorMessage, isDashboardStats } from '../api'
import {
  categories,
  categoryColors,
  chartTooltipStyle,
  formatDurationMinutes,
  sentiments,
  statuses,
  urgencies,
} from '../constants'
import { Icon } from './Icon'

const DATE_RANGES = [
  { value: null, label: 'All time' },
  { value: 7, label: 'Last 7d' },
  { value: 30, label: 'Last 30d' },
]

function formatShortDateLabel(isoDate) {
  if (!isoDate) return ''
  const parts = String(isoDate).split('-')
  if (parts.length !== 3) return isoDate
  return `${parts[1]}/${parts[2]}`
}

export function DashboardPage({
  activeBusinessId,
  activeBusinessName,
  onOpenSettings,
  onOpenInbox,
}) {
  const [stats, setStats] = useState(null)
  const [llmStats, setLlmStats] = useState(null)
  const [days, setDays] = useState(null)
  const [exporting, setExporting] = useState(false)
  const [exportError, setExportError] = useState('')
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
        const statsParams = { businessId: activeBusinessId }
        if (days) statsParams.days = days
        const [statsRes, llmRes] = await Promise.all([
          api.get('/stats', {
            params: statsParams,
            signal: controller.signal,
          }),
          api
            .get('/stats/llm', {
              params: { businessId: activeBusinessId, days: days || 30 },
              signal: controller.signal,
            })
            .catch(() => null),
        ])
        if (!isDashboardStats(statsRes.data)) {
          throw new Error('The server returned invalid dashboard statistics.')
        }
        setStats(statsRes.data)
        if (llmRes?.data && Number.isInteger(llmRes.data.totalCalls)) {
          setLlmStats(llmRes.data)
        }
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
  }, [activeBusinessId, days, refreshKey])

  async function handleExportCsv() {
    if (!activeBusinessId) return
    setExporting(true)
    setExportError('')
    try {
      const params = { businessId: activeBusinessId }
      if (days) params.days = days
      const response = await api.get('/complaints/export', {
        params,
        responseType: 'blob',
      })
      const blob = new Blob([response.data], { type: 'text/csv;charset=utf-8;' })
      const url = window.URL.createObjectURL(blob)
      const link = document.createElement('a')
      link.href = url
      link.download = `compliq-complaints${days ? `-${days}d` : ''}.csv`
      document.body.appendChild(link)
      link.click()
      link.remove()
      window.URL.revokeObjectURL(url)
    } catch (requestError) {
      setExportError(
        getRequestErrorMessage(requestError, 'Could not export complaints CSV.'),
      )
    } finally {
      setExporting(false)
    }
  }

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
  const channelData = [
    { name: 'Email', count: stats?.byChannel?.email || 0, color: '#6b8ea8' },
    { name: 'WhatsApp', count: stats?.byChannel?.whatsapp || 0, color: '#5c946e' },
    { name: 'Other', count: stats?.byChannel?.other || 0, color: '#9ca89c' },
  ]
  const trendData = Array.isArray(stats?.trend)
    ? stats.trend.map((point) => ({
      ...point,
      label: formatShortDateLabel(point.date),
    }))
    : []
  const hasComplaints = (stats?.total || 0) > 0

  return (
    <div className="dashboard-content">
      <div className="dashboard-toolbar">
        <p>
          Insights for {activeBusinessName || 'your active workspace'}
          {days ? ` · Last ${days} days` : ' · All time'}.
        </p>
        <div className="dashboard-toolbar-actions">
          <div className="date-range-group" role="group" aria-label="Date range filter">
            {DATE_RANGES.map((option) => (
              <button
                key={String(option.value)}
                type="button"
                className={`range-pill ${days === option.value ? 'active' : ''}`}
                onClick={() => setDays(option.value)}
                disabled={loading}
              >
                {option.label}
              </button>
            ))}
          </div>
          <button
            type="button"
            className="secondary-button export-button"
            onClick={handleExportCsv}
            disabled={exporting || loading}
          >
            <Icon name="download" size={15} />
            <span>{exporting ? 'Exporting…' : 'Export CSV'}</span>
          </button>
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
      </div>

      {exportError && (
        <p className="form-error" role="alert">{exportError}</p>
      )}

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

          {!loading && (stats.overdue || 0) > 0 && (
            <div className="sla-overdue-banner" role="alert">
              <div className="sla-overdue-copy">
                <Icon name="alert" size={18} />
                <div>
                  <strong>
                    {stats.overdue} overdue {stats.overdue === 1 ? 'complaint' : 'complaints'} past SLA target
                  </strong>
                  <span>
                    {stats.responseOverdue || 0} awaiting first response · {stats.resolutionOverdue || 0} past resolution target
                  </span>
                </div>
              </div>
              {onOpenInbox && (
                <button
                  type="button"
                  className="secondary-button"
                  onClick={onOpenInbox}
                >
                  Review in Inbox
                </button>
              )}
            </div>
          )}

          {!loading && (
            <section className="llm-telemetry-strip sla-metrics-strip" aria-label="SLA and response-time metrics">
              <div className="llm-telemetry-head">
                <span className="stat-label">SLA &amp; RESPONSE TIMES</span>
                <span className="stat-footnote">Tracked from complaint intake to first reply &amp; resolution</span>
              </div>
              <div className="llm-telemetry-metrics">
                <div className={(stats.overdue || 0) > 0 ? 'sla-metric-overdue' : ''}>
                  <strong>{stats.overdue || 0}</strong>
                  <span>Overdue now</span>
                </div>
                <div>
                  <strong>{formatDurationMinutes(stats.avgFirstResponseMinutes)}</strong>
                  <span>Avg first response</span>
                </div>
                <div>
                  <strong>{formatDurationMinutes(stats.avgResolutionMinutes)}</strong>
                  <span>Avg resolution time</span>
                </div>
                <div>
                  <strong>
                    {stats.slaComplianceRate !== null && stats.slaComplianceRate !== undefined
                      ? `${stats.slaComplianceRate}%`
                      : '—'}
                  </strong>
                  <span>SLA compliance</span>
                </div>
              </div>
            </section>
          )}

          {llmStats && !loading && (
            <section className="llm-telemetry-strip" aria-label="AI usage telemetry">
              <div className="llm-telemetry-head">
                <span className="stat-label">AI &amp; LLM TELEMETRY · LAST {days || 30} DAYS</span>
                <span className="stat-footnote">Groq token, latency &amp; estimated cost tracking</span>
              </div>
              <div className="llm-telemetry-metrics">
                <div>
                  <strong>{llmStats.totalCalls}</strong>
                  <span>AI calls ({llmStats.errorCalls} err)</span>
                </div>
                <div>
                  <strong>{llmStats.totalTokens.toLocaleString()}</strong>
                  <span>Total tokens</span>
                </div>
                <div>
                  <strong>{llmStats.avgLatencyMs ? `${Math.round(llmStats.avgLatencyMs)} ms` : '—'}</strong>
                  <span>Avg latency</span>
                </div>
                <div>
                  <strong>${Number(llmStats.estimatedCostUsd || 0).toFixed(4)}</strong>
                  <span>Est. cost (USD)</span>
                </div>
              </div>
            </section>
          )}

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
                      <XAxis type="number" allowDecimals={false} axisLine={false} tickLine={false} tick={{ fill: '#8b938d', fontSize: 12 }} />
                      <YAxis type="category" dataKey="name" axisLine={false} tickLine={false} tick={{ fill: '#68736b', fontSize: 12 }} width={72} />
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
                      <XAxis dataKey="name" axisLine={false} tickLine={false} tick={{ fill: '#68736b', fontSize: 12 }} />
                      <YAxis allowDecimals={false} axisLine={false} tickLine={false} tick={{ fill: '#8b938d', fontSize: 12 }} />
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
                      <XAxis dataKey="name" axisLine={false} tickLine={false} tick={{ fill: '#68736b', fontSize: 12 }} />
                      <YAxis allowDecimals={false} axisLine={false} tickLine={false} tick={{ fill: '#8b938d', fontSize: 12 }} />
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

              <section className="chart-card chart-card-trend">
                <div className="chart-heading">
                  <div>
                    <h2>Trend over time</h2>
                    <p>Incoming vs. resolved complaints{days ? ` over the last ${days} days` : ' by day'}</p>
                  </div>
                  <span className="chart-mark">05</span>
                </div>
                <div className="chart-area chart-area-status">
                  <ResponsiveContainer width="100%" height="100%">
                    <LineChart data={trendData} margin={{ top: 14, right: 16, bottom: 0, left: -12 }}>
                      <CartesianGrid stroke="#edf0eb" vertical={false} />
                      <XAxis dataKey="label" axisLine={false} tickLine={false} tick={{ fill: '#68736b', fontSize: 12 }} />
                      <YAxis allowDecimals={false} axisLine={false} tickLine={false} tick={{ fill: '#8b938d', fontSize: 12 }} />
                      <Tooltip contentStyle={chartTooltipStyle} />
                      <Legend iconType="circle" iconSize={8} />
                      <Line type="monotone" dataKey="count" name="Complaints" stroke="#4f7a3e" strokeWidth={2.5} dot={{ r: 3 }} activeDot={{ r: 5 }} />
                      <Line type="monotone" dataKey="resolved" name="Resolved" stroke="#6b8ea8" strokeWidth={2} dot={{ r: 3 }} activeDot={{ r: 5 }} />
                    </LineChart>
                  </ResponsiveContainer>
                </div>
              </section>

              <section className="chart-card">
                <div className="chart-heading">
                  <div><h2>Channel breakdown</h2><p>Email vs. WhatsApp vs. other sources</p></div>
                  <span className="chart-mark">06</span>
                </div>
                <div className="chart-area chart-area-status">
                  <ResponsiveContainer width="100%" height="100%">
                    <BarChart data={channelData} margin={{ top: 14, right: 8, bottom: 0, left: -18 }}>
                      <CartesianGrid stroke="#edf0eb" vertical={false} />
                      <XAxis dataKey="name" axisLine={false} tickLine={false} tick={{ fill: '#68736b', fontSize: 12 }} />
                      <YAxis allowDecimals={false} axisLine={false} tickLine={false} tick={{ fill: '#8b938d', fontSize: 12 }} />
                      <Tooltip contentStyle={chartTooltipStyle} cursor={{ fill: '#f5f7f3' }} />
                      <Bar dataKey="count" name="Complaints" radius={[5, 5, 0, 0]} barSize={38}>
                        {channelData.map((entry) => (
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

export default DashboardPage
