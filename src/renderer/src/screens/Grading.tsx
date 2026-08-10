import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type {
  Annotation,
  AssignmentWithStats,
  CriterionScore,
  EssayWithContext,
  Grade,
  Tone
} from '@shared/types'
import {
  Badge,
  Button,
  Confirm,
  Divider,
  EmptyState,
  Field,
  Icon,
  IconButton,
  Input,
  Modal,
  Panel,
  Progress,
  SectionLabel,
  Segmented,
  Select,
  Textarea,
  Tooltip,
  useToast
} from '../design-system'
import {
  api,
  formatPercent,
  formatUsd,
  letterGrade,
  useJobProgress,
  useQuery
} from '../lib/api'
import type { ScreenProps } from '../App'

type Phase = 'idle' | 'calibrating' | 'reviewing-calibration' | 'batch'

export function GradingScreen({ target, navigate }: ScreenProps): JSX.Element {
  const { data: assignments } = useQuery(
    () => api.assignments.list(),
    [],
    ['assignments', 'essays', 'grades']
  )

  const [assignmentId, setAssignmentId] = useState<number | null>(
    typeof target.params?.assignmentId === 'number' ? target.params.assignmentId : null
  )

  // Default to whichever assignment has the most ungraded work waiting.
  useEffect(() => {
    if (assignmentId != null || !assignments?.length) return
    const pending = [...assignments]
      .filter((a) => a.essayCount > a.finalizedCount)
      .sort((a, b) => b.essayCount - b.finalizedCount - (a.essayCount - a.finalizedCount))
    setAssignmentId((pending[0] ?? assignments[0]).id)
  }, [assignments, assignmentId])

  const assignment = assignments?.find((a) => a.id === assignmentId) ?? null

  return (
    <div className="content content--fixed">
      <div className="screen screen--fill">
        <div className="cx-row" style={{ flex: 'none' }}>
          <Select
            value={assignmentId == null ? '' : String(assignmentId)}
            onChange={(e) => setAssignmentId(e.target.value ? Number(e.target.value) : null)}
            style={{ maxWidth: 460 }}
          >
            <option value="">Choose an assignment…</option>
            {(assignments ?? []).map((a) => (
              <option key={a.id} value={a.id}>
                {a.className} — {a.title}
                {a.essayCount > 0 ? ` (${a.gradedCount}/${a.essayCount} graded)` : ' (no essays)'}
              </option>
            ))}
          </Select>
          {assignment && (
            <Button
              icon="fileText"
              onClick={() => navigate({ route: 'assignments', params: { assignmentId: assignment.id } })}
            >
              Manage uploads
            </Button>
          )}
        </div>

        {assignment ? (
          <GradingWorkspace key={assignment.id} assignment={assignment} initialEssayId={
            typeof target.params?.essayId === 'number' ? target.params.essayId : null
          } />
        ) : (
          <Panel>
            <EmptyState
              icon="sparkles"
              title="Nothing to grade yet"
              message="Create an assignment and upload some essays first."
            />
          </Panel>
        )}
      </div>
    </div>
  )
}

// ---------------------------------------------------------------------------
// Workspace
// ---------------------------------------------------------------------------

function GradingWorkspace({
  assignment,
  initialEssayId
}: {
  assignment: AssignmentWithStats
  initialEssayId: number | null
}): JSX.Element {
  const toast = useToast()
  const { data: essays, refresh } = useQuery(
    () => api.essays.listByAssignment(assignment.id),
    [assignment.id],
    ['essays', 'grades']
  )
  const { data: settings } = useQuery(() => api.settings.get(), [], ['settings'])

  const [selectedId, setSelectedId] = useState<number | null>(initialEssayId)
  const [phase, setPhase] = useState<Phase>('idle')
  const [jobId, setJobId] = useState<string | null>(null)
  const [calibrationIds, setCalibrationIds] = useState<number[]>([])
  const [calibrationNotes, setCalibrationNotes] = useState('')
  const [toneOverride, setToneOverride] = useState<Tone | 'inherit'>('inherit')
  const [showEstimate, setShowEstimate] = useState<null | { ids: number[]; calibration: boolean }>(null)

  const progress = useJobProgress(jobId)

  const ungraded = useMemo(
    () => (essays ?? []).filter((e) => e.status === 'ready' || e.status === 'failed'),
    [essays]
  )
  const graded = useMemo(
    () => (essays ?? []).filter((e) => e.status === 'graded'),
    [essays]
  )

  useEffect(() => {
    if (selectedId == null && essays?.length) {
      // Open on the first essay awaiting review, else the first essay.
      setSelectedId((graded[0] ?? essays[0]).id)
    }
  }, [essays, graded, selectedId])

  // Job completion
  useEffect(() => {
    if (!progress?.done) return
    setJobId(null)
    refresh()

    if (progress.error) {
      toast.error('Some essays could not be graded', progress.error)
    }
    if (phase === 'calibrating') {
      setPhase('reviewing-calibration')
      if (calibrationIds[0]) setSelectedId(calibrationIds[0])
    } else if (phase === 'batch') {
      setPhase('idle')
      if (!progress.error) toast.success('Batch complete', 'Review each grade before finalizing.')
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [progress?.done])

  const startJob = async (ids: number[], calibration: boolean): Promise<void> => {
    if (!assignment.rubricId) {
      toast.error('No rubric attached', 'Choose a rubric on the assignment before grading.')
      return
    }
    const { jobId: id } = await api.grading.run({
      essayIds: ids,
      tone: toneOverride === 'inherit' ? undefined : toneOverride,
      calibration,
      calibrationNotes: calibration ? null : calibrationNotes.trim() || null
    })
    setJobId(id)
    setPhase(calibration ? 'calibrating' : 'batch')
    if (calibration) setCalibrationIds(ids)
  }

  /** Shows the cost estimate first; the teacher's key is paying for this. */
  const confirmAndRun = async (ids: number[], calibration: boolean): Promise<void> => {
    if (ids.length === 0) return
    setShowEstimate({ ids, calibration })
  }

  const calibrationCount = Math.min(settings?.calibrationCount ?? 3, ungraded.length)
  const selected = essays?.find((e) => e.id === selectedId) ?? null
  const running = jobId != null

  return (
    <>
      {/* Control strip */}
      <Panel flush>
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            gap: 'var(--space-3)',
            padding: 'var(--space-4) var(--space-5)',
            flexWrap: 'wrap'
          }}
        >
          <div style={{ minWidth: 0 }}>
            <div style={{ fontWeight: 600 }}>{assignment.title}</div>
            <div className="small faint">
              {assignment.essayCount} uploaded · {assignment.gradedCount} graded ·{' '}
              {assignment.finalizedCount} finalized
            </div>
          </div>

          <div className="cx-spacer" />

          <Field label="Tone for this batch">
            <Segmented
              options={[
                { value: 'inherit', label: 'Default' },
                { value: 'encouraging', label: 'Encouraging' },
                { value: 'balanced', label: 'Balanced' },
                { value: 'rigorous', label: 'Rigorous' }
              ]}
              value={toneOverride}
              onChange={setToneOverride}
            />
          </Field>

          {phase === 'reviewing-calibration' ? (
            <Button
              variant="primary"
              icon="play"
              disabled={running}
              onClick={() => void confirmAndRun(ungraded.map((e) => e.id), false)}
            >
              Run the remaining {ungraded.length}
            </Button>
          ) : (
            <>
              <Tooltip content="Grade a few first so you can adjust strictness before spending the rest of the batch">
                <Button
                  icon="scale"
                  busy={running && phase === 'calibrating'}
                  disabled={running || calibrationCount === 0}
                  onClick={() =>
                    void confirmAndRun(ungraded.slice(0, calibrationCount).map((e) => e.id), true)
                  }
                >
                  Calibrate on {calibrationCount}
                </Button>
              </Tooltip>
              <Button
                variant="primary"
                icon="sparkles"
                busy={running && phase === 'batch'}
                disabled={running || ungraded.length === 0}
                onClick={() => void confirmAndRun(ungraded.map((e) => e.id), false)}
              >
                Grade all {ungraded.length}
              </Button>
            </>
          )}
        </div>

        {progress && !progress.done && (
          <div
            style={{
              padding: 'var(--space-3) var(--space-5)',
              borderTop: '1px solid var(--edge-hairline)'
            }}
          >
            <div className="cx-row small" style={{ marginBottom: 'var(--space-2)' }}>
              <Icon name="sparkles" size={13} />
              Grading {progress.label} — {progress.current + 1} of {progress.total}
              <div className="cx-spacer" />
              <Button size="xs" variant="ghost" onClick={() => void api.grading.cancel(progress.jobId)}>
                Cancel
              </Button>
            </div>
            <Progress value={progress.current / Math.max(1, progress.total)} active />
          </div>
        )}

        {phase === 'reviewing-calibration' && (
          <CalibrationBanner
            notes={calibrationNotes}
            onNotes={setCalibrationNotes}
            count={calibrationIds.length}
            onRegrade={() => void startJob(calibrationIds, true)}
            busy={running}
          />
        )}
      </Panel>

      {/* Review area */}
      <div className="split split--narrow" style={{ flex: 1, minHeight: 0 }}>
        <Panel title="Essays" flush>
          {essays?.length ? (
            <div className="list cx-scroll">
              {essays.map((essay) => (
                <div
                  key={essay.id}
                  className={`list__row${essay.id === selectedId ? ' list__row--active' : ''}`}
                  onClick={() => setSelectedId(essay.id)}
                >
                  <div style={{ minWidth: 0, flex: 1 }}>
                    <div className="cx-truncate" style={{ fontWeight: 500 }}>
                      {essay.studentName ?? essay.originalName ?? `Essay ${essay.id}`}
                    </div>
                    <div className="small faint">
                      {essay.wordCount} words
                      {calibrationIds.includes(essay.id) ? ' · calibration' : ''}
                    </div>
                  </div>
                  <EssayStatusDot essay={essay} />
                </div>
              ))}
            </div>
          ) : (
            <EmptyState icon="upload" title="No essays" message="Upload some on the assignment screen." />
          )}
        </Panel>

        {selected ? (
          <ReviewPane key={selected.id} essay={selected} assignment={assignment} />
        ) : (
          <Panel>
            <EmptyState icon="sparkles" title="Pick an essay" message="Select one on the left." />
          </Panel>
        )}
      </div>

      {showEstimate && (
        <EstimateModal
          essayIds={showEstimate.ids}
          calibration={showEstimate.calibration}
          threshold={settings?.costWarningThreshold ?? 5}
          onClose={() => setShowEstimate(null)}
          onConfirm={async () => {
            const request = showEstimate
            setShowEstimate(null)
            await startJob(request.ids, request.calibration)
          }}
        />
      )}
    </>
  )
}

function EssayStatusDot({ essay }: { essay: EssayWithContext }): JSX.Element {
  const map = {
    finalized: { tone: 'success' as const, label: 'Finalized' },
    graded: { tone: 'accent' as const, label: 'Review' },
    grading: { tone: 'violet' as const, label: '…' },
    failed: { tone: 'danger' as const, label: 'Failed' },
    ready: { tone: 'neutral' as const, label: 'Ready' },
    uploaded: { tone: 'neutral' as const, label: 'Ready' },
    parsing: { tone: 'neutral' as const, label: '…' }
  }
  const entry = map[essay.status] ?? map.ready
  return (
    <Badge tone={entry.tone} dot>
      {entry.label}
    </Badge>
  )
}

// ---------------------------------------------------------------------------
// Calibration
// ---------------------------------------------------------------------------

function CalibrationBanner({
  notes,
  onNotes,
  count,
  onRegrade,
  busy
}: {
  notes: string
  onNotes: (value: string) => void
  count: number
  onRegrade: () => void
  busy: boolean
}): JSX.Element {
  return (
    <div
      style={{
        padding: 'var(--space-4) var(--space-5)',
        borderTop: '1px solid var(--edge-hairline)',
        background: 'linear-gradient(100deg, var(--violet-soft), transparent 70%)'
      }}
    >
      <div className="cx-row" style={{ marginBottom: 'var(--space-2)' }}>
        <Icon name="scale" size={15} />
        <strong>Calibration</strong>
        <span className="small faint">
          {count} essay{count === 1 ? '' : 's'} graded. Read them, adjust anything that feels off,
          and tell Charlie what to change before the rest of the batch runs.
        </span>
      </div>
      <div className="cx-row" style={{ alignItems: 'flex-start' }}>
        <Textarea
          value={notes}
          rows={2}
          placeholder="e.g. Be stricter on thesis precision — a 4 should require a genuinely arguable claim, not just a clear one. Don't deduct twice for the same comma splice."
          onChange={(e) => onNotes(e.target.value)}
          style={{ minHeight: 54 }}
        />
        <Button icon="refresh" busy={busy} onClick={onRegrade} disabled={busy}>
          Re-grade these
        </Button>
      </div>
    </div>
  )
}

function EstimateModal({
  essayIds,
  calibration,
  threshold,
  onClose,
  onConfirm
}: {
  essayIds: number[]
  calibration: boolean
  threshold: number
  onClose: () => void
  onConfirm: () => void
}): JSX.Element {
  const { data: estimate, loading } = useQuery(() => api.grading.estimate(essayIds), [essayIds.join(',')])
  const expensive = (estimate?.estimatedUsd ?? 0) > threshold

  return (
    <Modal
      open
      onClose={onClose}
      size="sm"
      title={calibration ? 'Run calibration?' : 'Grade this batch?'}
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button variant="primary" icon="sparkles" busy={loading} onClick={onConfirm}>
            {calibration ? 'Calibrate' : 'Grade'}
          </Button>
        </>
      }
    >
      <div className="cx-col" style={{ gap: 'var(--space-4)' }}>
        <div className="cx-row" style={{ gap: 'var(--space-6)' }}>
          <div className="cx-stat">
            <div className="cx-stat__value">{estimate?.essays ?? essayIds.length}</div>
            <div className="cx-stat__label">Essays</div>
          </div>
          <div className="cx-stat">
            <div className="cx-stat__value">
              {estimate ? formatUsd(estimate.estimatedUsd) : '—'}
            </div>
            <div className="cx-stat__label">Estimated cost</div>
          </div>
          <div className="cx-stat">
            <div className="cx-stat__value">
              {estimate ? `${Math.round(estimate.estimatedTokens / 1000)}k` : '—'}
            </div>
            <div className="cx-stat__label">Tokens</div>
          </div>
        </div>

        {expensive && (
          <div className="cx-row small" style={{ color: 'var(--warning)' }}>
            <Icon name="alert" size={14} />
            This is above your ${threshold} warning threshold.
          </div>
        )}

        <div className="small faint">
          Billed to your own OpenAI key. Estimates run high on purpose — actual cost is recorded
          per call and shown in Analytics.
        </div>
      </div>
    </Modal>
  )
}

// ---------------------------------------------------------------------------
// Review pane — the human-in-the-loop editor
// ---------------------------------------------------------------------------

function ReviewPane({
  essay,
  assignment
}: {
  essay: EssayWithContext
  assignment: AssignmentWithStats
}): JSX.Element {
  const toast = useToast()
  const { data: grade, refresh } = useQuery(
    () => api.grading.getGrade(essay.id),
    [essay.id],
    ['grades']
  )
  const { data: analytics } = useQuery(
    () => api.assignments.analytics(assignment.id),
    [assignment.id],
    ['grades']
  )

  const [draft, setDraft] = useState<Grade | null>(null)
  const [dirty, setDirty] = useState(false)
  const [saving, setSaving] = useState(false)
  const [confirmReopen, setConfirmReopen] = useState(false)
  const [showEssay, setShowEssay] = useState(true)
  const [activeAnnotation, setActiveAnnotation] = useState<string | null>(null)

  useEffect(() => {
    setDraft(grade ?? null)
    setDirty(false)
  }, [grade])

  const save = useCallback(async (): Promise<void> => {
    if (!draft) return
    setSaving(true)
    try {
      await api.grading.saveEdits({
        gradeId: draft.id,
        criterionScores: draft.criterionScores.map((cs) => ({
          criterionId: cs.criterionId,
          editedScore: cs.editedScore,
          editedFeedback: cs.editedFeedback
        })),
        editedOverallFeedback: draft.editedOverallFeedback,
        annotations: draft.annotations
      })
      setDirty(false)
      toast.success('Changes saved')
    } catch (error) {
      toast.error('Could not save', error instanceof Error ? error.message : String(error))
    } finally {
      setSaving(false)
    }
  }, [draft, toast])

  if (!grade || !draft) {
    return <UngradedPane essay={essay} />
  }

  const finalized = draft.finalizedAt != null
  const percent = draft.percent
  const classAverage = analytics?.averagePercent ?? null

  const patchCriterion = (criterionId: string, patch: Partial<CriterionScore>): void => {
    setDraft({
      ...draft,
      criterionScores: draft.criterionScores.map((cs) =>
        cs.criterionId === criterionId ? { ...cs, ...patch } : cs
      )
    })
    setDirty(true)
  }

  return (
    <Panel
      title={essay.studentName ?? essay.originalName ?? `Essay ${essay.id}`}
      subtitle={
        <>
          {draft.pointsEarned.toFixed(1)} / {draft.pointsPossible.toFixed(1)} ·{' '}
          {percent.toFixed(1)}% · {letterGrade(percent)}
          {classAverage != null && (
            <>
              {' · '}
              <span style={{ color: percent >= classAverage ? 'var(--success)' : 'var(--warning)' }}>
                {Math.abs(percent - classAverage) < 1
                  ? 'at class average'
                  : `${Math.abs(percent - classAverage).toFixed(1)} pts ${
                      percent > classAverage ? 'above' : 'below'
                    } class average`}
              </span>
            </>
          )}
        </>
      }
      flush
      actions={
        <>
          {dirty && (
            <Badge tone="warning" dot>
              Unsaved
            </Badge>
          )}
          {finalized ? (
            <>
              <Badge tone="success" dot>
                Finalized
              </Badge>
              <Button size="sm" icon="edit" onClick={() => setConfirmReopen(true)}>
                Reopen
              </Button>
            </>
          ) : (
            <>
              <Button size="sm" icon="save" busy={saving} disabled={!dirty} onClick={() => void save()}>
                Save
              </Button>
              <Button
                size="sm"
                variant="primary"
                icon="check"
                onClick={async () => {
                  if (dirty) await save()
                  await api.grading.finalize([draft.id])
                  toast.success('Finalized')
                }}
              >
                Finalize
              </Button>
            </>
          )}
          <IconButton
            icon="download"
            label="Export annotated PDF"
            onClick={async () => {
              try {
                const { path } = await api.exports.annotatedPdf(essay.id)
                toast.push({
                  title: 'Annotated PDF saved',
                  message: path,
                  tone: 'success',
                  action: {
                    label: 'Show in folder',
                    onClick: () => void api.app.showItemInFolder(path)
                  }
                })
              } catch (error) {
                const message = error instanceof Error ? error.message : String(error)
                if (message !== 'Export cancelled.') toast.error('Export failed', message)
              }
            }}
          />
          <IconButton
            icon={showEssay ? 'chevronRight' : 'chevronLeft'}
            label={showEssay ? 'Hide essay' : 'Show essay'}
            onClick={() => setShowEssay((s) => !s)}
          />
        </>
      }
    >
      <div
        style={{
          display: 'grid',
          gridTemplateColumns: showEssay ? '1fr 1fr' : '1fr',
          minHeight: 0,
          flex: 1
        }}
      >
        {/* Feedback editor */}
        <div
          className="cx-scroll"
          style={{
            overflow: 'auto',
            padding: 'var(--space-5)',
            borderRight: showEssay ? '1px solid var(--edge-hairline)' : undefined
          }}
        >
          <div className="cx-col" style={{ gap: 'var(--space-4)' }}>
            {draft.criterionScores.map((cs) => (
              <CriterionCard
                key={cs.criterionId}
                score={cs}
                readOnly={finalized}
                classStat={analytics?.criterionStats.find((s) => s.criterionId === cs.criterionId)}
                onChange={(patch) => patchCriterion(cs.criterionId, patch)}
              />
            ))}

            <Divider />

            <Field
              label="Overall feedback"
              aside={
                draft.editedOverallFeedback != null ? <Badge tone="accent">Edited</Badge> : undefined
              }
            >
              <Textarea
                value={draft.editedOverallFeedback ?? draft.overallFeedback}
                rows={6}
                disabled={finalized}
                onChange={(e) => {
                  setDraft({ ...draft, editedOverallFeedback: e.target.value })
                  setDirty(true)
                }}
              />
            </Field>

            {draft.annotations.length > 0 && (
              <>
                <SectionLabel>Inline comments ({draft.annotations.length})</SectionLabel>
                <div className="cx-col" style={{ gap: 'var(--space-2)' }}>
                  {draft.annotations.map((annotation, index) => (
                    <AnnotationCard
                      key={annotation.id}
                      index={index + 1}
                      annotation={annotation}
                      readOnly={finalized}
                      active={activeAnnotation === annotation.id}
                      onHover={() => setActiveAnnotation(annotation.id)}
                      onLeave={() => setActiveAnnotation(null)}
                      onChange={(next) => {
                        setDraft({
                          ...draft,
                          annotations: draft.annotations.map((a) =>
                            a.id === annotation.id ? next : a
                          )
                        })
                        setDirty(true)
                      }}
                      onRemove={() => {
                        setDraft({
                          ...draft,
                          annotations: draft.annotations.filter((a) => a.id !== annotation.id)
                        })
                        setDirty(true)
                      }}
                    />
                  ))}
                </div>
              </>
            )}

            <div className="small faint">
              Graded with {draft.model} · {draft.tone} tone ·{' '}
              {(draft.promptTokens + draft.completionTokens).toLocaleString()} tokens ·{' '}
              {formatUsd(draft.costUsd)}
            </div>
          </div>
        </div>

        {/* Essay with highlights */}
        {showEssay && (
          <div className="cx-scroll" style={{ overflow: 'auto', padding: 'var(--space-5)' }}>
            <HighlightedEssay
              text={essay.text}
              annotations={draft.annotations}
              activeId={activeAnnotation}
              onHover={setActiveAnnotation}
            />
          </div>
        )}
      </div>

      <Confirm
        open={confirmReopen}
        title="Reopen this grade?"
        message="Reopening lets you edit scores and feedback again. You'll need to finalize once you're done."
        confirmLabel="Reopen"
        onCancel={() => setConfirmReopen(false)}
        onConfirm={async () => {
          await api.grading.unfinalize(draft.id)
          setConfirmReopen(false)
          refresh()
        }}
      />
    </Panel>
  )
}

/**
 * Shown before an essay is graded. The text is editable here because OCR of a
 * photographed page always needs a few fixes, and correcting them now is far
 * cheaper than grading the garbled version and arguing with the result.
 */
function UngradedPane({ essay }: { essay: EssayWithContext }): JSX.Element {
  const toast = useToast()
  const [text, setText] = useState(essay.text)
  const [editing, setEditing] = useState(false)
  const [saving, setSaving] = useState(false)

  const dirty = text !== essay.text
  const lowConfidence = essay.ocrConfidence != null && essay.ocrConfidence < 0.85

  return (
    <Panel
      title={essay.studentName ?? essay.originalName ?? 'Essay'}
      subtitle={`${essay.wordCount} words · ${
        essay.source === 'image' ? 'read by OCR' : essay.source.toUpperCase()
      }${essay.ocrConfidence != null ? ` · ${Math.round(essay.ocrConfidence * 100)}% confidence` : ''}`}
      flush
      actions={
        essay.status === 'failed' ? null : editing ? (
          <>
            <Button
              size="sm"
              variant="ghost"
              onClick={() => {
                setText(essay.text)
                setEditing(false)
              }}
            >
              Cancel
            </Button>
            <Button
              size="sm"
              variant="primary"
              icon="save"
              busy={saving}
              disabled={!dirty}
              onClick={async () => {
                setSaving(true)
                try {
                  await api.essays.updateText(essay.id, text)
                  toast.success('Text updated')
                  setEditing(false)
                } catch (error) {
                  toast.error('Could not save', error instanceof Error ? error.message : String(error))
                } finally {
                  setSaving(false)
                }
              }}
            >
              Save text
            </Button>
          </>
        ) : (
          <Button size="sm" icon="edit" onClick={() => setEditing(true)}>
            Fix text
          </Button>
        )
      }
    >
      {essay.status === 'failed' ? (
        <EmptyState
          icon="alert"
          title="Grading failed"
          message={essay.error ?? 'Something went wrong. Try grading this essay again.'}
        />
      ) : (
        <div className="cx-scroll" style={{ padding: 'var(--space-5)', overflow: 'auto', flex: 1, minHeight: 0 }}>
          {lowConfidence && !editing && (
            <div
              className="cx-row small"
              style={{
                marginBottom: 'var(--space-3)',
                padding: 'var(--space-3)',
                borderRadius: 'var(--radius-md)',
                background: 'var(--warning-soft)'
              }}
            >
              <Icon name="alert" size={14} />
              OCR wasn&apos;t fully confident on this one. Worth a skim before grading — Charlie is
              told to ignore scanning artifacts, but it can&apos;t recover words it never read.
            </div>
          )}

          {editing ? (
            <Textarea
              value={text}
              rows={24}
              autoFocus
              spellCheck
              onChange={(e) => setText(e.target.value)}
              style={{ minHeight: 420, lineHeight: 'var(--leading-relaxed)' }}
            />
          ) : (
            <>
              <SectionLabel>Not graded yet</SectionLabel>
              <div
                data-selectable
                style={{
                  marginTop: 'var(--space-3)',
                  whiteSpace: 'pre-wrap',
                  fontSize: 'var(--text-sm)',
                  lineHeight: 'var(--leading-relaxed)',
                  color: 'var(--text-secondary)'
                }}
              >
                {essay.text}
              </div>
            </>
          )}
        </div>
      )}
    </Panel>
  )
}

function CriterionCard({
  score,
  readOnly,
  classStat,
  onChange
}: {
  score: CriterionScore
  readOnly: boolean
  classStat?: { average: number; maxScore: number }
  onChange: (patch: Partial<CriterionScore>) => void
}): JSX.Element {
  const [showWhy, setShowWhy] = useState(false)
  const effective = score.editedScore ?? score.score
  const edited = score.editedScore != null && score.editedScore !== score.score

  return (
    <div
      className="cx-surface cx-surface--2 cx-gloss"
      style={{ padding: 'var(--space-4)', borderRadius: 'var(--radius-lg)' }}
    >
      <div className="cx-row">
        <div style={{ minWidth: 0, flex: 1 }}>
          <div style={{ fontWeight: 600 }}>{score.criterionName}</div>
          {classStat && (
            <div className="small faint">
              class average {classStat.average.toFixed(1)} / {score.maxScore}
            </div>
          )}
        </div>

        <div className="cx-row" style={{ gap: 'var(--space-2)', flex: 'none' }}>
          {edited && <Badge tone="accent">Edited</Badge>}
          <Input
            small
            type="number"
            min={0}
            max={score.maxScore}
            step={0.5}
            value={effective}
            disabled={readOnly}
            onChange={(e) => onChange({ editedScore: Number(e.target.value) })}
            style={{ width: 68, textAlign: 'right' }}
          />
          <span className="faint small">/ {score.maxScore}</span>
        </div>
      </div>

      <Textarea
        value={score.editedFeedback ?? score.feedback}
        rows={3}
        disabled={readOnly}
        onChange={(e) => onChange({ editedFeedback: e.target.value })}
        style={{ marginTop: 'var(--space-3)', minHeight: 60 }}
      />

      <button
        type="button"
        onClick={() => setShowWhy((s) => !s)}
        className="cx-row small"
        style={{
          marginTop: 'var(--space-2)',
          border: 'none',
          background: 'none',
          padding: 0,
          cursor: 'pointer',
          color: 'var(--accent-text)',
          fontWeight: 500
        }}
      >
        <Icon name={showWhy ? 'chevronDown' : 'chevronRight'} size={12} />
        Explain this grade
      </button>

      {showWhy && (
        <div
          className="cx-surface cx-surface--sunken"
          style={{
            marginTop: 'var(--space-2)',
            padding: 'var(--space-3)',
            borderRadius: 'var(--radius-md)',
            fontSize: 'var(--text-xs)',
            lineHeight: 'var(--leading-normal)'
          }}
        >
          {score.citedLevel && (
            <>
              <div className="cx-section-label">Rubric level matched</div>
              <div style={{ marginTop: 4, marginBottom: 'var(--space-3)' }}>{score.citedLevel}</div>
            </>
          )}
          <div className="cx-section-label">Why</div>
          <div style={{ marginTop: 4 }} className="muted">
            {score.rationale || 'No rationale returned.'}
          </div>
          {edited && (
            <div style={{ marginTop: 'var(--space-3)' }} className="faint">
              You changed this from {score.score} to {score.editedScore}. The reasoning above is the
              AI&apos;s original.
            </div>
          )}
        </div>
      )}
    </div>
  )
}

function AnnotationCard({
  index,
  annotation,
  readOnly,
  active,
  onHover,
  onLeave,
  onChange,
  onRemove
}: {
  index: number
  annotation: Annotation
  readOnly: boolean
  active: boolean
  onHover: () => void
  onLeave: () => void
  onChange: (next: Annotation) => void
  onRemove: () => void
}): JSX.Element {
  const tone =
    annotation.kind === 'praise' ? 'success' : annotation.kind === 'deduction' ? 'danger' : 'warning'

  return (
    <div
      onMouseEnter={onHover}
      onMouseLeave={onLeave}
      className="cx-surface cx-surface--3"
      style={{
        padding: 'var(--space-3)',
        borderRadius: 'var(--radius-md)',
        borderColor: active ? 'var(--accent)' : undefined,
        transition: 'border-color var(--dur-fast) var(--ease-glass)'
      }}
    >
      <div className="cx-row" style={{ marginBottom: 'var(--space-2)' }}>
        <Badge tone={tone}>
          {index}. {annotation.kind}
        </Badge>
        {annotation.start < 0 && (
          <Tooltip content="Charlie couldn't find this quote in the essay text, so it won't be highlighted on the PDF.">
            <Badge tone="warning">unanchored</Badge>
          </Tooltip>
        )}
        <div className="cx-spacer" />
        {!readOnly && <IconButton icon="trash" label="Remove comment" danger onClick={onRemove} />}
      </div>

      <div
        className="small"
        style={{
          fontStyle: 'italic',
          color: 'var(--text-tertiary)',
          marginBottom: 'var(--space-2)'
        }}
      >
        “{annotation.quote}”
      </div>

      <Textarea
        value={annotation.comment}
        rows={2}
        disabled={readOnly}
        onChange={(e) => onChange({ ...annotation, comment: e.target.value })}
        style={{ minHeight: 46, fontSize: 'var(--text-xs)' }}
      />
    </div>
  )
}

/**
 * Renders the essay with the AI's excerpts highlighted in place. Overlapping
 * ranges are resolved by slicing the text at every annotation boundary, so a
 * character is only ever painted once.
 */
function HighlightedEssay({
  text,
  annotations,
  activeId,
  onHover
}: {
  text: string
  annotations: Annotation[]
  activeId: string | null
  onHover: (id: string | null) => void
}): JSX.Element {
  const segments = useMemo(() => {
    const anchored = annotations
      .filter((a) => a.start >= 0 && a.end > a.start && a.end <= text.length)
      .sort((a, b) => a.start - b.start)

    const result: { text: string; annotation: Annotation | null }[] = []
    let cursor = 0

    for (const annotation of anchored) {
      // Skip a range already consumed by an earlier overlapping annotation.
      if (annotation.start < cursor) continue
      if (annotation.start > cursor) {
        result.push({ text: text.slice(cursor, annotation.start), annotation: null })
      }
      result.push({ text: text.slice(annotation.start, annotation.end), annotation })
      cursor = annotation.end
    }

    if (cursor < text.length) result.push({ text: text.slice(cursor), annotation: null })
    return result
  }, [text, annotations])

  const ink = {
    praise: 'var(--ink-praise)',
    deduction: 'var(--ink-deduction)',
    suggestion: 'var(--ink-suggestion)'
  }

  return (
    <div
      data-selectable
      style={{
        whiteSpace: 'pre-wrap',
        fontSize: 'var(--text-sm)',
        lineHeight: 'var(--leading-relaxed)',
        fontFamily: 'Georgia, "Times New Roman", serif'
      }}
    >
      {segments.map((segment, index) =>
        segment.annotation ? (
          <mark
            key={index}
            onMouseEnter={() => onHover(segment.annotation!.id)}
            onMouseLeave={() => onHover(null)}
            style={{
              background: ink[segment.annotation.kind],
              color: 'inherit',
              borderRadius: 3,
              padding: '1px 0',
              boxShadow:
                activeId === segment.annotation.id
                  ? '0 0 0 2px var(--accent), 0 0 14px -2px var(--accent-glow)'
                  : undefined,
              transition: 'box-shadow var(--dur-fast) var(--ease-glass)',
              cursor: 'help'
            }}
          >
            {segment.text}
          </mark>
        ) : (
          <span key={index}>{segment.text}</span>
        )
      )}
    </div>
  )
}
