import { useEffect, useState } from 'react'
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
import { api, getRequestErrorMessage, isDashboardStats } from '../api'
import {
  categories,
  categoryColors,
  chartTooltipStyle,
  sentiments,
  statuses,
  urgencies,
} from '../constants'
import { Icon } from './Icon'

export function DashboardPage({ activeBusinessId, activeBusinessName, onOpenSettings }) {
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

export default DashboardPage
