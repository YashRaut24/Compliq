import { expect, test } from '@playwright/test'

test('core complaint triage flow with HttpOnly cookies, WhatsApp/Email links, and dashboard', async ({ page }) => {
  await page.goto('/')

  // 1. Register a new account
  await page.getByRole('tab', { name: 'Create account' }).click()
  await page.getByLabel('Full name').fill('Maya Patel')
  await page.getByLabel('Work email').fill(`maya.${Date.now()}@example.com`)
  await page.getByLabel('Password').fill('strongpassword123')
  await page.getByRole('button', { name: 'Create account' }).click()

  await expect(page.getByRole('heading', { name: 'Complaint inbox' })).toBeVisible()
  await expect(page.getByText('Verify your email address')).toBeVisible()

  // Confirm no auth JWT is stored in localStorage
  const storedToken = await page.evaluate(() => window.localStorage.getItem('compliq.authToken'))
  expect(storedToken).toBeNull()

  // 2. Create a business profile in Settings
  await page.getByRole('button', { name: 'Create business', exact: true }).click()
  await expect(page.getByRole('heading', { name: 'Settings' })).toBeVisible()
  await page.getByLabel('Business name').fill('Northside Bakery')
  await page.getByLabel(/Industry/).fill('Retail')
  await page.getByLabel(/Refund policy/).fill('All refund requests require team review.')
  await page.getByRole('button', { name: 'Create profile' }).click()
  await expect(page.getByText('Business profile saved.')).toBeVisible()

  // 3. Reload page to verify HttpOnly cookie session AND /settings URL route persist
  await page.reload()
  await expect(page).toHaveURL(/\/settings$/)
  await expect(page.getByRole('heading', { name: 'Settings' })).toBeVisible()
  await expect(page.getByLabel('Active business workspace')).toContainText('Northside Bakery')
  await page.getByRole('button', { name: /Inbox/ }).click()
  await expect(page).toHaveURL(/\/inbox$/)
  await expect(page.getByRole('heading', { name: 'Complaint inbox' })).toBeVisible()

  // 4. Submit a new complaint with WhatsApp customer contact
  await page.getByRole('button', { name: 'New complaint' }).click()
  await page.getByLabel('Source').selectOption('whatsapp')
  await page.getByLabel(/Customer email or WhatsApp/).fill('+91 98765 43210')
  await page.getByLabel('Customer message').fill('I was charged twice for my cake order, please refund.')
  await page.getByRole('button', { name: 'Analyze complaint' }).click()

  await expect(page.getByText('Complaint submitted. Its analysis and reply draft are ready.')).toBeVisible()
  await expect(page.getByText('I was charged twice for my cake order, please refund.')).toBeVisible()

  // Check pre-filled Email & WhatsApp links
  const waLink = page.getByRole('link', { name: 'WhatsApp' })
  await expect(waLink).toHaveAttribute('href', /^https:\/\/wa\.me\/919876543210\?text=/)
  const emailLink = page.getByRole('link', { name: 'Email' })
  await expect(emailLink).toHaveAttribute('href', /^mailto:\?subject=/)

  // 5. Approve reply and mark sent & resolve
  await page.getByRole('button', { name: 'Approve' }).click()
  await expect(page.getByText('Reply approved and ready to send.')).toBeVisible()
  await page.getByRole('button', { name: 'Mark sent & resolve' }).click()
  await expect(page.getByText(/Marked as sent via Whatsapp and resolved/)).toBeVisible()

  // 6. Verify Dashboard URL routing, refresh persistence, and charts
  await page.getByRole('button', { name: 'Dashboard' }).click()
  await expect(page).toHaveURL(/\/dashboard$/)
  await expect(page.getByRole('heading', { name: 'Dashboard', exact: true })).toBeVisible()
  await expect(page.getByText('Complaints by category')).toBeVisible()

  await page.reload()
  await expect(page).toHaveURL(/\/dashboard$/)
  await expect(page.getByRole('heading', { name: 'Dashboard', exact: true })).toBeVisible()

  await page.goBack()
  await expect(page).toHaveURL(/\/inbox$/)
  await expect(page.getByRole('heading', { name: 'Complaint inbox' })).toBeVisible()

  // 7. Sign out clears session and returns to login screen
  await page.getByRole('button', { name: 'Sign out' }).first().click()
  await expect(page.getByRole('heading', { name: 'Sign in to Compliq' })).toBeVisible()
})
