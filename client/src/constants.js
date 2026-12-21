export const categories = [
  { value: '', label: 'All categories' },
  { value: 'refund', label: 'Refund' },
  { value: 'delay', label: 'Delay' },
  { value: 'abuse', label: 'Abuse' },
  { value: 'other', label: 'Other' },
]

export const urgencies = [
  { value: '', label: 'All priorities' },
  { value: 'urgent', label: 'Urgent' },
  { value: 'high', label: 'High' },
  { value: 'normal', label: 'Normal' },
  { value: 'low', label: 'Low' },
]

export const statuses = [
  { value: '', label: 'All statuses' },
  { value: 'new', label: 'New' },
  { value: 'in_review', label: 'In review' },
  { value: 'resolved', label: 'Resolved' },
]

export const sortOptions = [
  { value: 'newest', label: 'Newest first' },
  { value: 'oldest', label: 'Oldest first' },
  { value: 'urgent', label: 'Urgent first' },
  { value: 'overdue', label: 'Due soonest' },
]

export const categoryColors = ['#d3a66d', '#88a7c7', '#cd827a', '#9ca89c']

export const sentiments = [
  { value: 'positive', label: 'Positive', color: '#6f9d73' },
  { value: 'neutral', label: 'Neutral', color: '#9ca89c' },
  { value: 'negative', label: 'Negative', color: '#cd827a' },
]

export const COMPLAINTS_PAGE_SIZE = 20

export const emptyPagination = {
  page: 1,
  limit: COMPLAINTS_PAGE_SIZE,
  total: 0,
  totalPages: 0,
  hasNextPage: false,
  hasPrevPage: false,
}

export const chartTooltipStyle = {
  border: '1px solid #e7eae5',
  borderRadius: '8px',
  boxShadow: '0 6px 20px #24372d12',
  fontSize: '11px',
}

export function formatDate(value) {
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

export function titleCase(value = '') {
  return value.replaceAll('_', ' ').replace(/\b\w/g, (letter) => letter.toUpperCase())
}

export function isValidEmail(value = '') {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(String(value).trim())
}

export function normalizeWhatsAppPhone(value = '') {
  const digits = String(value).replace(/\D/g, '')
  if (digits.length < 7 || digits.length > 15) return ''
  return digits
}

export function buildMailtoUrl({ to = '', subject = '', body = '' } = {}) {
  const recipient = isValidEmail(to) ? String(to).trim() : ''
  const params = []
  if (subject) params.push(`subject=${encodeURIComponent(subject)}`)
  if (body) params.push(`body=${encodeURIComponent(body)}`)
  const query = params.length > 0 ? `?${params.join('&')}` : ''
  return `mailto:${recipient}${query}`
}

export function buildWhatsAppUrl({ phone = '', text = '' } = {}) {
  const digits = normalizeWhatsAppPhone(phone)
  const query = text ? `?text=${encodeURIComponent(text)}` : ''
  return `https://wa.me/${digits}${query}`
}

export function formatDurationMinutes(minutes) {
  if (minutes === null || minutes === undefined || !Number.isFinite(Number(minutes))) {
    return '—'
  }
  const total = Math.max(0, Number(minutes))
  if (total < 1) return '<1m'
  if (total < 60) return `${Math.round(total)}m`
  const hours = Math.floor(total / 60)
  const mins = Math.round(total % 60)
  if (hours < 24) {
    return mins > 0 ? `${hours}h ${mins}m` : `${hours}h`
  }
  const days = Math.floor(hours / 24)
  const remHours = hours % 24
  return remHours > 0 ? `${days}d ${remHours}h` : `${days}d`
}

export const REPLY_TONES = [
  { value: 'empathetic', label: 'Empathetic' },
  { value: 'formal', label: 'Formal' },
  { value: 'brief', label: 'Brief' },
]

export const DEFAULT_REPLY_TEMPLATES = [
  {
    _id: 'default-refund',
    title: 'Refund review acknowledgement',
    issueType: 'refund',
    body: 'Thank you for reaching out about your billing concern. We have received your request and our team will review it under our policy before following up with next steps.',
  },
  {
    _id: 'default-delay',
    title: 'Delivery delay update',
    issueType: 'delay',
    body: 'We are sorry for the delay you experienced. Our team is checking on the status now and will follow up with an update as soon as possible.',
  },
  {
    _id: 'default-abuse',
    title: 'Staff conduct escalation',
    issueType: 'abuse',
    body: 'Thank you for bringing this to our attention. We take reports of inappropriate conduct seriously and have escalated your message for direct management review.',
  },
  {
    _id: 'default-general',
    title: 'General receipt confirmation',
    issueType: 'all',
    body: 'Thank you for contacting us. We have logged your message and a team member will review it and respond shortly.',
  },
]
