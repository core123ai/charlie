import { useCallback, useEffect, useMemo, useState } from 'react'
import { Button, Icon, IconButton, Tooltip, useToast, type IconName } from './design-system'
import { api, formatUsd, useQuery } from './lib/api'
import { DashboardScreen } from './screens/Dashboard'
import { RubricsScreen } from './screens/Rubrics'
import { AssignmentsScreen } from './screens/Assignments'
import { GradingScreen } from './screens/Grading'
import { BinderScreen } from './screens/Binder'
import { AnalyticsScreen } from './screens/Analytics'
import { CalendarScreen } from './screens/Calendar'
import { PromptsScreen } from './screens/Prompts'
import { SettingsScreen } from './screens/Settings'
import { ClassesScreen } from './screens/Classes'

export type Route =
  | 'dashboard'
  | 'classes'
  | 'rubrics'
  | 'assignments'
  | 'grading'
  | 'binder'
  | 'analytics'
  | 'calendar'
  | 'prompts'
  | 'settings'

export interface NavTarget {
  route: Route
  /** Screens read this to open straight to a record (e.g. from the calendar). */
  params?: Record<string, number | string>
}

interface NavItem {
  route: Route
  label: string
  icon: IconName
}

const NAV_GROUPS: { label: string; items: NavItem[] }[] = [
  {
    label: 'Teach',
    items: [
      { route: 'dashboard', label: 'Dashboard', icon: 'dashboard' },
      { route: 'calendar', label: 'Calendar', icon: 'calendar' },
      { route: 'assignments', label: 'Assignments', icon: 'fileText' }
    ]
  },
  {
    label: 'Grade',
    items: [
      { route: 'grading', label: 'Grading', icon: 'sparkles' },
      { route: 'rubrics', label: 'Rubrics', icon: 'listChecks' },
      { route: 'prompts', label: 'Prompt library', icon: 'wand' }
    ]
  },
  {
    label: 'Review',
    items: [
      { route: 'binder', label: 'Binder', icon: 'binder' },
      { route: 'analytics', label: 'Analytics', icon: 'analytics' },
      { route: 'classes', label: 'Classes & roster', icon: 'users' }
    ]
  }
]

const TITLES: Record<Route, { heading: string; sub: string }> = {
  dashboard: { heading: 'Dashboard', sub: 'Every class at a glance' },
  classes: { heading: 'Classes & roster', sub: 'Sections, students, and per-class tone' },
  rubrics: { heading: 'Rubrics', sub: 'Weighted criteria, versioned so old grades never shift' },
  assignments: { heading: 'Assignments', sub: 'Prompts, uploads, and submission tracking' },
  grading: { heading: 'Grading', sub: 'Calibrate, grade, review, finalize' },
  binder: { heading: 'Binder', sub: 'Every essay you have ever graded' },
  analytics: { heading: 'Analytics', sub: 'Where the class is losing points' },
  calendar: { heading: 'Calendar', sub: 'The year laid out, drag to reschedule' },
  prompts: { heading: 'Prompt library', sub: 'Reusable assignment packages' },
  settings: { heading: 'Settings', sub: 'API key, model, tone, and export formats' }
}

type Theme = 'marble' | 'obsidian'

export function App(): JSX.Element {
  const [target, setTarget] = useState<NavTarget>({ route: 'dashboard' })
  const [collapsed, setCollapsed] = useState(false)
  const [theme, setTheme] = useState<Theme>(
    () => (localStorage.getItem('charlie.theme') as Theme) ?? 'marble'
  )

  useEffect(() => {
    document.documentElement.dataset.theme = theme
    localStorage.setItem('charlie.theme', theme)
  }, [theme])

  const navigate = useCallback((next: NavTarget) => setTarget(next), [])

  // Pending-grading count drives the badge on the Grading nav item.
  const { data: progress } = useQuery(
    () => api.classes.progress(),
    [],
    ['essays', 'grades', 'assignments', 'classes']
  )
  const pending = useMemo(
    () => (progress ?? []).reduce((sum, p) => sum + p.pendingGrading, 0),
    [progress]
  )

  const { data: costs } = useQuery(() => api.analytics.costs(), [], ['costs'])

  const title = TITLES[target.route]

  return (
    <div className="app">
      <div className="cx-backdrop" />

      <nav className={`nav${collapsed ? ' nav--collapsed' : ''}`}>
        <div className="nav__brand">
          <div className="nav__mark">C</div>
          <div className="nav__wordmark">
            <div className="nav__name">Charlie</div>
            <div className="nav__tagline">Essay grading, assisted</div>
          </div>
        </div>

        {NAV_GROUPS.map((group) => (
          <div className="nav__group" key={group.label}>
            <div className="nav__group-label">{group.label}</div>
            {group.items.map((item) => (
              <button
                key={item.route}
                type="button"
                className={`nav__item${target.route === item.route ? ' nav__item--active' : ''}`}
                onClick={() => navigate({ route: item.route })}
                title={collapsed ? item.label : undefined}
              >
                <span className="nav__icon">
                  <Icon name={item.icon} size={17} />
                </span>
                <span className="nav__label">{item.label}</span>
                {item.route === 'grading' && pending > 0 && (
                  <span className="nav__count">{pending}</span>
                )}
              </button>
            ))}
          </div>
        ))}

        <div className="nav__footer">
          <Tooltip
            content={
              costs
                ? `${formatUsd(costs.totalUsd)} spent on your OpenAI key so far`
                : 'API spend so far'
            }
          >
            <div className="nav__cost">
              <Icon name="dollar" size={13} />
              <span>{costs ? formatUsd(costs.totalUsd) : '—'}</span>
            </div>
          </Tooltip>

          <button
            type="button"
            className={`nav__item${target.route === 'settings' ? ' nav__item--active' : ''}`}
            onClick={() => navigate({ route: 'settings' })}
            title={collapsed ? 'Settings' : undefined}
          >
            <span className="nav__icon">
              <Icon name="settings" size={17} />
            </span>
            <span className="nav__label">Settings</span>
          </button>
        </div>
      </nav>

      <main className="main">
        <header className="topbar">
          <IconButton
            icon={collapsed ? 'chevronRight' : 'chevronLeft'}
            label={collapsed ? 'Expand sidebar' : 'Collapse sidebar'}
            onClick={() => setCollapsed((c) => !c)}
          />
          <div className="topbar__title">
            <div className="topbar__heading">{title.heading}</div>
            <div className="topbar__sub">{title.sub}</div>
          </div>
          <div className="topbar__actions">
            <UpdatePill />
            <IconButton
              icon={theme === 'marble' ? 'moon' : 'sun'}
              label={theme === 'marble' ? 'Switch to dark' : 'Switch to light'}
              onClick={() => setTheme((t) => (t === 'marble' ? 'obsidian' : 'marble'))}
            />
          </div>
        </header>

        <Screen target={target} navigate={navigate} />
      </main>
    </div>
  )
}

/**
 * The only place an update ever interrupts anything: a quiet pill that appears
 * once a new version has finished downloading. Nothing is installed until it
 * is clicked. While a download is in progress it stays hidden — a teacher does
 * not need a progress bar for something she did not ask for.
 */
function UpdatePill(): JSX.Element | null {
  const toast = useToast()
  const { data: update } = useQuery(() => api.updates.status(), [], ['update'])
  const [installing, setInstalling] = useState(false)

  if (!update || update.state !== 'ready') return null

  const install = async (): Promise<void> => {
    setInstalling(true)
    const ok = await api.updates.install()
    if (!ok) {
      setInstalling(false)
      toast.error('Could not restart', 'Close and reopen Charlie to finish updating.')
    }
  }

  return (
    <Tooltip content={`Charlie ${update.availableVersion} has been downloaded and is ready to install`}>
      <Button
        variant="primary"
        size="sm"
        icon="refresh"
        busy={installing}
        onClick={() => void install()}
      >
        Update to {update.availableVersion}
      </Button>
    </Tooltip>
  )
}

export interface ScreenProps {
  target: NavTarget
  navigate: (target: NavTarget) => void
}

function Screen({ target, navigate }: ScreenProps): JSX.Element {
  // Keying on the route remounts screens on navigation, which keeps their
  // entrance animations crisp and avoids stale local state leaking across.
  const key = target.route

  switch (target.route) {
    case 'dashboard':
      return <DashboardScreen key={key} navigate={navigate} />
    case 'classes':
      return <ClassesScreen key={key} target={target} navigate={navigate} />
    case 'rubrics':
      return <RubricsScreen key={key} target={target} navigate={navigate} />
    case 'assignments':
      return <AssignmentsScreen key={key} target={target} navigate={navigate} />
    case 'grading':
      return <GradingScreen key={key} target={target} navigate={navigate} />
    case 'binder':
      return <BinderScreen key={key} target={target} navigate={navigate} />
    case 'analytics':
      return <AnalyticsScreen key={key} target={target} navigate={navigate} />
    case 'calendar':
      return <CalendarScreen key={key} navigate={navigate} />
    case 'prompts':
      return <PromptsScreen key={key} navigate={navigate} />
    case 'settings':
      return <SettingsScreen key={key} />
  }
}
