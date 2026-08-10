import { useEffect, useMemo, useState } from 'react'
import type { AssignmentWithStats } from '@shared/types'
import {
  Badge,
  Button,
  Field,
  Icon,
  Modal,
  Select,
  useToast
} from '../design-system'
import { api, formatDate, useQuery } from '../lib/api'

/**
 * Gradebook CSV export. Scoped either to one assignment or to a whole class,
 * with the column layout chosen from the formats configured in Settings.
 */
export function ExportGradesModal({
  classId,
  assignmentId,
  onClose
}: {
  classId?: number
  assignmentId?: number
  onClose: () => void
}): JSX.Element {
  const toast = useToast()
  const { data: settings } = useQuery(() => api.settings.get(), [], ['settings'])
  const { data: formats } = useQuery(() => api.settings.listCsvFormats(), [], ['settings'])
  const { data: assignments } = useQuery(
    () => api.assignments.list(classId),
    [classId],
    ['assignments', 'grades']
  )

  const [formatId, setFormatId] = useState<string>('')
  const [selected, setSelected] = useState<Set<number>>(new Set())
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    if (!formatId && settings?.csvFormatId) setFormatId(settings.csvFormatId)
  }, [settings, formatId])

  // Only assignments with something to export are worth listing.
  const exportable = useMemo(
    () => (assignments ?? []).filter((a) => a.gradedCount > 0),
    [assignments]
  )

  useEffect(() => {
    if (selected.size > 0 || exportable.length === 0) return
    setSelected(
      new Set(assignmentId != null ? [assignmentId] : exportable.map((a) => a.id))
    )
  }, [exportable, assignmentId, selected.size])

  const toggle = (id: number): void => {
    const next = new Set(selected)
    if (next.has(id)) next.delete(id)
    else next.add(id)
    setSelected(next)
  }

  const run = async (): Promise<void> => {
    if (selected.size === 0) return
    setBusy(true)
    try {
      const { path } = await api.exports.csv({
        assignmentIds: [...selected],
        formatId: formatId || 'charlie-default'
      })
      toast.push({
        title: 'Gradebook exported',
        message: path,
        tone: 'success',
        action: { label: 'Show in folder', onClick: () => void api.app.showItemInFolder(path) }
      })
      onClose()
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      if (message !== 'Export cancelled.') toast.error('Export failed', message)
      else onClose()
    } finally {
      setBusy(false)
    }
  }

  const totalRows = exportable
    .filter((a) => selected.has(a.id))
    .reduce((sum, a) => sum + a.gradedCount, 0)

  return (
    <Modal
      open
      onClose={onClose}
      title="Export grades"
      description="One row per graded essay, in the column layout your gradebook expects."
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button
            variant="primary"
            icon="download"
            busy={busy}
            disabled={selected.size === 0}
            onClick={() => void run()}
          >
            Export {totalRows} row{totalRows === 1 ? '' : 's'}
          </Button>
        </>
      }
    >
      <div className="cx-col" style={{ gap: 'var(--space-4)' }}>
        <Field
          label="Format"
          hint="Add or edit formats in Settings if your gradebook wants different columns."
        >
          <Select value={formatId} onChange={(e) => setFormatId(e.target.value)}>
            {(formats ?? []).map((f) => (
              <option key={f.id} value={f.id}>
                {f.name}
              </option>
            ))}
          </Select>
        </Field>

        {exportable.length === 0 ? (
          <div className="cx-row small faint">
            <Icon name="info" size={14} />
            Nothing graded yet, so there is nothing to export.
          </div>
        ) : (
          <div>
            <div className="cx-row" style={{ marginBottom: 'var(--space-2)' }}>
              <span className="cx-section-label">Assignments</span>
              <div className="cx-spacer" />
              <Button
                size="xs"
                variant="ghost"
                onClick={() =>
                  setSelected(
                    selected.size === exportable.length
                      ? new Set()
                      : new Set(exportable.map((a) => a.id))
                  )
                }
              >
                {selected.size === exportable.length ? 'Clear all' : 'Select all'}
              </Button>
            </div>

            <div
              className="cx-col cx-scroll"
              style={{ gap: 'var(--space-1)', maxHeight: 320, overflow: 'auto' }}
            >
              {exportable.map((assignment) => (
                <AssignmentRow
                  key={assignment.id}
                  assignment={assignment}
                  checked={selected.has(assignment.id)}
                  onToggle={() => toggle(assignment.id)}
                />
              ))}
            </div>
          </div>
        )}
      </div>
    </Modal>
  )
}

function AssignmentRow({
  assignment,
  checked,
  onToggle
}: {
  assignment: AssignmentWithStats
  checked: boolean
  onToggle: () => void
}): JSX.Element {
  return (
    <label
      className="list__row"
      style={{ cursor: 'pointer' }}
      onClick={(e) => {
        e.preventDefault()
        onToggle()
      }}
    >
      <span
        style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          width: 18,
          height: 18,
          flex: 'none',
          borderRadius: 'var(--radius-xs)',
          border: checked ? 'none' : '1px solid var(--edge-strong)',
          background: checked ? 'var(--accent-gradient)' : 'var(--glass-sunken)',
          color: '#fff',
          boxShadow: checked ? '0 0 12px -3px var(--accent-glow)' : 'var(--inset-sunken)',
          transition: 'background var(--dur-fast) var(--ease-glass)'
        }}
      >
        {checked && <Icon name="check" size={12} strokeWidth={2.6} />}
      </span>

      <span
        className="dot"
        style={{ background: assignment.classColor, color: assignment.classColor }}
      />

      <span style={{ minWidth: 0, flex: 1 }}>
        <span className="cx-truncate" style={{ display: 'block', fontWeight: 500 }}>
          {assignment.title}
        </span>
        <span className="small faint">
          {assignment.className}
          {assignment.dueDate ? ` · ${formatDate(assignment.dueDate)}` : ''}
        </span>
      </span>

      <Badge tone={assignment.finalizedCount === assignment.gradedCount ? 'success' : 'accent'}>
        {assignment.gradedCount} graded
      </Badge>
    </label>
  )
}
