import { useCallback, useEffect, useMemo, useState } from 'react'
import type { RubricCriterion, RubricLevel, RubricWithVersion, Subject } from '@shared/types'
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
  SearchInput,
  SectionLabel,
  Select,
  Textarea,
  Tooltip,
  useToast
} from '../design-system'
import { api, formatDateTime, useQuery } from '../lib/api'
import type { ScreenProps } from '../App'
import { SUBJECTS } from './Classes'

// ---------------------------------------------------------------------------
// Starter templates — a blank rubric is a hostile first screen.
// ---------------------------------------------------------------------------

function levels(max: number, descriptors: [string, string][]): RubricLevel[] {
  return descriptors.map(([label, descriptor], index) => ({
    score: max - index,
    label,
    descriptor
  }))
}

function criterion(
  name: string,
  description: string,
  weight: number,
  descriptors: [string, string][]
): Omit<RubricCriterion, 'id'> {
  return { name, description, weight, maxScore: descriptors.length, levels: levels(descriptors.length, descriptors) }
}

const FOUR_POINT: [string, string][] = [
  ['Exemplary', 'Fully meets the standard with precision and control throughout.'],
  ['Proficient', 'Meets the standard with minor lapses that do not obscure the point.'],
  ['Developing', 'Partially meets the standard; gaps interfere with the argument.'],
  ['Beginning', 'Does not yet meet the standard.']
]

export const RUBRIC_TEMPLATES: {
  name: string
  subject: Subject
  description: string
  criteria: Omit<RubricCriterion, 'id'>[]
}[] = [
  {
    name: 'Argumentative essay',
    subject: 'Government',
    description: 'General-purpose rubric for a claim-driven essay with cited evidence.',
    criteria: [
      criterion('Thesis', 'A precise, arguable claim that answers the prompt.', 2, [
        ['Exemplary', 'Thesis is precise, arguable, and frames the whole essay.'],
        ['Proficient', 'Thesis is clear and arguable but broad in places.'],
        ['Developing', 'Thesis is present but vague, descriptive, or only partly responsive.'],
        ['Beginning', 'No identifiable thesis, or the thesis restates the prompt.']
      ]),
      criterion('Argumentation', 'Reasoning that connects evidence to the claim.', 2, [
        ['Exemplary', 'Every claim is developed with logical reasoning; counterarguments are addressed.'],
        ['Proficient', 'Reasoning is sound; some links between evidence and claim are left implicit.'],
        ['Developing', 'Reasoning is asserted rather than explained; evidence is dropped in.'],
        ['Beginning', 'Little or no reasoning connecting evidence to the claim.']
      ]),
      criterion('Evidence', 'Relevant, accurate, well-integrated support.', 1.5, [
        ['Exemplary', 'Evidence is specific, accurate, well-chosen, and smoothly integrated.'],
        ['Proficient', 'Evidence is relevant and accurate; integration is occasionally clumsy.'],
        ['Developing', 'Evidence is thin, generic, or not clearly tied to the claim.'],
        ['Beginning', 'Evidence is absent, inaccurate, or irrelevant.']
      ]),
      criterion('Organization', 'Structure that a reader can follow without effort.', 1, FOUR_POINT),
      criterion('Grammar & mechanics', 'Sentence control, usage, and conventions.', 1, [
        ['Exemplary', 'Essentially error-free; sentence variety supports meaning.'],
        ['Proficient', 'Minor errors that never impede understanding.'],
        ['Developing', 'Frequent errors that occasionally obscure meaning.'],
        ['Beginning', 'Errors throughout make the writing hard to follow.']
      ])
    ]
  },
  {
    name: 'Economics data response',
    subject: 'Economics',
    description: 'For prompts asking students to read a graph or dataset and reason economically.',
    criteria: [
      criterion('Economic reasoning', 'Correct application of economic concepts.', 2.5, [
        ['Exemplary', 'Applies the right concepts precisely and uses correct terminology throughout.'],
        ['Proficient', 'Applies the right concepts with minor imprecision in terminology.'],
        ['Developing', 'Uses economic vocabulary loosely or applies a concept incorrectly.'],
        ['Beginning', 'Little correct economic reasoning.']
      ]),
      criterion('Use of data', 'Reads and cites the supplied data accurately.', 2, [
        ['Exemplary', 'Cites specific figures accurately and interprets trends correctly.'],
        ['Proficient', 'Uses the data accurately but selectively or without full interpretation.'],
        ['Developing', 'References the data vaguely or misreads part of it.'],
        ['Beginning', 'Ignores or misrepresents the data.']
      ]),
      criterion('Conclusion', 'A judgement that follows from the analysis.', 1.5, FOUR_POINT),
      criterion('Clarity', 'Clear, economical prose.', 1, FOUR_POINT)
    ]
  },
  {
    name: 'Personal finance reflection',
    subject: 'Personal Finance',
    description: 'For applied, first-person writing about financial decisions.',
    criteria: [
      criterion('Application of concepts', 'Uses course concepts in a real scenario.', 2, FOUR_POINT),
      criterion('Reasoning about tradeoffs', 'Weighs alternatives honestly.', 2, [
        ['Exemplary', 'Names real alternatives and explains the tradeoff with numbers where relevant.'],
        ['Proficient', 'Considers alternatives but leaves the tradeoff partly unexamined.'],
        ['Developing', 'Mentions one alternative without weighing it.'],
        ['Beginning', 'Presents a decision with no consideration of alternatives.']
      ]),
      criterion('Specificity', 'Concrete details rather than generalities.', 1.5, FOUR_POINT),
      criterion('Clarity', 'Organized, readable prose.', 1, FOUR_POINT)
    ]
  }
]

// ---------------------------------------------------------------------------
// Screen
// ---------------------------------------------------------------------------

export function RubricsScreen({ target }: ScreenProps): JSX.Element {
  const toast = useToast()
  const { data: rubrics } = useQuery(() => api.rubrics.list(undefined, true), [], ['rubrics'])

  const [selectedId, setSelectedId] = useState<number | null>(
    typeof target.params?.rubricId === 'number' ? target.params.rubricId : null
  )
  const [search, setSearch] = useState('')
  const [subjectFilter, setSubjectFilter] = useState<string>('')
  const [creating, setCreating] = useState(false)
  const [confirmDelete, setConfirmDelete] = useState<RubricWithVersion | null>(null)

  useEffect(() => {
    if (selectedId == null && rubrics?.length) setSelectedId(rubrics[0].id)
  }, [rubrics, selectedId])

  const filtered = useMemo(() => {
    const needle = search.trim().toLowerCase()
    return (rubrics ?? []).filter((r) => {
      if (subjectFilter && r.subject !== subjectFilter) return false
      if (!needle) return true
      return `${r.name} ${r.subject} ${r.description ?? ''}`.toLowerCase().includes(needle)
    })
  }, [rubrics, search, subjectFilter])

  const selected = rubrics?.find((r) => r.id === selectedId) ?? null

  return (
    <div className="content content--fixed">
      <div className="screen screen--fill">
        <div className="split">
          <Panel
            title="Rubric library"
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
                placeholder="Search rubrics…"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                onClear={() => setSearch('')}
              />
              <Select value={subjectFilter} onChange={(e) => setSubjectFilter(e.target.value)}>
                <option value="">All subjects</option>
                {[...new Set([...SUBJECTS, ...(rubrics ?? []).map((r) => r.subject)])].map((s) => (
                  <option key={s} value={s}>
                    {s}
                  </option>
                ))}
              </Select>
            </div>

            {filtered.length ? (
              <div className="list cx-scroll cx-stagger">
                {filtered.map((rubric, index) => (
                  <div
                    key={rubric.id}
                    className={`list__row${rubric.id === selectedId ? ' list__row--active' : ''}`}
                    style={{ ['--i' as string]: index }}
                    onClick={() => setSelectedId(rubric.id)}
                  >
                    <div style={{ minWidth: 0, flex: 1 }}>
                      <div className="cx-truncate" style={{ fontWeight: 500 }}>
                        {rubric.name}
                      </div>
                      <div className="small faint cx-truncate">
                        {rubric.subject} · {rubric.currentVersion?.criteria.length ?? 0} criteria
                        {rubric.versionCount > 1 ? ` · v${rubric.currentVersion?.version}` : ''}
                      </div>
                    </div>
                    {rubric.archived ? <Badge>Archived</Badge> : null}
                  </div>
                ))}
              </div>
            ) : (
              <EmptyState
                icon="listChecks"
                title={search || subjectFilter ? 'No matches' : 'No rubrics yet'}
                message={
                  search || subjectFilter
                    ? 'Try a different search.'
                    : 'Start from a template — you can rewrite every descriptor.'
                }
                action={
                  <Button variant="primary" icon="plus" onClick={() => setCreating(true)}>
                    New rubric
                  </Button>
                }
              />
            )}
          </Panel>

          {selected ? (
            <RubricEditor
              key={`${selected.id}-${selected.currentVersionId}`}
              rubric={selected}
              onDelete={() => setConfirmDelete(selected)}
            />
          ) : (
            <Panel>
              <EmptyState
                icon="listChecks"
                title="Pick a rubric"
                message="Select one on the left, or create a new one from a template."
              />
            </Panel>
          )}
        </div>
      </div>

      {creating && (
        <NewRubricModal
          onClose={() => setCreating(false)}
          onCreated={(rubric) => {
            setSelectedId(rubric.id)
            setCreating(false)
          }}
        />
      )}

      <Confirm
        open={confirmDelete !== null}
        destructive
        title={`Delete "${confirmDelete?.name}"?`}
        confirmLabel="Delete"
        message="Rubrics with recorded grades can't be deleted — archive those instead."
        onCancel={() => setConfirmDelete(null)}
        onConfirm={async () => {
          if (!confirmDelete) return
          try {
            await api.rubrics.remove(confirmDelete.id)
            toast.info('Rubric deleted')
            setSelectedId(null)
          } catch (error) {
            toast.error('Could not delete', error instanceof Error ? error.message : String(error))
          }
          setConfirmDelete(null)
        }}
      />
    </div>
  )
}

// ---------------------------------------------------------------------------
// The builder
// ---------------------------------------------------------------------------

function RubricEditor({
  rubric,
  onDelete
}: {
  rubric: RubricWithVersion
  onDelete: () => void
}): JSX.Element {
  const toast = useToast()
  const [criteria, setCriteria] = useState<RubricCriterion[]>(
    () => rubric.currentVersion?.criteria.map((c) => ({ ...c })) ?? []
  )
  const [dirty, setDirty] = useState(false)
  const [saving, setSaving] = useState(false)
  const [showVersions, setShowVersions] = useState(false)
  const [duplicating, setDuplicating] = useState(false)
  const [editingMeta, setEditingMeta] = useState(false)

  const update = useCallback((next: RubricCriterion[]) => {
    setCriteria(next)
    setDirty(true)
  }, [])

  const totalPoints = useMemo(
    () => criteria.reduce((sum, c) => sum + c.maxScore * c.weight, 0),
    [criteria]
  )
  const totalWeight = useMemo(() => criteria.reduce((sum, c) => sum + c.weight, 0), [criteria])

  const addCriterion = (): void => {
    update([
      ...criteria,
      {
        // A placeholder id; the main process assigns a real uuid on save.
        id: '',
        name: 'New criterion',
        description: '',
        weight: 1,
        maxScore: 4,
        levels: levels(4, FOUR_POINT)
      }
    ])
  }

  const save = async (): Promise<void> => {
    const unnamed = criteria.find((c) => !c.name.trim())
    if (unnamed) {
      toast.warning('Every criterion needs a name')
      return
    }
    setSaving(true)
    try {
      await api.rubrics.saveVersion(rubric.id, criteria)
      setDirty(false)
      toast.success('Saved as a new version', 'Existing grades still cite the version they were graded against.')
    } catch (error) {
      toast.error('Could not save', error instanceof Error ? error.message : String(error))
    } finally {
      setSaving(false)
    }
  }

  return (
    <Panel
      title={rubric.name}
      subtitle={
        <>
          {rubric.subject} · {criteria.length} criteria · {totalPoints.toFixed(1)} weighted points
          {rubric.currentVersion ? ` · v${rubric.currentVersion.version}` : ''}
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
          <Tooltip content="Every save creates a new immutable version">
            <Button
              size="sm"
              variant="primary"
              icon="save"
              busy={saving}
              disabled={!dirty}
              onClick={() => void save()}
            >
              Save version
            </Button>
          </Tooltip>
          <Tooltip content="Rename or re-file this rubric">
            <IconButton icon="edit" label="Rename rubric" onClick={() => setEditingMeta(true)} />
          </Tooltip>
          <IconButton
            icon="clock"
            label="Version history"
            onClick={() => setShowVersions(true)}
          />
          <IconButton icon="copy" label="Duplicate" onClick={() => setDuplicating(true)} />
          <IconButton
            icon={rubric.archived ? 'refresh' : 'binder'}
            label={rubric.archived ? 'Unarchive' : 'Archive'}
            onClick={async () => {
              await api.rubrics.archive(rubric.id, !rubric.archived)
            }}
          />
          <IconButton icon="trash" label="Delete rubric" danger onClick={onDelete} />
        </>
      }
    >
      <div className="cx-scroll" style={{ padding: 'var(--space-5)', overflow: 'auto', flex: 1, minHeight: 0 }}>
        <div className="cx-col" style={{ gap: 'var(--space-4)' }}>
          {criteria.map((c, index) => (
            <CriterionEditor
              key={index}
              criterion={c}
              index={index}
              totalWeight={totalWeight}
              canMoveUp={index > 0}
              canMoveDown={index < criteria.length - 1}
              onChange={(next) => update(criteria.map((c2, i) => (i === index ? next : c2)))}
              onRemove={() => update(criteria.filter((_, i) => i !== index))}
              onMove={(direction) => {
                const target = index + direction
                if (target < 0 || target >= criteria.length) return
                const next = [...criteria]
                ;[next[index], next[target]] = [next[target], next[index]]
                update(next)
              }}
            />
          ))}

          <Button icon="plus" block onClick={addCriterion}>
            Add criterion
          </Button>
        </div>
      </div>

      {showVersions && (
        <VersionHistory rubric={rubric} onClose={() => setShowVersions(false)} />
      )}
      {duplicating && (
        <DuplicateModal rubric={rubric} onClose={() => setDuplicating(false)} />
      )}
      {editingMeta && (
        <RubricMetaModal rubric={rubric} onClose={() => setEditingMeta(false)} />
      )}
    </Panel>
  )
}

/**
 * Name, subject, and description only. Criteria are edited in the builder and
 * saved as a new version — renaming a rubric must not mint one.
 */
function RubricMetaModal({
  rubric,
  onClose
}: {
  rubric: RubricWithVersion
  onClose: () => void
}): JSX.Element {
  const toast = useToast()
  const [name, setName] = useState(rubric.name)
  const [subject, setSubject] = useState<Subject>(rubric.subject)
  const [description, setDescription] = useState(rubric.description ?? '')
  const [busy, setBusy] = useState(false)

  return (
    <Modal
      open
      onClose={onClose}
      size="sm"
      title="Rubric details"
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button
            variant="primary"
            icon="save"
            busy={busy}
            disabled={!name.trim()}
            onClick={async () => {
              setBusy(true)
              try {
                await api.rubrics.updateMeta(rubric.id, {
                  name,
                  subject,
                  description: description.trim() || null
                })
                toast.success('Rubric updated')
                onClose()
              } catch (error) {
                toast.error('Could not save', error instanceof Error ? error.message : String(error))
              } finally {
                setBusy(false)
              }
            }}
          >
            Save
          </Button>
        </>
      }
    >
      <div className="cx-col" style={{ gap: 'var(--space-4)' }}>
        <Field label="Name">
          <Input value={name} onChange={(e) => setName(e.target.value)} autoFocus />
        </Field>
        <Field label="Subject">
          <Select value={subject} onChange={(e) => setSubject(e.target.value)}>
            {[...new Set([...SUBJECTS, subject])].map((s) => (
              <option key={s} value={s}>
                {s}
              </option>
            ))}
          </Select>
        </Field>
        <Field label="Description" hint="Just for you — not sent to the AI.">
          <Textarea
            value={description}
            rows={3}
            onChange={(e) => setDescription(e.target.value)}
            style={{ minHeight: 64 }}
          />
        </Field>
      </div>
    </Modal>
  )
}

function CriterionEditor({
  criterion,
  index,
  totalWeight,
  canMoveUp,
  canMoveDown,
  onChange,
  onRemove,
  onMove
}: {
  criterion: RubricCriterion
  index: number
  totalWeight: number
  canMoveUp: boolean
  canMoveDown: boolean
  onChange: (next: RubricCriterion) => void
  onRemove: () => void
  onMove: (direction: 1 | -1) => void
}): JSX.Element {
  const [expanded, setExpanded] = useState(false)
  const sharePct = totalWeight > 0 ? (criterion.weight / totalWeight) * 100 : 0

  /** Resizing the scale keeps existing descriptors and pads or trims the ends. */
  const setMaxScore = (max: number): void => {
    const clamped = Math.max(1, Math.min(10, max))
    const existing = [...criterion.levels].sort((a, b) => b.score - a.score)
    const next: RubricLevel[] = []
    for (let i = 0; i < clamped; i++) {
      const score = clamped - i
      const match = existing[i]
      next.push(
        match
          ? { ...match, score }
          : { score, label: `Level ${score}`, descriptor: '' }
      )
    }
    onChange({ ...criterion, maxScore: clamped, levels: next })
  }

  return (
    <div
      className="cx-surface cx-surface--2 cx-gloss"
      style={{ padding: 'var(--space-4)', borderRadius: 'var(--radius-lg)' }}
    >
      <div className="cx-row" style={{ alignItems: 'flex-start' }}>
        <span
          className="faint"
          style={{ display: 'flex', paddingTop: 8, cursor: 'grab' }}
          title="Reorder"
        >
          <Icon name="grip" size={15} />
        </span>

        <div className="cx-spacer" style={{ display: 'flex', flexDirection: 'column', gap: 'var(--space-2)' }}>
          <Input
            value={criterion.name}
            placeholder="Criterion name"
            onChange={(e) => onChange({ ...criterion, name: e.target.value })}
            style={{ fontWeight: 600 }}
          />
          <Input
            small
            value={criterion.description}
            placeholder="What this criterion measures (shown to the AI)"
            onChange={(e) => onChange({ ...criterion, description: e.target.value })}
          />
        </div>

        <div style={{ width: 86, flex: 'none' }}>
          <Field label="Out of">
            <Input
              small
              type="number"
              min={1}
              max={10}
              value={criterion.maxScore}
              onChange={(e) => setMaxScore(Number(e.target.value))}
            />
          </Field>
        </div>

        <div style={{ width: 96, flex: 'none' }}>
          <Field label="Weight" aside={<span className="mono">{sharePct.toFixed(0)}%</span>}>
            <Input
              small
              type="number"
              min={0.25}
              step={0.25}
              value={criterion.weight}
              onChange={(e) => onChange({ ...criterion, weight: Number(e.target.value) })}
            />
          </Field>
        </div>

        <div className="cx-row" style={{ gap: 0, paddingTop: 4, flex: 'none' }}>
          <IconButton
            icon="chevronUp"
            label="Move up"
            disabled={!canMoveUp}
            onClick={() => onMove(-1)}
          />
          <IconButton
            icon="chevronDown"
            label="Move down"
            disabled={!canMoveDown}
            onClick={() => onMove(1)}
          />
          <IconButton icon="trash" label="Remove criterion" danger onClick={onRemove} />
        </div>
      </div>

      <button
        type="button"
        onClick={() => setExpanded((e) => !e)}
        className="cx-row small"
        style={{
          marginTop: 'var(--space-3)',
          border: 'none',
          background: 'none',
          padding: 0,
          cursor: 'pointer',
          color: 'var(--accent-text)',
          fontWeight: 500
        }}
      >
        <Icon name={expanded ? 'chevronDown' : 'chevronRight'} size={13} />
        {expanded ? 'Hide' : 'Edit'} score levels ({criterion.levels.length})
      </button>

      {expanded && (
        <div className="cx-col" style={{ gap: 'var(--space-2)', marginTop: 'var(--space-3)' }}>
          <div className="small faint">
            These descriptors are exactly what the AI cites when it explains a deduction. The more
            concrete they are, the more consistent the grading.
          </div>
          {criterion.levels.map((level, levelIndex) => (
            <div
              key={level.score}
              className="cx-row"
              style={{ alignItems: 'flex-start', gap: 'var(--space-2)' }}
            >
              <Badge tone={levelIndex === 0 ? 'success' : levelIndex === criterion.levels.length - 1 ? 'danger' : 'neutral'}>
                {level.score}
              </Badge>
              <Input
                small
                value={level.label}
                placeholder="Label"
                style={{ width: 130, flex: 'none' }}
                onChange={(e) =>
                  onChange({
                    ...criterion,
                    levels: criterion.levels.map((l) =>
                      l.score === level.score ? { ...l, label: e.target.value } : l
                    )
                  })
                }
              />
              <Textarea
                value={level.descriptor}
                placeholder="What work at this level looks like…"
                rows={2}
                style={{ minHeight: 46, fontSize: 'var(--text-xs)' }}
                onChange={(e) =>
                  onChange({
                    ...criterion,
                    levels: criterion.levels.map((l) =>
                      l.score === level.score ? { ...l, descriptor: e.target.value } : l
                    )
                  })
                }
              />
            </div>
          ))}
        </div>
      )}
    </div>
  )
}

// ---------------------------------------------------------------------------
// Modals
// ---------------------------------------------------------------------------

function NewRubricModal({
  onClose,
  onCreated
}: {
  onClose: () => void
  onCreated: (rubric: RubricWithVersion) => void
}): JSX.Element {
  const toast = useToast()
  const [name, setName] = useState('')
  const [subject, setSubject] = useState<Subject>('Economics')
  const [templateIndex, setTemplateIndex] = useState(0)
  const [busy, setBusy] = useState(false)

  const template = RUBRIC_TEMPLATES[templateIndex] ?? null

  useEffect(() => {
    if (template && !name) setSubject(template.subject)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [templateIndex])

  const create = async (): Promise<void> => {
    setBusy(true)
    try {
      const rubric = await api.rubrics.create({
        name: name.trim() || template?.name || 'Untitled rubric',
        subject,
        description: template?.description ?? null,
        criteria: (template?.criteria ?? []).map((c) => ({ ...c, id: '' }))
      })
      toast.success(`Created "${rubric.name}"`)
      onCreated(rubric)
    } catch (error) {
      toast.error('Could not create', error instanceof Error ? error.message : String(error))
    } finally {
      setBusy(false)
    }
  }

  return (
    <Modal
      open
      onClose={onClose}
      title="New rubric"
      description="Start from a template and rewrite it, or build from scratch."
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button variant="primary" icon="plus" busy={busy} onClick={() => void create()}>
            Create
          </Button>
        </>
      }
    >
      <div className="cx-col" style={{ gap: 'var(--space-4)' }}>
        <Field label="Name">
          <Input
            value={name}
            placeholder={template?.name ?? 'Untitled rubric'}
            onChange={(e) => setName(e.target.value)}
            autoFocus
          />
        </Field>

        <Field label="Subject">
          <Select value={subject} onChange={(e) => setSubject(e.target.value)}>
            {SUBJECTS.map((s) => (
              <option key={s} value={s}>
                {s}
              </option>
            ))}
          </Select>
        </Field>

        <div>
          <SectionLabel>Start from</SectionLabel>
          <div className="cx-col" style={{ gap: 'var(--space-2)', marginTop: 'var(--space-2)' }}>
            {RUBRIC_TEMPLATES.map((tpl, index) => (
              <div
                key={tpl.name}
                className={`list__row${index === templateIndex ? ' list__row--active' : ''}`}
                onClick={() => setTemplateIndex(index)}
              >
                <div style={{ minWidth: 0 }}>
                  <div style={{ fontWeight: 500 }}>{tpl.name}</div>
                  <div className="small faint">
                    {tpl.criteria.length} criteria · {tpl.description}
                  </div>
                </div>
              </div>
            ))}
            <div
              className={`list__row${templateIndex === -1 ? ' list__row--active' : ''}`}
              onClick={() => setTemplateIndex(-1)}
            >
              <div>
                <div style={{ fontWeight: 500 }}>Blank</div>
                <div className="small faint">Build every criterion yourself.</div>
              </div>
            </div>
          </div>
        </div>
      </div>
    </Modal>
  )
}

function VersionHistory({
  rubric,
  onClose
}: {
  rubric: RubricWithVersion
  onClose: () => void
}): JSX.Element {
  const toast = useToast()
  const { data: versions } = useQuery(() => api.rubrics.listVersions(rubric.id), [rubric.id], ['rubrics'])

  return (
    <Modal open onClose={onClose} title="Version history" size="lg">
      <div className="cx-col" style={{ gap: 'var(--space-2)' }}>
        <div className="small faint">
          Each save creates a version. Grades always cite the version they were graded against, so
          restoring an old rubric never changes a recorded score.
        </div>
        <Divider />
        {(versions ?? []).map((version) => (
          <div key={version.id} className="list__row" style={{ cursor: 'default' }}>
            <Badge tone={version.id === rubric.currentVersionId ? 'accent' : 'neutral'}>
              v{version.version}
            </Badge>
            <div style={{ minWidth: 0, flex: 1 }}>
              <div className="small">
                {version.criteria.length} criteria · {version.totalPoints.toFixed(1)} points
              </div>
              <div className="small faint">
                {formatDateTime(version.createdAt)}
                {version.notes ? ` · ${version.notes}` : ''}
              </div>
            </div>
            {version.id === rubric.currentVersionId ? (
              <Badge tone="success">Current</Badge>
            ) : (
              <Button
                size="sm"
                icon="refresh"
                onClick={async () => {
                  await api.rubrics.restoreVersion(rubric.id, version.id)
                  toast.success(`Restored v${version.version} as a new version`)
                  onClose()
                }}
              >
                Restore
              </Button>
            )}
          </div>
        ))}
      </div>
    </Modal>
  )
}

function DuplicateModal({
  rubric,
  onClose
}: {
  rubric: RubricWithVersion
  onClose: () => void
}): JSX.Element {
  const toast = useToast()
  const [name, setName] = useState(`${rubric.name} (copy)`)
  const [busy, setBusy] = useState(false)

  return (
    <Modal
      open
      onClose={onClose}
      size="sm"
      title="Duplicate rubric"
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button
            variant="primary"
            icon="copy"
            busy={busy}
            onClick={async () => {
              setBusy(true)
              await api.rubrics.duplicate(rubric.id, name)
              toast.success('Duplicated')
              setBusy(false)
              onClose()
            }}
          >
            Duplicate
          </Button>
        </>
      }
    >
      <Field label="Name for the copy">
        <Input value={name} onChange={(e) => setName(e.target.value)} autoFocus />
      </Field>
    </Modal>
  )
}
