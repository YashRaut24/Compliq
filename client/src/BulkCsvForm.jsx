import { useEffect, useRef, useState } from 'react'
import { api, getRequestErrorMessage, isBulkImportJob } from './api'

const ACTIVE_STATUSES = new Set(['queued', 'processing'])
const POLL_INTERVAL_MS = 1500

const STATUS_LABELS = {
  queued: 'Queued',
  processing: 'Processing',
  completed: 'Completed',
  completed_with_errors: 'Completed with errors',
  failed: 'Failed',
  cancelled: 'Cancelled',
}

export function BulkCsvForm({ activeBusinessId, activeBusinessName, onUploadComplete }) {
  const fileInputRef = useRef(null)
  const onUploadCompleteRef = useRef(onUploadComplete)
  const lastSucceededByJobRef = useRef(new Map())

  const [selectedFile, setSelectedFile] = useState(null)
  const [uploading, setUploading] = useState(false)
  const [cancelling, setCancelling] = useState(false)
  const [error, setError] = useState('')
  const [activeJob, setActiveJob] = useState(null)
  const [recentJobs, setRecentJobs] = useState([])

  useEffect(() => {
    onUploadCompleteRef.current = onUploadComplete
  }, [onUploadComplete])

  function mergeRecentJob(job) {
    setRecentJobs((current) => {
      const rest = current.filter((item) => item.id !== job.id)
      return [job, ...rest].slice(0, 5)
    })
  }

  function notifyIfNewSuccesses(job) {
    const prevSucceeded = lastSucceededByJobRef.current.get(job.id) ?? 0
    if (job.succeeded > prevSucceeded) {
      lastSucceededByJobRef.current.set(job.id, job.succeeded)
      onUploadCompleteRef.current?.()
    }
  }

  useEffect(() => {
    let mounted = true
    const controller = new AbortController()

    async function loadRecentJobs() {
      try {
        const response = await api.get('/complaints/bulk/jobs', {
          signal: controller.signal,
        })
        const jobs = response.data?.jobs
        if (!mounted || !Array.isArray(jobs)) return
        const validJobs = jobs.filter(isBulkImportJob)
        setRecentJobs(validJobs.slice(0, 5))
        for (const job of validJobs) {
          lastSucceededByJobRef.current.set(job.id, job.succeeded)
        }
        const running = validJobs.find((job) => ACTIVE_STATUSES.has(job.status))
        if (running) {
          setActiveJob(running)
        } else if (validJobs[0]) {
          setActiveJob((current) => current || validJobs[0])
        }
      } catch {
        // Non-fatal: user can still upload a new CSV.
      }
    }

    loadRecentJobs()
    return () => {
      mounted = false
      controller.abort()
    }
  }, [])

  const pollingJobId =
    activeJob && ACTIVE_STATUSES.has(activeJob.status) ? activeJob.id : ''

  useEffect(() => {
    if (!pollingJobId) return undefined

    let active = true
    const controller = new AbortController()

    async function pollStatus() {
      try {
        const response = await api.get(
          `/complaints/bulk/jobs/${encodeURIComponent(pollingJobId)}`,
          { signal: controller.signal },
        )
        const nextJob = response.data?.job
        if (!active || !isBulkImportJob(nextJob)) return
        setActiveJob(nextJob)
        mergeRecentJob(nextJob)
        notifyIfNewSuccesses(nextJob)
      } catch (requestError) {
        if (!active || controller.signal.aborted) return
        setError(
          getRequestErrorMessage(requestError, 'Could not refresh bulk import job status.'),
        )
      }
    }

    const timer = window.setInterval(pollStatus, POLL_INTERVAL_MS)
    return () => {
      active = false
      controller.abort()
      window.clearInterval(timer)
    }
  }, [pollingJobId])

  function downloadTemplate() {
    const sampleRows = [
      'businessId,message,source,customerContact',
      `${activeBusinessId},"My order arrived two days late and I need an update.",email,customer@example.com`,
      `${activeBusinessId},"I was billed twice for my monthly subscription.",whatsapp,+919876543210`,
    ]
    const blob = new Blob([`${sampleRows.join('\n')}\n`], { type: 'text/csv;charset=utf-8' })
    const url = URL.createObjectURL(blob)
    const link = document.createElement('a')
    link.href = url
    link.download = 'compliq-complaints-template.csv'
    document.body.appendChild(link)
    link.click()
    link.remove()
    URL.revokeObjectURL(url)
  }

  async function handleSubmit(event) {
    event.preventDefault()
    if (!selectedFile) {
      setError('Choose a CSV file to upload.')
      return
    }

    setUploading(true)
    setError('')

    try {
      const formData = new FormData()
      formData.append('file', selectedFile)

      const response = await api.post('/complaints/bulk', formData, {
        headers: { 'Content-Type': 'multipart/form-data' },
      })

      const job = response.data?.job
      if (!isBulkImportJob(job)) {
        throw new Error('The server returned an invalid bulk upload job.')
      }

      lastSucceededByJobRef.current.set(job.id, job.succeeded)
      setActiveJob(job)
      mergeRecentJob(job)
      setSelectedFile(null)
      if (fileInputRef.current) {
        fileInputRef.current.value = ''
      }
    } catch (requestError) {
      const csvDetail = requestError?.response?.data?.error
      setError(
        typeof csvDetail === 'string' && csvDetail
          ? csvDetail
          : getRequestErrorMessage(requestError, 'Could not queue the CSV file.'),
      )
    } finally {
      setUploading(false)
    }
  }

  async function handleCancelJob() {
    if (!activeJob || !ACTIVE_STATUSES.has(activeJob.status)) return
    setCancelling(true)
    setError('')
    try {
      const response = await api.post(
        `/complaints/bulk/jobs/${encodeURIComponent(activeJob.id)}/cancel`,
      )
      const cancelledJob = response.data?.job
      if (isBulkImportJob(cancelledJob)) {
        setActiveJob(cancelledJob)
        mergeRecentJob(cancelledJob)
      }
    } catch (requestError) {
      setError(getRequestErrorMessage(requestError, 'Could not cancel the import job.'))
    } finally {
      setCancelling(false)
    }
  }

  const progressPercent =
    activeJob && activeJob.total > 0
      ? Math.min(100, Math.round((activeJob.processed / activeJob.total) * 100))
      : 0

  const isJobRunning = Boolean(activeJob && ACTIVE_STATUSES.has(activeJob.status))

  return (
    <div id="complaint-bulk-form" className="bulk-upload-panel">
      <div className="bulk-upload-info">
        <div>
          <strong>CSV format requirements</strong>
          <p>
            Required headers: <code>businessId,message,source</code> (optional:{' '}
            <code>customerContact</code>; up to 100 rows, max 2 MB). Jobs run in the
            background so large uploads never time out. Active workspace ID:{' '}
            <code>{activeBusinessId}</code>
            {activeBusinessName ? ` (${activeBusinessName})` : ''}.
          </p>
        </div>
        <button type="button" className="secondary-button" onClick={downloadTemplate}>
          Download template CSV
        </button>
      </div>

      <form className="bulk-upload-form" onSubmit={handleSubmit}>
        <div className="form-field">
          <label htmlFor="bulk-csv-file">Complaint CSV file</label>
          <input
            ref={fileInputRef}
            id="bulk-csv-file"
            type="file"
            accept=".csv,text/csv"
            disabled={uploading}
            onChange={(event) => {
              setSelectedFile(event.target.files?.[0] || null)
              setError('')
            }}
          />
        </div>
        <button
          type="submit"
          className="submit-button"
          disabled={uploading || !selectedFile}
        >
          {uploading ? 'Queueing…' : 'Upload & queue'}
        </button>
      </form>

      {error && (
        <p className="form-error" role="alert">
          {error}
        </p>
      )}

      {activeJob && (
        <div className="bulk-report" role="status" aria-live="polite">
          <div className="bulk-report-header">
            <div className="bulk-report-summary">
              <span className={`badge bulk-job-badge bulk-job-${activeJob.status}`}>
                {STATUS_LABELS[activeJob.status] || activeJob.status}
              </span>
              <strong>
                {activeJob.filename}: {activeJob.processed}/{activeJob.total} processed
                {' · '}
                {activeJob.succeeded} succeeded, {activeJob.failed} failed
              </strong>
            </div>
            {isJobRunning && (
              <button
                type="button"
                className="secondary-button bulk-cancel-button"
                onClick={handleCancelJob}
                disabled={cancelling}
              >
                {cancelling ? 'Cancelling…' : 'Cancel job'}
              </button>
            )}
          </div>

          <div
            className="bulk-progress-track"
            role="progressbar"
            aria-valuenow={progressPercent}
            aria-valuemin={0}
            aria-valuemax={100}
          >
            <div
              className={`bulk-progress-fill bulk-progress-${activeJob.status}`}
              style={{ width: `${progressPercent}%` }}
            />
          </div>

          {activeJob.error && <p className="form-error">{activeJob.error}</p>}

          {activeJob.results.length > 0 && (
            <ul className="bulk-results-list">
              {activeJob.results.map((item) => (
                <li
                  key={item.row}
                  className={`bulk-result-item ${item.success ? 'bulk-result-ok' : 'bulk-result-fail'}`}
                >
                  <span className="bulk-row-num">Row {item.row}</span>
                  <span className="bulk-row-status">
                    {item.success
                      ? `Created (#${String(item.complaintId).slice(-6)})`
                      : item.error || 'Failed'}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}

      {recentJobs.length > 1 && (
        <div className="bulk-recent-jobs">
          <span className="bulk-recent-label">RECENT IMPORT JOBS</span>
          <div className="bulk-recent-list">
            {recentJobs.map((job) => (
              <button
                key={job.id}
                type="button"
                className={`bulk-recent-chip ${activeJob?.id === job.id ? 'active' : ''}`}
                onClick={() => setActiveJob(job)}
              >
                <span>{job.filename}</span>
                <span className="bulk-recent-meta">
                  {job.processed}/{job.total} · {STATUS_LABELS[job.status] || job.status}
                </span>
              </button>
            ))}
          </div>
        </div>
      )}
    </div>
  )
}
