import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useLocation, useNavigate } from 'react-router-dom'
import axios from 'axios'
import {
  api,
  clearLegacyStoredAuthToken,
  getRequestErrorMessage,
  getStoredBusinessId,
  HEALTH_URL,
  isBusiness,
  isComplaint,
  isPagination,
  isUser,
  setStoredBusinessId,
  setUnauthorizedHandler,
} from './api'
import { AuthPage } from './AuthPage'
import { ComplaintCard } from './components/ComplaintCard'
import { Icon } from './components/Icon'
import { SettingsPage } from './components/SettingsPage'
import { NewComplaintPage } from './components/NewComplaintPage'
import { BulkImportPage } from './components/BulkImportPage'
import { InboundPage } from './components/InboundPage'
import { TeamPage } from './components/TeamPage'
import { ThemeToggle } from './components/ThemeToggle'
import { NotificationBell } from './components/NotificationBell'
import { LandingPage } from './LandingPage'
import { PublicComplaintPage } from './PublicComplaintPage'
import { applyTheme, getInitialTheme } from './theme'
import {
  categories,
  COMPLAINTS_PAGE_SIZE,
  emptyPagination,
  sortOptions,
  statuses,
  titleCase,
  urgencies,
} from './constants'
import './App.css'

const DashboardPage = lazy(() => import('./components/DashboardPage'))

function consumeInitialAuthParams() {
  try {
    const url = new URL(window.location.href)
    const verifyEmailToken = url.searchParams.get('verifyEmail')?.trim() || ''
    const resetPasswordToken = url.searchParams.get('resetPassword')?.trim() || ''
    if (verifyEmailToken || resetPasswordToken) {
      url.searchParams.delete('verifyEmail')
      url.searchParams.delete('resetPassword')
      window.history.replaceState({}, '', `${url.pathname}${url.search}${url.hash}`)
    }
    return { verifyEmailToken, resetPasswordToken }
  } catch {
    return { verifyEmailToken: '', resetPasswordToken: '' }
  }
}

const PAGE_ROUTES = {
  inbox: '/inbox',
  new: '/new',
  'bulk-import': '/bulk-import',
  dashboard: '/dashboard',
  inbound: '/inbound',
  team: '/team',
  settings: '/settings',
}

const PAGE_META = {
  inbox: {
    eyebrow: 'CUSTOMER CARE',
    title: 'Complaint inbox',
    subtitle: 'A clear view of every customer concern in your active workspace.',
    label: 'Inbox',
  },
  new: {
    eyebrow: 'INTAKE',
    title: 'New complaint',
    subtitle: 'Analyze a single customer message with AI triage and policy guardrails.',
    label: 'New complaint',
  },
  'bulk-import': {
    eyebrow: 'INTAKE',
    title: 'Bulk CSV import',
    subtitle: 'Queue up to 100 complaints in the background with live progress polling.',
    label: 'Bulk CSV',
  },
  dashboard: {
    eyebrow: 'WORKSPACE OVERVIEW',
    title: 'Dashboard',
    subtitle: 'Complaint insights, resolution status, and live AI/LLM telemetry.',
    label: 'Dashboard',
  },
  inbound: {
    eyebrow: 'CONNECTIONS',
    title: 'Inbound & webhooks',
    subtitle: 'Public customer form link and verified Email & WhatsApp webhooks.',
    label: 'Inbound & webhooks',
  },
  team: {
    eyebrow: 'COLLABORATION',
    title: 'Team & roles',
    subtitle: 'Invite teammates, assign tickets, and manage owner/member permissions.',
    label: 'Team & roles',
  },
  settings: {
    eyebrow: 'WORKSPACE SETTINGS',
    title: 'Settings',
    subtitle: 'Keep your business profiles, refund policy, and account security up to date.',
    label: 'Settings',
  },
}

function pageFromPathname(pathname) {
  if (pathname === '/new') return 'new'
  if (pathname === '/bulk-import') return 'bulk-import'
  if (pathname === '/dashboard' || pathname === '/analytics') return 'dashboard'
  if (pathname === '/inbound') return 'inbound'
  if (pathname === '/team') return 'team'
  if (pathname === '/settings') return 'settings'
  return 'inbox'
}

function extractPublicSlug(pathname) {
  const match = String(pathname || '').match(/^\/submit\/([^/]+)\/?$/)
  if (!match) return ''
  try {
    return decodeURIComponent(match[1])
  } catch {
    return match[1]
  }
}

function App() {
  const location = useLocation()
  const navigate = useNavigate()
  const publicSlug = extractPublicSlug(location.pathname)
  const isPublicRoute = Boolean(publicSlug)
  const isAuthRoute = location.pathname === '/login' || location.pathname === '/register'
  const activePage = pageFromPathname(location.pathname)
  const setActivePage = useCallback(
    (nextPage) => {
      navigate(PAGE_ROUTES[nextPage] || '/inbox')
    },
    [navigate],
  )

  const [theme, setTheme] = useState(getInitialTheme)
  useEffect(() => {
    applyTheme(theme)
  }, [theme])
  const toggleTheme = useCallback(() => {
    setTheme((current) => (current === 'dark' ? 'light' : 'dark'))
  }, [])

  const [initialAuthParams] = useState(consumeInitialAuthParams)
  const [resetPasswordToken, setResetPasswordToken] = useState(initialAuthParams.resetPasswordToken)
  const [verifyNotice, setVerifyNotice] = useState({ type: '', text: '' })
  const [resendingVerification, setResendingVerification] = useState(false)

  const [authStatus, setAuthStatus] = useState('checking')
  const [user, setUser] = useState(null)
  const [sessionError, setSessionError] = useState('')
  const [sessionCheckKey, setSessionCheckKey] = useState(0)

  const [health, setHealth] = useState({ state: 'checking', label: 'Checking system status…' })

  const [businesses, setBusinesses] = useState([])
  const [businessesLoading, setBusinessesLoading] = useState(false)
  const [businessesError, setBusinessesError] = useState('')
  const [activeBusinessId, setActiveBusinessId] = useState(getStoredBusinessId)
  const [settingsKey, setSettingsKey] = useState(0)
  const [deliveryCapabilities, setDeliveryCapabilities] = useState({
    email: false,
    whatsapp: false,
  })
  const [teamMembers, setTeamMembers] = useState([])

  const searchInputRef = useRef(null)
  const [complaints, setComplaints] = useState([])
  const [pagination, setPagination] = useState(emptyPagination)
  const [page, setPage] = useState(1)
  const [category, setCategory] = useState('')
  const [urgency, setUrgency] = useState('')
  const [status, setStatus] = useState('')
  const [sort, setSort] = useState('newest')
  const [selectedIds, setSelectedIds] = useState(() => new Set())
  const [bulkWorking, setBulkWorking] = useState(false)
  const [undoToast, setUndoToast] = useState(null)
  const undoTimerRef = useRef(null)
  const [search, setSearch] = useState('')
  const [debouncedSearch, setDebouncedSearch] = useState('')
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')
  const [refreshKey, setRefreshKey] = useState(0)

  const [submitSuccess, setSubmitSuccess] = useState('')

  const resetClientSessionState = useCallback((notice = '') => {
    clearLegacyStoredAuthToken()
    setStoredBusinessId('')
    setUser(null)
    setAuthStatus('unauthenticated')
    setSessionError(notice)
    setBusinesses([])
    setActiveBusinessId('')
    setComplaints([])
    setPagination(emptyPagination)
    setPage(1)
    setSubmitSuccess('')
    setError('')
  }, [])

  const handleLogout = useCallback(async (notice = '', { skipServer = false } = {}) => {
    if (!skipServer) {
      try {
        await api.post('/auth/logout')
      } catch {
        // Proceed with local sign-out even if the network call fails.
      }
    }
    resetClientSessionState(notice)
  }, [resetClientSessionState])

  const handleLogoutAllDevices = useCallback(async () => {
    await api.post('/auth/logout-all')
    resetClientSessionState('Signed out from all devices. Please sign in again.')
  }, [resetClientSessionState])

  const authStatusRef = useRef(authStatus)
  useEffect(() => {
    authStatusRef.current = authStatus
  }, [authStatus])

  useEffect(() => {
    clearLegacyStoredAuthToken()
    setUnauthorizedHandler(() => {
      const wasAuthenticated = authStatusRef.current === 'authenticated'
      resetClientSessionState(
        wasAuthenticated ? 'Your session expired. Please sign in again.' : '',
      )
    })
    return () => setUnauthorizedHandler(null)
  }, [resetClientSessionState])

  useEffect(() => {
    const token = initialAuthParams.verifyEmailToken
    if (!token) return undefined

    let active = true
    async function confirmEmail() {
      try {
        const response = await api.post('/auth/verify-email', { token })
        if (!active) return
        if (isUser(response.data?.user)) {
          setUser((current) => (current ? response.data.user : current))
        }
        setVerifyNotice({
          type: 'success',
          text: response.data?.message || 'Email verified successfully.',
        })
      } catch (requestError) {
        if (!active) return
        setVerifyNotice({
          type: 'error',
          text: getRequestErrorMessage(
            requestError,
            'This verification link is invalid or has expired.',
          ),
        })
      }
    }

    confirmEmail()
    return () => {
      active = false
    }
  }, [initialAuthParams.verifyEmailToken])

  useEffect(() => {
    if (isPublicRoute) return undefined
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
          clearLegacyStoredAuthToken()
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
  }, [sessionCheckKey, isPublicRoute])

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
    if (authStatus !== 'authenticated') return undefined
    const controller = new AbortController()

    async function loadCapabilities() {
      try {
        const response = await api.get('/complaints/delivery-capabilities', {
          signal: controller.signal,
        })
        if (response.data?.capabilities) {
          setDeliveryCapabilities({
            email: Boolean(response.data.capabilities.email),
            whatsapp: Boolean(response.data.capabilities.whatsapp),
          })
        }
      } catch {
        // Non-fatal: manual mailto/wa.me and Mark sent & resolve remain available.
      }
    }

    loadCapabilities()
    return () => controller.abort()
  }, [authStatus])

  useEffect(() => {
    if (authStatus !== 'authenticated' || !activeBusinessId) {
      return undefined
    }
    const controller = new AbortController()

    async function loadTeam() {
      try {
        const response = await api.get(
          `/businesses/${encodeURIComponent(activeBusinessId)}/team`,
          { signal: controller.signal },
        )
        setTeamMembers(Array.isArray(response.data?.members) ? response.data.members : [])
      } catch {
        if (!controller.signal.aborted) setTeamMembers([])
      }
    }

    loadTeam()
    return () => controller.abort()
  }, [authStatus, activeBusinessId, refreshKey])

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
      sort,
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
    sort,
    debouncedSearch,
    page,
    refreshKey,
  ])

  const activeBusiness = useMemo(
    () => businesses.find((item) => item._id === activeBusinessId) || null,
    [businesses, activeBusinessId],
  )

  const activeFilterCount = [category, urgency, status].filter(Boolean).length

  function handleAuthenticated({ user: authenticatedUser }) {
    clearLegacyStoredAuthToken()
    setUser(authenticatedUser)
    setSessionError('')
    setBusinessesLoading(true)
    setAuthStatus('authenticated')
    setActivePage('inbox')
  }

  async function handleResendVerification() {
    setResendingVerification(true)
    setVerifyNotice({ type: '', text: '' })
    try {
      const response = await api.post('/auth/resend-verification')
      setVerifyNotice({
        type: 'success',
        text: response.data?.message || 'Verification email sent. Please check your inbox.',
      })
    } catch (requestError) {
      setVerifyNotice({
        type: 'error',
        text: getRequestErrorMessage(requestError, 'Could not send verification email.'),
      })
    } finally {
      setResendingVerification(false)
    }
  }

  function handleSelectBusiness(nextBusinessId) {
    setActiveBusinessId(nextBusinessId)
    setStoredBusinessId(nextBusinessId)
    setSettingsKey((k) => k + 1)
    setComplaints([])
    setPagination(emptyPagination)
    setPage(1)
    setError('')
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
    setStoredBusinessId(business._id)
    setPage(1)
  }

  function handleBusinessDeleted(deletedId) {
    setBusinesses((current) => {
      const remaining = current.filter((item) => item._id !== deletedId)
      if (activeBusinessId === deletedId) {
        const nextId = remaining[0]?._id || ''
        setActiveBusinessId(nextId)
        setStoredBusinessId(nextId)
        setComplaints([])
        setPagination(emptyPagination)
        setPage(1)
      }
      return remaining
    })
  }

  function handleComplaintCreated(createdBusinessId) {
    if (createdBusinessId && createdBusinessId !== activeBusinessId) {
      handleSelectBusiness(createdBusinessId)
    }
    setPage(1)
    setRefreshKey((key) => key + 1)
    setSubmitSuccess('Complaint submitted. Its analysis and reply draft are ready.')
  }

  async function handleExportFilteredCsv() {
    if (!activeBusinessId) return
    try {
      const params = { businessId: activeBusinessId }
      if (category) params.category = category
      if (urgency) params.urgency = urgency
      if (status) params.status = status
      if (debouncedSearch) params.search = debouncedSearch
      const response = await api.get('/complaints/export', {
        params,
        responseType: 'blob',
      })
      const blob = new Blob([response.data], { type: 'text/csv;charset=utf-8;' })
      const url = window.URL.createObjectURL(blob)
      const link = document.createElement('a')
      link.href = url
      link.download = 'compliq-complaints.csv'
      document.body.appendChild(link)
      link.click()
      link.remove()
      window.URL.revokeObjectURL(url)
    } catch {
      // Non-blocking export failure.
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

  function showUndoToast(ids, label) {
    if (undoTimerRef.current) {
      window.clearTimeout(undoTimerRef.current)
    }
    setUndoToast({ ids, label })
    undoTimerRef.current = window.setTimeout(() => {
      setUndoToast(null)
      undoTimerRef.current = null
    }, 10_000)
  }

  function toggleSelectComplaint(complaintId) {
    setSelectedIds((prev) => {
      const next = new Set(prev)
      if (next.has(complaintId)) {
        next.delete(complaintId)
      } else {
        next.add(complaintId)
      }
      return next
    })
  }

  function toggleSelectAllVisible() {
    const visibleIds = complaints.map((c) => c._id || c.id).filter(Boolean)
    const allSelected = visibleIds.length > 0 && visibleIds.every((cid) => selectedIds.has(cid))
    setSelectedIds((prev) => {
      const next = new Set(prev)
      if (allSelected) {
        visibleIds.forEach((cid) => next.delete(cid))
      } else {
        visibleIds.forEach((cid) => next.add(cid))
      }
      return next
    })
  }

  async function handleBulkAction(action) {
    const ids = Array.from(selectedIds)
    if (ids.length === 0) return
    setBulkWorking(true)
    setError('')
    try {
      await api.post('/complaints/bulk-action', { ids, action })
      setSelectedIds(new Set())
      if (action === 'delete') {
        showUndoToast(ids, `Deleted ${ids.length} ${ids.length === 1 ? 'complaint' : 'complaints'}.`)
      }
      setRefreshKey((key) => key + 1)
    } catch (requestError) {
      setError(getRequestErrorMessage(requestError, 'Bulk action failed.'))
    } finally {
      setBulkWorking(false)
    }
  }

  async function handleUndoDelete() {
    if (!undoToast || !undoToast.ids?.length) return
    const { ids } = undoToast
    if (undoTimerRef.current) {
      window.clearTimeout(undoTimerRef.current)
      undoTimerRef.current = null
    }
    setUndoToast(null)
    try {
      if (ids.length === 1) {
        await api.post(`/complaints/${encodeURIComponent(ids[0])}/restore`)
      } else {
        await api.post('/complaints/bulk-action', { ids, action: 'restore' })
      }
      setRefreshKey((key) => key + 1)
    } catch (requestError) {
      setError(getRequestErrorMessage(requestError, 'Could not restore deleted complaint(s).'))
    }
  }

  function deleteComplaintFromList(deletedId) {
    const remainingOnPage = complaints.length - 1
    setSelectedIds((prev) => {
      const next = new Set(prev)
      next.delete(deletedId)
      return next
    })
    showUndoToast([deletedId], 'Complaint deleted.')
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

  if (isPublicRoute) {
    return (
      <PublicComplaintPage
        slug={publicSlug}
        theme={theme}
        onToggleTheme={toggleTheme}
      />
    )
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
    const showAuthForm = isAuthRoute || Boolean(resetPasswordToken)
    const publicLandingPage =
      location.pathname === '/' ||
      location.pathname === '/home' ||
      location.pathname === '/index'
        ? 'home'
        : location.pathname === '/process'
          ? 'process'
          : location.pathname === '/safety' || location.pathname === '/guardrails'
            ? 'safety'
            : null

    if (!showAuthForm && publicLandingPage && !verifyNotice.text) {
      return (
        <LandingPage
          theme={theme}
          onToggleTheme={toggleTheme}
          page={publicLandingPage}
        />
      )
    }
    return (
      <>
        {sessionError && (
          <div className="session-banner" role="alert">
            {sessionError}
          </div>
        )}
        {verifyNotice.text && (
          <div
            className={`session-banner ${verifyNotice.type === 'success' ? 'session-banner-success' : ''}`}
            role={verifyNotice.type === 'error' ? 'alert' : 'status'}
          >
            {verifyNotice.text}
          </div>
        )}
        <AuthPage
          key={`${location.pathname}-${resetPasswordToken ? 'reset' : 'normal'}`}
          onAuthenticated={handleAuthenticated}
          initialMode={location.pathname === '/register' ? 'register' : 'login'}
          initialResetToken={resetPasswordToken}
          onResetTokenConsumed={() => setResetPasswordToken('')}
          theme={theme}
          onToggleTheme={toggleTheme}
        />
      </>
    )
  }

  const pageMeta = PAGE_META[activePage] || PAGE_META.inbox

  const workspaceName = activeBusiness?.name || (businessesLoading ? 'Loading…' : 'No workspace')
  const userInitial = (user.name || user.email || '?').trim().charAt(0).toUpperCase() || '?'

  return (
    <div className="app-shell">
      <aside className="sidebar">
        <a
          className="brand"
          href="/inbox"
          aria-label="Compliq home"
          onClick={(event) => {
            event.preventDefault()
            setActivePage('inbox')
          }}
        >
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

        <nav className="primary-nav" aria-label="Main navigation">
          <div className="nav-label">COMPLAINTS</div>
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
            className={`nav-item ${activePage === 'new' ? 'active' : ''}`}
            type="button"
            onClick={() => setActivePage('new')}
            aria-current={activePage === 'new' ? 'page' : undefined}
          >
            <Icon name="plus" />
            <span>New complaint</span>
          </button>
          <button
            className={`nav-item ${activePage === 'bulk-import' ? 'active' : ''}`}
            type="button"
            onClick={() => setActivePage('bulk-import')}
            aria-current={activePage === 'bulk-import' ? 'page' : undefined}
          >
            <Icon name="upload" />
            <span>Bulk CSV</span>
          </button>

          <div className="nav-label nav-group-gap">INSIGHTS</div>
          <button
            className={`nav-item ${activePage === 'dashboard' ? 'active' : ''}`}
            type="button"
            onClick={() => setActivePage('dashboard')}
            aria-current={activePage === 'dashboard' ? 'page' : undefined}
          >
            <Icon name="chart" />
            <span>Dashboard</span>
          </button>

          <div className="nav-label nav-group-gap">WORKSPACE</div>
          <button
            className={`nav-item ${activePage === 'inbound' ? 'active' : ''}`}
            type="button"
            onClick={() => setActivePage('inbound')}
            aria-current={activePage === 'inbound' ? 'page' : undefined}
          >
            <Icon name="link" />
            <span>Inbound &amp; webhooks</span>
          </button>
          <button
            className={`nav-item ${activePage === 'team' ? 'active' : ''}`}
            type="button"
            onClick={() => setActivePage('team')}
            aria-current={activePage === 'team' ? 'page' : undefined}
          >
            <Icon name="users" />
            <span>Team &amp; roles</span>
          </button>
          <button
            className={`nav-item ${activePage === 'settings' ? 'active' : ''}`}
            type="button"
            onClick={() => setActivePage('settings')}
            aria-current={activePage === 'settings' ? 'page' : undefined}
          >
            <Icon name="settings" />
            <span>Settings</span>
          </button>
        </nav>

        <div className="sidebar-bottom">
          <div className={`status-indicator status-${health.state}`} title={`API health: ${health.label}`}>
            <span />
            {health.label}
          </div>
          <div className="profile">
            <button
              type="button"
              className="profile-trigger"
              onClick={() => setActivePage('settings')}
              title={`${user.email} — Open Settings`}
            >
              <div className="profile-avatar">{userInitial}</div>
              <div className="profile-copy">
                <strong>{user.name}</strong>
                <span>{titleCase(user.role)}</span>
              </div>
            </button>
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
            <strong>{pageMeta.label}</strong>
          </div>
          <div className="topbar-right">
            <NotificationBell
              activeBusinessId={activeBusinessId}
              refreshSignal={refreshKey}
              onOpenInbox={() => setActivePage('inbox')}
            />
            <ThemeToggle theme={theme} onToggle={toggleTheme} compact />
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
          {user.emailVerified === false && (
            <div className="verify-email-banner" role="status">
              <div>
                <strong>Verify your email address</strong>
                <span>
                  Confirm <code>{user.email}</code> to protect your account and enable recovery.
                </span>
              </div>
              <button
                type="button"
                className="secondary-button"
                onClick={handleResendVerification}
                disabled={resendingVerification}
              >
                {resendingVerification ? 'Sending…' : 'Resend email'}
              </button>
            </div>
          )}
          {verifyNotice.text && (
            <div
              className={`verify-feedback-banner ${verifyNotice.type === 'error' ? 'verify-feedback-error' : 'verify-feedback-success'}`}
              role={verifyNotice.type === 'error' ? 'alert' : 'status'}
            >
              <span>{verifyNotice.text}</span>
              <button
                type="button"
                className="text-button"
                onClick={() => setVerifyNotice({ type: '', text: '' })}
              >
                Dismiss
              </button>
            </div>
          )}
          <div className="page-heading">
            <div>
              <div className="eyebrow"><span className="eyebrow-line" /> {pageMeta.eyebrow}</div>
              <h1>{pageMeta.title}</h1>
              <p className="page-subtitle">{pageMeta.subtitle}</p>
            </div>
            {activePage === 'inbox' && (
              <div className="page-heading-actions">
                {activeBusinessId && (
                  <button
                    className="secondary-button export-button"
                    type="button"
                    onClick={handleExportFilteredCsv}
                    disabled={loading || businessesLoading}
                  >
                    <Icon name="download" size={15} />
                    <span>Export CSV</span>
                  </button>
                )}
                <button
                  className="refresh-button"
                  type="button"
                  onClick={() => setRefreshKey((key) => key + 1)}
                  disabled={loading || businessesLoading}
                >
                  <Icon name="refresh" size={16} />
                  <span>Refresh</span>
                </button>
              </div>
            )}
          </div>

          {activePage === 'dashboard' ? (
            <Suspense
              fallback={(
                <div className="feedback-state dashboard-loading" role="status">
                  <span className="loading-spinner" />
                  <h3>Loading dashboard</h3>
                  <p>Preparing charts…</p>
                </div>
              )}
            >
              <DashboardPage
                key={activeBusinessId || 'none'}
                activeBusinessId={activeBusinessId}
                activeBusinessName={activeBusiness?.name || ''}
                onOpenSettings={() => setActivePage('settings')}
                onOpenInbox={() => setActivePage('inbox')}
              />
            </Suspense>
          ) : activePage === 'new' ? (
            <NewComplaintPage
              businesses={businesses}
              activeBusinessId={activeBusinessId}
              onComplaintCreated={handleComplaintCreated}
              onOpenSettings={() => setActivePage('settings')}
              onOpenInbox={() => setActivePage('inbox')}
            />
          ) : activePage === 'bulk-import' ? (
            <BulkImportPage
              activeBusinessId={activeBusinessId}
              activeBusinessName={activeBusiness?.name || ''}
              onUploadComplete={() => {
                setPage(1)
                setRefreshKey((key) => key + 1)
              }}
              onOpenSettings={() => setActivePage('settings')}
            />
          ) : activePage === 'inbound' ? (
            <InboundPage
              activeBusinessId={activeBusinessId}
              activeBusinessName={activeBusiness?.name || ''}
              onOpenSettings={() => setActivePage('settings')}
            />
          ) : activePage === 'team' ? (
            <TeamPage
              activeBusinessId={activeBusinessId}
              activeBusinessName={activeBusiness?.name || ''}
              onOpenSettings={() => setActivePage('settings')}
              onTeamChanged={() => setRefreshKey((key) => key + 1)}
            />
          ) : activePage === 'settings' ? (
            <SettingsPage
              key={settingsKey}
              activeBusinessId={activeBusinessId}
              businesses={businesses}
              onBusinessSaved={handleBusinessSaved}
              onBusinessDeleted={handleBusinessDeleted}
              user={user}
              onUserUpdated={(updatedUser) => setUser(updatedUser)}
              onResendVerification={handleResendVerification}
              resendingVerification={resendingVerification}
              onLogoutAllDevices={handleLogoutAllDevices}
            />
          ) : (
            <>
              <div className="submit-area">
                <div className="submit-area-top">
                  <div>
                    <strong>Have customer complaints to triage?</strong>
                    <span>
                      {businesses.length > 0
                        ? 'Submit a complaint, upload a CSV batch, or share your public intake link.'
                        : 'Create a business profile in Settings before submitting complaints.'}
                    </span>
                  </div>
                  {businesses.length > 0 ? (
                    <div className="submit-area-buttons">
                      <button
                        type="button"
                        className="secondary-button"
                        onClick={() => setActivePage('inbound')}
                      >
                        Public link
                      </button>
                      <button
                        type="button"
                        className="secondary-button"
                        onClick={() => setActivePage('bulk-import')}
                      >
                        Bulk CSV
                      </button>
                      <button
                        type="button"
                        className="submit-button"
                        onClick={() => setActivePage('new')}
                      >
                        New complaint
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
                    <label className="select-wrap">
                      <span className="sr-only">Sort complaints</span>
                      <select
                        aria-label="Sort complaints"
                        value={sort}
                        onChange={(event) => {
                          setSort(event.target.value)
                          setPage(1)
                        }}
                      >
                        {sortOptions.map((option) => (
                          <option key={option.value} value={option.value}>
                            {option.label}
                          </option>
                        ))}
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
                  <>
                    {undoToast && (
                      <div className="undo-toast" role="status">
                        <span>{undoToast.label}</span>
                        <div className="undo-toast-actions">
                          <button type="button" className="undo-btn" onClick={handleUndoDelete}>
                            Undo
                          </button>
                          <button
                            type="button"
                            className="text-button"
                            onClick={() => setUndoToast(null)}
                          >
                            Dismiss
                          </button>
                        </div>
                      </div>
                    )}
                    <div className="bulk-action-bar">
                      <label className="bulk-select-all">
                        <input
                          type="checkbox"
                          checked={
                            complaints.length > 0 &&
                            complaints.every((c) => selectedIds.has(c._id || c.id))
                          }
                          onChange={toggleSelectAllVisible}
                        />
                        <span>
                          {selectedIds.size > 0
                            ? `${selectedIds.size} selected`
                            : 'Select all on page'}
                        </span>
                      </label>
                      {selectedIds.size > 0 && (
                        <div className="bulk-action-buttons">
                          <button
                            type="button"
                            className="secondary-button"
                            disabled={bulkWorking}
                            onClick={() => handleBulkAction('resolve')}
                          >
                            Mark resolved
                          </button>
                          <button
                            type="button"
                            className="danger-button"
                            disabled={bulkWorking}
                            onClick={() => handleBulkAction('delete')}
                          >
                            Delete selected
                          </button>
                          <button
                            type="button"
                            className="text-button"
                            disabled={bulkWorking}
                            onClick={() => setSelectedIds(new Set())}
                          >
                            Clear
                          </button>
                        </div>
                      )}
                    </div>
                    <div className="complaint-list">
                      {complaints.map((complaint) => {
                        const cid = complaint._id || complaint.id
                        return (
                          <ComplaintCard
                            key={cid}
                            complaint={complaint}
                            deliveryCapabilities={deliveryCapabilities}
                            teamMembers={teamMembers}
                            replyTemplates={activeBusiness?.replyTemplates || []}
                            selected={selectedIds.has(cid)}
                            onToggleSelect={toggleSelectComplaint}
                            onComplaintUpdated={updateComplaintInList}
                            onComplaintDeleted={deleteComplaintFromList}
                          />
                        )
                      })}
                    </div>
                  </>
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
