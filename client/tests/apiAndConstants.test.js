import test from 'node:test'
import assert from 'node:assert/strict'
import {
  HEALTH_URL,
  getRequestErrorMessage,
  isBulkImportJob,
  isBusiness,
  isComplaint,
  isDashboardStats,
  isPagination,
  isUser,
} from '../src/api.js'
import {
  buildMailtoUrl,
  buildWhatsAppUrl,
  formatDate,
  isValidEmail,
  normalizeWhatsAppPhone,
  titleCase,
} from '../src/constants.js'

test('derives HEALTH_URL cleanly from API_BASE_URL', () => {
  assert.equal(HEALTH_URL.endsWith('/health'), true)
  assert.equal(HEALTH_URL.includes('/api/health'), false)
})

test('validates user, business, complaint, pagination, and stats shapes', () => {
  assert.equal(
    isUser({
      id: '1',
      name: 'Maya',
      email: 'maya@example.com',
      role: 'owner',
      emailVerified: true,
    }),
    true,
  )
  assert.equal(
    isUser({
      id: '1',
      name: 'Maya',
      email: 'maya@example.com',
      role: 'owner',
      emailVerified: 'yes',
    }),
    false,
  )
  assert.equal(isUser({ id: '1', name: 'Maya' }), false)

  assert.equal(
    isBusiness({ _id: 'b1', name: 'Cafe', industry: 'Food', refundPolicy: '14 days' }),
    true,
  )
  assert.equal(isBusiness({ _id: 'b1', name: 'Cafe', refundPolicy: 123 }), false)

  assert.equal(
    isComplaint({
      _id: 'c1',
      message: 'Late order',
      customerContact: 'maya@example.com',
      replyStatus: 'approved',
    }),
    true,
  )
  assert.equal(
    isComplaint({ _id: 'c1', message: 'Late order', customerContact: 42 }),
    false,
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

  assert.equal(
    isBulkImportJob({
      id: 'j1',
      status: 'processing',
      total: 10,
      processed: 4,
      succeeded: 3,
      failed: 1,
      results: [],
    }),
    true,
  )
  assert.equal(
    isBulkImportJob({
      id: 'j1',
      status: 'unknown',
      total: 10,
      processed: 0,
      succeeded: 0,
      failed: 0,
      results: [],
    }),
    false,
  )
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

test('builds safe mailto and WhatsApp links from customer contact info', () => {
  assert.equal(isValidEmail('maya@example.com'), true)
  assert.equal(isValidEmail('+91 98765 43210'), false)
  assert.equal(normalizeWhatsAppPhone('+91 98765-43210'), '919876543210')
  assert.equal(normalizeWhatsAppPhone('12345'), '')
  assert.equal(normalizeWhatsAppPhone('maya@example.com'), '')

  assert.equal(
    buildMailtoUrl({
      to: 'maya@example.com',
      subject: 'Re: Refund (#123456)',
      body: 'Thanks for reaching out.',
    }),
    'mailto:maya@example.com?subject=Re%3A%20Refund%20(%23123456)&body=Thanks%20for%20reaching%20out.',
  )
  assert.equal(
    buildMailtoUrl({ to: '+91 98765 43210', subject: 'Hello', body: 'Hi' }),
    'mailto:?subject=Hello&body=Hi',
  )

  assert.equal(
    buildWhatsAppUrl({ phone: '+91 98765 43210', text: 'Hello Maya!' }),
    'https://wa.me/919876543210?text=Hello%20Maya!',
  )
  assert.equal(
    buildWhatsAppUrl({ phone: 'maya@example.com', text: 'Hello!' }),
    'https://wa.me/?text=Hello!',
  )
})
