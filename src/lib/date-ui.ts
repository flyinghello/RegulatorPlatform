const twoDigits = (value: number) => String(value).padStart(2, '0')

export function formatDate(value: Date): string {
  return `${value.getFullYear()}-${twoDigits(value.getMonth() + 1)}-${twoDigits(value.getDate())}`
}

export function formatDateTime(value: Date): string {
  return `${formatDate(value)} ${twoDigits(value.getHours())}:${twoDigits(value.getMinutes())}`
}

export function toDateTimeField(value: Date): string {
  return formatDateTime(value).replace(' ', 'T')
}

export function parseDateField(value: string): Date | undefined {
  const parts = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value)
  if (!parts) return undefined
  const date = new Date(Number(parts[1]), Number(parts[2]) - 1, Number(parts[3]))
  return formatDate(date) === value ? date : undefined
}

export function parseDateTimeField(value: string): Date | undefined {
  const parts = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})$/.exec(value)
  if (!parts) return undefined
  const date = new Date(Number(parts[1]), Number(parts[2]) - 1, Number(parts[3]), Number(parts[4]), Number(parts[5]))
  return toDateTimeField(date) === value ? date : undefined
}
