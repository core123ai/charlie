import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { CalendarEvent } from '@shared/types'
import type { ParsedSyllabusItem } from '@shared/ipc'
import {
  Badge,
  Button,
  EmptyState,
  Field,
  Icon,
  IconButton,
  Input,
  Modal,
  Panel,
  Segmented,
  Select,
  Textarea,
  Tooltip,
  hexToRgbTriplet,
  useToast
} from '../design-system'
import { api, formatDate, relativeDays, toIsoDate, todayIso, useQuery } from '../lib/api'
import type { NavTarget } from '../App'
import { AssignmentEditor } from './Assignments'
import './calendar.css'

const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']
const MONTHS = [
  'January', 'February', 'March', 'April', 'May', 'June',
  'July', 'August', 'September', 'October', 'November', 'December'
]

type View = 'month' | 'year'

export function CalendarScreen({ navigate }: { navigate: (target: NavTarget) => void }): JSX.Element {
  const today = new Date()
  const [view, setView] = useState<View>('month')
  const [year, setYear] = useState(today.getFullYear())
  const [month, setMonth] = useState(today.getMonth())
  const [creatingOn, setCreatingOn] = useState<string | null>(null)
  const [syllabusOpen, setSyllabusOpen] = useState(false)

  // Fetch a whole year at a time — it is a few hundred rows at most, and it
  // makes switching months and the year overview instant.
  const rangeFrom = `${year}-01-01`
  const rangeTo = `${year}-12-31`

  const { data: events } = useQuery(
    () => api.calendar.range(rangeFrom, rangeTo),
    [rangeFrom, rangeTo],
    ['calendar', 'assignments', 'classes']
  )
  const { data: load } = useQuery(
    () => api.calendar.load(rangeFrom, rangeTo),
    [rangeFrom, rangeTo],
    ['calendar', 'assignments', 'essays']
  )
  const { data: reminders } = useQuery(
    () => api.calendar.reminders(),
    [],
    ['assignments', 'essays', 'grades']
  )
  const { data: settings } = useQuery(() => api.settings.get(), [], ['settings'])

  const eventsByDate = useMemo(() => {
    const map = new Map<string, CalendarEvent[]>()
    for (const event of events ?? []) {
      const list = map.get(event.date) ?? []
      list.push(event)
      map.set(event.date, list)
    }
    return map
  }, [events])

  /**
   * Grading load is a rolling seven-day figure, not a per-day one: three
   * assignments on consecutive days is the pileup worth warning about, and a
   * single day's count would never show it.
   */
  const heatByDate = useMemo(() => {
    const perDay = new Map<string, number>()
    for (const entry of load ?? []) perDay.set(entry.date, entry.essays)

    const map = new Map<string, number>()
    for (const [date] of perDay) {
      const start = new Date(`${date}T00:00:00`)
      let total = 0
      for (let offset = -3; offset <= 3; offset++) {
        const probe = new Date(start)
        probe.setDate(probe.getDate() + offset)
        total += perDay.get(toIsoDate(probe)) ?? 0
      }
      map.set(date, total)
    }
    return map
  }, [load])

  const step = (delta: number): void => {
    if (view === 'year') {
      setYear((y) => y + delta)
      return
    }
    const next = new Date(year, month + delta, 1)
    setYear(next.getFullYear())
    setMonth(next.getMonth())
  }

  return (
    <div className="content content--fixed">
      <div className="screen screen--fill">
        {/* Reminders */}
        {(reminders?.length ?? 0) > 0 && (
          <Panel flush>
            <div
              style={{
                display: 'flex',
                alignItems: 'center',
                gap: 'var(--space-3)',
                padding: 'var(--space-3) var(--space-5)',
                flexWrap: 'wrap'
              }}
            >
              <span style={{ color: 'var(--warning)', display: 'flex' }}>
                <Icon name="clock" size={16} />
              </span>
              <strong style={{ fontSize: 'var(--text-sm)' }}>Waiting on you</strong>
              {reminders!.slice(0, 4).map((reminder) => (
                <Tooltip
                  key={reminder.assignment.id}
                  content={`${reminder.pending} essay${reminder.pending === 1 ? '' : 's'} still to finalize · due ${formatDate(reminder.assignment.dueDate)}`}
                >
                  <button
                    type="button"
                    className="cx-chip"
                    style={{ cursor: 'pointer', border: 'none' }}
                    onClick={() =>
                      navigate({
                        route: 'grading',
                        params: { assignmentId: reminder.assignment.id }
                      })
                    }
                  >
                    <span
                      className="dot"
                      style={{
                        background: reminder.assignment.classColor,
                        color: reminder.assignment.classColor
                      }}
                    />
                    {reminder.assignment.title}
                    <Badge tone={reminder.daysOverdue > 7 ? 'danger' : 'warning'}>
                      {reminder.pending}
                    </Badge>
                  </button>
                </Tooltip>
              ))}
              {reminders!.length > 4 && (
                <span className="small faint">+{reminders!.length - 4} more</span>
              )}
            </div>
          </Panel>
        )}

        <Panel
          flush
          title={view === 'year' ? String(year) : `${MONTHS[month]} ${year}`}
          actions={
            <>
              <IconButton icon="chevronLeft" label="Previous" onClick={() => step(-1)} />
              <Button
                size="sm"
                onClick={() => {
                  setYear(today.getFullYear())
                  setMonth(today.getMonth())
                }}
              >
                Today
              </Button>
              <IconButton icon="chevronRight" label="Next" onClick={() => step(1)} />
              <div className="cx-divider cx-divider--vertical" />
              <Segmented
                options={[
                  { value: 'month', label: 'Month' },
                  { value: 'year', label: 'Year' }
                ]}
                value={view}
                onChange={setView}
              />
              <Button size="sm" icon="upload" onClick={() => setSyllabusOpen(true)}>
                Import syllabus
              </Button>
              <Button
                size="sm"
                variant="primary"
                icon="plus"
                onClick={() => setCreatingOn(todayIso())}
              >
                Add
              </Button>
            </>
          }
        >
          <div style={{ padding: 'var(--space-4)', display: 'flex', flexDirection: 'column', minHeight: 0, flex: 1 }}>
            {view === 'month' ? (
              <MonthGrid
                year={year}
                month={month}
                eventsByDate={eventsByDate}
                heatByDate={heatByDate}
                heatWarn={settings?.heatWarn ?? 25}
                heatHigh={settings?.heatHigh ?? 60}
                onAdd={setCreatingOn}
                onOpen={(event) => {
                  if (event.assignmentId) {
                    navigate({
                      route: 'assignments',
                      params: { assignmentId: event.assignmentId }
                    })
                  }
                }}
              />
            ) : (
              <YearGrid
                year={year}
                eventsByDate={eventsByDate}
                onPickMonth={(m) => {
                  setMonth(m)
                  setView('month')
                }}
              />
            )}
          </div>
        </Panel>
      </div>

      {creatingOn && (
        <AssignmentEditor
          defaultDate={creatingOn}
          onClose={() => setCreatingOn(null)}
          onSaved={() => setCreatingOn(null)}
        />
      )}

      {syllabusOpen && <SyllabusImport onClose={() => setSyllabusOpen(false)} />}
    </div>
  )
}

// ---------------------------------------------------------------------------
// Month grid with drag-and-drop
// ---------------------------------------------------------------------------

function MonthGrid({
  year,
  month,
  eventsByDate,
  heatByDate,
  heatWarn,
  heatHigh,
  onAdd,
  onOpen
}: {
  year: number
  month: number
  eventsByDate: Map<string, CalendarEvent[]>
  heatByDate: Map<string, number>
  heatWarn: number
  heatHigh: number
  onAdd: (date: string) => void
  onOpen: (event: CalendarEvent) => void
}): JSX.Element {
  const toast = useToast()
  const [dragging, setDragging] = useState<CalendarEvent | null>(null)
  const [overDate, setOverDate] = useState<string | null>(null)
  const [ghost, setGhost] = useState<{ x: number; y: number } | null>(null)
  const draggingRef = useRef<CalendarEvent | null>(null)

  const today = todayIso()

  // Six weeks starting from the Sunday on or before the 1st, so the grid never
  // reflows between months.
  const days = useMemo(() => {
    const first = new Date(year, month, 1)
    const start = new Date(first)
    start.setDate(first.getDate() - first.getDay())

    return Array.from({ length: 42 }, (_, index) => {
      const date = new Date(start)
      date.setDate(start.getDate() + index)
      return { date, iso: toIsoDate(date), outside: date.getMonth() !== month }
    })
  }, [year, month])

  // A pointer-driven drag rather than HTML5 DnD: it gives us a styled ghost and
  // avoids the browser's default drag image, which looks wrong against glass.
  const startDrag = useCallback((event: CalendarEvent, e: React.PointerEvent) => {
    e.preventDefault()
    draggingRef.current = event
    setDragging(event)
    setGhost({ x: e.clientX, y: e.clientY })
  }, [])

  useEffect(() => {
    if (!dragging) return

    const onMove = (e: PointerEvent): void => {
      setGhost({ x: e.clientX, y: e.clientY })
      const element = document.elementFromPoint(e.clientX, e.clientY)
      const cell = element?.closest<HTMLElement>('[data-date]')
      setOverDate(cell?.dataset.date ?? null)
    }

    const onUp = async (e: PointerEvent): Promise<void> => {
      const element = document.elementFromPoint(e.clientX, e.clientY)
      const cell = element?.closest<HTMLElement>('[data-date]')
      const target = cell?.dataset.date
      const source = draggingRef.current

      draggingRef.current = null
      setDragging(null)
      setGhost(null)
      setOverDate(null)

      if (!source || !target || target === source.date) return

      try {
        await api.calendar.move(source.id, target)
        toast.success(`Moved to ${formatDate(target)}`, source.title)
      } catch (error) {
        toast.error('Could not move', error instanceof Error ? error.message : String(error))
      }
    }

    window.addEventListener('pointermove', onMove)
    window.addEventListener('pointerup', onUp)
    return () => {
      window.removeEventListener('pointermove', onMove)
      window.removeEventListener('pointerup', onUp)
    }
  }, [dragging, toast])

  const heatClass = (count: number): string => {
    if (count >= heatHigh) return 'cal__heat cal__heat--high'
    if (count >= heatWarn) return 'cal__heat cal__heat--warn'
    if (count > 0) return 'cal__heat cal__heat--light'
    return ''
  }

  return (
    <div className="cal">
      <div className="cal__weekdays">
        {WEEKDAYS.map((day) => (
          <div className="cal__weekday" key={day}>
            {day}
          </div>
        ))}
      </div>

      <div className="cal__grid cx-scroll">
        {days.map(({ date, iso, outside }) => {
          const dayEvents = eventsByDate.get(iso) ?? []
          const heat = heatByDate.get(iso) ?? 0
          const visible = dayEvents.slice(0, 3)

          return (
            <div
              key={iso}
              data-date={iso}
              className={[
                'cal__day',
                outside ? 'cal__day--outside' : '',
                iso === today ? 'cal__day--today' : '',
                overDate === iso ? 'cal__day--over' : ''
              ]
                .filter(Boolean)
                .join(' ')}
            >
              <div className="cal__daynum">
                {date.getDate()}
                <button
                  type="button"
                  className="cal__addbtn"
                  title={`Add an assignment on ${formatDate(iso)}`}
                  onClick={() => onAdd(iso)}
                >
                  <Icon name="plus" size={11} strokeWidth={2.2} />
                </button>
              </div>

              <div className="cal__events">
                {visible.map((event) => (
                  <div
                    key={event.id}
                    className={`cal__event${dragging?.id === event.id ? ' cal__event--dragging' : ''}`}
                    style={{
                      ['--evt' as string]: hexToRgbTriplet(event.color ?? '#3b82f6')
                    }}
                    title={event.title}
                    onPointerDown={(e) => startDrag(event, e)}
                    onDoubleClick={() => onOpen(event)}
                  >
                    <span className="cal__event__dot" />
                    <span style={{ overflow: 'hidden', textOverflow: 'ellipsis' }}>
                      {event.title}
                    </span>
                  </div>
                ))}
                {dayEvents.length > visible.length && (
                  <div className="cal__more">+{dayEvents.length - visible.length} more</div>
                )}
              </div>

              {heat > 0 && (
                <div
                  className={heatClass(heat)}
                  title={`About ${heat} essays due within a few days of here`}
                />
              )}
            </div>
          )
        })}
      </div>

      {ghost && dragging && (
        <div className="cal__ghost" style={{ left: ghost.x, top: ghost.y }}>
          <Icon name="calendar" size={12} /> {dragging.title}
        </div>
      )}
    </div>
  )
}

// ---------------------------------------------------------------------------
// Year overview
// ---------------------------------------------------------------------------

function YearGrid({
  year,
  eventsByDate,
  onPickMonth
}: {
  year: number
  eventsByDate: Map<string, CalendarEvent[]>
  onPickMonth: (month: number) => void
}): JSX.Element {
  const today = todayIso()

  return (
    <div className="cal__year cx-scroll cx-stagger">
      {MONTHS.map((name, monthIndex) => {
        const first = new Date(year, monthIndex, 1)
        const start = new Date(first)
        start.setDate(first.getDate() - first.getDay())
        const cells = Array.from({ length: 42 }, (_, index) => {
          const date = new Date(start)
          date.setDate(start.getDate() + index)
          return { date, iso: toIsoDate(date), outside: date.getMonth() !== monthIndex }
        })

        const monthCount = cells.reduce(
          (sum, cell) => sum + (cell.outside ? 0 : (eventsByDate.get(cell.iso)?.length ?? 0)),
          0
        )

        return (
          <div className="cal__month" key={name} style={{ ['--i' as string]: monthIndex }}>
            <div className="cal__month__title" onClick={() => onPickMonth(monthIndex)}>
              {name}
              {monthCount > 0 && (
                <span className="faint small" style={{ marginLeft: 6, fontWeight: 400 }}>
                  {monthCount}
                </span>
              )}
            </div>
            <div className="cal__mini">
              {WEEKDAYS.map((day) => (
                <div
                  key={day}
                  className="cal__mini__cell"
                  style={{ fontSize: 8, cursor: 'default', color: 'var(--text-disabled)' }}
                >
                  {day[0]}
                </div>
              ))}
              {cells.map(({ date, iso, outside }) => {
                const count = eventsByDate.get(iso)?.length ?? 0
                const colors = (eventsByDate.get(iso) ?? []).map((e) => e.color ?? '#3b82f6')
                return (
                  <div
                    key={iso}
                    className={[
                      'cal__mini__cell',
                      count > 0 && !outside ? 'cal__mini__cell--has' : '',
                      iso === today ? 'cal__mini__cell--today' : ''
                    ]
                      .filter(Boolean)
                      .join(' ')}
                    style={{
                      opacity: outside ? 0.25 : 1,
                      background:
                        count > 0 && !outside
                          ? `linear-gradient(140deg, ${colors[0]}44, ${colors[0]}22)`
                          : undefined
                    }}
                    title={count > 0 ? `${count} due ${formatDate(iso)}` : formatDate(iso)}
                    onClick={() => onPickMonth(monthIndex)}
                  >
                    {date.getDate()}
                  </div>
                )
              })}
            </div>
          </div>
        )
      })}
    </div>
  )
}

// ---------------------------------------------------------------------------
// Syllabus import
// ---------------------------------------------------------------------------

function SyllabusImport({ onClose }: { onClose: () => void }): JSX.Element {
  const toast = useToast()
  const { data: classes } = useQuery(() => api.classes.list(), [], ['classes'])
  const { data: rubrics } = useQuery(() => api.rubrics.list(), [], ['rubrics'])

  const [classId, setClassId] = useState<number | null>(null)
  const [rubricId, setRubricId] = useState<number | null>(null)
  const [yearStart, setYearStart] = useState(`${new Date().getFullYear()}-08-15`)
  const [text, setText] = useState('')
  const [items, setItems] = useState<ParsedSyllabusItem[] | null>(null)
  const [parsing, setParsing] = useState(false)
  const [committing, setCommitting] = useState(false)

  useEffect(() => {
    if (classId == null && classes?.length) setClassId(classes[0].id)
  }, [classes, classId])

  const parse = async (): Promise<void> => {
    if (!classId) return
    setParsing(true)
    try {
      const parsed = await api.calendar.parseSyllabus({ classId, text, schoolYearStart: yearStart })
      if (parsed.length === 0) {
        toast.warning('Nothing found', 'Charlie could not spot any graded writing assignments.')
      }
      setItems(parsed)
    } catch (error) {
      toast.error('Could not read the syllabus', error instanceof Error ? error.message : String(error))
    } finally {
      setParsing(false)
    }
  }

  const commit = async (): Promise<void> => {
    if (!classId || !items) return
    setCommitting(true)
    try {
      const created = await api.calendar.commitSyllabus(classId, items, rubricId)
      toast.success(`Added ${created.length} assignments to the calendar`)
      onClose()
    } catch (error) {
      toast.error('Could not create', error instanceof Error ? error.message : String(error))
    } finally {
      setCommitting(false)
    }
  }

  return (
    <Modal
      open
      onClose={onClose}
      size="xl"
      title="Import a syllabus"
      description="Paste your course outline. Charlie pulls out the graded writing assignments and their dates — you review everything before anything is created."
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          {items ? (
            <>
              <Button icon="chevronLeft" onClick={() => setItems(null)}>
                Back
              </Button>
              <Button
                variant="primary"
                icon="calendar"
                busy={committing}
                disabled={items.length === 0}
                onClick={() => void commit()}
              >
                Add {items.length} to calendar
              </Button>
            </>
          ) : (
            <Button
              variant="primary"
              icon="sparkles"
              busy={parsing}
              disabled={text.trim().length < 40 || !classId}
              onClick={() => void parse()}
            >
              Read it
            </Button>
          )}
        </>
      }
    >
      {items ? (
        <div className="cx-col" style={{ gap: 'var(--space-3)' }}>
          <Field label="Attach this rubric to every assignment" hint="You can change it per assignment later.">
            <Select
              value={rubricId == null ? '' : String(rubricId)}
              onChange={(e) => setRubricId(e.target.value ? Number(e.target.value) : null)}
            >
              <option value="">No rubric</option>
              {(rubrics ?? []).map((r) => (
                <option key={r.id} value={r.id}>
                  {r.name} ({r.subject})
                </option>
              ))}
            </Select>
          </Field>

          <table className="cx-table">
            <thead>
              <tr>
                <th>Assignment</th>
                <th style={{ width: 150 }}>Due</th>
                <th style={{ width: 90 }}>Confidence</th>
                <th style={{ width: 40 }} />
              </tr>
            </thead>
            <tbody>
              {items.map((item, index) => (
                <tr key={index}>
                  <td>
                    <Input
                      small
                      value={item.title}
                      onChange={(e) =>
                        setItems(
                          items.map((it, i) => (i === index ? { ...it, title: e.target.value } : it))
                        )
                      }
                    />
                  </td>
                  <td>
                    <Input
                      small
                      type="date"
                      value={item.dueDate ?? ''}
                      onChange={(e) =>
                        setItems(
                          items.map((it, i) =>
                            i === index ? { ...it, dueDate: e.target.value || null } : it
                          )
                        )
                      }
                    />
                  </td>
                  <td>
                    <Badge
                      tone={item.confidence > 0.75 ? 'success' : item.confidence > 0.5 ? 'warning' : 'danger'}
                    >
                      {Math.round(item.confidence * 100)}%
                    </Badge>
                  </td>
                  <td>
                    <IconButton
                      icon="trash"
                      label="Drop this item"
                      danger
                      onClick={() => setItems(items.filter((_, i) => i !== index))}
                    />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>

          {items.length === 0 && (
            <EmptyState icon="calendar" title="Nothing to add" message="Go back and try a different paste." />
          )}
        </div>
      ) : (
        <div className="cx-col" style={{ gap: 'var(--space-4)' }}>
          <div className="cx-row" style={{ alignItems: 'flex-start', gap: 'var(--space-3)' }}>
            <Field label="Class" className="cx-spacer">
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
            <Field
              label="School year starts"
              className="cx-spacer"
              hint="Anchors dates written without a year."
            >
              <Input type="date" value={yearStart} onChange={(e) => setYearStart(e.target.value)} />
            </Field>
          </div>

          <Field label="Syllabus text" aside={`${text.split(/\s+/).filter(Boolean).length} words`}>
            <Textarea
              value={text}
              rows={16}
              autoFocus
              onChange={(e) => setText(e.target.value)}
              placeholder={
                'Paste your course outline here. Anything works:\n\nWeek 3 — Sept 14: Essay 1, Scarcity and opportunity cost (750 words)\nWeek 6 — Oct 5: Data response, unemployment figures\n…'
              }
              style={{ fontSize: 'var(--text-xs)' }}
            />
          </Field>

          <div className="cx-row small faint">
            <Icon name="info" size={13} />
            Charlie tries a plain text pass first and only calls the AI if that isn&apos;t enough, so
            most syllabi cost nothing to import.
          </div>
        </div>
      )}
    </Modal>
  )
}

/** Re-exported so the dashboard can show the same relative wording. */
export { relativeDays }
