import { useEffect, useMemo, useState } from 'react'
import type { EssayPrompt, Subject } from '@shared/types'
import {
  Badge,
  Button,
  Card,
  Confirm,
  EmptyState,
  Field,
  Icon,
  IconButton,
  Input,
  Modal,
  Panel,
  SearchInput,
  Select,
  Textarea,
  Tooltip,
  useToast
} from '../design-system'
import { api, formatDate, toIsoDate, useQuery } from '../lib/api'
import type { NavTarget } from '../App'
import { SUBJECTS } from './Classes'

/**
 * The prompt library stores a full assignment package — prompt text, rubric,
 * and the week of the year it usually lands on — so a whole assignment can be
 * dropped into next year's calendar in one click.
 */
export function PromptsScreen({ navigate }: { navigate: (target: NavTarget) => void }): JSX.Element {
  const toast = useToast()
  const { data: prompts } = useQuery(() => api.prompts.list(), [], ['prompts'])
  const { data: rubrics } = useQuery(() => api.rubrics.list(), [], ['rubrics'])

  const [search, setSearch] = useState('')
  const [subject, setSubject] = useState('')
  const [editing, setEditing] = useState<EssayPrompt | 'new' | null>(null)
  const [reusing, setReusing] = useState<EssayPrompt | null>(null)
  const [confirmDelete, setConfirmDelete] = useState<EssayPrompt | null>(null)

  const filtered = useMemo(() => {
    const needle = search.trim().toLowerCase()
    return (prompts ?? []).filter((p) => {
      if (subject && p.subject !== subject) return false
      if (!needle) return true
      return `${p.title} ${p.promptText} ${p.tags.join(' ')}`.toLowerCase().includes(needle)
    })
  }, [prompts, search, subject])

  return (
    <div className="content cx-scroll">
      <div className="screen">
        <div className="cx-row" style={{ flexWrap: 'wrap' }}>
          <div style={{ flex: 1, minWidth: 240, maxWidth: 420 }}>
            <SearchInput
              placeholder="Search prompts…"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              onClear={() => setSearch('')}
            />
          </div>
          <Select value={subject} onChange={(e) => setSubject(e.target.value)} style={{ width: 190 }}>
            <option value="">All subjects</option>
            {[...new Set([...SUBJECTS, ...(prompts ?? []).map((p) => p.subject)])].map((s) => (
              <option key={s} value={s}>
                {s}
              </option>
            ))}
          </Select>
          <div className="cx-spacer" />
          <Button variant="primary" icon="plus" onClick={() => setEditing('new')}>
            New prompt
          </Button>
        </div>

        {filtered.length ? (
          <div className="grid-cards cx-stagger">
            {filtered.map((prompt, index) => {
              const rubric = rubrics?.find((r) => r.id === prompt.rubricId)
              return (
                <Card key={prompt.id} style={{ ['--i' as string]: index }}>
                  <div className="cx-row" style={{ alignItems: 'flex-start' }}>
                    <div style={{ minWidth: 0, flex: 1 }}>
                      <div className="cx-card__title">{prompt.title}</div>
                      <div className="cx-card__meta">
                        {prompt.subject}
                        {rubric ? ` · ${rubric.name}` : ' · no rubric'}
                        {prompt.suggestedMonth
                          ? ` · usually ${MONTH_ABBR[prompt.suggestedMonth - 1]} ${prompt.suggestedDay ?? ''}`
                          : ''}
                      </div>
                    </div>
                  </div>

                  <div className="small muted cx-clamp-3" style={{ lineHeight: 'var(--leading-normal)' }}>
                    {prompt.promptText || <span className="faint">No prompt text saved.</span>}
                  </div>

                  {prompt.tags.length > 0 && (
                    <div className="cx-row" style={{ flexWrap: 'wrap', gap: 'var(--space-2)' }}>
                      {prompt.tags.map((tag) => (
                        <Badge key={tag}>{tag}</Badge>
                      ))}
                    </div>
                  )}

                  <div className="cx-row" style={{ marginTop: 'auto' }}>
                    <Tooltip content="Create an assignment from this package in one click">
                      <Button size="sm" variant="primary" icon="wand" onClick={() => setReusing(prompt)}>
                        Use this
                      </Button>
                    </Tooltip>
                    <div className="cx-spacer" />
                    <IconButton icon="edit" label="Edit" onClick={() => setEditing(prompt)} />
                    <IconButton
                      icon="trash"
                      label="Delete"
                      danger
                      onClick={() => setConfirmDelete(prompt)}
                    />
                  </div>
                </Card>
              )
            })}
          </div>
        ) : (
          <Panel>
            <EmptyState
              icon="wand"
              title={search || subject ? 'No matches' : 'No saved prompts yet'}
              message={
                search || subject
                  ? 'Try a different search.'
                  : 'Save any assignment as a package from its detail screen, or write one here. Next year you can drop the whole thing onto the calendar in one click.'
              }
              action={
                <Button variant="primary" icon="plus" onClick={() => setEditing('new')}>
                  New prompt
                </Button>
              }
            />
          </Panel>
        )}
      </div>

      {editing && (
        <PromptEditor
          prompt={editing === 'new' ? null : editing}
          onClose={() => setEditing(null)}
        />
      )}

      {reusing && (
        <ReuseModal
          prompt={reusing}
          onClose={() => setReusing(null)}
          onCreated={(assignmentId) => {
            setReusing(null)
            navigate({ route: 'assignments', params: { assignmentId } })
          }}
        />
      )}

      <Confirm
        open={confirmDelete !== null}
        destructive
        title={`Delete "${confirmDelete?.title}"?`}
        confirmLabel="Delete"
        message="This only removes the saved package. Assignments already created from it are untouched."
        onCancel={() => setConfirmDelete(null)}
        onConfirm={async () => {
          if (!confirmDelete) return
          await api.prompts.remove(confirmDelete.id)
          toast.info('Prompt deleted')
          setConfirmDelete(null)
        }}
      />
    </div>
  )
}

const MONTH_ABBR = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']

function PromptEditor({
  prompt,
  onClose
}: {
  prompt: EssayPrompt | null
  onClose: () => void
}): JSX.Element {
  const toast = useToast()
  const { data: rubrics } = useQuery(() => api.rubrics.list(), [], ['rubrics'])

  const [title, setTitle] = useState(prompt?.title ?? '')
  const [subject, setSubject] = useState<Subject>(prompt?.subject ?? 'Economics')
  const [promptText, setPromptText] = useState(prompt?.promptText ?? '')
  const [rubricId, setRubricId] = useState<number | null>(prompt?.rubricId ?? null)
  const [instructions, setInstructions] = useState(prompt?.instructions ?? '')
  const [tags, setTags] = useState((prompt?.tags ?? []).join(', '))
  const [month, setMonth] = useState(prompt?.suggestedMonth?.toString() ?? '')
  const [day, setDay] = useState(prompt?.suggestedDay?.toString() ?? '')
  const [busy, setBusy] = useState(false)

  const save = async (): Promise<void> => {
    setBusy(true)
    try {
      const payload = {
        title,
        subject,
        promptText,
        rubricId,
        instructions: instructions.trim() || null,
        suggestedMonth: month ? Number(month) : null,
        suggestedDay: day ? Number(day) : null,
        tags: tags
          .split(',')
          .map((t) => t.trim())
          .filter(Boolean)
      }
      if (prompt) await api.prompts.update(prompt.id, payload)
      else await api.prompts.create(payload)
      toast.success(prompt ? 'Prompt updated' : 'Prompt saved')
      onClose()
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
      title={prompt ? 'Edit prompt' : 'New prompt'}
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button
            variant="primary"
            icon="save"
            busy={busy}
            disabled={!title.trim()}
            onClick={() => void save()}
          >
            Save
          </Button>
        </>
      }
    >
      <div className="cx-col" style={{ gap: 'var(--space-4)' }}>
        <Field label="Title">
          <Input value={title} onChange={(e) => setTitle(e.target.value)} autoFocus />
        </Field>

        <div className="cx-row" style={{ alignItems: 'flex-start', gap: 'var(--space-3)' }}>
          <Field label="Subject" className="cx-spacer">
            <Select value={subject} onChange={(e) => setSubject(e.target.value)}>
              {SUBJECTS.map((s) => (
                <option key={s} value={s}>
                  {s}
                </option>
              ))}
            </Select>
          </Field>
          <Field label="Rubric" className="cx-spacer">
            <Select
              value={rubricId == null ? '' : String(rubricId)}
              onChange={(e) => setRubricId(e.target.value ? Number(e.target.value) : null)}
            >
              <option value="">No rubric</option>
              {(rubrics ?? []).map((r) => (
                <option key={r.id} value={r.id}>
                  {r.name}
                </option>
              ))}
            </Select>
          </Field>
        </div>

        <Field label="Prompt text" hint="What the students are asked to write.">
          <Textarea value={promptText} rows={7} onChange={(e) => setPromptText(e.target.value)} />
        </Field>

        <Field label="Notes to yourself" hint="Not sent to the AI.">
          <Textarea
            value={instructions}
            rows={2}
            onChange={(e) => setInstructions(e.target.value)}
            style={{ minHeight: 52 }}
          />
        </Field>

        <div className="cx-row" style={{ alignItems: 'flex-start', gap: 'var(--space-3)' }}>
          <Field
            label="Usual slot"
            className="cx-spacer"
            hint="Charlie suggests this date when you reuse the package."
          >
            <div className="cx-row">
              <Select value={month} onChange={(e) => setMonth(e.target.value)}>
                <option value="">Month</option>
                {MONTH_ABBR.map((abbr, index) => (
                  <option key={abbr} value={index + 1}>
                    {abbr}
                  </option>
                ))}
              </Select>
              <Input
                type="number"
                min={1}
                max={31}
                placeholder="Day"
                value={day}
                onChange={(e) => setDay(e.target.value)}
                style={{ width: 90 }}
              />
            </div>
          </Field>
          <Field label="Tags" className="cx-spacer" hint="Comma separated.">
            <Input value={tags} placeholder="unit 2, argumentative" onChange={(e) => setTags(e.target.value)} />
          </Field>
        </div>
      </div>
    </Modal>
  )
}

function ReuseModal({
  prompt,
  onClose,
  onCreated
}: {
  prompt: EssayPrompt
  onClose: () => void
  onCreated: (assignmentId: number) => void
}): JSX.Element {
  const toast = useToast()
  const { data: classes } = useQuery(() => api.classes.list(), [], ['classes'])
  const [classId, setClassId] = useState<number | null>(null)
  const [busy, setBusy] = useState(false)

  /** Default to this package's usual slot in the current school year. */
  const [dueDate, setDueDate] = useState(() => {
    if (!prompt.suggestedMonth) return toIsoDate(new Date())
    const now = new Date()
    // A month earlier in the calendar than today most likely means next year.
    const year = prompt.suggestedMonth < now.getMonth() + 1 ? now.getFullYear() + 1 : now.getFullYear()
    return toIsoDate(new Date(year, prompt.suggestedMonth - 1, prompt.suggestedDay ?? 1))
  })

  useEffect(() => {
    if (classId == null && classes?.length) {
      // Prefer a class whose subject matches the package.
      const match = classes.find((c) => c.subject === prompt.subject)
      setClassId((match ?? classes[0]).id)
    }
  }, [classes, classId, prompt.subject])

  return (
    <Modal
      open
      onClose={onClose}
      size="sm"
      title="Use this assignment"
      description={`Creates "${prompt.title}" with its prompt, rubric, and calendar entry.`}
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button
            variant="primary"
            icon="wand"
            busy={busy}
            disabled={!classId}
            onClick={async () => {
              if (!classId) return
              setBusy(true)
              try {
                const created = await api.prompts.instantiate(prompt.id, classId, dueDate)
                toast.success('Assignment created', `Due ${formatDate(dueDate)}`)
                onCreated(created.id)
              } catch (error) {
                toast.error('Could not create', error instanceof Error ? error.message : String(error))
              } finally {
                setBusy(false)
              }
            }}
          >
            Create
          </Button>
        </>
      }
    >
      <div className="cx-col" style={{ gap: 'var(--space-4)' }}>
        <Field label="Class">
          <Select
            value={classId == null ? '' : String(classId)}
            onChange={(e) => setClassId(e.target.value ? Number(e.target.value) : null)}
          >
            {(classes ?? []).map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </Select>
        </Field>
        <Field label="Due date">
          <Input type="date" value={dueDate} onChange={(e) => setDueDate(e.target.value)} />
        </Field>
        <div className="cx-row small faint">
          <Icon name="info" size={13} />
          The rubric is pinned at its current version, so later edits won&apos;t change this
          assignment mid-batch.
        </div>
      </div>
    </Modal>
  )
}
