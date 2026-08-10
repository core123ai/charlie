import { useEffect, useMemo, useState } from 'react'
import type { ClassRecord, Student, Subject, Tone } from '@shared/types'
import {
  Badge,
  Button,
  Card,
  ColorPicker,
  Confirm,
  EmptyState,
  Field,
  Icon,
  IconButton,
  Input,
  Modal,
  Panel,
  SearchInput,
  Segmented,
  Select,
  Textarea,
  useToast
} from '../design-system'
import { api, useQuery } from '../lib/api'
import type { ScreenProps } from '../App'

export const SUBJECTS: Subject[] = ['Economics', 'Personal Finance', 'Government']

const TONE_OPTIONS: { value: Tone | 'inherit'; label: string }[] = [
  { value: 'inherit', label: 'Default' },
  { value: 'encouraging', label: 'Encouraging' },
  { value: 'balanced', label: 'Balanced' },
  { value: 'rigorous', label: 'Rigorous' }
]

export function ClassesScreen({ target, navigate }: ScreenProps): JSX.Element {
  const toast = useToast()
  const { data: classes } = useQuery(() => api.classes.list(true), [], ['classes'])

  const [selectedId, setSelectedId] = useState<number | null>(
    typeof target.params?.classId === 'number' ? target.params.classId : null
  )
  const [editing, setEditing] = useState<ClassRecord | 'new' | null>(null)
  const [confirmDelete, setConfirmDelete] = useState<ClassRecord | null>(null)

  // Default to the first class once the list arrives.
  useEffect(() => {
    if (selectedId == null && classes?.length) setSelectedId(classes[0].id)
  }, [classes, selectedId])

  const selected = useMemo(
    () => classes?.find((c) => c.id === selectedId) ?? null,
    [classes, selectedId]
  )

  return (
    <div className="content content--fixed">
      <div className="screen screen--fill">
        <div className="split">
          <Panel
            title="Classes"
            flush
            actions={
              <Button size="sm" variant="primary" icon="plus" onClick={() => setEditing('new')}>
                New
              </Button>
            }
          >
            {classes?.length ? (
              <div className="list cx-scroll cx-stagger">
                {classes.map((cls, index) => (
                  <div
                    key={cls.id}
                    className={`list__row${cls.id === selectedId ? ' list__row--active' : ''}`}
                    style={{ ['--i' as string]: index }}
                    onClick={() => setSelectedId(cls.id)}
                  >
                    <span className="dot" style={{ background: cls.color, color: cls.color }} />
                    <div style={{ minWidth: 0, flex: 1 }}>
                      <div className="cx-truncate" style={{ fontWeight: 500 }}>
                        {cls.name}
                      </div>
                      <div className="small faint cx-truncate">
                        {[cls.subject, cls.period ? `Period ${cls.period}` : null]
                          .filter(Boolean)
                          .join(' · ')}
                      </div>
                    </div>
                    {cls.archived ? <Badge>Archived</Badge> : null}
                  </div>
                ))}
              </div>
            ) : (
              <EmptyState
                icon="users"
                title="No classes yet"
                message="Add a class to start building rosters and assignments."
                action={
                  <Button variant="primary" icon="plus" onClick={() => setEditing('new')}>
                    Add a class
                  </Button>
                }
              />
            )}
          </Panel>

          {selected ? (
            <ClassDetail
              key={selected.id}
              classRecord={selected}
              onEdit={() => setEditing(selected)}
              onDelete={() => setConfirmDelete(selected)}
              navigate={navigate}
            />
          ) : (
            <Panel>
              <EmptyState icon="users" title="Pick a class" message="Select a class on the left." />
            </Panel>
          )}
        </div>
      </div>

      {editing && (
        <ClassEditor
          classRecord={editing === 'new' ? null : editing}
          onClose={() => setEditing(null)}
          onSaved={(saved) => {
            setSelectedId(saved.id)
            setEditing(null)
          }}
        />
      )}

      <Confirm
        open={confirmDelete !== null}
        title={`Delete ${confirmDelete?.name}?`}
        destructive
        confirmLabel="Delete everything"
        message="This permanently removes the roster, every assignment, every uploaded essay, and every grade for this class. Archiving keeps the records and just hides the class."
        onCancel={() => setConfirmDelete(null)}
        onConfirm={async () => {
          if (!confirmDelete) return
          await api.classes.remove(confirmDelete.id)
          toast.info(`Deleted ${confirmDelete.name}`)
          setConfirmDelete(null)
          setSelectedId(null)
        }}
      />
    </div>
  )
}

// ---------------------------------------------------------------------------
// Detail pane: roster management
// ---------------------------------------------------------------------------

function ClassDetail({
  classRecord,
  onEdit,
  onDelete,
  navigate
}: {
  classRecord: ClassRecord
  onEdit: () => void
  onDelete: () => void
  navigate: ScreenProps['navigate']
}): JSX.Element {
  const toast = useToast()
  const { data: students } = useQuery(
    () => api.students.listByClass(classRecord.id),
    [classRecord.id],
    ['students']
  )
  const [search, setSearch] = useState('')
  const [importing, setImporting] = useState(false)
  const [adding, setAdding] = useState(false)

  const filtered = useMemo(() => {
    const needle = search.trim().toLowerCase()
    if (!needle) return students ?? []
    return (students ?? []).filter((s) =>
      `${s.firstName} ${s.lastName} ${s.externalId ?? ''}`.toLowerCase().includes(needle)
    )
  }, [students, search])

  return (
    <Panel
      title={classRecord.name}
      subtitle={[
        classRecord.subject,
        classRecord.period ? `Period ${classRecord.period}` : null,
        classRecord.term,
        `${students?.length ?? 0} students`
      ]
        .filter(Boolean)
        .join(' · ')}
      flush
      actions={
        <>
          <Button size="sm" icon="upload" onClick={() => setImporting(true)}>
            Paste roster
          </Button>
          <Button size="sm" icon="plus" onClick={() => setAdding(true)}>
            Add student
          </Button>
          <IconButton icon="edit" label="Edit class" onClick={onEdit} />
          <IconButton
            icon={classRecord.archived ? 'refresh' : 'binder'}
            label={classRecord.archived ? 'Unarchive' : 'Archive'}
            onClick={async () => {
              await api.classes.archive(classRecord.id, !classRecord.archived)
              toast.info(classRecord.archived ? 'Class restored' : 'Class archived')
            }}
          />
          <IconButton icon="trash" label="Delete class" danger onClick={onDelete} />
        </>
      }
    >
      <div
        style={{
          padding: 'var(--space-4) var(--space-5)',
          borderBottom: '1px solid var(--edge-hairline)'
        }}
      >
        <SearchInput
          placeholder="Find a student…"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          onClear={() => setSearch('')}
        />
      </div>

      {filtered.length ? (
        <div style={{ overflow: 'auto', minHeight: 0, flex: 1 }} className="cx-scroll">
          <table className="cx-table">
            <thead>
              <tr>
                <th>Student</th>
                <th>ID</th>
                <th>Email</th>
                <th style={{ width: 90 }} />
              </tr>
            </thead>
            <tbody>
              {filtered.map((student) => (
                <StudentRow
                  key={student.id}
                  student={student}
                  onOpen={() => navigate({ route: 'binder', params: { studentId: student.id } })}
                />
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <EmptyState
          icon="users"
          title={search ? 'No matches' : 'No students yet'}
          message={
            search
              ? 'Try a different name.'
              : 'Paste a roster straight from your gradebook — one student per line.'
          }
          action={
            !search ? (
              <Button variant="primary" icon="upload" onClick={() => setImporting(true)}>
                Paste roster
              </Button>
            ) : undefined
          }
        />
      )}

      {importing && (
        <RosterImport classId={classRecord.id} onClose={() => setImporting(false)} />
      )}
      {adding && <StudentEditor classId={classRecord.id} onClose={() => setAdding(false)} />}
    </Panel>
  )
}

function StudentRow({ student, onOpen }: { student: Student; onOpen: () => void }): JSX.Element {
  const [editing, setEditing] = useState(false)
  const toast = useToast()

  return (
    <>
      <tr>
        <td>
          <div style={{ fontWeight: 500 }}>
            {student.lastName}
            {student.lastName && student.firstName ? ', ' : ''}
            {student.firstName}
          </div>
          {student.aliases.length > 0 && (
            <div className="small faint">also: {student.aliases.join(', ')}</div>
          )}
        </td>
        <td className="mono small faint">{student.externalId ?? '—'}</td>
        <td className="small faint cx-truncate" style={{ maxWidth: 220 }}>
          {student.email ?? '—'}
        </td>
        <td>
          <div className="cx-row" style={{ gap: 2, justifyContent: 'flex-end' }}>
            <IconButton icon="analytics" label="View growth" onClick={onOpen} />
            <IconButton icon="edit" label="Edit student" onClick={() => setEditing(true)} />
            <IconButton
              icon="trash"
              label="Remove student"
              danger
              onClick={async () => {
                await api.students.remove(student.id)
                toast.info('Student removed')
              }}
            />
          </div>
        </td>
      </tr>
      {editing && (
        <tr>
          <td colSpan={4} style={{ padding: 0 }}>
            <StudentEditor
              classId={student.classId}
              student={student}
              onClose={() => setEditing(false)}
            />
          </td>
        </tr>
      )}
    </>
  )
}

// ---------------------------------------------------------------------------
// Editors
// ---------------------------------------------------------------------------

function ClassEditor({
  classRecord,
  onClose,
  onSaved
}: {
  classRecord: ClassRecord | null
  onClose: () => void
  onSaved: (saved: ClassRecord) => void
}): JSX.Element {
  const toast = useToast()
  const [name, setName] = useState(classRecord?.name ?? '')
  const [subject, setSubject] = useState<Subject>(classRecord?.subject ?? 'Economics')
  const [period, setPeriod] = useState(classRecord?.period ?? '')
  const [term, setTerm] = useState(classRecord?.term ?? '')
  const [color, setColor] = useState(classRecord?.color ?? '#3b82f6')
  const [tone, setTone] = useState<Tone | 'inherit'>(classRecord?.tone ?? 'inherit')
  const [busy, setBusy] = useState(false)

  const save = async (): Promise<void> => {
    if (!name.trim()) return
    setBusy(true)
    try {
      const input = {
        name,
        subject,
        period: period.trim() || null,
        term: term.trim() || null,
        color,
        tone: tone === 'inherit' ? null : tone
      }
      const saved = classRecord
        ? await api.classes.update(classRecord.id, input)
        : await api.classes.create(input)
      toast.success(classRecord ? 'Class updated' : `Created ${saved.name}`)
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
      title={classRecord ? 'Edit class' : 'New class'}
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button variant="primary" icon="save" busy={busy} disabled={!name.trim()} onClick={() => void save()}>
            {classRecord ? 'Save' : 'Create'}
          </Button>
        </>
      }
    >
      <div className="cx-col" style={{ gap: 'var(--space-4)' }}>
        <Field label="Class name">
          <Input
            value={name}
            placeholder="AP Government — 3rd hour"
            onChange={(e) => setName(e.target.value)}
            autoFocus
          />
        </Field>

        <div className="cx-row" style={{ alignItems: 'flex-start', gap: 'var(--space-3)' }}>
          <Field label="Subject" className="cx-spacer">
            <Select value={subject} onChange={(e) => setSubject(e.target.value)}>
              {SUBJECTS.map((s) => (
                <option key={s} value={s}>
                  {s}
                </option>
              ))}
              {!SUBJECTS.includes(subject) && <option value={subject}>{subject}</option>}
            </Select>
          </Field>
          <Field label="Period" className="cx-spacer">
            <Input value={period} placeholder="3" onChange={(e) => setPeriod(e.target.value)} />
          </Field>
          <Field label="Term" className="cx-spacer">
            <Input value={term} placeholder="Fall 2026" onChange={(e) => setTerm(e.target.value)} />
          </Field>
        </div>

        <Field label="Color" hint="Used on calendar tiles and class chips.">
          <ColorPicker value={color} onChange={setColor} />
        </Field>

        <Field
          label="Feedback tone for this class"
          hint="Overrides the global default. Individual assignments can override this again."
        >
          <Segmented
            options={TONE_OPTIONS.map((t) => ({ value: t.value, label: t.label }))}
            value={tone}
            onChange={setTone}
          />
        </Field>
      </div>
    </Modal>
  )
}

function StudentEditor({
  classId,
  student,
  onClose
}: {
  classId: number
  student?: Student
  onClose: () => void
}): JSX.Element {
  const toast = useToast()
  const [firstName, setFirstName] = useState(student?.firstName ?? '')
  const [lastName, setLastName] = useState(student?.lastName ?? '')
  const [externalId, setExternalId] = useState(student?.externalId ?? '')
  const [email, setEmail] = useState(student?.email ?? '')
  const [aliases, setAliases] = useState((student?.aliases ?? []).join(', '))
  const [busy, setBusy] = useState(false)

  const save = async (): Promise<void> => {
    setBusy(true)
    try {
      const input = {
        classId,
        firstName,
        lastName,
        externalId: externalId.trim() || null,
        email: email.trim() || null,
        aliases: aliases
          .split(',')
          .map((a) => a.trim())
          .filter(Boolean)
      }
      if (student) await api.students.update(student.id, input)
      else await api.students.create(input)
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
      size="sm"
      title={student ? 'Edit student' : 'Add student'}
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button variant="primary" busy={busy} onClick={() => void save()}>
            Save
          </Button>
        </>
      }
    >
      <div className="cx-col" style={{ gap: 'var(--space-4)' }}>
        <div className="cx-row" style={{ alignItems: 'flex-start', gap: 'var(--space-3)' }}>
          <Field label="First name" className="cx-spacer">
            <Input value={firstName} onChange={(e) => setFirstName(e.target.value)} autoFocus />
          </Field>
          <Field label="Last name" className="cx-spacer">
            <Input value={lastName} onChange={(e) => setLastName(e.target.value)} />
          </Field>
        </div>
        <div className="cx-row" style={{ alignItems: 'flex-start', gap: 'var(--space-3)' }}>
          <Field label="Student ID" className="cx-spacer" hint="Used by gradebook exports.">
            <Input value={externalId} onChange={(e) => setExternalId(e.target.value)} />
          </Field>
          <Field label="Email" className="cx-spacer">
            <Input value={email} onChange={(e) => setEmail(e.target.value)} />
          </Field>
        </div>
        <Field
          label="Also known as"
          hint="Comma separated. Helps Charlie match essays filed under a nickname."
        >
          <Input
            value={aliases}
            placeholder="Sofi, Sofía"
            onChange={(e) => setAliases(e.target.value)}
          />
        </Field>
      </div>
    </Modal>
  )
}

function RosterImport({ classId, onClose }: { classId: number; onClose: () => void }): JSX.Element {
  const toast = useToast()
  const [text, setText] = useState('')
  const [busy, setBusy] = useState(false)

  const lineCount = text.split('\n').filter((l) => l.trim()).length

  return (
    <Modal
      open
      onClose={onClose}
      title="Paste your roster"
      description="One student per line. Charlie reads “Last, First” or “First Last”, and picks up a student ID from a second column."
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button
            variant="primary"
            icon="upload"
            busy={busy}
            disabled={lineCount === 0}
            onClick={async () => {
              setBusy(true)
              try {
                const roster = await api.students.importRoster(classId, text)
                toast.success(`Roster now has ${roster.length} students`)
                onClose()
              } catch (error) {
                toast.error('Import failed', error instanceof Error ? error.message : String(error))
              } finally {
                setBusy(false)
              }
            }}
          >
            Import {lineCount > 0 ? `${lineCount} lines` : ''}
          </Button>
        </>
      }
    >
      <Textarea
        value={text}
        onChange={(e) => setText(e.target.value)}
        rows={14}
        autoFocus
        spellCheck={false}
        placeholder={'Rivera, Sofia\nOkafor, Daniel\nChen, Mei\t10482'}
        style={{ fontFamily: 'var(--font-mono)', fontSize: 'var(--text-xs)' }}
      />
      <div className="cx-row small faint" style={{ marginTop: 'var(--space-3)' }}>
        <Icon name="info" size={13} />
        Re-pasting an updated list is safe — students already on the roster are skipped.
      </div>
    </Modal>
  )
}

/** Shared class chip used by other screens. */
export function ClassChip({ name, color }: { name: string; color: string }): JSX.Element {
  return (
    <span className="cx-row" style={{ gap: 'var(--space-2)', minWidth: 0 }}>
      <span className="dot" style={{ background: color, color }} />
      <span className="cx-truncate">{name}</span>
    </span>
  )
}

/** Small helper reused by pickers across screens. */
export function ClassSelect({
  classes,
  value,
  onChange,
  allowAll = false
}: {
  classes: ClassRecord[]
  value: number | null
  onChange: (id: number | null) => void
  allowAll?: boolean
}): JSX.Element {
  return (
    <Select
      value={value == null ? '' : String(value)}
      onChange={(e) => onChange(e.target.value === '' ? null : Number(e.target.value))}
    >
      {allowAll && <option value="">All classes</option>}
      {!allowAll && value == null && <option value="">Choose a class…</option>}
      {classes.map((cls) => (
        <option key={cls.id} value={cls.id}>
          {cls.name}
        </option>
      ))}
    </Select>
  )
}

/** Reusable card for a class, used on the dashboard. */
export function ClassCard({
  classRecord,
  children,
  onClick
}: {
  classRecord: ClassRecord
  children?: React.ReactNode
  onClick?: () => void
}): JSX.Element {
  return (
    <Card interactive={Boolean(onClick)} accentColor={classRecord.color} onClick={onClick}>
      <div className="cx-row">
        <div style={{ minWidth: 0, flex: 1 }}>
          <div className="cx-card__title cx-truncate">{classRecord.name}</div>
          <div className="cx-card__meta">
            {[classRecord.subject, classRecord.period ? `Period ${classRecord.period}` : null]
              .filter(Boolean)
              .join(' · ')}
          </div>
        </div>
      </div>
      {children}
    </Card>
  )
}
