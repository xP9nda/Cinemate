import { useState } from 'react'
import { CalendarDays } from 'lucide-react'
import { Popover, PopoverContent, PopoverTrigger } from './popover'
import { Calendar } from './calendar'
import { cn, dayKey, fmtDate } from '../../lib/utils'

interface DatePickerProps {
  value: string                       // "YYYY-MM-DD", or '' for no date
  onChange: (day: string) => void
  placeholder: string
  minDate?: Date
  maxDate?: Date
  className?: string
}

export function DatePicker({ value, onChange, placeholder, minDate, maxDate, className }: DatePickerProps) {
  const [open, setOpen] = useState(false)
  const selected = value ? new Date(value + 'T12:00:00') : undefined

  const pick = (day: string) => {
    onChange(day)
    setOpen(false)
  }

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <button
          type="button"
          className={cn(
            'flex items-center h-8 px-2.5 rounded-md border text-xs gap-1.5 transition-colors cursor-pointer',
            value
              ? 'border-primary/40 bg-primary/10 text-foreground hover:bg-primary/15'
              : 'border-border/60 bg-secondary/40 text-muted-foreground hover:border-border hover:bg-secondary/60',
            className
          )}
        >
          <CalendarDays className="h-3 w-3 flex-shrink-0 opacity-60" />
          {value ? fmtDate(value) : placeholder}
        </button>
      </PopoverTrigger>
      <PopoverContent className="w-auto p-0" align="start">
        <Calendar
          mode="single"
          selected={selected}
          defaultMonth={selected}
          onSelect={(day) => day && pick(dayKey(day))}
          disabled={[...(minDate ? [{ before: minDate }] : []), ...(maxDate ? [{ after: maxDate }] : [])]}
          autoFocus
        />
        {value && (
          <div className="border-t border-border px-3 py-2 flex justify-end">
            <button type="button" className="text-xs text-muted-foreground hover:text-foreground transition-colors" onClick={() => pick('')}>
              Clear date
            </button>
          </div>
        )}
      </PopoverContent>
    </Popover>
  )
}
