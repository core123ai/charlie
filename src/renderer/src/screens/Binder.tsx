import { useEffect, useMemo, useState } from 'react'
import {
  Area,
  AreaChart,
  CartesianGrid,
  Line,
  ResponsiveContainer,
  Tooltip as ReTooltip,
  XAxis,
  YAxis
} from 'recharts'
import type { GradeWithContext, StudentGrowth } from '@shared/types'
import type { BinderQuery } from '@shared/ipc'
import {
  Badge,
  Button,
  Chip,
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
  Segmented,
  Select,
  Tooltip,
  useToast
} from '../design-system'
import { api, formatDate, formatPercent, letterGrade, useQuery } from '../lib/api'
import type { ScreenProps } from '../App'

type View = 'essays' | 'students'

export function BinderScreen({ target, navigate }: ScreenProps): JSX.Element {
  const [view, setView] = useState<View>(
    typeof target.params?.studentId === 'number' ? 'students' : 'essays'
  )

  return (
    <div className="content content--fixed">
      <div className="screen screen--fill">
        <div className="cx-row" style={{ flex: 'none' }}>
          <Segmented
            options={[
              { value: 'essays', label: 'All essays', icon: 'binder' },
              { value: 'students', label: 'By student', icon: 'user' }
            ]}
            value={view}
            onChange={setView}
          />
        </div>

        {view === 'essays' ? (
          <EssayBinder navigate={navigate} />
        ) : (
          <StudentBinder
            initialStudentId={
              typeof target.params?.studentId === 'number' ? target.params.studentId : null
            }
          />
        )}
      </div>
    </div>
  )
}

// ---------------------------------------------------------------------------
// Essay binder — the searchable archive
// ---------------------------------------------------------------------------

function EssayBinder({ navigate }: { navigate: ScreenProps['navigate'] }): JSX.Element {
  const { data: classes } = useQuery(() => api.classes.list(true), [], ['classes'])
  const { data: criterionNames } = useQuery(() => api.binder.criterionNames(), [], ['rubrics'])

  const [search, setSearch] = useState('')
  const [classId, setClassId] = useState<number | null>(null)
  const [stage, setStage] = useState<'' | 'draft' | 'final'>('')
  const [percentMin, setPercentMin] = useState('')
  const [percentMax, setPercentMax] = useState('')
  const [criterionName, setCriterionName] = useState('')
  const [criterionOp, setCriterionOp] = useState<'lte' | 'gte' | 'eq'>('lte')
  const [criterionValue, setCriterionValue] = useState('3')
  const [selected, setSelected] = useState<GradeWithContext | null>(null)
  const [page, setPage] = useState(0)

  const PAGE_SIZE = 60

  const query = useMemo<BinderQuery>(
    () => ({
      search: search.trim() || undefined,
      classIds: classId ? [classId] : undefined,
      stage: stage || undefined,
      percentMin: percentMin ? Number(percentMin) : undefined,
      percentMax: percentMax ? Number(percentMax) : undefined,
      criterionFilter: criterionName
        ? { criterionName, op: criterionOp, value: Number(criterionValue) }
        : undefined,
      limit: PAGE_SIZE,
      offset: page * PAGE_SIZE
    }),
    [search, classId, stage, percentMin, percentMax, criterionName, criterionOp, criterionValue, page]
  )

  const { data: result, loading } = useQuery(
    () => api.binder.search(query),
    [JSON.stringify(query)],
    ['grades', 'essays']
  )

  // Any filter change starts over at the first page.
  useEffect(() => {
    setPage(0)
  }, [search, classId, stage, percentMin, percentMax, criterionName, criterionOp, criterionValue])

  const activeFilters = [
    classId && {
      label: classes?.find((c) => c.id === classId)?.name ?? 'Class',
      clear: () => setClassId(null)
    },
    stage && { label: stage === 'draft' ? 'Drafts' : 'Finals', clear: () => setStage('') },
    percentMin && { label: `≥ ${percentMin}%`, clear: () => setPercentMin('') },
    percentMax && { label: `≤ ${percentMax}%`, clear: () => setPercentMax('') },
    criterionName && {
      label: `${criterionName} ${criterionOp === 'lte' ? '≤' : criterionOp === 'gte' ? '≥' : '='} ${criterionValue}`,
      clear: () => setCriterionName('')
    }
  ].filter(Boolean) as { label: string; clear: () => void }[]

  return (
    <Panel
      flush
      title="Binder"
      subtitle={
        result
          ? `${result.total} graded essay${result.total === 1 ? '' : 's'}`
          : 'Every essay you have ever graded'
      }
    >
      {/* Filter bar */}
      <div
        style={{
          padding: 'var(--space-4) var(--space-5)',
          borderBottom: '1px solid var(--edge-hairline)',
          display: 'flex',
          flexDirection: 'column',
          gap: 'var(--space-3)'
        }}
      >
        <div className="cx-row" style={{ flexWrap: 'wrap' }}>
          <div style={{ flex: 1, minWidth: 240 }}>
            <SearchInput
              placeholder="Search essay text, student, assignment, or feedback…"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              onClear={() => setSearch('')}
            />
          </div>

          <Select
            value={classId == null ? '' : String(classId)}
            onChange={(e) => setClassId(e.target.value ? Number(e.target.value) : null)}
            style={{ width: 180 }}
          >
            <option value="">All classes</option>
            {(classes ?? []).map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </Select>

          <Select
            value={stage}
            onChange={(e) => setStage(e.target.value as typeof stage)}
            style={{ width: 130 }}
          >
            <option value="">Any stage</option>
            <option value="final">Finals</option>
            <option value="draft">Drafts</option>
          </Select>
        </div>

        {/* The signature query: "below 3 on Argumentation" */}
        <div className="cx-row" style={{ flexWrap: 'wrap', gap: 'var(--space-2)' }}>
          <span className="small faint nowrap">Score filter</span>
          <Select
            value={criterionName}
            onChange={(e) => setCriterionName(e.target.value)}
            style={{ width: 180 }}
          >
            <option value="">Any criterion</option>
            {(criterionNames ?? []).map((name) => (
              <option key={name} value={name}>
                {name}
              </option>
            ))}
          </Select>
          <Select
            value={criterionOp}
            onChange={(e) => setCriterionOp(e.target.value as typeof criterionOp)}
            style={{ width: 120 }}
            disabled={!criterionName}
          >
            <option value="lte">at or below</option>
            <option value="eq">exactly</option>
            <option value="gte">at or above</option>
          </Select>
          <Input
            small
            type="number"
            step={0.5}
            value={criterionValue}
            onChange={(e) => setCriterionValue(e.target.value)}
            style={{ width: 72 }}
            disabled={!criterionName}
          />

          <div className="cx-divider cx-divider--vertical" />

          <span className="small faint nowrap">Overall</span>
          <Input
            small
            type="number"
            placeholder="min %"
            value={percentMin}
            onChange={(e) => setPercentMin(e.target.value)}
            style={{ width: 84 }}
          />
          <Input
            small
            type="number"
            placeholder="max %"
            value={percentMax}
            onChange={(e) => setPercentMax(e.target.value)}
            style={{ width: 84 }}
          />
        </div>

        {activeFilters.length > 0 && (
          <div className="cx-row" style={{ flexWrap: 'wrap', gap: 'var(--space-2)' }}>
            {activeFilters.map((filter) => (
              <Chip key={filter.label} onRemove={filter.clear}>
                {filter.label}
              </Chip>
            ))}
          </div>
        )}
      </div>

      {/* Results */}
      <div className="cx-scroll" style={{ overflow: 'auto', minHeight: 0, flex: 1 }}>
        {result?.rows.length ? (
          <table className="cx-table">
            <thead>
              <tr>
                <th>Student</th>
                <th>Assignment</th>
                <th>Class</th>
                <th className="cx-table__num">Score</th>
                <th>Graded</th>
                <th style={{ width: 70 }} />
              </tr>
            </thead>
            <tbody>
              {result.rows.map((row) => (
                <tr key={row.id} data-clickable="true" onClick={() => setSelected(row)}>
                  <td>
                    <div style={{ fontWeight: 500 }}>
                      {row.essay.studentName ?? row.essay.detectedName ?? 'Unmatched'}
                    </div>
                    {row.essay.stage === 'draft' && <Badge tone="violet">Draft</Badge>}
                  </td>
                  <td className="cx-truncate" style={{ maxWidth: 240 }}>
                    {row.essay.assignmentTitle}
                  </td>
                  <td>
                    <span className="cx-row" style={{ gap: 'var(--space-2)' }}>
                      <span
                        className="dot"
                        style={{ background: row.essay.classColor, color: row.essay.classColor }}
                      />
                      <span className="small">{row.essay.className}</span>
                    </span>
                  </td>
                  <td className="cx-table__num">
                    <strong>{row.percent.toFixed(1)}%</strong>{' '}
                    <span className="faint small">{letterGrade(row.percent)}</span>
                  </td>
                  <td className="small faint">{formatDate(row.createdAt.slice(0, 10))}</td>
                  <td>
                    <div className="cx-row" style={{ justifyContent: 'flex-end', gap: 2 }}>
                      {row.finalizedAt ? (
                        <Tooltip content="Finalized">
                          <span style={{ color: 'var(--success)', display: 'flex' }}>
                            <Icon name="checkCircle" size={15} />
                          </span>
                        </Tooltip>
                      ) : (
                        <Tooltip content="Not finalized">
                          <span style={{ color: 'var(--text-tertiary)', display: 'flex' }}>
                            <Icon name="clock" size={15} />
                          </span>
                        </Tooltip>
                      )}
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        ) : (
          <EmptyState
            icon="binder"
            title={loading ? 'Searching…' : 'Nothing matches'}
            message={
              loading
                ? undefined
                : 'Adjust the filters, or grade some essays and they will land here automatically.'
            }
          />
        )}
      </div>

      {/* Paging */}
      {result && result.total > PAGE_SIZE && (
        <div
          className="cx-row"
          style={{ padding: 'var(--space-3) var(--space-5)', borderTop: '1px solid var(--edge-hairline)' }}
        >
          <span className="small faint">
            {page * PAGE_SIZE + 1}–{Math.min((page + 1) * PAGE_SIZE, result.total)} of {result.total}
          </span>
          <div className="cx-spacer" />
          <Button size="sm" icon="chevronLeft" disabled={page === 0} onClick={() => setPage((p) => p - 1)}>
            Previous
          </Button>
          <Button
            size="sm"
            trailingIcon="chevronRight"
            disabled={(page + 1) * PAGE_SIZE >= result.total}
            onClick={() => setPage((p) => p + 1)}
          >
            Next
          </Button>
        </div>
      )}

      {selected && (
        <EssayDetailModal
          row={selected}
          onClose={() => setSelected(null)}
          navigate={navigate}
        />
      )}
    </Panel>
  )
}

// ---------------------------------------------------------------------------
// Essay detail, including draft vs final comparison
// ---------------------------------------------------------------------------

function EssayDetailModal({
  row,
  onClose,
  navigate
}: {
  row: GradeWithContext
  onClose: () => void
  navigate: ScreenProps['navigate']
}): JSX.Element {
  const toast = useToast()
  const { data: comparison } = useQuery(() => api.essays.comparison(row.essayId), [row.essayId])
  const [tab, setTab] = useState<'feedback' | 'essay' | 'compare'>('feedback')

  const hasBoth = Boolean(comparison?.draft && comparison?.final)

  return (
    <Modal
      open
      onClose={onClose}
      size="xl"
      title={row.essay.studentName ?? 'Unmatched essay'}
      description={`${row.essay.assignmentTitle} · ${row.essay.className} · ${row.percent.toFixed(1)}% (${letterGrade(row.percent)})`}
      footer={
        <>
          <Button
            icon="download"
            onClick={async () => {
              try {
                const { path } = await api.exports.annotatedPdf(row.essayId)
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
          >
            Annotated PDF
          </Button>
          <Button
            variant="primary"
            icon="edit"
            onClick={() => {
              navigate({
                route: 'grading',
                params: { assignmentId: row.essay.assignmentId, essayId: row.essayId }
              })
              onClose()
            }}
          >
            Open in grading
          </Button>
        </>
      }
    >
      <div className="cx-tabs" style={{ marginBottom: 'var(--space-4)' }}>
        <button
          type="button"
          className={`cx-tab${tab === 'feedback' ? ' cx-tab--active' : ''}`}
          onClick={() => setTab('feedback')}
        >
          Feedback
        </button>
        <button
          type="button"
          className={`cx-tab${tab === 'essay' ? ' cx-tab--active' : ''}`}
          onClick={() => setTab('essay')}
        >
          Essay
        </button>
        {hasBoth && (
          <button
            type="button"
            className={`cx-tab${tab === 'compare' ? ' cx-tab--active' : ''}`}
            onClick={() => setTab('compare')}
          >
            Draft vs final
          </button>
        )}
      </div>

      {tab === 'feedback' && (
        <div className="cx-col" style={{ gap: 'var(--space-3)' }}>
          {row.criterionScores.map((cs) => {
            const score = cs.editedScore ?? cs.score
            return (
              <div
                key={cs.criterionId}
                className="cx-surface cx-surface--3"
                style={{ padding: 'var(--space-3)', borderRadius: 'var(--radius-md)' }}
              >
                <div className="cx-row">
                  <strong>{cs.criterionName}</strong>
                  <div className="cx-spacer" />
                  <span className="mono">
                    {score} / {cs.maxScore}
                  </span>
                </div>
                {cs.citedLevel && (
                  <div className="small faint" style={{ marginTop: 4, fontStyle: 'italic' }}>
                    {cs.citedLevel}
                  </div>
                )}
                <div className="small" style={{ marginTop: 'var(--space-2)' }}>
                  {cs.editedFeedback ?? cs.feedback}
                </div>
              </div>
            )
          })}
          <Divider />
          <SectionLabel>Overall</SectionLabel>
          <div className="small">{row.editedOverallFeedback ?? row.overallFeedback}</div>
        </div>
      )}

      {tab === 'essay' && (
        <div
          data-selectable
          style={{
            whiteSpace: 'pre-wrap',
            fontSize: 'var(--text-sm)',
            lineHeight: 'var(--leading-relaxed)',
            fontFamily: 'Georgia, serif'
          }}
        >
          {row.essay.text}
        </div>
      )}

      {tab === 'compare' && comparison?.draft && comparison.final && (
        <DraftFinalCompare draftId={comparison.draft.id} finalId={comparison.final.id} />
      )}
    </Modal>
  )
}

function DraftFinalCompare({ draftId, finalId }: { draftId: number; finalId: number }): JSX.Element {
  const { data: draft } = useQuery(() => api.essays.get(draftId), [draftId])
  const { data: final } = useQuery(() => api.essays.get(finalId), [finalId])
  const { data: draftGrade } = useQuery(() => api.grading.getGrade(draftId), [draftId])
  const { data: finalGrade } = useQuery(() => api.grading.getGrade(finalId), [finalId])

  const delta =
    draftGrade && finalGrade ? finalGrade.percent - draftGrade.percent : null

  return (
    <div className="cx-col" style={{ gap: 'var(--space-4)' }}>
      {delta != null && (
        <div
          className="cx-surface cx-surface--2"
          style={{ padding: 'var(--space-4)', borderRadius: 'var(--radius-lg)' }}
        >
          <div className="cx-row" style={{ gap: 'var(--space-6)' }}>
            <div className="cx-stat">
              <div className="cx-stat__value">{draftGrade!.percent.toFixed(1)}%</div>
              <div className="cx-stat__label">Draft</div>
            </div>
            <div style={{ display: 'flex', alignItems: 'center', color: 'var(--text-tertiary)' }}>
              <Icon name="arrowRight" size={18} />
            </div>
            <div className="cx-stat">
              <div className="cx-stat__value">{finalGrade!.percent.toFixed(1)}%</div>
              <div className="cx-stat__label">Final</div>
            </div>
            <div className="cx-stat">
              <div
                className="cx-stat__value"
                style={{ color: delta >= 0 ? 'var(--success)' : 'var(--danger)' }}
              >
                {delta >= 0 ? '+' : ''}
                {delta.toFixed(1)}
              </div>
              <div className="cx-stat__label">Change</div>
            </div>
          </div>

          {draftGrade && finalGrade && (
            <div style={{ marginTop: 'var(--space-4)' }}>
              <SectionLabel>Per criterion</SectionLabel>
              <table className="cx-table" style={{ marginTop: 'var(--space-2)' }}>
                <thead>
                  <tr>
                    <th>Criterion</th>
                    <th className="cx-table__num">Draft</th>
                    <th className="cx-table__num">Final</th>
                    <th className="cx-table__num">Change</th>
                  </tr>
                </thead>
                <tbody>
                  {finalGrade.criterionScores.map((cs) => {
                    const before = draftGrade.criterionScores.find(
                      (d) => d.criterionName === cs.criterionName
                    )
                    const beforeScore = before ? (before.editedScore ?? before.score) : null
                    const afterScore = cs.editedScore ?? cs.score
                    const change = beforeScore == null ? null : afterScore - beforeScore
                    return (
                      <tr key={cs.criterionId}>
                        <td>{cs.criterionName}</td>
                        <td className="cx-table__num">{beforeScore ?? '—'}</td>
                        <td className="cx-table__num">{afterScore}</td>
                        <td
                          className="cx-table__num"
                          style={{
                            color:
                              change == null
                                ? undefined
                                : change > 0
                                  ? 'var(--success)'
                                  : change < 0
                                    ? 'var(--danger)'
                                    : 'var(--text-tertiary)'
                          }}
                        >
                          {change == null ? '—' : change > 0 ? `+${change}` : change}
                        </td>
                      </tr>
                    )
                  })}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 'var(--space-4)' }}>
        <div>
          <SectionLabel>Draft ({draft?.wordCount ?? 0} words)</SectionLabel>
          <div
            data-selectable
            className="cx-scroll"
            style={{
              marginTop: 'var(--space-2)',
              maxHeight: 320,
              overflow: 'auto',
              whiteSpace: 'pre-wrap',
              fontSize: 'var(--text-xs)',
              lineHeight: 'var(--leading-normal)'
            }}
          >
            {draft?.text}
          </div>
        </div>
        <div>
          <SectionLabel>Final ({final?.wordCount ?? 0} words)</SectionLabel>
          <div
            data-selectable
            className="cx-scroll"
            style={{
              marginTop: 'var(--space-2)',
              maxHeight: 320,
              overflow: 'auto',
              whiteSpace: 'pre-wrap',
              fontSize: 'var(--text-xs)',
              lineHeight: 'var(--leading-normal)'
            }}
          >
            {final?.text}
          </div>
        </div>
      </div>
    </div>
  )
}

// ---------------------------------------------------------------------------
// Per-student growth
// ---------------------------------------------------------------------------

function StudentBinder({ initialStudentId }: { initialStudentId: number | null }): JSX.Element {
  const { data: classes } = useQuery(() => api.classes.list(), [], ['classes'])
  const [classId, setClassId] = useState<number | null>(null)
  const [studentId, setStudentId] = useState<number | null>(initialStudentId)
  const [search, setSearch] = useState('')

  const { data: students } = useQuery(
    () => (classId ? api.students.listByClass(classId) : Promise.resolve([])),
    [classId],
    ['students']
  )

  useEffect(() => {
    if (classId == null && classes?.length) setClassId(classes[0].id)
  }, [classes, classId])

  useEffect(() => {
    if (studentId == null && students?.length) setStudentId(students[0].id)
  }, [students, studentId])

  const filtered = useMemo(() => {
    const needle = search.trim().toLowerCase()
    if (!needle) return students ?? []
    return (students ?? []).filter((s) =>
      `${s.firstName} ${s.lastName}`.toLowerCase().includes(needle)
    )
  }, [students, search])

  return (
    <div className="split split--narrow" style={{ flex: 1, minHeight: 0 }}>
      <Panel title="Students" flush>
        <div
          style={{
            padding: 'var(--space-3)',
            borderBottom: '1px solid var(--edge-hairline)',
            display: 'flex',
            flexDirection: 'column',
            gap: 'var(--space-2)'
          }}
        >
          <Select
            value={classId == null ? '' : String(classId)}
            onChange={(e) => {
              setClassId(e.target.value ? Number(e.target.value) : null)
              setStudentId(null)
            }}
          >
            {(classes ?? []).map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </Select>
          <SearchInput
            placeholder="Find a student…"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            onClear={() => setSearch('')}
          />
        </div>

        <div className="list cx-scroll">
          {filtered.map((student) => (
            <div
              key={student.id}
              className={`list__row${student.id === studentId ? ' list__row--active' : ''}`}
              onClick={() => setStudentId(student.id)}
            >
              <div className="cx-truncate">
                {student.lastName}, {student.firstName}
              </div>
            </div>
          ))}
        </div>
      </Panel>

      {studentId ? (
        <StudentGrowthPane key={studentId} studentId={studentId} />
      ) : (
        <Panel>
          <EmptyState icon="user" title="Pick a student" message="Select one on the left." />
        </Panel>
      )}
    </div>
  )
}

function StudentGrowthPane({ studentId }: { studentId: number }): JSX.Element {
  const { data: growth } = useQuery(
    () => api.students.growth(studentId),
    [studentId],
    ['grades', 'essays']
  )

  if (!growth) return <Panel />

  return <GrowthContent growth={growth} />
}

function GrowthContent({ growth }: { growth: StudentGrowth }): JSX.Element {
  const chartData = growth.points.map((point) => ({
    name: point.assignmentTitle.length > 18
      ? `${point.assignmentTitle.slice(0, 17)}…`
      : point.assignmentTitle,
    score: Number(point.percent.toFixed(1)),
    classAverage: point.classAverage != null ? Number(point.classAverage.toFixed(1)) : null
  }))

  const trend = growth.trendSlope

  return (
    <Panel
      title={`${growth.student.firstName} ${growth.student.lastName}`}
      subtitle={`${growth.points.length} graded essays · average ${formatPercent(growth.averagePercent)}`}
      scrollBody
    >
      {growth.points.length === 0 ? (
        <EmptyState
          icon="analytics"
          title="No graded work yet"
          message="Once you finalize an essay for this student it will show up here."
        />
      ) : (
        <div className="cx-col" style={{ gap: 'var(--space-5)' }}>
          <div className="grid-stats">
            <div className="cx-stat">
              <div className="cx-stat__value">{formatPercent(growth.averagePercent)}</div>
              <div className="cx-stat__label">Average</div>
            </div>
            <div className="cx-stat">
              <div
                className="cx-stat__value"
                style={{
                  color:
                    trend == null
                      ? undefined
                      : trend > 0.8
                        ? 'var(--success)'
                        : trend < -0.8
                          ? 'var(--danger)'
                          : undefined
                }}
              >
                {trend == null ? '—' : `${trend > 0 ? '+' : ''}${trend.toFixed(1)}`}
              </div>
              <div className="cx-stat__label">Points per essay</div>
            </div>
            <div className="cx-stat">
              <div className="cx-stat__value" style={{ fontSize: 'var(--text-md)' }}>
                {growth.strongest?.criterionName ?? '—'}
              </div>
              <div className="cx-stat__label">Strongest</div>
            </div>
            <div className="cx-stat">
              <div className="cx-stat__value" style={{ fontSize: 'var(--text-md)' }}>
                {growth.weakest?.criterionName ?? '—'}
              </div>
              <div className="cx-stat__label">Focus area</div>
            </div>
          </div>

          <div
            className="cx-surface cx-surface--2 cx-gloss"
            style={{ padding: 'var(--space-4)', borderRadius: 'var(--radius-lg)' }}
          >
            <SectionLabel>Score over time</SectionLabel>
            <div style={{ height: 240, marginTop: 'var(--space-3)' }}>
              <ResponsiveContainer width="100%" height="100%">
                <AreaChart data={chartData} margin={{ top: 8, right: 8, bottom: 8, left: -18 }}>
                  <defs>
                    <linearGradient id="growthFill" x1="0" y1="0" x2="0" y2="1">
                      <stop offset="0%" stopColor="var(--accent)" stopOpacity={0.34} />
                      <stop offset="100%" stopColor="var(--accent)" stopOpacity={0.02} />
                    </linearGradient>
                  </defs>
                  <CartesianGrid stroke="var(--edge-hairline)" vertical={false} />
                  <XAxis
                    dataKey="name"
                    tick={{ fontSize: 10, fill: 'var(--text-tertiary)' }}
                    stroke="var(--edge-hairline)"
                  />
                  <YAxis
                    domain={[0, 100]}
                    tick={{ fontSize: 10, fill: 'var(--text-tertiary)' }}
                    stroke="var(--edge-hairline)"
                  />
                  <ReTooltip
                    contentStyle={{
                      background: 'var(--bg-base)',
                      border: '1px solid var(--edge-strong)',
                      borderRadius: 'var(--radius-md)',
                      fontSize: 12
                    }}
                  />
                  <Area
                    type="monotone"
                    dataKey="score"
                    stroke="var(--accent)"
                    strokeWidth={2.5}
                    fill="url(#growthFill)"
                    name="This student"
                  />
                  <Line
                    type="monotone"
                    dataKey="classAverage"
                    stroke="var(--text-tertiary)"
                    strokeDasharray="4 4"
                    strokeWidth={1.5}
                    dot={false}
                    name="Class average"
                  />
                </AreaChart>
              </ResponsiveContainer>
            </div>
          </div>

          <div>
            <SectionLabel>Assignment history</SectionLabel>
            <table className="cx-table" style={{ marginTop: 'var(--space-2)' }}>
              <thead>
                <tr>
                  <th>Assignment</th>
                  <th>Date</th>
                  <th className="cx-table__num">Score</th>
                  <th className="cx-table__num">Class avg</th>
                  <th className="cx-table__num">Vs class</th>
                </tr>
              </thead>
              <tbody>
                {growth.points.map((point) => {
                  const delta = point.classAverage == null ? null : point.percent - point.classAverage
                  return (
                    <tr key={point.assignmentId}>
                      <td className="cx-truncate" style={{ maxWidth: 260 }}>
                        {point.assignmentTitle}
                      </td>
                      <td className="small faint">{formatDate(point.date)}</td>
                      <td className="cx-table__num">
                        <strong>{point.percent.toFixed(1)}%</strong>
                      </td>
                      <td className="cx-table__num faint">{formatPercent(point.classAverage)}</td>
                      <td
                        className="cx-table__num"
                        style={{
                          color:
                            delta == null
                              ? undefined
                              : delta > 0
                                ? 'var(--success)'
                                : delta < 0
                                  ? 'var(--danger)'
                                  : undefined
                        }}
                      >
                        {delta == null ? '—' : `${delta > 0 ? '+' : ''}${delta.toFixed(1)}`}
                      </td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </Panel>
  )
}
