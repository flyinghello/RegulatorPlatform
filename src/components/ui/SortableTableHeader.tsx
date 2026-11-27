import { ArrowDown, ArrowUp, ArrowUpDown } from 'lucide-react'
import type { TableSortState } from './table-sort'

export function SortableTableHeader({ label, sortKey, sort, onSort }: {
  label: string
  sortKey: string
  sort: TableSortState
  onSort: (key: string) => void
}) {
  const active = sort?.key === sortKey
  const nextDirection = active && sort?.direction === 'asc' ? '降序' : '升序'
  const Icon = !active ? ArrowUpDown : sort?.direction === 'asc' ? ArrowUp : ArrowDown
  return <th scope="col" data-sortable="true" aria-sort={!active ? 'none' : sort?.direction === 'asc' ? 'ascending' : 'descending'}>
    <button type="button" className={`admin-sort-button${active ? ' is-active' : ''}`} onClick={() => onSort(sortKey)} aria-label={`按${label}${nextDirection}排序`}>
      <span>{label}</span><Icon aria-hidden="true" />
    </button>
  </th>
}
