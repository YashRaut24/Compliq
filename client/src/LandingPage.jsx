import { useState } from 'react'
import { Link } from 'react-router-dom'
import { Icon } from './components/Icon'
import { ThemeToggle } from './components/ThemeToggle'
import './LandingPage.css'

const DEMO_CASES = [
  {
    id: 'refund',
    label: 'Refund request',
    source: 'Email',
    contact: 'maya@northside.co',
    message:
      'I was billed twice for my monthly subscription yesterday. Please reverse the duplicate charge as soon as possible.',
    category: 'Refund',
    categoryClass: 'refund',
    priority: 'High priority',
    priorityClass: 'high',
    sentiment: 'Negative sentiment',
    guardrail: 'No unauthorized refund promise · Queued for team approval',
    draft:
      'Thank you for letting us know about the duplicate charge. We have logged your billing request and our team will review it promptly and follow up with you.',
    channel: 'Send via Email',
  },
  {
    id: 'delay',
    label: 'Late delivery',
    source: 'WhatsApp',
    contact: '+91 98765 43210',
    message:
      'My catering order was supposed to arrive an hour ago and guests are already seated. Can someone check right now?',
    category: 'Delay',
    categoryClass: 'delay',
    priority: 'Urgent priority',
    priorityClass: 'urgent',
    sentiment: 'Negative sentiment',
    guardrail: 'Escalated immediately · SLA flagged',
    draft:
      'I am very sorry your catering order is late while guests are waiting. We have flagged this as urgent and our team is checking with the courier immediately.',
    channel: 'Send via WhatsApp',
  },
  {
    id: 'abuse',
    label: 'Staff conduct',
    source: 'Public form',
    contact: 'alex.r@example.com',
    message:
      'The clerk at checkout spoke rudely and shouted in front of other customers when I asked for a receipt.',
    category: 'Abuse',
    categoryClass: 'abuse',
    priority: 'High priority',
    priorityClass: 'high',
    sentiment: 'Negative sentiment',
    guardrail: 'Marked sensitive · Internal note prompt enabled',
    draft:
      'I am truly sorry you experienced that at checkout. We take respectful conduct seriously and our management team will review this promptly.',
    channel: 'Open reply draft',
  },
]

const FEATURES = [
  {
    icon: 'sparkles',
    title: 'Policy-Safe AI Triage',
    body: 'Groq-powered classification assigns category, priority, sentiment, and drafts an empathetic reply—then validates every word against your business refund policy.',
    route: '/new',
    routeLabel: 'New complaint',
    span: 'wide',
  },
  {
    icon: 'link',
    title: 'Public Form & Webhooks',
    body: 'Share a branded /submit link with honeypot & Turnstile CAPTCHA, or connect Resend email forwarding and Meta WhatsApp Business webhooks with HMAC verification.',
    route: '/inbound',
    routeLabel: 'Inbound intake',
  },
  {
    icon: 'upload',
    title: 'Async Bulk CSV Queue',
    body: 'Import up to 100 complaints in the background with a MongoDB-persisted job queue, live progress bar, cancellation, and per-row error reporting.',
    route: '/bulk-import',
    routeLabel: 'Bulk import',
  },
  {
    icon: 'message',
    title: 'Threads, Screenshots & Auto-Reopen',
    body: 'Handle multi-turn follow-ups, upload PNG/JPEG/WebP/PDF evidence (5 MB, safe UUID storage), and automatically reopen resolved tickets when customers reply.',
    route: '/inbox',
    routeLabel: 'Complaint inbox',
  },
  {
    icon: 'users',
    title: 'Team RBAC & Audit Log',
    body: 'Invite teammates with owner/member roles, assign tickets, write private internal notes, and inspect a full audit trail of every triage edit and reply.',
    route: '/team',
    routeLabel: 'Team & roles',
  },
  {
    icon: 'chart',
    title: 'Analytics & LLM Cost Telemetry',
    body: 'Track complaint categories, priority, sentiment, and resolution status alongside live Groq token usage, latency, and estimated cost per model.',
    route: '/dashboard',
    routeLabel: 'Analytics',
    span: 'wide',
  },
]

export function LandingPage({ theme, onToggleTheme }) {
  const [selectedDemoId, setSelectedDemoId] = useState(DEMO_CASES[0].id)
  const demo = DEMO_CASES.find((item) => item.id === selectedDemoId) || DEMO_CASES[0]

  return (
    <div className="lp-shell">
      <header className="lp-nav">
        <div className="lp-nav-inner">
          <Link to="/" className="lp-brand" aria-label="Compliq home">
            <span className="brand-mark">C</span>
            <span>compliq<span className="brand-period">.</span></span>
          </Link>

          <nav className="lp-nav-links" aria-label="Landing sections">
            <a href="#features">Features</a>
            <a href="#workflow">Workflow</a>
            <a href="#guardrails">Safety</a>
          </nav>

          <div className="lp-nav-actions">
            <ThemeToggle theme={theme} onToggle={onToggleTheme} compact />
            <Link to="/login" className="lp-ghost-btn">
              Sign in
            </Link>
            <Link to="/register" className="lp-primary-btn">
              Get started
              <Icon name="arrowRight" size={14} />
            </Link>
          </div>
        </div>
      </header>

      <main>
        <section className="lp-hero">
          <div className="lp-hero-grid">
            <div className="lp-hero-copy">
              <div className="lp-pill">
                <Icon name="shield" size={13} />
                <span>Guardrailed complaint triage for modern teams</span>
              </div>
              <h1>
                Every customer complaint, <span>triaged safely</span> before you hit send.
              </h1>
              <p>
                Compliq turns messy emails, WhatsApp messages, CSV exports, and public form submissions into prioritized tickets with policy-checked AI replies, delivery tracking, and a full team audit trail.
              </p>
              <div className="lp-hero-ctas">
                <Link to="/register" className="lp-primary-btn lp-btn-lg">
                  Create free workspace
                  <Icon name="arrowRight" size={15} />
                </Link>
                <Link to="/login" className="lp-secondary-btn lp-btn-lg">
                  Sign in to workspace
                </Link>
              </div>
              <div className="lp-hero-stats">
                <div>
                  <strong>100 rows</strong>
                  <span>Async CSV queue</span>
                </div>
                <div>
                  <strong>HttpOnly</strong>
                  <span>Rotating cookie auth</span>
                </div>
                <div>
                  <strong>Email &amp; WA</strong>
                  <span>Live API + fallback links</span>
                </div>
              </div>
            </div>

            <div className="lp-demo-panel" aria-label="Interactive triage preview">
              <div className="lp-demo-tabs" role="tablist" aria-label="Sample complaints">
                {DEMO_CASES.map((item) => (
                  <button
                    key={item.id}
                    type="button"
                    role="tab"
                    aria-selected={item.id === demo.id}
                    className={`lp-demo-tab ${item.id === demo.id ? 'active' : ''}`}
                    onClick={() => setSelectedDemoId(item.id)}
                  >
                    {item.label}
                  </button>
                ))}
              </div>

              <div className="lp-demo-card">
                <div className="lp-demo-top">
                  <div className="lp-demo-badges">
                    <span className={`lp-badge lp-cat-${demo.categoryClass}`}>
                      {demo.category}
                    </span>
                    <span className={`lp-badge lp-pri-${demo.priorityClass}`}>
                      {demo.priority}
                    </span>
                  </div>
                  <span className="lp-demo-source">{demo.source}</span>
                </div>

                <p className="lp-demo-message">&ldquo;{demo.message}&rdquo;</p>

                <div className="lp-demo-meta">
                  <span>{demo.contact}</span>
                  <span>·</span>
                  <span>{demo.sentiment}</span>
                </div>

                <div className="lp-demo-guardrail">
                  <Icon name="shield" size={14} />
                  <span>{demo.guardrail}</span>
                </div>

                <div className="lp-demo-draft">
                  <span className="lp-demo-draft-label">AI REPLY DRAFT</span>
                  <p>{demo.draft}</p>
                  <div className="lp-demo-actions">
                    <span className="lp-demo-chip">{demo.channel}</span>
                    <span className="lp-demo-chip lp-demo-chip-solid">Approve draft</span>
                  </div>
                </div>
              </div>
            </div>
          </div>
        </section>

        <section id="features" className="lp-section">
          <div className="lp-section-head">
            <span className="lp-eyebrow">BUILT FOR REAL SUPPORT WORKFLOWS</span>
            <h2>Everything organized into focused pages.</h2>
            <p>
              No cramped single-screen toolbars. Every capability gets its own clean route, fast keyboard access, and tenant-isolated security.
            </p>
          </div>

          <div className="lp-bento">
            {FEATURES.map((feature) => (
              <article
                key={feature.title}
                className={`lp-feature-card ${feature.span === 'wide' ? 'lp-span-wide' : ''}`}
              >
                <div className="lp-feature-icon">
                  <Icon name={feature.icon} size={19} />
                </div>
                <h3>{feature.title}</h3>
                <p>{feature.body}</p>
                <span className="lp-feature-route">
                  <code>{feature.route}</code> · {feature.routeLabel}
                </span>
              </article>
            ))}
          </div>
        </section>

        <section id="workflow" className="lp-section lp-section-alt">
          <div className="lp-section-head">
            <span className="lp-eyebrow">HOW IT WORKS</span>
            <h2>From raw customer complaint to resolved ticket in three steps.</h2>
          </div>

          <div className="lp-steps">
            <div className="lp-step">
              <span className="lp-step-num">01</span>
              <h3>Capture from anywhere</h3>
              <p>
                Customers submit via your public <code>/submit</code> form, forwarded email webhook, WhatsApp Business webhook, manual entry, or async CSV import.
              </p>
            </div>
            <div className="lp-step">
              <span className="lp-step-num">02</span>
              <h3>AI triage with guardrails</h3>
              <p>
                Groq classifies issue type, priority, and sentiment while checking drafted replies against your business refund policy—automatically regenerating unsafe responses.
              </p>
            </div>
            <div className="lp-step">
              <span className="lp-step-num">03</span>
              <h3>Collaborate, send &amp; track</h3>
              <p>
                Assign teammates, attach screenshots, keep private notes, and send via Resend / WhatsApp Cloud API (or one-click pre-filled links) with delivery &amp; bounce tracking.
              </p>
            </div>
          </div>
        </section>

        <section id="guardrails" className="lp-section">
          <div className="lp-guardrail-banner">
            <div>
              <span className="lp-eyebrow lp-eyebrow-lime">REFUND SAFETY &amp; SECURITY</span>
              <h2>Your AI never promises a refund you didn&apos;t authorize.</h2>
              <p>
                Every draft and human edit passes deterministic safety validation. Backed by HttpOnly cookie auth, rotating refresh tokens with reuse detection, CSRF origin checks, Pino structured logging, and optional Sentry tracking.
              </p>
            </div>
            <ul className="lp-check-list">
              <li><Icon name="check" size={15} /> Multi-tenant isolation per workspace</li>
              <li><Icon name="check" size={15} /> Single-use email verify &amp; password reset</li>
              <li><Icon name="check" size={15} /> HMAC-signed WhatsApp webhooks</li>
              <li><Icon name="check" size={15} /> Full complaint activity &amp; audit trail</li>
            </ul>
          </div>
        </section>

        <section className="lp-cta-section">
          <div className="lp-cta-card">
            <h2>Ready to bring calm to customer complaints?</h2>
            <p>Launch your workspace in under a minute—zero credit card required.</p>
            <div className="lp-hero-ctas lp-cta-center">
              <Link to="/register" className="lp-primary-btn lp-btn-lg">
                Create your workspace
                <Icon name="arrowRight" size={15} />
              </Link>
              <Link to="/login" className="lp-secondary-btn lp-btn-lg">
                Sign in
              </Link>
            </div>
          </div>
        </section>
      </main>

      <footer className="lp-footer">
        <div className="lp-footer-inner">
          <div className="lp-brand">
            <span className="brand-mark">C</span>
            <span>compliq<span className="brand-period">.</span></span>
          </div>
          <span>Customer conversations, handled thoughtfully.</span>
        </div>
      </footer>
    </div>
  )
}
