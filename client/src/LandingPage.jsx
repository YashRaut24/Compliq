import { useState } from 'react'
import { Link, useLocation } from 'react-router-dom'
import { Icon } from './components/Icon'
import { ThemeToggle } from './components/ThemeToggle'
import './LandingPage.css'

const DEMO_CASES = [
  {
    id: 'refund',
    ticket: '#48A21C',
    label: 'Duplicate charge',
    source: 'EMAIL',
    contact: 'maya@northside.co',
    message:
      'I was billed twice for my monthly subscription yesterday. Please reverse the duplicate charge right away.',
    category: 'REFUND',
    categoryClass: 'refund',
    priority: 'HIGH',
    priorityClass: 'high',
    sentiment: 'NEGATIVE',
    guardrail: 'PASS — no unauthorized refund promise',
    draft:
      'Thank you for flagging the duplicate charge. Our billing team has received your request and will review it promptly before confirming next steps.',
    action: 'Send via Email',
  },
  {
    id: 'delay',
    ticket: '#91F04D',
    label: 'Late catering',
    source: 'WHATSAPP',
    contact: '+91 98765 43210',
    message:
      'Our catering order was due an hour ago and guests are seated. Can someone check with the courier immediately?',
    category: 'DELAY',
    categoryClass: 'delay',
    priority: 'URGENT',
    priorityClass: 'urgent',
    sentiment: 'NEGATIVE',
    guardrail: 'ESCALATED — SLA priority alert',
    draft:
      'We are sorry your catering order is running late while guests are waiting. This has been marked urgent and our team is contacting the courier now.',
    action: 'Send via WhatsApp',
  },
  {
    id: 'abuse',
    ticket: '#27C83E',
    label: 'Staff conduct',
    source: 'PUBLIC FORM',
    contact: 'alex.r@example.com',
    message:
      'The clerk at checkout shouted at me in front of other shoppers when I asked for a receipt.',
    category: 'ABUSE',
    categoryClass: 'abuse',
    priority: 'HIGH',
    priorityClass: 'high',
    sentiment: 'NEGATIVE',
    guardrail: 'SENSITIVE — manager review required',
    draft:
      'We are sincerely sorry about what happened at checkout. We take staff conduct seriously and management will review this report directly.',
    action: 'Assign manager',
  },
]

const LEDGER_FEATURES = [
  {
    num: '01',
    route: '/new',
    title: 'Policy-checked AI triage',
    body: 'Groq classifies every message by category, priority, and sentiment, drafts a reply, and validates it against your written refund policy before anyone sends it.',
  },
  {
    num: '02',
    route: '/inbound',
    title: 'Public form & signed webhooks',
    body: 'Give customers a clean /submit link with rate limiting, honeypot protection, and optional Turnstile CAPTCHA. Connect forwarded email and HMAC-verified WhatsApp Business webhooks.',
  },
  {
    num: '03',
    route: '/bulk-import',
    title: 'Background CSV import queue',
    body: 'Upload up to 100 rows at once. Jobs persist in MongoDB, process asynchronously, report per-row errors, support cancellation, and resume cleanly after restarts.',
  },
  {
    num: '04',
    route: '/inbox',
    title: 'Threads, screenshots & reopen rules',
    body: 'Keep multi-turn customer follow-ups together, attach PNG/JPEG/WebP/PDF evidence up to 5 MB, and reopen resolved tickets automatically when a customer writes back.',
  },
  {
    num: '05',
    route: '/team',
    title: 'Workspace roles & audit trail',
    body: 'Invite staff as owner or member, assign complaints, leave private internal notes separate from customer replies, and inspect who changed or sent every message.',
  },
  {
    num: '06',
    route: '/dashboard',
    title: 'Operations & LLM cost telemetry',
    body: 'Read category, priority, sentiment, and resolution breakdowns alongside Groq token usage, response latency, and estimated spend per model.',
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
    { to: '/index', label: 'Index' },
    { to: '/process', label: 'Process' },
    { to: '/guardrails', label: 'Guardrails' },
  ]

  return (
    <header className="lp-nav">
      <div className="lp-nav-inner">
        <Link to="/" className="lp-brand" aria-label="Compliq home">
          <span className="brand-mark">C</span>
          <span className="lp-brand-word">compliq<span className="brand-period">.</span></span>
        </Link>

        <nav className="lp-nav-links" aria-label="Public pages">
          {navItems.map((item) => (
            <Link
              key={item.to}
              to={item.to}
              className={pathname === item.to ? 'active' : ''}
              aria-current={pathname === item.to ? 'page' : undefined}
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
      <div className="lp-footer-inner">
        <Link to="/" className="lp-brand">
          <span className="brand-mark">C</span>
          <span className="lp-brand-word">compliq<span className="brand-period">.</span></span>
        </Link>
        <div className="lp-footer-links">
          <Link to="/index">Index</Link>
          <Link to="/process">Process</Link>
          <Link to="/guardrails">Guardrails</Link>
        </div>
        <span className="lp-footer-note">COMPLAINT OPERATIONS · BUILT FOR REAL TEAMS</span>
      </div>
    </footer>
  )
}

function HeroPage() {
  const [selectedDemoId, setSelectedDemoId] = useState(DEMO_CASES[0].id)
  const demo = DEMO_CASES.find((item) => item.id === selectedDemoId) || DEMO_CASES[0]

  return (
    <>
      <section className="lp-hero lp-hero-full">
        <div className="lp-hero-left">
          <div className="lp-kicker">
            <span className="lp-kicker-line" />
            <span>COMPLIQ / COMPLAINT OPERATIONS</span>
          </div>
          <h1 className="lp-headline">
            Every customer complaint, <em>triaged safely</em> before you hit send.
          </h1>
          <p className="lp-lead">
            A sharp operations desk for small teams. Collect issues from email, WhatsApp, CSV exports, and your public form—get policy-checked reply drafts, delivery tracking, and an auditable team record in one place.
          </p>
          <div className="lp-cta-row">
            <Link to="/register" className="lp-solid-btn lp-btn-lg">
              Get started
              <Icon name="arrowRight" size={15} />
            </Link>
            <Link to="/login" className="lp-outline-btn lp-btn-lg">
              Sign in to workspace
            </Link>
          </div>
          <dl className="lp-spec-strip">
            <div>
              <dt>AUTH</dt>
              <dd>HttpOnly rotating cookies</dd>
            </div>
            <div>
              <dt>BULK QUEUE</dt>
              <dd>100 rows / async job</dd>
            </div>
            <div>
              <dt>CHANNELS</dt>
              <dd>Email · WhatsApp · Form</dd>
            </div>
          </dl>
        </div>

        <div className="lp-hero-right" aria-label="Interactive triage desk preview">
          <div className="lp-desk-head">
            <span className="lp-mono-label">LIVE TRIAGE PREVIEW</span>
            <span className="lp-mono-id">{demo.ticket}</span>
          </div>

          <div className="lp-desk-tabs" role="tablist" aria-label="Sample complaints">
            {DEMO_CASES.map((item) => (
              <button
                key={item.id}
                type="button"
                role="tab"
                aria-selected={item.id === demo.id}
                className={`lp-desk-tab ${item.id === demo.id ? 'active' : ''}`}
                onClick={() => setSelectedDemoId(item.id)}
              >
                {item.label}
              </button>
            ))}
          </div>

          <div className="lp-desk-body">
            <div className="lp-desk-meta-row">
              <span className={`lp-tag lp-cat-${demo.categoryClass}`}>{demo.category}</span>
              <span className={`lp-tag lp-pri-${demo.priorityClass}`}>{demo.priority}</span>
              <span className="lp-tag lp-tag-neutral">{demo.sentiment}</span>
              <span className="lp-desk-source">{demo.source}</span>
            </div>

            <blockquote className="lp-desk-quote">
              &ldquo;{demo.message}&rdquo;
            </blockquote>

            <div className="lp-desk-contact">
              <span>FROM</span>
              <code>{demo.contact}</code>
            </div>

            <div className="lp-desk-guardrail">
              <Icon name="shield" size={14} />
              <span>{demo.guardrail}</span>
            </div>

            <div className="lp-desk-draft">
              <div className="lp-desk-draft-head">
                <span>DRAFT REPLY</span>
                <span>POLICY OK</span>
              </div>
              <p>{demo.draft}</p>
              <div className="lp-desk-actions">
                <span className="lp-desk-btn-ghost">{demo.action}</span>
                <span className="lp-desk-btn-solid">Approve draft</span>
              </div>
            </div>
          </div>
        </div>
      </section>

      <section className="lp-route-strip" aria-label="Explore Compliq">
        <Link to="/index" className="lp-route-tile">
          <span className="lp-mono-label">01 / INDEX</span>
          <strong>Explore all six modules</strong>
          <span className="lp-route-arrow">View Index →</span>
        </Link>
        <Link to="/process" className="lp-route-tile">
          <span className="lp-mono-label">02 / PROCESS</span>
          <strong>See the 3-step operating loop</strong>
          <span className="lp-route-arrow">View Process →</span>
        </Link>
        <Link to="/guardrails" className="lp-route-tile">
          <span className="lp-mono-label">03 / GUARDRAILS</span>
          <strong>Refund safety &amp; security architecture</strong>
          <span className="lp-route-arrow">View Guardrails →</span>
        </Link>
      </section>
    </>
  )
}

function IndexPage() {
  return (
    <section className="lp-ledger-section lp-page-fill">
      <div className="lp-band-head lp-band-head-row">
        <div>
          <span className="lp-mono-label">CAPABILITY INDEX</span>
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

      <div className="lp-ledger-grid">
        {LEDGER_FEATURES.map((feature) => (
          <article key={feature.num} className="lp-ledger-cell">
            <div className="lp-cell-top">
              <span className="lp-cell-num">{feature.num}</span>
              <code className="lp-cell-route">{feature.route}</code>
            </div>
            <h3>{feature.title}</h3>
            <p>{feature.body}</p>
          </article>
        ))}
      </div>
    </section>
  )
}

function ProcessPage() {
  return (
    <section className="lp-workflow-section lp-page-fill">
      <div className="lp-band-head lp-band-head-row">
        <div>
          <span className="lp-mono-label">OPERATING LOOP</span>
          <h1>Built around how support teams actually work.</h1>
          <p className="lp-sub-lead">
            From raw inbound complaints to policy-checked replies, retries, and a complete audit record.
          </p>
        </div>
        <Link to="/guardrails" className="lp-outline-btn lp-btn-lg">
          Next: Guardrails →
        </Link>
      </div>

      <div className="lp-workflow-grid">
        {WORKFLOW_STEPS.map((step) => (
          <div key={step.num} className="lp-workflow-col">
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

      <section className="lp-closing">
        <div className="lp-closing-inner">
          <div>
            <span className="lp-mono-label">READY TO TRY IT</span>
            <h2>Launch your workspace in under a minute.</h2>
          </div>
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

function GuardrailsPage() {
  return (
    <div className="lp-page-fill">
      <section className="lp-safety-band">
        <div className="lp-safety-inner">
          <div className="lp-safety-copy">
            <span className="lp-mono-label lp-mono-lime">SECURITY &amp; POLICY</span>
            <h1>Your AI never promises a refund you didn&apos;t authorize.</h1>
            <p>
              Deterministic refund-policy validation runs on every generated draft and every human edit. Underneath: HttpOnly rotating cookie sessions with reuse detection, CSRF origin checks, Pino structured logs, and optional Sentry error tracking.
            </p>
          </div>
          <ul className="lp-safety-list">
            <li><span className="lp-check-mark">01</span> Multi-tenant workspace isolation</li>
            <li><span className="lp-check-mark">02</span> Single-use email verify &amp; password reset tokens</li>
            <li><span className="lp-check-mark">03</span> HMAC-SHA256 verified WhatsApp webhooks</li>
            <li><span className="lp-check-mark">04</span> Full complaint audit log &amp; private team notes</li>
          </ul>
        </div>
      </section>

      <section className="lp-ledger-section">
        <div className="lp-band-head">
          <span className="lp-mono-label">SAFETY RULE EXAMPLES</span>
          <h2>Blocked vs. approved reply phrasing.</h2>
        </div>

        <div className="lp-workflow-grid">
          {GUARDRAIL_EXAMPLES.map((example, idx) => (
            <div key={idx} className="lp-workflow-col">
              <div className="lp-workflow-meta">
                <span className={`lp-verdict lp-verdict-${example.cls}`}>
                  {example.verdict}
                </span>
              </div>
              <blockquote className="lp-guardrail-quote">{example.text}</blockquote>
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
        {page === 'index' ? (
          <IndexPage />
        ) : page === 'process' ? (
          <ProcessPage />
        ) : page === 'guardrails' ? (
          <GuardrailsPage />
        ) : (
          <HeroPage />
        )}
      </main>
      <PublicFooter />
    </div>
  )
}
