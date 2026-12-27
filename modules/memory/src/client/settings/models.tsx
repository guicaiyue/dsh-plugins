import { SettingsGroup, StatusAlert, Text } from '@dsh-harness/ui-react'
import type { OutboundState, Translate } from '../kit/types.ts'
import { SettingsDisclosure, SettingsInput, SettingsSelect } from './fields.tsx'

const services = [
  {
    service: 'embedding',
    baseKey: 'HORON_EMBEDDING_BASE_URL',
    defaultBase: 'https://openrouter.ai/api/v1',
    fields: [
      { key: 'HORON_EMBEDDING_BASE_URL', label: 'envEmbeddingBase', placeholder: 'https://openrouter.ai/api/v1' },
      { key: 'HORON_EMBEDDING_MODEL', label: 'envEmbeddingModel', placeholder: 'qwen/qwen3-embedding-8b', hint: 'embeddingHint' },
      { key: 'HORON_EMBEDDING_DIMENSIONS', label: 'envEmbeddingDimensions', placeholder: '1024' },
    ],
  },
  {
    service: 'namer',
    baseKey: 'HORON_NAMER_BASE_URL',
    defaultBase: 'https://openrouter.ai/api/v1',
    fields: [
      { key: 'HORON_NAMER_BASE_URL', label: 'envNamerBase', placeholder: 'https://openrouter.ai/api/v1' },
      { key: 'HORON_NAMER_MODEL', label: 'envNamerModel', placeholder: 'openai/gpt-6-luna' },
    ],
  },
  {
    service: 'jev',
    baseKey: 'HORON_JEV_BASE_URL',
    defaultBase: 'https://openrouter.ai/api/alpha',
    fields: [
      { key: 'HORON_JEV_BASE_URL', label: 'envJevBase', placeholder: 'https://openrouter.ai/api/alpha' },
      { key: 'HORON_JEV_MODEL', label: 'envJevModel', placeholder: 'perplexity/pplx-decider-v1.2' },
    ],
  },
] as const

interface ModelSettingsProps {
  draft: Record<string, string>
  states: Record<(typeof services)[number]['service'], OutboundState | undefined>
  update: (patch: Record<string, string>) => void
  t: Translate
}

export function ModelSettings({ draft, states, update, t }: ModelSettingsProps) {
  return (
    <section className="dshhw-settings-models">
      <h4 className="dshhw-settings-heading">{t('models')}</h4>
      <Text as="p" variant="caption" muted className="dshhw-settings-heading">{t('modelsHint')}</Text>
      {services.map(({ service, baseKey, defaultBase, fields }) => {
        const mode = `${service}Mode`
        const state = states[service]
        const summary = state?.mode !== 'remote'
          ? t(`${service}StateOff`)
          : state.configured
            ? t(`${service}StateRemote`, { baseUrl: draft[baseKey] || defaultBase })
            : t(`${service}NoKey`)
        return (
          <div key={service} className="dshhw-settings-service">
            <SettingsDisclosure title={t(mode)} summary={summary}>
              <SettingsGroup>
                <SettingsSelect
                  label={t(mode)}
                  hint={t(`${mode}Hint`)}
                  value={draft[mode] ?? 'off'}
                  options={[
                    { value: 'off', label: t(`${service}Off`) },
                    { value: 'remote', label: t(`${service}Remote`) },
                  ]}
                  onChange={(value) => update({ [mode]: value })}
                />
                {fields.map((field) => (
                  <SettingsInput
                    key={field.key}
                    label={t(field.label)}
                    value={draft[field.key]}
                    placeholder={field.placeholder}
                    hint={'hint' in field ? t(field.hint) : undefined}
                    onChange={(value) => update({ [field.key]: value })}
                  />
                ))}
              </SettingsGroup>
            </SettingsDisclosure>
            {state?.degraded === true && state.lastError ? (
              <StatusAlert tone="warn">{t(`${service}Degraded`, { message: state.lastError })}</StatusAlert>
            ) : null}
          </div>
        )
      })}
    </section>
  )
}
