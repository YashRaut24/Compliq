import axios from 'axios'

export const API_BASE_URL = (import.meta.env?.VITE_API_BASE_URL || 'http://localhost:3000/api')
  .trim()
  .replace(/\/+$/, '')

export const HEALTH_URL = (() => {
  if (API_BASE_URL.endsWith('/api')) {
    return `${API_BASE_URL.slice(0, -4)}/health`
  }
  return `${API_BASE_URL}/health`
})()

export const LEGACY_AUTH_TOKEN_KEY = 'compliq.authToken'
export const ACTIVE_BUSINESS_KEY = 'compliq.activeBusinessId'

export function clearLegacyStoredAuthToken() {
  try {
    window.localStorage.removeItem(LEGACY_AUTH_TOKEN_KEY)
  } catch {
    // Ignore storage access errors.
  }
}

export function getStoredBusinessId() {
  try {
    return window.localStorage.getItem(ACTIVE_BUSINESS_KEY) || ''
  } catch {
    return ''
  }
}

export function setStoredBusinessId(businessId) {
  try {
    if (businessId) {
      window.localStorage.setItem(ACTIVE_BUSINESS_KEY, businessId)
    } else {
      window.localStorage.removeItem(ACTIVE_BUSINESS_KEY)
    }
    return true
  } catch {
    return false
  }
}

let unauthorizedHandler = null
let activeRefreshPromise = null

export function setUnauthorizedHandler(handler) {
  unauthorizedHandler = handler
}

const SKIP_REFRESH_PATHS = [
  '/auth/login',
  '/auth/register',
  '/auth/refresh',
  '/auth/logout',
  '/auth/forgot-password',
  '/auth/reset-password',
  '/auth/verify-email',
]

function shouldSkipRefresh(requestUrl) {
  return SKIP_REFRESH_PATHS.some((path) => requestUrl.includes(path))
}

const refreshClient = axios.create({
  baseURL: API_BASE_URL,
  withCredentials: true,
})

export const api = axios.create({
  baseURL: API_BASE_URL,
  withCredentials: true,
})

async function refreshSessionOnce() {
  if (!activeRefreshPromise) {
    activeRefreshPromise = refreshClient
      .post('/auth/refresh')
      .finally(() => {
        activeRefreshPromise = null
      })
  }
  return activeRefreshPromise
}

api.interceptors.response.use(
  (response) => response,
  async (error) => {
    const status = error?.response?.status
    const config = error?.config
    const requestUrl = String(config?.url || '')

    if (
      status !== 401 ||
      !config ||
      shouldSkipRefresh(requestUrl)
    ) {
      return Promise.reject(error)
    }

    if (!config._authRetried) {
      config._authRetried = true
      try {
        await refreshSessionOnce()
        return api.request(config)
      } catch {
        if (typeof unauthorizedHandler === 'function') {
          unauthorizedHandler()
        }
        return Promise.reject(error)
      }
    }

    if (typeof unauthorizedHandler === 'function') {
      unauthorizedHandler()
    }

    return Promise.reject(error)
  },
)

export function getRequestErrorMessage(error, fallback) {
  const apiMessage = error?.response?.data?.message
  if (typeof apiMessage === 'string' && apiMessage) return apiMessage
  if (!axios.isAxiosError(error) && error instanceof Error && error.message) {
    return error.message
  }
  return fallback
}

export function isUser(value) {
  return (
    value !== null &&
    typeof value === 'object' &&
    typeof value.id === 'string' &&
    typeof value.name === 'string' &&
    typeof value.email === 'string' &&
    typeof value.role === 'string' &&
    (value.emailVerified === undefined || typeof value.emailVerified === 'boolean')
  )
}

export function isBusiness(value) {
  return (
    value !== null &&
    typeof value === 'object' &&
    typeof value._id === 'string' &&
    typeof value.name === 'string' &&
    (value.industry === undefined || typeof value.industry === 'string') &&
    (value.refundPolicy === undefined || typeof value.refundPolicy === 'string')
  )
}

export function isComplaint(value) {
  return (
    value !== null &&
    typeof value === 'object' &&
    (typeof value._id === 'string' || typeof value.id === 'string') &&
    typeof value.message === 'string' &&
    ['issueType', 'source', 'customerContact', 'replyDraft', 'replyStatus'].every(
      (key) => value[key] === undefined || typeof value[key] === 'string',
    )
  )
}

export function isPagination(value) {
  return (
    value !== null &&
    typeof value === 'object' &&
    Number.isInteger(value.page) &&
    value.page >= 1 &&
    Number.isInteger(value.limit) &&
    value.limit >= 1 &&
    Number.isInteger(value.total) &&
    value.total >= 0 &&
    Number.isInteger(value.totalPages) &&
    value.totalPages >= 0 &&
    typeof value.hasNextPage === 'boolean' &&
    typeof value.hasPrevPage === 'boolean'
  )
}

function isCountRecord(value, keys) {
  return (
    value !== null &&
    typeof value === 'object' &&
    keys.every((key) => Number.isInteger(value[key]) && value[key] >= 0)
  )
}

export function isDashboardStats(value) {
  return (
    value !== null &&
    typeof value === 'object' &&
    Number.isInteger(value.total) &&
    value.total >= 0 &&
    Number.isInteger(value.unresolved) &&
    value.unresolved >= 0 &&
    Number.isInteger(value.urgent) &&
    value.urgent >= 0 &&
    (value.overdue === undefined || (Number.isInteger(value.overdue) && value.overdue >= 0)) &&
    (value.avgFirstResponseMinutes === undefined ||
      value.avgFirstResponseMinutes === null ||
      Number.isFinite(value.avgFirstResponseMinutes)) &&
    (value.avgResolutionMinutes === undefined ||
      value.avgResolutionMinutes === null ||
      Number.isFinite(value.avgResolutionMinutes)) &&
    (value.slaComplianceRate === undefined ||
      value.slaComplianceRate === null ||
      Number.isFinite(value.slaComplianceRate)) &&
    (value.byChannel === undefined || isCountRecord(value.byChannel, ['email', 'whatsapp', 'other'])) &&
    (value.trend === undefined || Array.isArray(value.trend)) &&
    isCountRecord(value.byCategory, ['refund', 'delay', 'abuse', 'other']) &&
    isCountRecord(value.byPriority, ['low', 'normal', 'high', 'urgent']) &&
    isCountRecord(value.byStatus, ['new', 'in_review', 'resolved']) &&
    isCountRecord(value.bySentiment, ['positive', 'neutral', 'negative'])
  )
}

const VALID_BULK_JOB_STATUSES = [
  'queued',
  'processing',
  'completed',
  'completed_with_errors',
  'failed',
  'cancelled',
]

export function isBulkImportJob(value) {
  return (
    value !== null &&
    typeof value === 'object' &&
    typeof value.id === 'string' &&
    VALID_BULK_JOB_STATUSES.includes(value.status) &&
    Number.isInteger(value.total) &&
    value.total >= 0 &&
    Number.isInteger(value.processed) &&
    value.processed >= 0 &&
    Number.isInteger(value.succeeded) &&
    value.succeeded >= 0 &&
    Number.isInteger(value.failed) &&
    value.failed >= 0 &&
    Array.isArray(value.results)
  )
}
