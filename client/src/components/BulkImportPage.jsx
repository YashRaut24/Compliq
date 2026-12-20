import { BulkCsvForm } from '../BulkCsvForm'
import { Icon } from './Icon'

export function BulkImportPage({
  activeBusinessId,
  activeBusinessName,
  onUploadComplete,
  onOpenSettings,
}) {
  if (!activeBusinessId) {
    return (
      <div className="feedback-state dashboard-empty">
        <div className="empty-icon"><Icon name="upload" size={23} /></div>
        <h3>Select a workspace to import CSVs</h3>
        <p>Create a business profile in Settings before uploading bulk complaint batches.</p>
        <button type="button" className="submit-button" onClick={onOpenSettings}>
          Go to Settings
        </button>
      </div>
    )
  }

  return (
    <div className="feature-page-grid">
      <section className="settings-card">
        <div className="settings-card-heading">
          <div className="settings-icon"><Icon name="upload" size={19} /></div>
          <div>
            <h2>Bulk CSV import</h2>
            <p>Upload up to 100 complaints at once. Jobs process asynchronously in the background with live progress polling.</p>
          </div>
        </div>
        <BulkCsvForm
          activeBusinessId={activeBusinessId}
          activeBusinessName={activeBusinessName}
          onUploadComplete={onUploadComplete}
        />
      </section>
    </div>
  )
}
