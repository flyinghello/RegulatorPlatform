import { useId, useRef } from 'react'
import { Select } from '@douyinfe/semi-ui-19'
import { dialogPopupContainer } from './dialog-popup-container'

export type SelectOption = { value: string; label: string; disabled?: boolean }

type SelectFieldProps = {
  ariaLabel: string
  value: string
  options: SelectOption[]
  onChange: (value: string) => void
  placeholder?: string
  disabled?: boolean
  required?: boolean
  className?: string
  dropdownMatchSelectWidth?: boolean
  getPopupContainer?: () => HTMLElement
}

export function SelectField({
  ariaLabel, value, options, onChange, placeholder = '请选择', disabled = false,
  required = false, className = '', dropdownMatchSelectWidth = true, getPopupContainer,
}: SelectFieldProps) {
  const labelId = useId()
  const labelRef = useRef<HTMLSpanElement>(null)

  return <>
    <span ref={labelRef} id={labelId} className="sr-only">{ariaLabel}</span>
    <Select<string>
      className={`ui-select ${className}`.trim()}
      dropdownClassName="ui-select-dropdown"
      aria-labelledby={labelId}
      aria-required={required}
      value={value || undefined}
      optionList={options}
      onChange={(next) => { if (typeof next === 'string') onChange(next) }}
      placeholder={placeholder}
      disabled={disabled}
      dropdownMatchSelectWidth={dropdownMatchSelectWidth}
      getPopupContainer={getPopupContainer ?? (() => dialogPopupContainer(labelRef.current))}
      maxHeight={280}
      emptyContent="暂无可选项"
    />
  </>
}
