import test from 'node:test'
import assert from 'node:assert/strict'
import {
  HEALTH_URL,
  getRequestErrorMessage,
  isBusiness,
  isComplaint,
  isDashboardStats,
  isPagination,
  isUser,
} from '../src/api.js'
import { formatDate, titleCase } from '../src/constants.js'

test('derives HEALTH_URL cleanly from API_BASE_URL', () => {
  assert.equal(HEALTH_URL.endsWith('/health'), true)
  assert.equal(HEALTH_URL.includes('/api/health'), false)
})

test('validates user, business, complaint, pagination, and stats shapes', () => {
  assert.equal(
    isUser({ id: '1', name: 'Maya', email: 'maya@example.com', role: 'owner' }),
    true,
  )
  assert.equal(isUser({ id: '1', name: 'Maya' }), false)

  assert.equal(
    isBusiness({ _id: 'b1', name: 'Cafe', industry: 'Food', refundPolicy: '14 days' }),
    true,
  )
  assert.equal(isBusiness({ _id: 'b1', name: 'Cafe', refundPolicy: 123 }), false)

  assert.equal(
    isComplaint({ _id: 'c1', message: 'Late order', replyStatus: 'approved' }),
    true,
  )
  assert.equal(isComplaint({ _id: 'c1' }), false)

  assert.equal(
    isPagination({
      page: 1,
      limit: 20,
      total: 45,
      totalPages: 3,
      hasNextPage: true,
      hasPrevPage: false,
    }),
    true,
  )
  assert.equal(isPagination({ page: 0, limit: 20, total: 0, totalPages: 0 }), false)

  assert.equal(
    isDashboardStats({
      total: 5,
      unresolved: 3,
      urgent: 1,
      byCategory: { refund: 2, delay: 1, abuse: 1, other: 1 },
      byPriority: { low: 1, normal: 2, high: 1, urgent: 1 },
      byStatus: { new: 2, in_review: 1, resolved: 2 },
      bySentiment: { positive: 1, neutral: 1, negative: 3 },
    }),
    true,
  )
  assert.equal(isDashboardStats({ total: -1 }), false)
})

test('formats dates, titles, and request error messages', () => {
  assert.equal(titleCase('in_review'), 'In Review')
  assert.equal(formatDate(null), 'Date unavailable')
  assert.equal(formatDate('not-a-date'), 'Date unavailable')
  assert.notEqual(formatDate('2026-12-01T10:30:00Z'), 'Date unavailable')

  assert.equal(
    getRequestErrorMessage({ response: { data: { message: 'Invalid token' } } }, 'Fallback'),
    'Invalid token',
  )
  assert.equal(
    getRequestErrorMessage(new Error('Schema mismatch'), 'Fallback'),
    'Schema mismatch',
  )
  assert.equal(getRequestErrorMessage({}, 'Fallback'), 'Fallback')
})
