import { useState } from 'react'

export type TableSortState = { key: string; direction: 'asc' | 'desc' } | null
type SortValue = string | number | null | undefined

const collator = new Intl.Collator('zh-CN', { numeric: true, sensitivity: 'base' })

export function useTableSort() {
  const [sort, setSort] = useState<TableSortState>(null)
  const toggleSort = (key: string) => setSort((current) => ({
    key,
    direction: current?.key === key && current.direction === 'asc' ? 'desc' : 'asc',
  }))
  return { sort, toggleSort }
}

export function sortTableRows<Row>(rows: readonly Row[], sort: TableSortState, value: (row: Row, key: string) => SortValue): Row[] {
  if (!sort) return [...rows]
  const direction = sort.direction === 'asc' ? 1 : -1
  return rows.map((row, index) => ({ row, index, value: value(row, sort.key) })).sort((left, right) => {
    const a = left.value
    const b = right.value
    if (a == null || a === '') return b == null || b === '' ? left.index - right.index : 1
    if (b == null || b === '') return -1
    const comparison = typeof a === 'number' && typeof b === 'number'
      ? a - b
      : collator.compare(String(a), String(b))
    return comparison * direction || left.index - right.index
  }).map(({ row }) => row)
}
