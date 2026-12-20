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

export const AUTH_TOKEN_KEY = 'compliq.authToken'
export const ACTIVE_BUSINESS_KEY = 'compliq.activeBusinessId'

export function getStoredAuthToken() {
  try {
    return window.localStorage.getItem(AUTH_TOKEN_KEY) || ''
  } catch {
    return ''
  }
}

export function setStoredAuthToken(token) {
  try {
    if (token) {
      window.localStorage.setItem(AUTH_TOKEN_KEY, token)
    } else {
      window.localStorage.removeItem(AUTH_TOKEN_KEY)
    }
    return true
  } catch {
    return false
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

export function setUnauthorizedHandler(handler) {
  unauthorizedHandler = handler
}

export const api = axios.create({
  baseURL: API_BASE_URL,
})

api.interceptors.request.use((config) => {
  const token = getStoredAuthToken()
  if (token) {
    config.headers = config.headers || {}
    config.headers.Authorization = `Bearer ${token}`
  }
  return config
})

api.interceptors.response.use(
  (response) => response,
  (error) => {
    const status = error?.response?.status
    const requestUrl = String(error?.config?.url || '')
    const isAuthAttempt =
      requestUrl.includes('/auth/login') || requestUrl.includes('/auth/register')

    if (status === 401 && !isAuthAttempt && typeof unauthorizedHandler === 'function') {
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
    typeof value.role === 'string'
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
    isCountRecord(value.byCategory, ['refund', 'delay', 'abuse', 'other']) &&
    isCountRecord(value.byPriority, ['low', 'normal', 'high', 'urgent']) &&
    isCountRecord(value.byStatus, ['new', 'in_review', 'resolved']) &&
    isCountRecord(value.bySentiment, ['positive', 'neutral', 'negative'])
  )
}
