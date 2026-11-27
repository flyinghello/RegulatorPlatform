import { useEffect, useState } from 'react'
import { DatePicker } from '@douyinfe/semi-ui-19'
import { formatDate, parseDateField, parseDateTimeField, toDateTimeField } from '../../lib/date-ui'
import { dialogPopupContainer } from './dialog-popup-container'

const popupContainer = (labelId: string) => dialogPopupContainer(document.getElementById(labelId))

type DateFieldProps = {
  labelId: string
  value: string
  onChange: (value: string) => void
  disabled?: boolean
}

export function DateField({ labelId, value, onChange, disabled = false }: DateFieldProps) {
  return <DatePicker
    className="ui-date-picker"
    dropdownClassName="ui-date-picker-popup"
    type="date"
    format="yyyy-MM-dd"
    placeholder="选择日期"
    aria-labelledby={labelId}
    getPopupContainer={() => popupContainer(labelId)}
    disabled={disabled}
    showClear
    value={parseDateField(value) ?? ''}
    onChange={(date) => onChange(date instanceof Date ? formatDate(date) : '')}
    onClear={() => onChange('')}
  />
}

function useCompactDatePicker() {
  const [compact, setCompact] = useState(() => window.matchMedia('(max-width: 620px)').matches)
  useEffect(() => {
    const media = window.matchMedia('(max-width: 620px)')
    const update = () => setCompact(media.matches)
    media.addEventListener('change', update)
    return () => media.removeEventListener('change', update)
  }, [])
  return compact
}

type DateTimeRangeFieldProps = {
  labelId: string
  start: string
  end: string
  onChange: (start: string, end: string) => void
  disabled?: boolean
}

export function DateTimeRangeField({ labelId, start, end, onChange, disabled = false }: DateTimeRangeFieldProps) {
  const compact = useCompactDatePicker()
  const startDate = parseDateTimeField(start)
  const endDate = parseDateTimeField(end)

  if (compact) return <div className="ui-date-range-mobile">
    <div>
      <span id="live-start-date-label">开始时间</span>
      <DatePicker
        className="ui-date-picker"
        dropdownClassName="ui-date-picker-popup"
        type="dateTime"
        format="yyyy-MM-dd HH:mm"
        placeholder="选择开始日期与时间"
        aria-labelledby="live-start-date-label"
        getPopupContainer={() => popupContainer(labelId)}
        aria-required
        disabled={disabled}
        showClear
        value={startDate ?? ''}
        onChange={(date) => onChange(date instanceof Date ? toDateTimeField(date) : '', end)}
        onClear={() => onChange('', end)}
      />
    </div>
    <div>
      <span id="live-end-date-label">结束时间</span>
      <DatePicker
        className="ui-date-picker"
        dropdownClassName="ui-date-picker-popup"
        type="dateTime"
        format="yyyy-MM-dd HH:mm"
        placeholder="选择结束日期与时间"
        aria-labelledby="live-end-date-label"
        getPopupContainer={() => popupContainer(labelId)}
        aria-required
        disabled={disabled}
        showClear
        value={endDate ?? ''}
        onChange={(date) => onChange(start, date instanceof Date ? toDateTimeField(date) : '')}
        onClear={() => onChange(start, '')}
      />
    </div>
  </div>

  return <DatePicker
    className="ui-date-picker ui-date-picker-range"
    dropdownClassName="ui-date-picker-popup"
    type="dateTimeRange"
    format="yyyy-MM-dd HH:mm"
    syncSwitchMonth
    rangeSeparator="至"
    placeholder={['开始日期与时间', '结束日期与时间']}
    aria-labelledby={labelId}
    getPopupContainer={() => popupContainer(labelId)}
    aria-required
    disabled={disabled}
    showClear
    value={startDate && endDate ? [startDate, endDate] : []}
    onChange={(dates) => {
      if (Array.isArray(dates) && dates[0] instanceof Date && dates[1] instanceof Date) {
        onChange(toDateTimeField(dates[0]), toDateTimeField(dates[1]))
      } else if (Array.isArray(dates) && dates.length === 0) onChange('', '')
    }}
    onClear={() => onChange('', '')}
  />
}
