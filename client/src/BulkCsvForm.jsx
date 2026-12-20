import { useRef, useState } from 'react'
import { api, getRequestErrorMessage } from './api'

export function BulkCsvForm({ activeBusinessId, activeBusinessName, onUploadComplete }) {
  const fileInputRef = useRef(null)
  const [selectedFile, setSelectedFile] = useState(null)
  const [uploading, setUploading] = useState(false)
  const [error, setError] = useState('')
  const [report, setReport] = useState(null)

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
    setReport(null)

    try {
      const formData = new FormData()
      formData.append('file', selectedFile)

      const response = await api.post('/complaints/bulk', formData, {
        headers: { 'Content-Type': 'multipart/form-data' },
      })

      const data = response.data
      if (
        !data ||
        !Number.isInteger(data.total) ||
        !Number.isInteger(data.succeeded) ||
        !Array.isArray(data.results)
      ) {
        throw new Error('The server returned an invalid bulk upload report.')
      }

      setReport(data)
      setSelectedFile(null)
      if (fileInputRef.current) {
        fileInputRef.current.value = ''
      }
      if (data.succeeded > 0) {
        onUploadComplete()
      }
    } catch (requestError) {
      const csvDetail = requestError?.response?.data?.error
      setError(
        typeof csvDetail === 'string' && csvDetail
          ? csvDetail
          : getRequestErrorMessage(requestError, 'Could not process the CSV file.'),
      )
    } finally {
      setUploading(false)
    }
  }

  return (
    <div id="complaint-bulk-form" className="bulk-upload-panel">
      <div className="bulk-upload-info">
        <div>
          <strong>CSV format requirements</strong>
          <p>
            Required headers: <code>businessId,message,source</code> (optional:{' '}
            <code>customerContact</code>; up to 10 rows, max 1 MB).
            Active workspace ID: <code>{activeBusinessId}</code>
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
          {uploading ? 'Processing CSV…' : 'Upload & analyze'}
        </button>
      </form>

      {error && (
        <p className="form-error" role="alert">
          {error}
        </p>
      )}

      {report && (
        <div className="bulk-report" role="status">
          <div className="bulk-report-summary">
            <strong>
              Processed {report.total} row{report.total === 1 ? '' : 's'}:{' '}
              {report.succeeded} succeeded, {report.failed} failed
            </strong>
          </div>
          <ul className="bulk-results-list">
            {report.results.map((item) => (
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
        </div>
      )}
    </div>
  )
}
