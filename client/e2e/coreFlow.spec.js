import { expect, test } from '@playwright/test'

test('landing page, dark/light toggle, dedicated feature pages, and core complaint flow', async ({ page }) => {
  await page.goto('/')

  // 1. Unique landing page renders for signed-out visitors
  await expect(
    page.getByRole('heading', { name: /Every customer complaint/ }),
  ).toBeVisible()

  // Dark / Light mode toggle works and persists across reload
  await page.getByRole('button', { name: /Switch to (dark|light) mode/ }).click()
  const toggledTheme = await page.evaluate(() =>
    document.documentElement.getAttribute('data-theme'),
  )
  await page.reload()
  await expect
    .poll(() => page.evaluate(() => document.documentElement.getAttribute('data-theme')))
    .toBe(toggledTheme)

  // Interactive demo tabs work on landing page
  await page.getByRole('tab', { name: 'Late catering' }).click()
  await expect(page.getByText(/catering order was due/i)).toBeVisible()

  // Public nav pages live on separate routes (/index, /process, /guardrails)
  await page.getByRole('link', { name: 'Index', exact: true }).first().click()
  await expect(page).toHaveURL(/\/index$/)
  await expect(page.getByRole('heading', { name: 'Six focused pages. Zero clutter.' })).toBeVisible()

  await page.getByRole('link', { name: 'Process', exact: true }).first().click()
  await expect(page).toHaveURL(/\/process$/)
  await expect(page.getByRole('heading', { name: 'Built around how support teams actually work.' })).toBeVisible()

  await page.getByRole('link', { name: 'Guardrails', exact: true }).first().click()
  await expect(page).toHaveURL(/\/guardrails$/)
  await expect(page.getByRole('heading', { name: /Your AI never promises a refund/ })).toBeVisible()

  // 2. Navigate to /login, verify Back to home returns to landing page, then /register
  await page.getByRole('link', { name: 'Sign in', exact: true }).first().click()
  await expect(page).toHaveURL(/\/login$/)
  await page.getByRole('link', { name: /Back to home/ }).click()
  await expect(page).toHaveURL(/\/$/)

  await page.getByRole('link', { name: /Get started/ }).first().click()
  await expect(page).toHaveURL(/\/register$/)
  await page.getByLabel('Full name').fill('Maya Patel')
  await page.getByLabel('Work email').fill(`maya.${Date.now()}@example.com`)
  await page.getByLabel('Password').fill('strongpassword123')
  await page.getByRole('button', { name: 'Create account' }).click()

  await expect(page.getByRole('heading', { name: 'Complaint inbox' })).toBeVisible()
  await expect(page.getByText('Verify your email address')).toBeVisible()

  // Confirm no auth JWT is stored in localStorage
  const storedToken = await page.evaluate(() => window.localStorage.getItem('compliq.authToken'))
  expect(storedToken).toBeNull()

  // 3. Create a business profile on /settings
  await page.getByRole('button', { name: 'Create business', exact: true }).click()
  await expect(page).toHaveURL(/\/settings$/)
  await expect(page.getByRole('heading', { name: 'Settings' })).toBeVisible()
  await page.getByLabel('Business name').fill('Northside Bakery')
  await page.getByLabel(/Industry/).fill('Retail')
  await page.getByLabel(/Refund policy/).fill('All refund requests require team review.')
  await page.getByRole('button', { name: 'Create profile' }).click()
  await expect(page.getByText('Business profile saved.')).toBeVisible()

  // Reload stays on /settings with HttpOnly cookie session active
  await page.reload()
  await expect(page).toHaveURL(/\/settings$/)
  await expect(page.getByLabel('Active business workspace')).toContainText('Northside Bakery')

  // 4. Verify dedicated pages: Inbound & webhooks, Team & roles, Bulk CSV
  await page.getByRole('button', { name: 'Inbound & webhooks' }).click()
  await expect(page).toHaveURL(/\/inbound$/)
  await expect(page.getByRole('heading', { name: 'Inbound & webhooks' })).toBeVisible()
  await expect(page.getByText('Public complaint form URL')).toBeVisible()

  await page.getByRole('button', { name: 'Team & roles' }).click()
  await expect(page).toHaveURL(/\/team$/)
  await expect(page.getByRole('heading', { name: 'Team & roles', level: 1 })).toBeVisible()

  await page.getByRole('button', { name: 'Bulk CSV' }).click()
  await expect(page).toHaveURL(/\/bulk-import$/)
  await expect(page.getByRole('heading', { name: 'Bulk CSV import', level: 1 })).toBeVisible()

  // 5. Submit a new complaint on dedicated /new page
  await page.getByRole('button', { name: 'New complaint' }).click()
  await expect(page).toHaveURL(/\/new$/)
  await page.getByLabel('Source').selectOption('whatsapp')
  await page.getByLabel(/Customer email or WhatsApp/).fill('+91 98765 43210')
  await page.getByLabel('Customer message').fill('I was charged twice for my cake order, please refund.')
  await page.getByRole('button', { name: 'Analyze complaint' }).click()
  await expect(page.getByText('Complaint submitted. Its analysis and reply draft are ready.')).toBeVisible()

  // Navigate to Inbox via button on success banner
  await page.getByRole('button', { name: /View in Inbox/ }).click()
  await expect(page).toHaveURL(/\/inbox$/)
  await expect(page.getByText('I was charged twice for my cake order, please refund.')).toBeVisible()

  // Check pre-filled WhatsApp & Email links
  await expect(page.getByRole('link', { name: 'WhatsApp' })).toHaveAttribute(
    'href',
    /^https:\/\/wa\.me\/919876543210\?text=/,
  )
  await expect(page.getByRole('link', { name: 'Email' })).toHaveAttribute(
    'href',
    /^mailto:\?subject=/,
  )

  // Approve & Mark sent & resolve
  await page.getByRole('button', { name: 'Approve' }).click()
  await expect(page.getByText('Reply approved and ready to send.')).toBeVisible()
  await page.getByRole('button', { name: 'Mark sent & resolve' }).click()
  await expect(page.getByText(/Marked as sent via Whatsapp and resolved/)).toBeVisible()

  // 6. Verify /dashboard routing, reload persistence, and Back navigation
  await page.getByRole('button', { name: 'Dashboard' }).click()
  await expect(page).toHaveURL(/\/dashboard$/)
  await expect(page.getByRole('heading', { name: 'Dashboard', exact: true })).toBeVisible()
  await expect(page.getByText('Complaints by category')).toBeVisible()

  await page.reload()
  await expect(page).toHaveURL(/\/dashboard$/)
  await page.goBack()
  await expect(page).toHaveURL(/\/inbox$/)

  // 7. Sign out returns cleanly to the auth page
  await page.getByRole('button', { name: 'Sign out' }).first().click()
  await expect(page.getByRole('heading', { name: 'Sign in to Compliq' })).toBeVisible()
})
