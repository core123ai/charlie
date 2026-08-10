import { useMemo } from 'react'
import {
  Badge,
  Button,
  Card,
  EmptyState,
  Icon,
  Panel,
  Progress,
  ProgressRing,
  SectionLabel,
  Tooltip
} from '../design-system'
import { api, formatDate, formatPercent, formatUsd, relativeDays, useQuery } from '../lib/api'
import type { NavTarget } from '../App'

export function DashboardScreen({ navigate }: { navigate: (target: NavTarget) => void }): JSX.Element {
  const { data: progress } = useQuery(
    () => api.classes.progress(),
    [],
    ['classes', 'assignments', 'essays', 'grades']
  )
  const { data: reminders } = useQuery(
    () => api.calendar.reminders(),
    [],
    ['assignments', 'essays', 'grades']
  )
  const { data: assignments } = useQuery(
    () => api.assignments.list(),
    [],
    ['assignments', 'essays', 'grades']
  )
  const { data: costs } = useQuery(() => api.analytics.costs(), [], ['costs'])
  const { data: settings } = useQuery(() => api.settings.get(), [], ['settings'])

  const totals = useMemo(() => {
    const list = progress ?? []
    const received = list.reduce((sum, p) => sum + p.essaysReceived, 0)
    const graded = list.reduce((sum, p) => sum + p.essaysGraded, 0)
    const finalized = list.reduce((sum, p) => sum + p.essaysFinalized, 0)
    const pending = list.reduce((sum, p) => sum + p.pendingGrading, 0)
    const withAverage = list.filter((p) => p.averagePercent != null)
    return {
      received,
      graded,
      finalized,
      pending,
      classes: list.length,
      average:
        withAverage.length > 0
          ? withAverage.reduce((sum, p) => sum + (p.averagePercent ?? 0), 0) / withAverage.length
          : null
    }
  }, [progress])

  /** Work due in the next fortnight, so the teacher can see the pile coming. */
  const upcoming = useMemo(() => {
    const today = new Date().toISOString().slice(0, 10)
    const horizon = new Date()
    horizon.setDate(horizon.getDate() + 14)
    const limit = horizon.toISOString().slice(0, 10)

    return (assignments ?? [])
      .filter((a) => a.dueDate && a.dueDate >= today && a.dueDate <= limit)
      .sort((a, b) => (a.dueDate ?? '').localeCompare(b.dueDate ?? ''))
      .slice(0, 6)
  }, [assignments])

  const { data: rubrics } = useQuery(() => api.rubrics.list(), [], ['rubrics'])

  const setup = {
    // Setup is complete once the *active* provider has a key — a key saved
    // for some other provider doesn't let grading run.
    hasKey: Boolean(settings && settings.keys[settings.provider]),
    hasClass: totals.classes > 0,
    hasRubric: (rubrics?.length ?? 0) > 0
  }
  const needsSetup = !setup.hasKey || !setup.hasClass || !setup.hasRubric

  return (
    <div className="content cx-scroll">
      <div className="screen">
        {needsSetup && <SetupCard navigate={navigate} {...setup} />}

        {/* Headline numbers */}
        <div className="grid-stats cx-stagger">
          <SummaryTile
            index={0}
            icon="upload"
            label="Essays collected"
            value={String(totals.received)}
          />
          <SummaryTile
            index={1}
            icon="sparkles"
            label="Awaiting your review"
            value={String(totals.pending)}
            tone={totals.pending > 0 ? 'accent' : undefined}
            onClick={totals.pending > 0 ? () => navigate({ route: 'grading' }) : undefined}
          />
          <SummaryTile
            index={2}
            icon="checkCircle"
            label="Finalized"
            value={String(totals.finalized)}
          />
          <SummaryTile
            index={3}
            icon="analytics"
            label="Average across classes"
            value={formatPercent(totals.average)}
          />
          <SummaryTile
            index={4}
            icon="dollar"
            label="API spend"
            value={costs ? formatUsd(costs.totalUsd) : '—'}
            onClick={() => navigate({ route: 'analytics' })}
          />
        </div>

        {/* Needs attention */}
        {(reminders?.length ?? 0) > 0 && (
          <Panel
            title="Needs your attention"
            subtitle="Past due with essays still unfinalized"
            icon="clock"
          >
            <div className="cx-col" style={{ gap: 'var(--space-2)' }}>
              {reminders!.slice(0, 5).map((reminder) => (
                <div
                  key={reminder.assignment.id}
                  className="list__row"
                  onClick={() =>
                    navigate({ route: 'grading', params: { assignmentId: reminder.assignment.id } })
                  }
                >
                  <span
                    className="dot"
                    style={{
                      background: reminder.assignment.classColor,
                      color: reminder.assignment.classColor
                    }}
                  />
                  <div style={{ minWidth: 0, flex: 1 }}>
                    <div className="cx-truncate" style={{ fontWeight: 500 }}>
                      {reminder.assignment.title}
                    </div>
                    <div className="small faint">
                      {reminder.assignment.className} · due {formatDate(reminder.assignment.dueDate)}
                    </div>
                  </div>
                  <Badge tone={reminder.daysOverdue > 7 ? 'danger' : 'warning'}>
                    {reminder.pending} to finish
                  </Badge>
                  <Icon name="chevronRight" size={15} />
                </div>
              ))}
            </div>
          </Panel>
        )}

        {/* Classes */}
        {(progress?.length ?? 0) > 0 ? (
          <div>
            <SectionLabel>Your classes</SectionLabel>
            <div className="grid-cards cx-stagger" style={{ marginTop: 'var(--space-3)' }}>
              {progress!.map((entry, index) => {
                const share =
                  entry.essaysReceived > 0 ? entry.essaysFinalized / entry.essaysReceived : 0
                return (
                  <Card
                    key={entry.classRecord.id}
                    interactive
                    accentColor={entry.classRecord.color}
                    style={{ ['--i' as string]: index }}
                    onClick={() =>
                      navigate({ route: 'assignments', params: { classId: entry.classRecord.id } })
                    }
                  >
                    <div className="cx-row" style={{ alignItems: 'flex-start' }}>
                      <div style={{ minWidth: 0, flex: 1 }}>
                        <div className="cx-card__title cx-truncate">{entry.classRecord.name}</div>
                        <div className="cx-card__meta">
                          {entry.classRecord.subject}
                          {entry.classRecord.period ? ` · Period ${entry.classRecord.period}` : ''}
                        </div>
                      </div>
                      <ProgressRing
                        value={share}
                        size={52}
                        thickness={5}
                        color={entry.classRecord.color}
                      >
                        <span style={{ fontSize: 'var(--text-2xs)' }}>
                          {Math.round(share * 100)}%
                        </span>
                      </ProgressRing>
                    </div>

                    <div>
                      <div className="cx-row small" style={{ marginBottom: 4 }}>
                        <span className="faint">
                          {entry.essaysGraded} of {entry.essaysReceived} graded
                        </span>
                        <div className="cx-spacer" />
                        <span className="faint">{formatPercent(entry.averagePercent)}</span>
                      </div>
                      <Progress
                        value={
                          entry.essaysReceived > 0 ? entry.essaysGraded / entry.essaysReceived : 0
                        }
                      />
                    </div>

                    <div className="cx-row" style={{ flexWrap: 'wrap', gap: 'var(--space-2)' }}>
                      {entry.pendingGrading > 0 && (
                        <Badge tone="accent">{entry.pendingGrading} to grade</Badge>
                      )}
                      {entry.missingCount > 0 && (
                        <Badge tone="danger">{entry.missingCount} missing</Badge>
                      )}
                      {entry.lateCount > 0 && <Badge tone="warning">{entry.lateCount} late</Badge>}
                      {entry.pendingGrading === 0 &&
                        entry.missingCount === 0 &&
                        entry.essaysReceived > 0 && <Badge tone="success">All caught up</Badge>}
                    </div>
                  </Card>
                )
              })}
            </div>
          </div>
        ) : (
          !needsSetup && (
            <Panel>
              <EmptyState
                icon="users"
                title="No classes yet"
                message="Add your first class to start building rosters and assignments."
                action={
                  <Button variant="primary" icon="plus" onClick={() => navigate({ route: 'classes' })}>
                    Add a class
                  </Button>
                }
              />
            </Panel>
          )
        )}

        {/* Upcoming */}
        {upcoming.length > 0 && (
          <Panel
            title="Coming up"
            subtitle="Due in the next two weeks"
            icon="calendar"
            actions={
              <Button size="sm" variant="ghost" trailingIcon="chevronRight" onClick={() => navigate({ route: 'calendar' })}>
                Calendar
              </Button>
            }
          >
            <div className="cx-col" style={{ gap: 'var(--space-2)' }}>
              {upcoming.map((assignment) => (
                <div
                  key={assignment.id}
                  className="list__row"
                  onClick={() =>
                    navigate({ route: 'assignments', params: { assignmentId: assignment.id } })
                  }
                >
                  <span
                    className="dot"
                    style={{ background: assignment.classColor, color: assignment.classColor }}
                  />
                  <div style={{ minWidth: 0, flex: 1 }}>
                    <div className="cx-truncate" style={{ fontWeight: 500 }}>
                      {assignment.title}
                    </div>
                    <div className="small faint">{assignment.className}</div>
                  </div>
                  <Tooltip content={formatDate(assignment.dueDate)}>
                    <span className="small faint nowrap">{relativeDays(assignment.dueDate)}</span>
                  </Tooltip>
                  <Badge>{assignment.rosterCount} students</Badge>
                </div>
              ))}
            </div>
          </Panel>
        )}
      </div>
    </div>
  )
}

function SummaryTile({
  index,
  icon,
  label,
  value,
  tone,
  onClick
}: {
  index: number
  icon: Parameters<typeof Icon>[0]['name']
  label: string
  value: string
  tone?: 'accent'
  onClick?: () => void
}): JSX.Element {
  return (
    <div
      className={`cx-surface cx-surface--2 cx-gloss${onClick ? ' cx-sheen' : ''}`}
      style={{
        padding: 'var(--space-4)',
        borderRadius: 'var(--radius-lg)',
        cursor: onClick ? 'pointer' : undefined,
        ['--i' as string]: index,
        transition: 'transform var(--dur-base) var(--ease-glass), box-shadow var(--dur-base) var(--ease-glass)'
      }}
      onClick={onClick}
      onMouseEnter={(e) => {
        if (!onClick) return
        e.currentTarget.style.transform = 'translateY(-3px)'
        e.currentTarget.style.boxShadow = 'var(--shadow-lg), var(--inset-gloss-strong)'
      }}
      onMouseLeave={(e) => {
        if (!onClick) return
        e.currentTarget.style.transform = ''
        e.currentTarget.style.boxShadow = ''
      }}
    >
      <div
        className="cx-row"
        style={{
          marginBottom: 'var(--space-2)',
          color: tone === 'accent' ? 'var(--accent)' : 'var(--text-tertiary)'
        }}
      >
        <Icon name={icon} size={15} />
        <span className="cx-stat__label">{label}</span>
      </div>
      <div className="cx-stat__value">{value}</div>
    </div>
  )
}

function SetupCard({
  navigate,
  hasKey,
  hasClass,
  hasRubric
}: {
  navigate: (target: NavTarget) => void
  hasKey: boolean
  hasClass: boolean
  hasRubric: boolean
}): JSX.Element {
  const steps = [
    {
      done: hasKey,
      title: 'Add your OpenAI API key',
      body: 'Charlie grades with your own key. It is encrypted and never leaves this machine.',
      action: 'Open settings',
      go: () => navigate({ route: 'settings' })
    },
    {
      done: hasClass,
      title: 'Add a class and paste your roster',
      body: 'Rosters let Charlie match uploaded essays to real students automatically.',
      action: 'Add a class',
      go: () => navigate({ route: 'classes' })
    },
    {
      done: hasRubric,
      title: 'Build a rubric',
      body: 'Start from a template. The descriptors you write are exactly what the AI cites in its feedback.',
      action: 'Open rubrics',
      go: () => navigate({ route: 'rubrics' })
    }
  ]

  return (
    <Panel title="Get set up" subtitle="Three things and you're grading" icon="sparkles">
      <div className="cx-col" style={{ gap: 'var(--space-3)' }}>
        {steps.map((step, index) => (
          <div
            key={step.title}
            className="cx-row"
            style={{ alignItems: 'flex-start', gap: 'var(--space-3)' }}
          >
            <div
              style={{
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                width: 26,
                height: 26,
                flex: 'none',
                borderRadius: '50%',
                background: step.done ? 'var(--success-soft)' : 'var(--glass-sunken)',
                color: step.done ? 'var(--success)' : 'var(--text-tertiary)',
                border: '1px solid var(--edge-hairline)',
                fontSize: 'var(--text-xs)',
                fontWeight: 600
              }}
            >
              {step.done ? <Icon name="check" size={13} strokeWidth={2.4} /> : index + 1}
            </div>
            <div style={{ minWidth: 0, flex: 1 }}>
              <div style={{ fontWeight: 500 }}>{step.title}</div>
              <div className="small faint">{step.body}</div>
            </div>
            {!step.done && (
              <Button size="sm" trailingIcon="chevronRight" onClick={step.go}>
                {step.action}
              </Button>
            )}
          </div>
        ))}
      </div>
    </Panel>
  )
}
