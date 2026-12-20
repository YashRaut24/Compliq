import { Link, useLocation } from 'react-router-dom'
import { Icon } from './components/Icon'
import { ThemeToggle } from './components/ThemeToggle'
import './LandingPage.css'

const LEDGER_FEATURES = [
  {
    num: '01',
    route: '/new',
    title: 'Policy-checked AI triage',
    body: 'Groq classifies every message by category, priority, and sentiment, drafts a reply, and validates it against your written refund policy before anyone sends it.',
    image: '/images/feature-01-triage.jpg',
    imageAlt: 'Visualization of customer messages passing through a policy-checked AI triage filter',
    layout: 'text-left',
  },
  {
    num: '02',
    route: '/inbound',
    title: 'Public form & signed webhooks',
    body: 'Give customers a clean /submit link with rate limiting, honeypot protection, and optional Turnstile CAPTCHA. Connect forwarded email and HMAC-verified WhatsApp Business webhooks.',
    image: '/images/feature-02-inbound.jpg',
    imageAlt: 'Visualization of web form, email, and WhatsApp complaints routing through verified webhooks',
    layout: 'image-left',
  },
  {
    num: '03',
    route: '/bulk-import',
    title: 'Background CSV import queue',
    body: 'Upload up to 100 rows at once. Jobs persist in MongoDB, process asynchronously, report per-row errors, support cancellation, and resume cleanly after restarts.',
    image: '/images/feature-03-bulk.jpg',
    imageAlt: 'Visualization of stacked CSV rows moving through an asynchronous import queue with progress indicators',
    layout: 'text-left',
  },
  {
    num: '04',
    route: '/inbox',
    title: 'Threads, screenshots & reopen rules',
    body: 'Keep multi-turn customer follow-ups together, attach PNG/JPEG/WebP/PDF evidence up to 5 MB, and reopen resolved tickets automatically when a customer writes back.',
    image: '/images/feature-04-threads.jpg',
    imageAlt: 'Visualization of multi-turn conversation threads, attached screenshots, and an automatic reopen loop',
    layout: 'image-left',
  },
  {
    num: '05',
    route: '/team',
    title: 'Workspace roles & audit trail',
    body: 'Invite staff as owner or member, assign complaints, leave private internal notes separate from customer replies, and inspect who changed or sent every message.',
    image: '/images/feature-05-team.jpg',
    imageAlt: 'Visualization of workspace team roles, private internal notes, and chronological audit timeline',
    layout: 'text-left',
  },
  {
    num: '06',
    route: '/dashboard',
    title: 'Operations & LLM cost telemetry',
    body: 'Read category, priority, sentiment, and resolution breakdowns alongside Groq token usage, response latency, and estimated spend per model.',
    image: '/images/feature-06-analytics.jpg',
    imageAlt: 'Visualization of complaint analytics charts alongside LLM token and latency telemetry',
    layout: 'image-left',
  },
]

const WORKFLOW_STEPS = [
  {
    num: '01',
    label: 'INTAKE',
    title: 'Pull every channel into one queue',
    body: 'Manual paste, CSV upload, /submit customer link, email webhook, or WhatsApp Business Cloud API—deduplicated automatically by message ID.',
    meta: 'POST /api/complaints · /api/public · /api/webhooks',
  },
  {
    num: '02',
    label: 'GUARDRAIL',
    title: 'Classify & verify against policy',
    body: 'Every draft and human edit passes deterministic refund-policy checks. Unsafe AI phrasing is regenerated or replaced with a safe review fallback.',
    meta: 'Zod schema · replySafety · fallback regeneration',
  },
  {
    num: '03',
    label: 'DELIVERY',
    title: 'Reply, track bounces, and audit',
    body: 'Send automatically via Resend or WhatsApp Cloud API with retries and delivery webhooks—or launch pre-filled mailto and WhatsApp links.',
    meta: 'Resend · WhatsApp Cloud API · Audit trail',
  },
]

const GUARDRAIL_EXAMPLES = [
  {
    verdict: 'BLOCKED',
    cls: 'blocked',
    text: '“Your refund of $89 has been approved and processed back to your card.”',
    reason: 'Unauthorized refund approval & false transaction claim under default manual-review policy.',
  },
  {
    verdict: 'BLOCKED',
    cls: 'blocked',
    text: '“We will reimburse you right away and guarantee a full credit today.”',
    reason: 'Commits funds or guarantees eligibility without human authorization.',
  },
  {
    verdict: 'ALLOWED',
    cls: 'allowed',
    text: '“Thank you for reaching out. We have received your billing request and our team will review it promptly.”',
    reason: 'Empathetic acknowledgement that keeps financial decisions with your staff.',
  },
]

function PublicHeader({ theme, onToggleTheme }) {
  const { pathname } = useLocation()
  const navItems = [
    { to: '/home', label: 'Home' },
    { to: '/process', label: 'Process' },
    { to: '/safety', label: 'Safety' },
  ]

  return (
    <header className="lp-nav">
      <div className="lp-nav-inner">
        <Link to="/" className="lp-brand" aria-label="Compliq overview">
          <span className="brand-mark">C</span>
          <span className="lp-brand-word">compliq<span className="brand-period">.</span></span>
        </Link>

        <nav className="lp-nav-links" aria-label="Public pages">
          {navItems.map((item) => (
            <Link
              key={item.to}
              to={item.to}
              className={
                pathname === item.to ||
                (item.to === '/home' && (pathname === '/' || pathname === '/index')) ||
                (item.to === '/safety' && pathname === '/guardrails')
                  ? 'active'
                  : ''
              }
              aria-current={
                pathname === item.to ||
                (item.to === '/home' && (pathname === '/' || pathname === '/index')) ||
                (item.to === '/safety' && pathname === '/guardrails')
                  ? 'page'
                  : undefined
              }
            >
              {item.label}
            </Link>
          ))}
        </nav>

        <div className="lp-nav-actions">
          <ThemeToggle theme={theme} onToggle={onToggleTheme} compact />
          <Link to="/login" className="lp-link-btn">
            Sign in
          </Link>
          <Link to="/register" className="lp-solid-btn">
            Get started
          </Link>
        </div>
      </div>
    </header>
  )
}

function PublicFooter() {
  return (
    <footer className="lp-footer">
      <div className="lp-footer-inner lp-footer-minimal">
        <span className="lp-footer-note">COMPLAINT OPERATIONS · BUILT FOR REAL TEAMS</span>
      </div>
    </footer>
  )
}

function HomeShowcasePage() {
  return (
    <section className="lp-ledger-section lp-page-fill">
      <div className="lp-band-head lp-band-head-row">
        <div>
          <span className="lp-mono-label">HOME / CAPABILITIES</span>
          <h1>Six focused pages. Zero clutter.</h1>
          <p className="lp-sub-lead">
            Every workflow inside Compliq lives on its own route with tenant-isolated security and zero hidden menus.
          </p>
        </div>
        <Link to="/register" className="lp-solid-btn lp-btn-lg">
          Create workspace
          <Icon name="arrowRight" size={15} />
        </Link>
      </div>

      <div className="lp-showcase-stack">
        {LEDGER_FEATURES.map((feature) => (
          <article
            key={feature.num}
            className={`lp-showcase-row ${feature.layout === 'image-left' ? 'is-image-left' : 'is-text-left'}`}
          >
            <div className="lp-showcase-text">
              <div className="lp-cell-top">
                <span className="lp-cell-num">{feature.num}</span>
                <code className="lp-cell-route">{feature.route}</code>
              </div>
              <h2>{feature.title}</h2>
              <p>{feature.body}</p>
            </div>
            <div className="lp-showcase-media">
              <img
                src={feature.image}
                alt={feature.imageAlt}
                loading="lazy"
              />
            </div>
          </article>
        ))}
      </div>
    </section>
  )
}

function ProcessPage() {
  return (
    <section className="lp-workflow-section lp-page-fill">
      <div className="lp-process-split">
        <div className="lp-process-left">
          <div className="lp-process-left-sticky">
            <span className="lp-mono-label">OPERATING LOOP</span>
            <h1>Built around how support teams actually work.</h1>
            <p className="lp-sub-lead">
              From raw inbound complaints to policy-checked replies, retries, and a complete audit record.
            </p>
            <Link to="/safety" className="lp-outline-btn lp-btn-lg lp-process-next-btn">
              Next: Safety →
            </Link>
          </div>
        </div>

        <div className="lp-process-right">
          {WORKFLOW_STEPS.map((step) => (
            <div key={step.num} className="lp-process-step">
              <div className="lp-workflow-meta">
                <span>{step.num}</span>
                <span>{step.label}</span>
              </div>
              <h3>{step.title}</h3>
              <p>{step.body}</p>
              <code className="lp-workflow-code">{step.meta}</code>
            </div>
          ))}
        </div>
      </div>

      <section className="lp-closing">
        <div className="lp-closing-inner lp-closing-stacked">
          <span className="lp-mono-label">READY TO TRY IT</span>
          <h2>Launch your workspace in under a minute.</h2>
          <div className="lp-cta-row">
            <Link to="/register" className="lp-solid-btn lp-btn-lg">
              Get started
              <Icon name="arrowRight" size={15} />
            </Link>
            <Link to="/login" className="lp-outline-btn lp-btn-lg">
              Sign in
            </Link>
          </div>
        </div>
      </section>
    </section>
  )
}

function SafetyPage() {
  return (
    <div className="lp-page-fill lp-safety-fit">
      <section className="lp-safety-band lp-safety-band-compact">
        <div className="lp-safety-inner lp-safety-inner-compact">
          <div className="lp-safety-copy">
            <span className="lp-mono-label lp-mono-lime">SECURITY &amp; POLICY</span>
            <h1>Your AI never promises a refund you didn&apos;t authorize.</h1>
            <p>
              Every generated draft and human edit passes deterministic refund-policy checks—backed by HttpOnly rotating cookies, CSRF protection, structured logging, and optional Sentry tracking.
            </p>
          </div>
          <ul className="lp-safety-list lp-safety-list-compact">
            <li><span className="lp-check-mark">01</span> Multi-tenant workspace isolation</li>
            <li><span className="lp-check-mark">02</span> Single-use email verify &amp; password reset tokens</li>
            <li><span className="lp-check-mark">03</span> HMAC-SHA256 verified WhatsApp webhooks</li>
            <li><span className="lp-check-mark">04</span> Full complaint audit log &amp; private team notes</li>
          </ul>
        </div>
      </section>

      <section className="lp-safety-examples">
        <div className="lp-safety-examples-head">
          <span className="lp-mono-label">SAFETY RULE EXAMPLES</span>
          <h2>Blocked vs. approved reply phrasing.</h2>
        </div>

        <div className="lp-workflow-grid lp-safety-examples-grid">
          {GUARDRAIL_EXAMPLES.map((example, idx) => (
            <div key={idx} className="lp-workflow-col lp-safety-example-col">
              <div className="lp-workflow-meta lp-safety-meta-compact">
                <span className={`lp-verdict lp-verdict-${example.cls}`}>
                  {example.verdict}
                </span>
              </div>
              <blockquote className="lp-guardrail-quote lp-guardrail-quote-compact">
                {example.text}
              </blockquote>
              <p>{example.reason}</p>
            </div>
          ))}
        </div>
      </section>
    </div>
  )
}

export function LandingPage({ theme, onToggleTheme, page = 'home' }) {
  return (
    <div className="lp-shell">
      <PublicHeader theme={theme} onToggleTheme={onToggleTheme} />
      <main className="lp-main">
        {page === 'process' ? (
          <ProcessPage />
        ) : page === 'safety' ? (
          <SafetyPage />
        ) : (
          <HomeShowcasePage />
        )}
      </main>
      <PublicFooter />
    </div>
  )
}
