import { useEffect, useMemo, useState } from 'react'
import type {
  AssignmentWithStats,
  EssayStage,
  EssayWithContext,
  Student,
  SubmissionState,
  Tone
} from '@shared/types'
import {
  Badge,
  Button,
  Confirm,
  EmptyState,
  Field,
  Icon,
  IconButton,
  Input,
  Modal,
  Panel,
  Progress,
  SearchInput,
  SectionLabel,
  Segmented,
  Select,
  Textarea,
  Tooltip,
  useToast
} from '../design-system'
import { api, formatDate, formatPercent, relativeDays, todayIso, useJobProgress, useQuery } from '../lib/api'
import type { ScreenProps } from '../App'
import { ExportGradesModal } from './ExportGrades'

const STATE_TONE: Record<SubmissionState, 'neutral' | 'success' | 'warning' | 'danger'> = {
  submitted: 'success',
  late: 'warning',
  missing: 'danger',
  excused: 'neutral'
}

export function AssignmentsScreen({ target, navigate }: ScreenProps): JSX.Element {
  const { data: classes } = useQuery(() => api.classes.list(), [], ['classes'])
  const [classFilter, setClassFilter] = useState<number | null>(
    typeof target.params?.classId === 'number' ? target.params.classId : null
  )
  const { data: assignments } = useQuery(
    () => api.assignments.list(classFilter ?? undefined),
    [classFilter],
    ['assignments', 'essays', 'grades']
  )

  const [selectedId, setSelectedId] = useState<number | null>(
    typeof target.params?.assignmentId === 'number' ? target.params.assignmentId : null
  )
  const [creating, setCreating] = useState(false)
  const [search, setSearch] = useState('')

  useEffect(() => {
    if (selectedId == null && assignments?.length) setSelectedId(assignments[0].id)
  }, [assignments, selectedId])

  const filtered = useMemo(() => {
    const needle = search.trim().toLowerCase()
    if (!needle) return assignments ?? []
    return (assignments ?? []).filter((a) =>
      `${a.title} ${a.className}`.toLowerCase().includes(needle)
    )
  }, [assignments, search])

  const selected = assignments?.find((a) => a.id === selectedId) ?? null

  return (
    <div className="content content--fixed">
      <div className="screen screen--fill">
        <div className="split">
          <Panel
            title="Assignments"
            flush
            actions={
              <Button size="sm" variant="primary" icon="plus" onClick={() => setCreating(true)}>
                New
              </Button>
            }
          >
            <div
              style={{
                padding: 'var(--space-3)',
                borderBottom: '1px solid var(--edge-hairline)',
                display: 'flex',
                flexDirection: 'column',
                gap: 'var(--space-2)'
              }}
            >
              <SearchInput
                placeholder="Search assignments…"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                onClear={() => setSearch('')}
              />
              <Select
                value={classFilter == null ? '' : String(classFilter)}
                onChange={(e) => setClassFilter(e.target.value ? Number(e.target.value) : null)}
              >
                <option value="">All classes</option>
                {(classes ?? []).map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </Select>
            </div>

            {filtered.length ? (
              <div className="list cx-scroll cx-stagger">
                {filtered.map((assignment, index) => (
                  <div
                    key={assignment.id}
                    className={`list__row${assignment.id === selectedId ? ' list__row--active' : ''}`}
                    style={{ ['--i' as string]: index }}
                    onClick={() => setSelectedId(assignment.id)}
                  >
                    <span
                      className="dot"
                      style={{ background: assignment.classColor, color: assignment.classColor }}
                    />
                    <div style={{ minWidth: 0, flex: 1 }}>
                      <div className="cx-truncate" style={{ fontWeight: 500 }}>
                        {assignment.title}
                      </div>
                      <div className="small faint cx-truncate">
                        {assignment.className}
                        {assignment.dueDate ? ` · due ${formatDate(assignment.dueDate)}` : ''}
                      </div>
                    </div>
                    {assignment.essayCount > 0 && (
                      <Tooltip
                        content={`${assignment.gradedCount} of ${assignment.essayCount} graded`}
                      >
                        <div style={{ width: 44, flex: 'none' }}>
                          <Progress
                            value={assignment.gradedCount / Math.max(1, assignment.essayCount)}
                            tone={
                              assignment.finalizedCount === assignment.essayCount
                                ? 'success'
                                : 'accent'
                            }
                          />
                        </div>
                      </Tooltip>
                    )}
                  </div>
                ))}
              </div>
            ) : (
              <EmptyState
                icon="fileText"
                title={search ? 'No matches' : 'No assignments yet'}
                message={
                  search
                    ? 'Try a different search.'
                    : 'Create one here, or upload a syllabus on the Calendar to build a whole year at once.'
                }
                action={
                  <Button variant="primary" icon="plus" onClick={() => setCreating(true)}>
                    New assignment
                  </Button>
                }
              />
            )}
          </Panel>

          {selected ? (
            <AssignmentDetail key={selected.id} assignment={selected} navigate={navigate} />
          ) : (
            <Panel>
              <EmptyState icon="fileText" title="Pick an assignment" message="Select one on the left." />
            </Panel>
          )}
        </div>
      </div>

      {creating && (
        <AssignmentEditor
          defaultClassId={classFilter}
          onClose={() => setCreating(false)}
          onSaved={(saved) => {
            setSelectedId(saved.id)
            setCreating(false)
          }}
        />
      )}
    </div>
  )
}

// ---------------------------------------------------------------------------
// Detail: uploads, roster coverage, late/missing tracking
// ---------------------------------------------------------------------------

function AssignmentDetail({
  assignment,
  navigate
}: {
  assignment: AssignmentWithStats
  navigate: ScreenProps['navigate']
}): JSX.Element {
  const toast = useToast()
  const { data: essays, refresh } = useQuery(
    () => api.essays.listByAssignment(assignment.id),
    [assignment.id],
    ['essays', 'grades']
  )
  const { data: missing } = useQuery(
    () => api.assignments.missing(assignment.id),
    [assignment.id],
    ['essays', 'students']
  )
  const { data: rubrics } = useQuery(() => api.rubrics.list(), [], ['rubrics'])

  const [editing, setEditing] = useState(false)
  const [pasting, setPasting] = useState(false)
  const [jobId, setJobId] = useState<string | null>(null)
  const [confirmDelete, setConfirmDelete] = useState(false)
  const [savingPackage, setSavingPackage] = useState(false)
  const [exportingCsv, setExportingCsv] = useState(false)

  const progress = useJobProgress(jobId)

  useEffect(() => {
    if (!progress?.done) return
    const wasExport = progress.kind === 'export'
    setJobId(null)
    refresh()
    if (progress.error) {
      toast.error(wasExport ? 'Some PDFs could not be written' : 'Some files could not be read', progress.error)
    } else {
      toast.success(wasExport ? 'Annotated PDFs exported' : 'Upload complete')
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [progress?.done])

  const rubric = rubrics?.find((r) => r.id === assignment.rubricId) ?? null

  const upload = async (stage: EssayStage): Promise<void> => {
    const paths = await api.essays.pickFiles()
    if (paths.length === 0) return
    const { jobId: id } = await api.essays.importFiles({
      assignmentId: assignment.id,
      filePaths: paths,
      stage
    })
    setJobId(id)
  }

  const uploadFolder = async (): Promise<void> => {
    const folder = await api.essays.pickFolder()
    if (!folder) return
    try {
      const { jobId: id } = await api.essays.importFolder(assignment.id, folder, assignment.stage)
      setJobId(id)
    } catch (error) {
      toast.error('Could not read folder', error instanceof Error ? error.message : String(error))
    }
  }

  const unmatched = (essays ?? []).filter((e) => e.studentId == null)

  return (
    <Panel
      title={assignment.title}
      subtitle={
        <>
          {assignment.className}
          {assignment.dueDate ? ` · due ${formatDate(assignment.dueDate)} (${relativeDays(assignment.dueDate)})` : ' · no due date'}
          {rubric ? ` · ${rubric.name}` : ' · no rubric'}
        </>
      }
      flush
      actions={
        <>
          <Button
            size="sm"
            variant="primary"
            icon="sparkles"
            disabled={(essays?.length ?? 0) === 0}
            onClick={() => navigate({ route: 'grading', params: { assignmentId: assignment.id } })}
          >
            Grade
          </Button>
          <Button size="sm" icon="upload" onClick={() => void upload(assignment.stage)}>
            Upload
          </Button>
          <IconButton icon="folder" label="Import a folder" onClick={() => void uploadFolder()} />
          <IconButton icon="messageSquare" label="Paste an essay" onClick={() => setPasting(true)} />
          <Tooltip content="Export grades as a gradebook CSV">
            <IconButton
              icon="download"
              label="Export grades"
              disabled={assignment.gradedCount === 0}
              onClick={() => setExportingCsv(true)}
            />
          </Tooltip>
          <Tooltip content="Save an annotated PDF for every graded essay">
            <IconButton
              icon="printer"
              label="Export annotated PDFs"
              disabled={assignment.gradedCount === 0}
              onClick={async () => {
                try {
                  const { jobId: id } = await api.exports.annotatedPdfBatch(assignment.id)
                  setJobId(id)
                } catch (error) {
                  const message = error instanceof Error ? error.message : String(error)
                  if (message !== 'Export cancelled.') toast.error('Export failed', message)
                }
              }}
            />
          </Tooltip>
          <IconButton
            icon="wand"
            label="Save as reusable package"
            onClick={async () => {
              setSavingPackage(true)
              try {
                await api.prompts.saveFromAssignment(assignment.id, assignment.title)
                toast.success('Saved to the prompt library', 'Reuse it next year in one click.')
              } finally {
                setSavingPackage(false)
              }
            }}
            disabled={savingPackage}
          />
          <IconButton icon="edit" label="Edit assignment" onClick={() => setEditing(true)} />
          <IconButton
            icon="trash"
            label="Delete assignment"
            danger
            onClick={() => setConfirmDelete(true)}
          />
        </>
      }
    >
      {/* Import progress */}
      {progress && !progress.done && (
        <div
          style={{
            padding: 'var(--space-3) var(--space-5)',
            borderBottom: '1px solid var(--edge-hairline)'
          }}
        >
          <div className="cx-row small" style={{ marginBottom: 'var(--space-2)' }}>
            <Icon name="upload" size={13} />
            Reading {progress.label} ({progress.current + 1} of {progress.total})
          </div>
          <Progress value={progress.current / Math.max(1, progress.total)} active />
        </div>
      )}

      {/* Coverage summary */}
      <div
        style={{
          display: 'flex',
          gap: 'var(--space-5)',
          padding: 'var(--space-4) var(--space-5)',
          borderBottom: '1px solid var(--edge-hairline)',
          flexWrap: 'wrap'
        }}
      >
        <Metric label="Roster" value={assignment.rosterCount} />
        <Metric label="Received" value={assignment.essayCount} />
        <Metric label="Graded" value={assignment.gradedCount} />
        <Metric label="Finalized" value={assignment.finalizedCount} />
        <Metric
          label="Class average"
          value={formatPercent(assignment.averagePercent)}
        />
        {(missing?.length ?? 0) > 0 && (
          <Metric label="Missing" value={missing!.length} tone="danger" />
        )}
      </div>

      {/* Unmatched banner */}
      {unmatched.length > 0 && (
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            gap: 'var(--space-2)',
            padding: 'var(--space-3) var(--space-5)',
            background: 'var(--warning-soft)',
            borderBottom: '1px solid var(--edge-hairline)',
            fontSize: 'var(--text-sm)'
          }}
        >
          <Icon name="alert" size={15} />
          {unmatched.length} essay{unmatched.length === 1 ? '' : 's'} couldn&apos;t be matched to a
          student. Pick a name below before grading.
        </div>
      )}

      <div className="cx-scroll" style={{ overflow: 'auto', minHeight: 0, flex: 1 }}>
        {(essays?.length ?? 0) > 0 ? (
          <table className="cx-table">
            <thead>
              <tr>
                <th>Student</th>
                <th>Source</th>
                <th>Words</th>
                <th>Status</th>
                <th>Submission</th>
                <th style={{ width: 80 }} />
              </tr>
            </thead>
            <tbody>
              {essays!.map((essay) => (
                <EssayRow
                  key={essay.id}
                  essay={essay}
                  classId={assignment.classId}
                  onOpen={() =>
                    navigate({ route: 'grading', params: { assignmentId: assignment.id, essayId: essay.id } })
                  }
                />
              ))}
            </tbody>
          </table>
        ) : (
          <EmptyState
            icon="upload"
            title="No essays uploaded"
            message="Upload PDFs, photos of handwritten work, or Word documents. Charlie reads them and matches each to a student on your roster."
            action={
              <div className="cx-row">
                <Button variant="primary" icon="upload" onClick={() => void upload(assignment.stage)}>
                  Choose files
                </Button>
                <Button icon="folder" onClick={() => void uploadFolder()}>
                  Import a folder
                </Button>
              </div>
            }
          />
        )}

        {/* Missing / late tracker */}
        {(missing?.length ?? 0) > 0 && (
          <div style={{ padding: 'var(--space-5)' }}>
            <SectionLabel>Nothing received from</SectionLabel>
            <div
              style={{
                display: 'flex',
                flexWrap: 'wrap',
                gap: 'var(--space-2)',
                marginTop: 'var(--space-3)'
              }}
            >
              {missing!.map((student: Student) => (
                <Badge key={student.id} tone="danger">
                  {student.firstName} {student.lastName}
                </Badge>
              ))}
            </div>
          </div>
        )}
      </div>

      {editing && (
        <AssignmentEditor
          assignment={assignment}
          defaultClassId={assignment.classId}
          onClose={() => setEditing(false)}
          onSaved={() => setEditing(false)}
        />
      )}

      {pasting && (
        <PasteEssayModal
          assignmentId={assignment.id}
          classId={assignment.classId}
          stage={assignment.stage}
          onClose={() => setPasting(false)}
        />
      )}

      {exportingCsv && (
        <ExportGradesModal
          classId={assignment.classId}
          assignmentId={assignment.id}
          onClose={() => setExportingCsv(false)}
        />
      )}

      <Confirm
        open={confirmDelete}
        destructive
        title={`Delete "${assignment.title}"?`}
        confirmLabel="Delete"
        message="This removes the assignment along with every uploaded essay and grade attached to it."
        onCancel={() => setConfirmDelete(false)}
        onConfirm={async () => {
          await api.assignments.remove(assignment.id)
          toast.info('Assignment deleted')
          setConfirmDelete(false)
        }}
      />
    </Panel>
  )
}

function Metric({
  label,
  value,
  tone
}: {
  label: string
  value: string | number
  tone?: 'danger'
}): JSX.Element {
  return (
    <div className="cx-stat">
      <div
        className="cx-stat__value"
        style={{ fontSize: 'var(--text-lg)', color: tone === 'danger' ? 'var(--danger)' : undefined }}
      >
        {value}
      </div>
      <div className="cx-stat__label">{label}</div>
    </div>
  )
}

function EssayRow({
  essay,
  classId,
  onOpen
}: {
  essay: EssayWithContext
  classId: number
  onOpen: () => void
}): JSX.Element {
  const toast = useToast()
  const { data: students } = useQuery(() => api.students.listByClass(classId), [classId], ['students'])

  return (
    <tr>
      <td>
        {essay.studentId ? (
          <div style={{ fontWeight: 500 }}>{essay.studentName}</div>
        ) : (
          <Select
            value=""
            onChange={async (e) => {
              if (!e.target.value) return
              await api.essays.assignStudent(essay.id, Number(e.target.value))
              toast.success('Matched')
            }}
            style={{ maxWidth: 220 }}
          >
            <option value="">
              {essay.detectedName ? `Unmatched — read "${essay.detectedName}"` : 'Unmatched — pick a student'}
            </option>
            {(students ?? []).map((s) => (
              <option key={s.id} value={s.id}>
                {s.lastName}, {s.firstName}
              </option>
            ))}
          </Select>
        )}
        <div className="small faint cx-truncate" style={{ maxWidth: 260 }}>
          {essay.originalName ?? 'Pasted text'}
        </div>
      </td>
      <td>
        <div className="cx-row small" style={{ gap: 'var(--space-2)' }}>
          <Icon
            name={essay.source === 'image' ? 'image' : essay.source === 'paste' ? 'messageSquare' : 'fileText'}
            size={13}
          />
          {essay.source === 'image' ? 'OCR' : essay.source.toUpperCase()}
          {essay.ocrConfidence != null && (
            <span className="faint">{Math.round(essay.ocrConfidence * 100)}%</span>
          )}
        </div>
        {essay.stage === 'draft' && <Badge tone="violet">Draft</Badge>}
      </td>
      <td className="cx-table__num small faint">{essay.wordCount}</td>
      <td>
        <StatusBadge essay={essay} />
      </td>
      <td>
        <Select
          value={essay.submissionState}
          onChange={async (e) => {
            await api.assignments.setSubmissionState(essay.id, e.target.value as SubmissionState)
          }}
          style={{ maxWidth: 130 }}
        >
          <option value="submitted">On time</option>
          <option value="late">Late</option>
          <option value="missing">Missing</option>
          <option value="excused">Excused</option>
        </Select>
      </td>
      <td>
        <div className="cx-row" style={{ gap: 2, justifyContent: 'flex-end' }}>
          <IconButton icon="eye" label="Open in grading" onClick={onOpen} />
          <IconButton
            icon="trash"
            label="Remove essay"
            danger
            onClick={async () => {
              await api.essays.remove(essay.id)
              toast.info('Essay removed')
            }}
          />
        </div>
      </td>
    </tr>
  )
}

function StatusBadge({ essay }: { essay: EssayWithContext }): JSX.Element {
  switch (essay.status) {
    case 'finalized':
      return (
        <Badge tone="success" dot>
          Finalized
        </Badge>
      )
    case 'graded':
      return (
        <Badge tone="accent" dot>
          Needs review
        </Badge>
      )
    case 'grading':
      return (
        <Badge tone="violet" dot>
          Grading…
        </Badge>
      )
    case 'failed':
      return (
        <Tooltip content={essay.error ?? 'Failed'}>
          <Badge tone="danger" dot>
            Failed
          </Badge>
        </Tooltip>
      )
    default:
      return <Badge dot>Ready</Badge>
  }
}

// ---------------------------------------------------------------------------
// Editors
// ---------------------------------------------------------------------------

export function AssignmentEditor({
  assignment,
  defaultClassId,
  defaultDate,
  onClose,
  onSaved
}: {
  assignment?: AssignmentWithStats
  defaultClassId?: number | null
  defaultDate?: string
  onClose: () => void
  onSaved: (saved: AssignmentWithStats) => void
}): JSX.Element {
  const toast = useToast()
  const { data: classes } = useQuery(() => api.classes.list(), [], ['classes'])
  const { data: rubrics } = useQuery(() => api.rubrics.list(), [], ['rubrics'])

  const [classId, setClassId] = useState<number | null>(
    assignment?.classId ?? defaultClassId ?? null
  )
  const [title, setTitle] = useState(assignment?.title ?? '')
  const [promptText, setPromptText] = useState(assignment?.promptText ?? '')
  const [rubricId, setRubricId] = useState<number | null>(assignment?.rubricId ?? null)
  const [dueDate, setDueDate] = useState(assignment?.dueDate ?? defaultDate ?? todayIso())
  const [points, setPoints] = useState(assignment?.pointsPossible?.toString() ?? '')
  const [stage, setStage] = useState<EssayStage>(assignment?.stage ?? 'final')
  const [tone, setTone] = useState<Tone | 'inherit'>(assignment?.tone ?? 'inherit')
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    if (classId == null && classes?.length) setClassId(classes[0].id)
  }, [classes, classId])

  const save = async (): Promise<void> => {
    if (!classId || !title.trim()) return
    setBusy(true)
    try {
      const input = {
        classId,
        title,
        promptText: promptText.trim() || null,
        rubricId,
        dueDate: dueDate || null,
        pointsPossible: points ? Number(points) : null,
        stage,
        tone: tone === 'inherit' ? null : tone
      }
      const saved = assignment
        ? await api.assignments.update(assignment.id, input)
        : await api.assignments.create(input)
      toast.success(assignment ? 'Assignment updated' : `Created "${saved.title}"`)
      onSaved(saved)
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
      title={assignment ? 'Edit assignment' : 'New assignment'}
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button
            variant="primary"
            icon="save"
            busy={busy}
            disabled={!title.trim() || !classId}
            onClick={() => void save()}
          >
            {assignment ? 'Save' : 'Create'}
          </Button>
        </>
      }
    >
      <div className="cx-col" style={{ gap: 'var(--space-4)' }}>
        <div className="cx-row" style={{ alignItems: 'flex-start', gap: 'var(--space-3)' }}>
          <Field label="Class" className="cx-spacer">
            <Select
              value={classId == null ? '' : String(classId)}
              onChange={(e) => setClassId(e.target.value ? Number(e.target.value) : null)}
            >
              <option value="">Choose…</option>
              {(classes ?? []).map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </Select>
          </Field>
          <Field label="Due date" className="cx-spacer">
            <Input type="date" value={dueDate} onChange={(e) => setDueDate(e.target.value)} />
          </Field>
          <Field label="Points" className="cx-spacer" hint="For your gradebook export.">
            <Input
              type="number"
              min={0}
              value={points}
              placeholder="100"
              onChange={(e) => setPoints(e.target.value)}
            />
          </Field>
        </div>

        <Field label="Title">
          <Input
            value={title}
            placeholder="Essay 2 — Fiscal policy and unemployment"
            onChange={(e) => setTitle(e.target.value)}
            autoFocus
          />
        </Field>

        <Field
          label="Prompt"
          hint="The AI reads this to judge whether the essay actually answers the question."
        >
          <Textarea
            value={promptText}
            rows={5}
            placeholder="In 600–800 words, evaluate whether expansionary fiscal policy is an effective response to cyclical unemployment…"
            onChange={(e) => setPromptText(e.target.value)}
          />
        </Field>

        <div className="cx-row" style={{ alignItems: 'flex-start', gap: 'var(--space-3)' }}>
          <Field label="Rubric" className="cx-spacer">
            <Select
              value={rubricId == null ? '' : String(rubricId)}
              onChange={(e) => setRubricId(e.target.value ? Number(e.target.value) : null)}
            >
              <option value="">No rubric yet</option>
              {(rubrics ?? []).map((r) => (
                <option key={r.id} value={r.id}>
                  {r.name} ({r.subject})
                </option>
              ))}
            </Select>
          </Field>
          <Field label="Stage" className="cx-spacer">
            <Segmented
              options={[
                { value: 'final', label: 'Final' },
                { value: 'draft', label: 'Draft' }
              ]}
              value={stage}
              onChange={setStage}
            />
          </Field>
        </div>

        <Field label="Tone override" hint="Leave on Default to inherit from the class.">
          <Segmented
            options={[
              { value: 'inherit', label: 'Default' },
              { value: 'encouraging', label: 'Encouraging' },
              { value: 'balanced', label: 'Balanced' },
              { value: 'rigorous', label: 'Rigorous' }
            ]}
            value={tone}
            onChange={setTone}
          />
        </Field>
      </div>
    </Modal>
  )
}

function PasteEssayModal({
  assignmentId,
  classId,
  stage,
  onClose
}: {
  assignmentId: number
  classId: number
  stage: EssayStage
  onClose: () => void
}): JSX.Element {
  const toast = useToast()
  const { data: students } = useQuery(() => api.students.listByClass(classId), [classId], ['students'])
  const [studentId, setStudentId] = useState<number | null>(null)
  const [text, setText] = useState('')
  const [busy, setBusy] = useState(false)

  const words = text.trim() ? text.trim().split(/\s+/).length : 0

  return (
    <Modal
      open
      onClose={onClose}
      size="lg"
      title="Paste an essay"
      description="For work shared as a Google Doc — copy the text and paste it here."
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button
            variant="primary"
            icon="plus"
            busy={busy}
            disabled={words < 20}
            onClick={async () => {
              setBusy(true)
              try {
                await api.essays.paste({ assignmentId, stage, studentId, text })
                toast.success('Essay added')
                onClose()
              } catch (error) {
                toast.error('Could not add', error instanceof Error ? error.message : String(error))
              } finally {
                setBusy(false)
              }
            }}
          >
            Add essay
          </Button>
        </>
      }
    >
      <div className="cx-col" style={{ gap: 'var(--space-4)' }}>
        <Field label="Student" hint="Leave unset and Charlie will try to read the name from the text.">
          <Select
            value={studentId == null ? '' : String(studentId)}
            onChange={(e) => setStudentId(e.target.value ? Number(e.target.value) : null)}
          >
            <option value="">Detect automatically</option>
            {(students ?? []).map((s) => (
              <option key={s.id} value={s.id}>
                {s.lastName}, {s.firstName}
              </option>
            ))}
          </Select>
        </Field>
        <Field label="Essay text" aside={`${words} words`}>
          <Textarea
            value={text}
            rows={16}
            autoFocus
            onChange={(e) => setText(e.target.value)}
            placeholder="Paste the full essay…"
          />
        </Field>
      </div>
    </Modal>
  )
}
