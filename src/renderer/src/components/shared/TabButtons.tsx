import { cn } from '../../lib/utils'

interface TabButtonsProps<T> {
  options: readonly { value: T; label: string; icon?: React.ReactNode; count?: number }[]
  value: T
  onChange: (value: T) => void
  small?: boolean      // inside a section or a card
  className?: string
}

/** The buttons that switch what a page, or a section of it, shows. */
export function TabButtons<T extends string | number>({ options, value, onChange, small, className }: TabButtonsProps<T>) {
  return (
    <div className={cn('flex flex-wrap', small ? 'gap-1' : 'gap-x-3 gap-y-1', className)}>
      {options.map((opt) => (
        <button
          key={opt.value}
          type="button"
          onClick={() => onChange(opt.value)}
          aria-pressed={value === opt.value}
          className={cn(
            'flex items-center gap-1.5 rounded-md whitespace-nowrap transition-colors cursor-pointer flex-shrink-0',
            small ? 'px-2.5 py-1 text-xs' : 'px-3 py-1.5 text-sm',
            value === opt.value
              ? 'bg-primary/15 text-primary font-medium'
              : 'text-muted-foreground hover:bg-secondary hover:text-foreground'
          )}
        >
          {opt.icon}
          {opt.label}
          {opt.count !== undefined && <span className="text-xs opacity-60">{opt.count}</span>}
        </button>
      ))}
    </div>
  )
}
