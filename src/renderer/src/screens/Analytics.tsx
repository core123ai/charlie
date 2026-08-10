import { useEffect, useMemo, useState } from 'react'
import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  Line,
  LineChart,
  ResponsiveContainer,
  Tooltip as ReTooltip,
  XAxis,
  YAxis
} from 'recharts'
import type { AssignmentAnalytics } from '@shared/types'
import { providerInfo } from '@shared/llm'
import {
  Badge,
  Button,
  EmptyState,
  Icon,
  Panel,
  Progress,
  ProgressRing,
  SectionLabel,
  Segmented,
  Select,
  Tooltip,
  useToast
} from '../design-system'
import { api, formatPercent, formatTokens, formatUsd, useQuery } from '../lib/api'
import type { ScreenProps } from '../App'
import { ExportGradesModal } from './ExportGrades'

type Tab = 'assignment' | 'classes' | 'cost'

const AXIS = { fontSize: 10, fill: 'var(--text-tertiary)' }
const TOOLTIP_STYLE = {
  background: 'var(--bg-base)',
  border: '1px solid var(--edge-strong)',
  borderRadius: 'var(--radius-md)',
  fontSize: 12
}

export function AnalyticsScreen({ target, navigate }: ScreenProps): JSX.Element {
  const [tab, setTab] = useState<Tab>('assignment')

  return (
    <div className="content cx-scroll">
      <div className="screen">
        <div className="cx-row" style={{ flex: 'none' }}>
          <Segmented
            options={[
              { value: 'assignment', label: 'Per assignment', icon: 'fileText' },
              { value: 'classes', label: 'All classes', icon: 'dashboard' },
              { value: 'cost', label: 'API cost', icon: 'dollar' }
            ]}
            value={tab}
            onChange={setTab}
          />
        </div>

        {tab === 'assignment' && (
          <AssignmentAnalyticsPane
            initialId={
              typeof target.params?.assignmentId === 'number' ? target.params.assignmentId : null
            }
          />
        )}
        {tab === 'classes' && <ClassDashboard navigate={navigate} />}
        {tab === 'cost' && <CostPane />}
      </div>
    </div>
  )
}

// ---------------------------------------------------------------------------
// Per-assignment weak-spot detection
// ---------------------------------------------------------------------------

function AssignmentAnalyticsPane({ initialId }: { initialId: number | null }): JSX.Element {
  const { data: assignments } = useQuery(() => api.assignments.list(), [], ['assignments', 'grades'])
  const [assignmentId, setAssignmentId] = useState<number | null>(initialId)

  useEffect(() => {
    if (assignmentId != null || !assignments?.length) return
    const graded = assignments.find((a) => a.gradedCount > 0)
    setAssignmentId((graded ?? assignments[0]).id)
  }, [assignments, assignmentId])

  const { data: analytics } = useQuery(
    () => (assignmentId ? api.assignments.analytics(assignmentId) : Promise.resolve(null)),
    [assignmentId],
    ['grades']
  )

  return (
    <>
      <Select
        value={assignmentId == null ? '' : String(assignmentId)}
        onChange={(e) => setAssignmentId(e.target.value ? Number(e.target.value) : null)}
        style={{ maxWidth: 460 }}
      >
        <option value="">Choose an assignment…</option>
        {(assignments ?? []).map((a) => (
          <option key={a.id} value={a.id}>
            {a.className} — {a.title} ({a.gradedCount} graded)
          </option>
        ))}
      </Select>

      {analytics ? <AnalyticsBody analytics={analytics} /> : <Panel><EmptyState icon="analytics" title="Pick an assignment" /></Panel>}
    </>
  )
}

function AnalyticsBody({ analytics }: { analytics: AssignmentAnalytics }): JSX.Element {
  if (analytics.gradedCount === 0) {
    return (
      <Panel>
        <EmptyState
          icon="analytics"
          title="Nothing graded yet"
          message="Grade a few essays and the weak-spot analysis appears here."
        />
      </Panel>
    )
  }

  const criterionChart = analytics.criterionStats.map((stat) => ({
    name: stat.criterionName.length > 14 ? `${stat.criterionName.slice(0, 13)}…` : stat.criterionName,
    fullName: stat.criterionName,
    // Normalized so criteria on different scales are comparable.
    average: Number(((stat.average / stat.maxScore) * 100).toFixed(1)),
    weak: Number((stat.weakShare * 100).toFixed(0))
  }))

  return (
    <>
      <div className="grid-stats">
        <StatTile
          label="Class average"
          value={formatPercent(analytics.averagePercent)}
          icon="analytics"
        />
        <StatTile label="Median" value={formatPercent(analytics.medianPercent)} icon="scale" />
        <StatTile
          label="Graded"
          value={`${analytics.gradedCount} / ${analytics.assignment.rosterCount}`}
          icon="checkCircle"
        />
        <StatTile
          label="Finalized"
          value={`${analytics.assignment.finalizedCount}`}
          icon="check"
        />
      </div>

      {/* Weak spots — the headline insight */}
      {analytics.weakSpots.length > 0 && (
        <Panel title="Where the class is losing points" icon="alert">
          <div className="cx-col" style={{ gap: 'var(--space-3)' }}>
            {analytics.weakSpots.map((spot) => (
              <div
                key={spot.criterionName}
                className="cx-surface cx-surface--2"
                style={{ padding: 'var(--space-4)', borderRadius: 'var(--radius-lg)' }}
              >
                <div className="cx-row">
                  <ProgressRing
                    value={spot.share}
                    size={54}
                    thickness={5}
                    color={spot.share > 0.5 ? 'var(--danger)' : 'var(--warning)'}
                  >
                    <span style={{ fontSize: 'var(--text-xs)' }}>{Math.round(spot.share * 100)}%</span>
                  </ProgressRing>
                  <div style={{ minWidth: 0 }}>
                    <div style={{ fontWeight: 600 }}>{spot.criterionName}</div>
                    <div className="small muted">{spot.message}</div>
                  </div>
                </div>
              </div>
            ))}
          </div>
        </Panel>
      )}

      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(380px, 1fr))', gap: 'var(--space-4)' }}>
        <Panel title="Average by criterion" subtitle="Normalized to a percentage of each criterion's max">
          <div style={{ height: 260 }}>
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={criterionChart} margin={{ top: 8, right: 8, bottom: 8, left: -18 }}>
                <CartesianGrid stroke="var(--edge-hairline)" vertical={false} />
                <XAxis dataKey="name" tick={AXIS} stroke="var(--edge-hairline)" />
                <YAxis domain={[0, 100]} tick={AXIS} stroke="var(--edge-hairline)" />
                <ReTooltip
                  contentStyle={TOOLTIP_STYLE}
                  formatter={(value: number) => [`${value}%`, 'Class average']}
                  labelFormatter={(_label, payload) => payload?.[0]?.payload?.fullName ?? ''}
                />
                <Bar dataKey="average" radius={[6, 6, 0, 0]}>
                  {criterionChart.map((entry) => (
                    <Cell
                      key={entry.fullName}
                      fill={
                        entry.average < 60
                          ? 'var(--danger)'
                          : entry.average < 75
                            ? 'var(--warning)'
                            : 'var(--accent)'
                      }
                    />
                  ))}
                </Bar>
              </BarChart>
            </ResponsiveContainer>
          </div>
        </Panel>

        <Panel title="Grade distribution">
          <div style={{ height: 260 }}>
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={analytics.scoreHistogram} margin={{ top: 8, right: 8, bottom: 8, left: -18 }}>
                <CartesianGrid stroke="var(--edge-hairline)" vertical={false} />
                <XAxis dataKey="bucket" tick={AXIS} stroke="var(--edge-hairline)" />
                <YAxis allowDecimals={false} tick={AXIS} stroke="var(--edge-hairline)" />
                <ReTooltip contentStyle={TOOLTIP_STYLE} formatter={(v: number) => [v, 'Students']} />
                <Bar dataKey="count" fill="var(--violet)" radius={[6, 6, 0, 0]} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </Panel>
      </div>

      <Panel title="Criterion detail" flush>
        <table className="cx-table">
          <thead>
            <tr>
              <th>Criterion</th>
              <th className="cx-table__num">Average</th>
              <th className="cx-table__num">Out of</th>
              <th className="cx-table__num">Struggling</th>
              <th style={{ width: 160 }}>Spread</th>
            </tr>
          </thead>
          <tbody>
            {analytics.criterionStats.map((stat) => (
              <tr key={stat.criterionId}>
                <td style={{ fontWeight: 500 }}>{stat.criterionName}</td>
                <td className="cx-table__num">{stat.average.toFixed(2)}</td>
                <td className="cx-table__num faint">{stat.maxScore}</td>
                <td className="cx-table__num">
                  <Badge
                    tone={stat.weakShare > 0.5 ? 'danger' : stat.weakShare > 0.25 ? 'warning' : 'success'}
                  >
                    {Math.round(stat.weakShare * 100)}%
                  </Badge>
                </td>
                <td>
                  <Tooltip
                    content={stat.distribution
                      .map((d) => `${d.score}: ${d.count} student${d.count === 1 ? '' : 's'}`)
                      .join(' · ')}
                  >
                    <div className="cx-row" style={{ gap: 2, width: '100%' }}>
                      {stat.distribution.map((d) => (
                        <div
                          key={d.score}
                          style={{
                            flex: d.count,
                            height: 8,
                            borderRadius: 'var(--radius-pill)',
                            background:
                              d.score / stat.maxScore < 0.6
                                ? 'var(--danger)'
                                : d.score / stat.maxScore < 0.8
                                  ? 'var(--warning)'
                                  : 'var(--success)',
                            opacity: 0.7
                          }}
                        />
                      ))}
                    </div>
                  </Tooltip>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </Panel>
    </>
  )
}

function StatTile({
  label,
  value,
  icon
}: {
  label: string
  value: string
  icon: Parameters<typeof Icon>[0]['name']
}): JSX.Element {
  return (
    <div
      className="cx-surface cx-surface--2 cx-gloss"
      style={{ padding: 'var(--space-4)', borderRadius: 'var(--radius-lg)' }}
    >
      <div className="cx-row" style={{ marginBottom: 'var(--space-2)', color: 'var(--accent)' }}>
        <Icon name={icon} size={15} />
        <span className="cx-stat__label">{label}</span>
      </div>
      <div className="cx-stat__value">{value}</div>
    </div>
  )
}

// ---------------------------------------------------------------------------
// Multi-class dashboard
// ---------------------------------------------------------------------------

function ClassDashboard({ navigate }: { navigate: ScreenProps['navigate'] }): JSX.Element {
  const toast = useToast()
  const [exportingClassId, setExportingClassId] = useState<number | null>(null)
  const { data: progress } = useQuery(
    () => api.classes.progress(),
    [],
    ['classes', 'assignments', 'essays', 'grades']
  )

  if (!progress?.length) {
    return (
      <Panel>
        <EmptyState icon="dashboard" title="No classes yet" message="Add a class to see it here." />
      </Panel>
    )
  }

  return (
    <div className="grid-cards grid-cards--wide cx-stagger">
      {progress.map((entry, index) => {
        const gradedShare =
          entry.essaysReceived > 0 ? entry.essaysGraded / entry.essaysReceived : 0
        const finalShare =
          entry.essaysReceived > 0 ? entry.essaysFinalized / entry.essaysReceived : 0
        const collectedShare =
          entry.essaysExpected > 0 ? entry.essaysReceived / entry.essaysExpected : 0

        return (
          <Panel
            key={entry.classRecord.id}
            style={{ ['--i' as string]: index }}
            title={entry.classRecord.name}
            subtitle={`${entry.classRecord.subject}${
              entry.classRecord.period ? ` · Period ${entry.classRecord.period}` : ''
            }`}
            actions={
              <>
                <Tooltip content="Export this class's grades as a gradebook CSV">
                  <Button
                    size="sm"
                    icon="download"
                    disabled={entry.essaysGraded === 0}
                    onClick={() => setExportingClassId(entry.classRecord.id)}
                  >
                    Grades
                  </Button>
                </Tooltip>
                <Tooltip content="Printable end-of-year summary">
                  <Button
                    size="sm"
                    icon="printer"
                    onClick={async () => {
                      try {
                        const { path } = await api.exports.yearSummaryPdf(entry.classRecord.id)
                        toast.push({
                          title: 'Summary saved',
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
                  >
                    Summary
                  </Button>
                </Tooltip>
              </>
            }
          >
            <div className="cx-row" style={{ gap: 'var(--space-5)', alignItems: 'flex-start' }}>
              <ProgressRing
                value={finalShare}
                size={78}
                color={entry.classRecord.color}
              >
                <span style={{ fontSize: 'var(--text-sm)' }}>{Math.round(finalShare * 100)}%</span>
              </ProgressRing>

              <div className="cx-col cx-spacer" style={{ gap: 'var(--space-3)' }}>
                <ProgressRow
                  label="Collected"
                  detail={`${entry.essaysReceived} of ${entry.essaysExpected || '—'}`}
                  value={collectedShare}
                />
                <ProgressRow
                  label="Graded"
                  detail={`${entry.essaysGraded} of ${entry.essaysReceived}`}
                  value={gradedShare}
                />
                <ProgressRow
                  label="Finalized"
                  detail={`${entry.essaysFinalized} of ${entry.essaysReceived}`}
                  value={finalShare}
                  tone="success"
                />
              </div>
            </div>

            <div
              className="cx-row"
              style={{ marginTop: 'var(--space-4)', gap: 'var(--space-4)', flexWrap: 'wrap' }}
            >
              <span className="small faint">
                {entry.assignmentCount} assignment{entry.assignmentCount === 1 ? '' : 's'}
              </span>
              <span className="small faint">avg {formatPercent(entry.averagePercent)}</span>
              {entry.pendingGrading > 0 && (
                <Badge tone="accent">{entry.pendingGrading} awaiting grading</Badge>
              )}
              {entry.lateCount > 0 && <Badge tone="warning">{entry.lateCount} late</Badge>}
              {entry.missingCount > 0 && <Badge tone="danger">{entry.missingCount} missing</Badge>}
              <div className="cx-spacer" />
              <Button
                size="sm"
                variant="ghost"
                trailingIcon="chevronRight"
                onClick={() =>
                  navigate({ route: 'assignments', params: { classId: entry.classRecord.id } })
                }
              >
                Open
              </Button>
            </div>
          </Panel>
        )
      })}

      {exportingClassId != null && (
        <ExportGradesModal classId={exportingClassId} onClose={() => setExportingClassId(null)} />
      )}
    </div>
  )
}

function ProgressRow({
  label,
  detail,
  value,
  tone
}: {
  label: string
  detail: string
  value: number
  tone?: 'success'
}): JSX.Element {
  return (
    <div>
      <div className="cx-row small" style={{ marginBottom: 4 }}>
        <span>{label}</span>
        <div className="cx-spacer" />
        <span className="faint">{detail}</span>
      </div>
      <Progress value={value} tone={tone} />
    </div>
  )
}

// ---------------------------------------------------------------------------
// API cost tracker
// ---------------------------------------------------------------------------

function CostPane(): JSX.Element {
  const { data: costs } = useQuery(() => api.analytics.costs(), [], ['costs'])

  const dayChart = useMemo(
    () =>
      (costs?.byDay ?? []).map((entry) => ({
        date: entry.date.slice(5),
        cost: Number(entry.costUsd.toFixed(4))
      })),
    [costs]
  )

  if (!costs || costs.totalUsd === 0) {
    return (
      <Panel>
        <EmptyState
          icon="dollar"
          title="Nothing spent yet"
          message="Charlie records the exact token count and cost of every call made on your own API key."
        />
      </Panel>
    )
  }

  return (
    <>
      <div className="grid-stats">
        <StatTile label="Total spend" value={formatUsd(costs.totalUsd)} icon="dollar" />
        <StatTile label="Input tokens" value={formatTokens(costs.totalPromptTokens)} icon="arrowUp" />
        <StatTile
          label="Output tokens"
          value={formatTokens(costs.totalCompletionTokens)}
          icon="arrowDown"
        />
        <StatTile label="Calls" value={String(costs.recent.length >= 50 ? '50+' : costs.recent.length)} icon="sparkles" />
      </div>

      {costs.byProvider.length > 1 && (
        <Panel
          title="Spend by provider"
          subtitle="Shown once you have graded on more than one provider"
        >
          <div className="cx-col" style={{ gap: 'var(--space-3)' }}>
            {costs.byProvider.map((row) => (
              <div className="cx-row" key={row.provider} style={{ alignItems: 'center' }}>
                <div style={{ minWidth: 150 }}>{providerInfo(row.provider).label}</div>
                <div className="cx-spacer">
                  <Progress value={(row.costUsd / costs.totalUsd) * 100} />
                </div>
                <div className="mono" style={{ minWidth: 90, textAlign: 'right' }}>
                  {formatUsd(row.costUsd)}
                </div>
                <div className="small faint" style={{ minWidth: 70, textAlign: 'right' }}>
                  {row.calls} {row.calls === 1 ? 'call' : 'calls'}
                </div>
              </div>
            ))}
          </div>
        </Panel>
      )}

      <Panel title="Spend over time">
        <div style={{ height: 220 }}>
          <ResponsiveContainer width="100%" height="100%">
            <LineChart data={dayChart} margin={{ top: 8, right: 8, bottom: 8, left: -10 }}>
              <CartesianGrid stroke="var(--edge-hairline)" vertical={false} />
              <XAxis dataKey="date" tick={AXIS} stroke="var(--edge-hairline)" />
              <YAxis tick={AXIS} stroke="var(--edge-hairline)" />
              <ReTooltip
                contentStyle={TOOLTIP_STYLE}
                formatter={(value: number) => [formatUsd(value), 'Spend']}
              />
              <Line
                type="monotone"
                dataKey="cost"
                stroke="var(--accent)"
                strokeWidth={2.5}
                dot={{ r: 3, fill: 'var(--accent)' }}
              />
            </LineChart>
          </ResponsiveContainer>
        </div>
      </Panel>

      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(340px, 1fr))', gap: 'var(--space-4)' }}>
        <Panel title="By model" flush>
          <table className="cx-table">
            <thead>
              <tr>
                <th>Model</th>
                <th className="cx-table__num">Calls</th>
                <th className="cx-table__num">Spend</th>
              </tr>
            </thead>
            <tbody>
              {costs.byModel.map((entry) => (
                <tr key={entry.model}>
                  <td className="mono small">{entry.model}</td>
                  <td className="cx-table__num">{entry.calls}</td>
                  <td className="cx-table__num">{formatUsd(entry.costUsd)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </Panel>

        <Panel title="Recent calls" flush>
          <div className="cx-scroll" style={{ maxHeight: 320, overflow: 'auto' }}>
            <table className="cx-table">
              <thead>
                <tr>
                  <th>When</th>
                  <th>Scope</th>
                  <th className="cx-table__num">Tokens</th>
                  <th className="cx-table__num">Cost</th>
                </tr>
              </thead>
              <tbody>
                {costs.recent.map((entry) => (
                  <tr key={entry.id}>
                    <td className="small faint">
                      {new Date(entry.createdAt).toLocaleString(undefined, {
                        month: 'short',
                        day: 'numeric',
                        hour: 'numeric',
                        minute: '2-digit'
                      })}
                    </td>
                    <td>
                      <Badge tone={entry.scope === 'calibration' ? 'violet' : 'neutral'}>
                        {entry.scope}
                      </Badge>
                    </td>
                    <td className="cx-table__num small">
                      {formatTokens(entry.promptTokens + entry.completionTokens)}
                    </td>
                    <td className="cx-table__num small">{formatUsd(entry.costUsd)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Panel>
      </div>
    </>
  )
}
