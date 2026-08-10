import { useMemo, useState } from 'react'
import type { CsvField, CsvFormat } from '@shared/types'
import {
  Badge,
  Button,
  Confirm,
  Field,
  Icon,
  IconButton,
  Input,
  Modal,
  Panel,
  Select,
  Switch,
  Tooltip,
  useToast
} from '../design-system'
import { api, useQuery } from '../lib/api'

/**
 * Gradebook export formats. Charlie ships four presets; a teacher whose school
 * uses something else duplicates the closest one and rearranges the columns
 * until the import stops complaining.
 */

const BUILTIN_IDS = new Set(['charlie-default', 'google-classroom', 'powerschool', 'canvas'])

const FIELD_LABELS: { value: CsvField; label: string }[] = [
  { value: 'studentLastName', label: 'Student — last name' },
  { value: 'studentFirstName', label: 'Student — first name' },
  { value: 'studentFullName', label: 'Student — full name' },
  { value: 'studentExternalId', label: 'Student — school ID' },
  { value: 'studentEmail', label: 'Student — email' },
  { value: 'className', label: 'Class name' },
  { value: 'assignmentTitle', label: 'Assignment title' },
  { value: 'dueDate', label: 'Due date' },
  { value: 'pointsEarned', label: 'Score (points earned)' },
  { value: 'pointsPossible', label: 'Points possible' },
  { value: 'percent', label: 'Percent' },
  { value: 'letterGrade', label: 'Letter grade' },
  { value: 'submissionState', label: 'Submission status' },
  { value: 'overallFeedback', label: 'Overall feedback' }
]

const DELIMITERS: { value: CsvFormat['delimiter']; label: string }[] = [
  { value: ',', label: 'Comma (.csv)' },
  { value: '\t', label: 'Tab (.tsv)' },
  { value: ';', label: 'Semicolon' }
]

export function CsvFormatsPanel({
  currentId,
  onPickDefault
}: {
  currentId: string
  onPickDefault: (id: string) => void
}): JSX.Element {
  const toast = useToast()
  const { data: formats, refresh } = useQuery(() => api.settings.listCsvFormats(), [], ['settings'])
  const [editing, setEditing] = useState<CsvFormat | null>(null)
  const [confirmDelete, setConfirmDelete] = useState<CsvFormat | null>(null)

  const startNew = (): void => {
    setEditing({
      id: '',
      name: '',
      delimiter: ',',
      includeHeader: true,
      columns: [
        { header: 'Last Name', field: 'studentLastName' },
        { header: 'First Name', field: 'studentFirstName' },
        { header: 'Score', field: 'pointsEarned' }
      ]
    })
  }

  const duplicate = (format: CsvFormat): void => {
    setEditing({
      ...format,
      id: '',
      name: `${format.name} (copy)`,
      columns: format.columns.map((c) => ({ ...c }))
    })
  }

  return (
    <Panel
      title="Gradebook export formats"
      subtitle="Match the column layout your school's gradebook expects"
      icon="download"
      actions={
        <Button size="sm" icon="plus" onClick={startNew}>
          New format
        </Button>
      }
    >
      <div className="cx-col" style={{ gap: 'var(--space-4)' }}>
        <Field
          label="Default format"
          hint="Pre-selected whenever you export grades. You can still change it per export."
        >
          <Select value={currentId} onChange={(e) => onPickDefault(e.target.value)}>
            {(formats ?? []).map((f) => (
              <option key={f.id} value={f.id}>
                {f.name}
              </option>
            ))}
          </Select>
        </Field>

        <div className="cx-col" style={{ gap: 'var(--space-2)' }}>
          {(formats ?? []).map((format) => {
            const builtin = BUILTIN_IDS.has(format.id)
            return (
              <div
                key={format.id}
                className="cx-surface cx-surface--3"
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  gap: 'var(--space-3)',
                  padding: 'var(--space-3)',
                  borderRadius: 'var(--radius-md)'
                }}
              >
                <div style={{ minWidth: 0, flex: 1 }}>
                  <div className="cx-row" style={{ gap: 'var(--space-2)' }}>
                    <span style={{ fontWeight: 500 }}>{format.name}</span>
                    {builtin && <Badge>Built in</Badge>}
                    {format.id === currentId && <Badge tone="accent">Default</Badge>}
                  </div>
                  <div className="small faint cx-truncate">
                    {format.columns.map((c) => c.header).join(' · ')}
                  </div>
                </div>

                <Tooltip content={builtin ? 'Duplicate to customise' : 'Duplicate'}>
                  <IconButton icon="copy" label="Duplicate" onClick={() => duplicate(format)} />
                </Tooltip>
                {!builtin && (
                  <>
                    <IconButton icon="edit" label="Edit format" onClick={() => setEditing(format)} />
                    <IconButton
                      icon="trash"
                      label="Delete format"
                      danger
                      onClick={() => setConfirmDelete(format)}
                    />
                  </>
                )}
              </div>
            )
          })}
        </div>
      </div>

      {editing && (
        <CsvFormatEditor
          format={editing}
          onClose={() => setEditing(null)}
          onSaved={() => {
            setEditing(null)
            refresh()
          }}
        />
      )}

      <Confirm
        open={confirmDelete !== null}
        destructive
        title={`Delete "${confirmDelete?.name}"?`}
        confirmLabel="Delete"
        message="Exports already saved to disk are unaffected."
        onCancel={() => setConfirmDelete(null)}
        onConfirm={async () => {
          if (!confirmDelete) return
          await api.settings.deleteCsvFormat(confirmDelete.id)
          if (confirmDelete.id === currentId) onPickDefault('charlie-default')
          toast.info('Format deleted')
          setConfirmDelete(null)
          refresh()
        }}
      />
    </Panel>
  )
}

function slugify(name: string): string {
  const base = name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '')
  // A short suffix keeps two formats with the same name from colliding.
  return `${base || 'format'}-${Math.random().toString(36).slice(2, 7)}`
}

function CsvFormatEditor({
  format,
  onClose,
  onSaved
}: {
  format: CsvFormat
  onClose: () => void
  onSaved: () => void
}): JSX.Element {
  const toast = useToast()
  // Criterion columns let a school pull individual rubric lines into the
  // gradebook, so the picker offers whatever criteria actually exist.
  const { data: criterionNames } = useQuery(() => api.binder.criterionNames(), [], ['rubrics'])

  const [draft, setDraft] = useState<CsvFormat>(format)
  const [busy, setBusy] = useState(false)

  const fieldOptions = useMemo(
    () => [
      ...FIELD_LABELS,
      ...(criterionNames ?? []).map((name) => ({
        value: `criterion:${name}` as CsvField,
        label: `Rubric score — ${name}`
      }))
    ],
    [criterionNames]
  )

  const setColumn = (index: number, patch: Partial<CsvFormat['columns'][number]>): void => {
    setDraft({
      ...draft,
      columns: draft.columns.map((c, i) => (i === index ? { ...c, ...patch } : c))
    })
  }

  const move = (index: number, direction: 1 | -1): void => {
    const target = index + direction
    if (target < 0 || target >= draft.columns.length) return
    const columns = [...draft.columns]
    ;[columns[index], columns[target]] = [columns[target], columns[index]]
    setDraft({ ...draft, columns })
  }

  const save = async (): Promise<void> => {
    if (!draft.name.trim()) return
    if (draft.columns.length === 0) {
      toast.warning('Add at least one column')
      return
    }
    setBusy(true)
    try {
      await api.settings.saveCsvFormat({
        ...draft,
        name: draft.name.trim(),
        id: draft.id || slugify(draft.name)
      })
      toast.success('Format saved')
      onSaved()
    } catch (error) {
      toast.error('Could not save', error instanceof Error ? error.message : String(error))
    } finally {
      setBusy(false)
    }
  }

  return (
    <Modal
      open
      onClose={onClose}
      size="lg"
      title={format.id ? 'Edit export format' : 'New export format'}
      description="One row per graded essay. Columns come out in the order below."
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button
            variant="primary"
            icon="save"
            busy={busy}
            disabled={!draft.name.trim()}
            onClick={() => void save()}
          >
            Save
          </Button>
        </>
      }
    >
      <div className="cx-col" style={{ gap: 'var(--space-4)' }}>
        <div className="cx-row" style={{ alignItems: 'flex-start', gap: 'var(--space-3)' }}>
          <Field label="Name" className="cx-spacer">
            <Input
              value={draft.name}
              placeholder="Skyward import"
              autoFocus
              onChange={(e) => setDraft({ ...draft, name: e.target.value })}
            />
          </Field>
          <Field label="Separator" className="cx-spacer">
            <Select
              value={draft.delimiter}
              onChange={(e) =>
                setDraft({ ...draft, delimiter: e.target.value as CsvFormat['delimiter'] })
              }
            >
              {DELIMITERS.map((d) => (
                <option key={d.value} value={d.value}>
                  {d.label}
                </option>
              ))}
            </Select>
          </Field>
        </div>

        <Switch
          checked={draft.includeHeader}
          onChange={(includeHeader) => setDraft({ ...draft, includeHeader })}
          label="Include a header row"
        />

        <div>
          <div className="cx-row" style={{ marginBottom: 'var(--space-2)' }}>
            <span className="cx-section-label">Columns</span>
            <div className="cx-spacer" />
            <Button
              size="xs"
              icon="plus"
              onClick={() =>
                setDraft({
                  ...draft,
                  columns: [...draft.columns, { header: 'New column', field: 'pointsEarned' }]
                })
              }
            >
              Add column
            </Button>
          </div>

          <div className="cx-col" style={{ gap: 'var(--space-2)' }}>
            {draft.columns.map((column, index) => (
              <div key={index} className="cx-row" style={{ gap: 'var(--space-2)' }}>
                <span className="faint" style={{ display: 'flex' }}>
                  <Icon name="grip" size={14} />
                </span>
                <Input
                  small
                  value={column.header}
                  placeholder="Column heading"
                  style={{ maxWidth: 180 }}
                  onChange={(e) => setColumn(index, { header: e.target.value })}
                />
                <Select
                  value={column.field}
                  onChange={(e) => setColumn(index, { field: e.target.value as CsvField })}
                >
                  {fieldOptions.map((option) => (
                    <option key={option.value} value={option.value}>
                      {option.label}
                    </option>
                  ))}
                  {/* A criterion that no longer exists in any rubric still needs
                      to render, or editing the format would silently drop it. */}
                  {!fieldOptions.some((o) => o.value === column.field) && (
                    <option value={column.field}>{column.field}</option>
                  )}
                </Select>
                <IconButton
                  icon="chevronUp"
                  label="Move up"
                  disabled={index === 0}
                  onClick={() => move(index, -1)}
                />
                <IconButton
                  icon="chevronDown"
                  label="Move down"
                  disabled={index === draft.columns.length - 1}
                  onClick={() => move(index, 1)}
                />
                <IconButton
                  icon="trash"
                  label="Remove column"
                  danger
                  onClick={() =>
                    setDraft({ ...draft, columns: draft.columns.filter((_, i) => i !== index) })
                  }
                />
              </div>
            ))}
          </div>
        </div>

        <div
          className="cx-surface cx-surface--sunken"
          style={{ padding: 'var(--space-3)', borderRadius: 'var(--radius-md)' }}
        >
          <div className="cx-section-label">Preview</div>
          <div
            className="mono small"
            style={{ marginTop: 'var(--space-2)', overflowX: 'auto', whiteSpace: 'pre' }}
          >
            {draft.includeHeader &&
              `${draft.columns.map((c) => c.header).join(draft.delimiter === '\t' ? '  →  ' : draft.delimiter)}\n`}
            {draft.columns
              .map((c) => sampleFor(c.field))
              .join(draft.delimiter === '\t' ? '  →  ' : draft.delimiter)}
          </div>
        </div>
      </div>
    </Modal>
  )
}

/** Plausible sample values so the preview shows real column shapes. */
function sampleFor(field: CsvField): string {
  switch (field) {
    case 'studentLastName':
      return 'Rivera'
    case 'studentFirstName':
      return 'Sofia'
    case 'studentFullName':
      return 'Sofia Rivera'
    case 'studentExternalId':
      return '10482'
    case 'studentEmail':
      return 'sofia.rivera@school.edu'
    case 'className':
      return 'AP Government'
    case 'assignmentTitle':
      return 'Essay 2'
    case 'dueDate':
      return '2026-10-14'
    case 'pointsEarned':
      return '87.5'
    case 'pointsPossible':
      return '100'
    case 'percent':
      return '87.5'
    case 'letterGrade':
      return 'B+'
    case 'submissionState':
      return 'submitted'
    case 'overallFeedback':
      return '"You are arguing, not summarizing…"'
    default:
      return field.startsWith('criterion:') ? '3' : ''
  }
}
