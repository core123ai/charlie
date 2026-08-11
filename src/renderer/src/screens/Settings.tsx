import { useEffect, useState } from 'react'
import type { AppSettings, Tone } from '@shared/types'
import {
  defaultModelFor,
  isSelectableModel,
  modelsFor,
  providerInfo,
  visibleProviders,
  type ProviderId
} from '@shared/llm'
import {
  Badge,
  Button,
  Field,
  Icon,
  Input,
  Panel,
  Segmented,
  Select,
  useToast
} from '../design-system'
import { api, formatUsd, useQuery } from '../lib/api'
import { CsvFormatsPanel } from './CsvFormats'

const TONES: { value: Tone; label: string; blurb: string }[] = [
  {
    value: 'encouraging',
    label: 'Encouraging',
    blurb: 'Warm and supportive. Names a strength first, then one concrete next step.'
  },
  {
    value: 'balanced',
    label: 'Balanced',
    blurb: 'Plain and professional. What worked, what did not, what to do next.'
  },
  {
    value: 'rigorous',
    label: 'Rigorous',
    blurb: 'AP-reader standards. Names weaknesses directly, never softens with faint praise.'
  }
]

export function SettingsScreen(): JSX.Element {
  const toast = useToast()
  const { data: settings, refresh } = useQuery(() => api.settings.get(), [], ['settings'])
  const { data: costs } = useQuery(() => api.analytics.costs(), [], ['costs'])

  const [draft, setDraft] = useState<AppSettings | null>(null)
  const [apiKeyInput, setApiKeyInput] = useState('')
  const [testing, setTesting] = useState(false)
  const [savingKey, setSavingKey] = useState(false)

  useEffect(() => {
    if (settings) setDraft(settings)
  }, [settings])

  if (!draft) return <div className="content" />

  /** Every field writes through immediately — there is no Save button. */
  const patch = async (changes: Partial<Omit<AppSettings, 'keys'>>): Promise<void> => {
    setDraft({ ...draft, ...changes })
    try {
      await api.settings.update(changes)
    } catch (error) {
      toast.error('Could not save', error instanceof Error ? error.message : String(error))
      refresh()
    }
  }

  const saveKey = async (): Promise<void> => {
    if (!apiKeyInput.trim()) return
    setSavingKey(true)
    try {
      await api.settings.setApiKey(draft.provider, apiKeyInput.trim())
      setApiKeyInput('')
      toast.success('API key saved', 'It is encrypted with your Windows credential store.')
    } catch (error) {
      toast.error('Could not save key', error instanceof Error ? error.message : String(error))
    } finally {
      setSavingKey(false)
    }
  }

  const testKey = async (): Promise<void> => {
    setTesting(true)
    const result = await api.settings.testApiKey()
    setTesting(false)
    if (result.ok) toast.success('Connection works', result.message)
    else toast.error('Connection failed', result.message)
  }

  const clearKey = async (): Promise<void> => {
    await api.settings.clearApiKey(draft.provider)
    toast.info(`${providerInfo(draft.provider).label} key removed`)
  }

  /**
   * Switching provider has to move the model with it — a model id is only
   * meaningful under one provider, so carrying `gpt-5.6-terra` over to
   * Anthropic would leave the dropdown pointing at a model that cannot run.
   */
  const switchProvider = async (provider: ProviderId): Promise<void> => {
    setApiKeyInput('')
    await patch({ provider, model: defaultModelFor(provider) })
  }

  const activeProvider = providerInfo(draft.provider)
  const hasActiveKey = draft.keys[draft.provider] === true
  /** Other providers that already have a key — the reason switching is cheap. */
  const savedElsewhere = visibleProviders().filter(
    (p) => p.id !== draft.provider && draft.keys[p.id]
  )

  return (
    <div className="content cx-scroll">
      <div className="screen" style={{ maxWidth: 860 }}>
        {/* --- Provider & key --------------------------------------------- */}
        <Panel
          title={`${activeProvider.label} API key`}
          subtitle="Charlie grades with your own key. Nothing is sent anywhere else."
          icon="key"
          actions={
            hasActiveKey ? (
              <Badge tone="success" dot>
                Saved
              </Badge>
            ) : (
              <Badge tone="warning" dot>
                Not set
              </Badge>
            )
          }
        >
          <div className="cx-col" style={{ gap: 'var(--space-4)' }}>
            <Field
              label="Provider"
              hint={
                savedElsewhere.length > 0 ? (
                  <>
                    Keys are stored per provider, so switching back to{' '}
                    {savedElsewhere.map((p) => p.label).join(' or ')} will not ask you to paste
                    anything again.
                  </>
                ) : (
                  'Each provider needs its own key. Charlie keeps them separately.'
                )
              }
            >
              <Select
                value={draft.provider}
                onChange={(e) => void switchProvider(e.target.value as ProviderId)}
              >
                {visibleProviders().map((provider) => (
                  <option key={provider.id} value={provider.id}>
                    {provider.label}
                    {draft.keys[provider.id] ? ' — key saved' : ''}
                  </option>
                ))}
              </Select>
            </Field>

            <Field
              label={hasActiveKey ? 'Replace key' : 'Paste your key'}
              hint={
                <>
                  Stored encrypted on this machine only. Get one at{' '}
                  <span className="mono">{activeProvider.keyUrl.replace(/^https?:\/\//, '')}</span>.
                </>
              }
            >
              <div className="cx-row">
                <Input
                  type="password"
                  value={apiKeyInput}
                  placeholder={activeProvider.keyPrefix ? `${activeProvider.keyPrefix}...` : 'Paste key'}
                  autoComplete="off"
                  spellCheck={false}
                  onChange={(e) => setApiKeyInput(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') void saveKey()
                  }}
                />
                <Button
                  variant="primary"
                  icon="save"
                  busy={savingKey}
                  disabled={!apiKeyInput.trim()}
                  onClick={() => void saveKey()}
                >
                  Save
                </Button>
              </div>
            </Field>

            {hasActiveKey && (
              <div className="cx-row">
                <Button icon="refresh" busy={testing} onClick={() => void testKey()}>
                  Test connection
                </Button>
                <Button variant="danger" icon="trash" onClick={() => void clearKey()}>
                  Remove key
                </Button>
              </div>
            )}
          </div>
        </Panel>

        {/* --- Model & tone ----------------------------------------------- */}
        <Panel title="Grading behaviour" icon="sparkles">
          <div className="cx-col" style={{ gap: 'var(--space-5)' }}>
            <Field
              label="Model"
              hint="Cheaper models are noticeably less consistent on nuanced argumentation."
            >
              <Select value={draft.model} onChange={(e) => void patch({ model: e.target.value })}>
                {!isSelectableModel(draft.provider, draft.model) && (
                  // A model saved under a different provider (or since retired)
                  // would otherwise render as a blank row.
                  <option value={draft.model}>{draft.model} (not available)</option>
                )}
                {modelsFor(draft.provider).map((model) => (
                  <option key={model.id} value={model.id}>
                    {model.label}
                  </option>
                ))}
              </Select>
            </Field>

            <Field
              label="Default tone"
              hint="Tone changes the wording of feedback, never the score. Classes and assignments can override this."
            >
              <div className="cx-col" style={{ gap: 'var(--space-3)' }}>
                <Segmented
                  options={TONES.map((t) => ({ value: t.value, label: t.label }))}
                  value={draft.defaultTone}
                  onChange={(value) => void patch({ defaultTone: value })}
                />
                <div className="small faint">
                  {TONES.find((t) => t.value === draft.defaultTone)?.blurb}
                </div>
              </div>
            </Field>

            <div className="cx-row" style={{ alignItems: 'flex-start', gap: 'var(--space-4)' }}>
              <Field
                label="Calibration essays"
                hint="Graded and reviewed before the rest of a batch runs."
                className="cx-spacer"
              >
                <Input
                  type="number"
                  min={0}
                  max={10}
                  value={draft.calibrationCount}
                  onChange={(e) => void patch({ calibrationCount: Number(e.target.value) })}
                />
              </Field>

              <Field
                label="Warn above"
                hint="Charlie asks before a batch that would cost more than this."
                className="cx-spacer"
              >
                <Input
                  type="number"
                  min={0}
                  step={0.5}
                  value={draft.costWarningThreshold}
                  onChange={(e) => void patch({ costWarningThreshold: Number(e.target.value) })}
                />
              </Field>
            </div>
          </div>
        </Panel>

        {/* --- Calendar heat ---------------------------------------------- */}
        <Panel
          title="Grading load thresholds"
          subtitle="When the calendar starts warning you about a heavy week"
          icon="flame"
        >
          <div className="cx-row" style={{ alignItems: 'flex-start', gap: 'var(--space-4)' }}>
            <Field label="Busy (amber)" className="cx-spacer" hint="Essays due in a single week.">
              <Input
                type="number"
                min={1}
                value={draft.heatWarn}
                onChange={(e) => void patch({ heatWarn: Number(e.target.value) })}
              />
            </Field>
            <Field label="Heavy (red)" className="cx-spacer" hint="Essays due in a single week.">
              <Input
                type="number"
                min={1}
                value={draft.heatHigh}
                onChange={(e) => void patch({ heatHigh: Number(e.target.value) })}
              />
            </Field>
          </div>
        </Panel>

        {/* --- Gradebook export formats ------------------------------------ */}
        <CsvFormatsPanel
          currentId={draft.csvFormatId}
          onPickDefault={(csvFormatId) => void patch({ csvFormatId })}
        />

        {/* --- Updates ------------------------------------------------------ */}
        <UpdatesPanel />

        {/* --- Identity ---------------------------------------------------- */}
        <Panel title="Reports" subtitle="Printed on end-of-year summaries" icon="printer">
          <div className="cx-row" style={{ alignItems: 'flex-start', gap: 'var(--space-4)' }}>
            <Field label="Your name" className="cx-spacer">
              <Input
                value={draft.teacherName}
                placeholder="Ms. Alvarez"
                onChange={(e) => setDraft({ ...draft, teacherName: e.target.value })}
                onBlur={(e) => void patch({ teacherName: e.target.value })}
              />
            </Field>
            <Field label="School year" className="cx-spacer">
              <Input
                value={draft.schoolYear}
                placeholder="2026–2027"
                onChange={(e) => setDraft({ ...draft, schoolYear: e.target.value })}
                onBlur={(e) => void patch({ schoolYear: e.target.value })}
              />
            </Field>
          </div>
        </Panel>

        {/* --- Spend ------------------------------------------------------- */}
        <Panel title="API spend" icon="dollar">
          {costs && costs.totalUsd > 0 ? (
            <div className="cx-col" style={{ gap: 'var(--space-3)' }}>
              <div className="cx-row" style={{ gap: 'var(--space-6)' }}>
                <div className="cx-stat">
                  <div className="cx-stat__value">{formatUsd(costs.totalUsd)}</div>
                  <div className="cx-stat__label">Total on your key</div>
                </div>
                <div className="cx-stat">
                  <div className="cx-stat__value">
                    {(costs.totalPromptTokens + costs.totalCompletionTokens).toLocaleString()}
                  </div>
                  <div className="cx-stat__label">Tokens used</div>
                </div>
              </div>
              <div className="small faint">
                Charlie records every call. See Analytics for a breakdown per batch.
              </div>
            </div>
          ) : (
            <div className="cx-row faint small" style={{ gap: 'var(--space-2)' }}>
              <Icon name="info" size={14} />
              Nothing spent yet.
            </div>
          )}
        </Panel>
      </div>
    </div>
  )
}

/**
 * The manual half of updating. The topbar handles the moment an update is
 * ready; this is for "am I on the latest?", which is the question someone asks
 * when something looks wrong.
 */
function UpdatesPanel(): JSX.Element {
  const toast = useToast()
  const { data: update, refresh } = useQuery(() => api.updates.status(), [], ['update'])
  const [checking, setChecking] = useState(false)

  const check = async (): Promise<void> => {
    setChecking(true)
    const result = await api.updates.check()
    setChecking(false)
    refresh()
    if (result.state === 'ready' || result.state === 'downloading') {
      toast.success(`Charlie ${result.availableVersion} found`, 'It will download in the background.')
    } else if (result.state === 'unsupported') {
      toast.info('Updates are off in development', 'Installed copies check automatically.')
    } else {
      toast.info('Charlie is up to date', `You are on ${result.currentVersion}.`)
    }
  }

  const summary = (): string => {
    if (!update) return ''
    switch (update.state) {
      case 'checking':
        return 'Checking…'
      case 'downloading':
        return `Downloading ${update.availableVersion}… ${update.downloadPercent ?? 0}%`
      case 'ready':
        return `${update.availableVersion} is ready — use the button in the top bar to restart and apply it.`
      case 'unsupported':
        return 'Updates run only in an installed copy.'
      default:
        return 'Charlie checks for updates on its own and will tell you when one is ready.'
    }
  }

  return (
    <Panel
      title="Updates"
      subtitle={update ? `You are running Charlie ${update.currentVersion}` : undefined}
      icon="refresh"
      actions={
        update?.state === 'ready' ? (
          <Badge tone="success" dot>
            Ready
          </Badge>
        ) : undefined
      }
    >
      <div className="cx-col" style={{ gap: 'var(--space-3)' }}>
        <div className="small faint">{summary()}</div>
        <div className="cx-row">
          <Button icon="refresh" busy={checking} onClick={() => void check()}>
            Check for updates
          </Button>
        </div>
      </div>
    </Panel>
  )
}
