import { useId, useState } from 'react'
import type { ReactNode } from 'react'
import { Collapsible, Input, Select, SettingsRow, Text } from '@dsh-harness/ui-react'

interface SettingsControlProps {
  id: string
  'aria-describedby'?: string
}

interface SettingsFieldProps {
  label: string
  hint?: string | undefined
  children: (props: SettingsControlProps) => ReactNode
}

function SettingsField({ label, hint, children }: SettingsFieldProps) {
  const id = useId()
  const hintId = hint === undefined ? undefined : `${id}-hint`
  return (
    <SettingsRow
      className="dshhw-settings-row"
      label={<label htmlFor={id}>{label}</label>}
      hint={hint === undefined ? undefined : <span id={hintId}>{hint}</span>}
    >
      {children(hintId === undefined ? { id } : { id, 'aria-describedby': hintId })}
    </SettingsRow>
  )
}

interface SettingsInputProps {
  label: string
  hint?: string | undefined
  value: string | undefined
  placeholder: string
  onChange: (value: string) => void
}

export function SettingsInput({ label, hint, value, placeholder, onChange }: SettingsInputProps) {
  return (
    <SettingsField label={label} hint={hint}>
      {(props) => (
        <Input
          {...props}
          className="dshhw-settings-control"
          value={value ?? ''}
          placeholder={placeholder}
          spellCheck={false}
          onChange={(event) => onChange(event.target.value)}
        />
      )}
    </SettingsField>
  )
}

interface SettingsSelectProps extends Omit<SettingsInputProps, 'placeholder'> {
  options: readonly { value: string; label: string }[]
}

export function SettingsSelect({ label, hint, value, options, onChange }: SettingsSelectProps) {
  return (
    <SettingsField label={label} hint={hint}>
      {(props) => (
        <Select
          {...props}
          className="dshhw-settings-control"
          value={value ?? ''}
          options={options}
          onChange={(event) => onChange(event.target.value)}
        />
      )}
    </SettingsField>
  )
}

interface SettingsDisclosureProps {
  title: string
  summary?: string
  initiallyOpen?: boolean
  children: ReactNode
}

export function SettingsDisclosure({ title, summary, initiallyOpen = false, children }: SettingsDisclosureProps) {
  const [open, setOpen] = useState(initiallyOpen)
  return (
    <Collapsible
      className="dshhw-settings-disclosure"
      title={
        <span className="dshhw-settings-disclosure-title">
          <span>{title}</span>
          {summary === undefined ? null : <Text variant="caption" muted>{summary}</Text>}
        </span>
      }
      open={open}
      onToggle={setOpen}
    >
      {children}
    </Collapsible>
  )
}
