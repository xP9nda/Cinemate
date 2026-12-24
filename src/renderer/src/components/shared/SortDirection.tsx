import { ArrowDown, ArrowUp } from 'lucide-react'
import { Button } from '../ui/button'
import { HoverTooltip } from '../ui/tooltip'

export type SortDir = 'asc' | 'desc'

/** The button beside a "Sort by" choice that turns the order around. */
export function SortDirection({ value, onChange }: { value: SortDir; onChange: (value: SortDir) => void }) {
  const Icon = value === 'asc' ? ArrowUp : ArrowDown
  return (
    <HoverTooltip label={value === 'asc' ? 'Ascending' : 'Descending'}>
      <Button
        size="icon-sm"
        variant="secondary"
        onClick={() => onChange(value === 'asc' ? 'desc' : 'asc')}
        aria-label="Toggle sort direction"
      >
        <Icon className="h-3.5 w-3.5" />
      </Button>
    </HoverTooltip>
  )
}
