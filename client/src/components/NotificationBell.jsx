import { useCallback, useEffect, useRef, useState } from 'react'
import { api } from '../api'
import { formatDate } from '../constants'
import { Icon } from './Icon'

const KIND_LABELS = {
  urgent_complaint: 'Urgent',
  abuse_complaint: 'Abuse',
  sla_overdue: 'Overdue',
}

export function NotificationBell({ activeBusinessId, refreshSignal = 0, onOpenInbox }) {
  const [open, setOpen] = useState(false)
  const [notifications, setNotifications] = useState([])
  const [unreadCount, setUnreadCount] = useState(0)
  const [loading, setLoading] = useState(false)
  const containerRef = useRef(null)

  const loadNotifications = useCallback(async () => {
    try {
      const params = { limit: 20 }
      if (activeBusinessId) params.businessId = activeBusinessId
      const response = await api.get('/notifications', { params })
      if (Array.isArray(response.data?.notifications)) {
        setNotifications(response.data.notifications)
        setUnreadCount(Number(response.data.unreadCount) || 0)
      }
    } catch {
      // Non-blocking background poll.
    }
  }, [activeBusinessId])

  useEffect(() => {
    const controller = new AbortController()
    let active = true

    async function fetchLatest() {
      try {
        const params = { limit: 20 }
        if (activeBusinessId) params.businessId = activeBusinessId
        const response = await api.get('/notifications', {
          params,
          signal: controller.signal,
        })
        if (active && Array.isArray(response.data?.notifications)) {
          setNotifications(response.data.notifications)
          setUnreadCount(Number(response.data.unreadCount) || 0)
        }
      } catch {
        // Non-blocking background poll.
      }
    }

    fetchLatest()
    const timer = window.setInterval(fetchLatest, 30_000)
    return () => {
      active = false
      controller.abort()
      window.clearInterval(timer)
    }
  }, [activeBusinessId, refreshSignal])

  useEffect(() => {
    if (!open) return undefined
    function handleOutsideClick(event) {
      if (containerRef.current && !containerRef.current.contains(event.target)) {
        setOpen(false)
      }
    }
    document.addEventListener('mousedown', handleOutsideClick)
    return () => document.removeEventListener('mousedown', handleOutsideClick)
  }, [open])

  async function toggleOpen() {
    const next = !open
    setOpen(next)
    if (next) {
      setLoading(true)
      await loadNotifications()
      setLoading(false)
    }
  }

  async function markRead(id) {
    try {
      await api.post(`/notifications/${encodeURIComponent(id)}/read`)
      setNotifications((items) =>
        items.map((item) =>
          item.id === id ? { ...item, readAt: new Date().toISOString() } : item,
        ),
      )
      setUnreadCount((count) => Math.max(0, count - 1))
    } catch {
      // Ignore transient errors.
    }
  }

  async function markAllRead() {
    try {
      await api.post(
        '/notifications/read-all',
        activeBusinessId ? { businessId: activeBusinessId } : {},
      )
      const now = new Date().toISOString()
      setNotifications((items) =>
        items.map((item) => (item.readAt ? item : { ...item, readAt: now })),
      )
      setUnreadCount(0)
    } catch {
      // Ignore transient errors.
    }
  }

  return (
    <div className="notif-wrap" ref={containerRef}>
      <button
        type="button"
        className={`notif-trigger ${unreadCount > 0 ? 'has-unread' : ''}`}
        aria-label={unreadCount > 0 ? `Alerts (${unreadCount} unread)` : 'Alerts'}
        aria-expanded={open}
        onClick={toggleOpen}
      >
        <Icon name="bell" size={16} />
        {unreadCount > 0 && (
          <span className="notif-badge">{unreadCount > 99 ? '99+' : unreadCount}</span>
        )}
      </button>

      {open && (
        <div className="notif-dropdown" role="dialog" aria-label="Notifications">
          <div className="notif-head">
            <strong>Alerts{unreadCount > 0 ? ` (${unreadCount})` : ''}</strong>
            {unreadCount > 0 && (
              <button type="button" className="text-button" onClick={markAllRead}>
                Mark all read
              </button>
            )}
          </div>

          {loading ? (
            <p className="notif-empty">Checking alerts…</p>
          ) : notifications.length === 0 ? (
            <p className="notif-empty">No urgent, abuse, or overdue alerts yet.</p>
          ) : (
            <ul className="notif-list">
              {notifications.map((item) => (
                <li
                  key={item.id}
                  className={`notif-item ${item.readAt ? 'is-read' : 'is-unread'}`}
                >
                  <button
                    type="button"
                    className="notif-item-btn"
                    onClick={() => {
                      if (!item.readAt) markRead(item.id)
                      setOpen(false)
                      if (onOpenInbox) onOpenInbox()
                    }}
                  >
                    <div className="notif-item-top">
                      <span className={`notif-kind notif-kind-${item.kind}`}>
                        {KIND_LABELS[item.kind] || 'Alert'}
                      </span>
                      <span className="notif-time">{formatDate(item.createdAt)}</span>
                    </div>
                    <strong>{item.title}</strong>
                    <p>{item.message}</p>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </div>
  )
}
