import { useState } from 'react'
import { Star, Trash2 } from 'lucide-react'
import { cn } from '../../lib/utils'
import type { RatingSystem } from '../../types'

interface RatingInputProps {
  value: number | null
  onChange: (v: number | null) => void
  system: RatingSystem
  size?: 'sm' | 'md'
  className?: string
}

export function RatingInput({ value, onChange, system, size = 'md', className }: RatingInputProps) {
  const [hover, setHover] = useState<number | null>(null)

  const max = system === '5star' ? 5 : 10
  const halfStars = system === '5star'
  const starSizeClass = size === 'sm' ? 'h-3.5 w-3.5' : 'h-5 w-5'

  const displayValue = hover ?? value ?? 0

  const getStarFill = (star: number): 'full' | 'half' | 'empty' => {
    if (halfStars) {
      if (star <= Math.floor(displayValue)) return 'full'
      if (star === Math.ceil(displayValue) && displayValue % 1 === 0.5) return 'half'
      return 'empty'
    }
    return star <= Math.round(displayValue) ? 'full' : 'empty'
  }

  const displayLabel = hover !== null
    ? `${hover}/${max}`
    : value != null
      ? `${value}/${max}`
      : null

  const valueAt = (e: React.MouseEvent<HTMLButtonElement>, star: number): number => {
    if (!halfStars) return star
    const rect = e.currentTarget.getBoundingClientRect()
    return e.clientX - rect.left < rect.width / 2 ? star - 0.5 : star
  }

  const handleClick = (e: React.MouseEvent<HTMLButtonElement>, star: number) => {
    // A key press has no position. It picks the whole star, and its half when pressed again.
    const picked = e.detail > 0 ? valueAt(e, star) : halfStars && value === star ? star - 0.5 : star
    onChange(value === picked ? null : picked)
  }

  return (
    <div
      className={cn('flex items-center', className)}
      role="group"
      aria-label={`Rating: ${value ?? 'Not rated'} out of ${max}`}
      onMouseLeave={() => setHover(null)}
    >
      {Array.from({ length: max }, (_, i) => i + 1).map((star) => {
        const fill = getStarFill(star)
        return (
          <button
            key={star}
            type="button"
            className={cn(
              'flex h-6 w-6 flex-shrink-0 items-center justify-center transition-transform duration-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring rounded-sm cursor-pointer hover:scale-110 active:scale-95'
            )}
            aria-label={`Rate ${star} out of ${max}`}
            aria-pressed={value != null && Math.ceil(value) === star}
            onClick={(e) => handleClick(e, star)}
            onMouseMove={(e) => setHover(valueAt(e, star))}
          >
            {fill === 'half' ? (
              <span className={cn(starSizeClass, 'relative')}>
                <Star
                  className={cn(starSizeClass, 'absolute inset-0 fill-transparent text-muted-foreground/80')}
                />
                <Star
                  className={cn(starSizeClass, 'absolute inset-0 fill-warning text-warning')}
                  style={{ clipPath: 'inset(0 50% 0 0)' }}
                />
              </span>
            ) : (
              <Star
                className={cn(
                  starSizeClass,
                  'transition-colors',
                  fill === 'full' ? 'fill-warning text-warning' : 'fill-transparent text-muted-foreground/80'
                )}
              />
            )}
          </button>
        )
      })}

      {/* Right accessory: rating label + destructive remove button */}
      <div className="ml-1 flex items-center gap-1">
        {displayLabel && (
          <span className="text-xs text-muted-foreground tabular-nums leading-none">{displayLabel}</span>
        )}
        {value != null && hover === null && (
          <button
            type="button"
            onClick={() => onChange(null)}
            className="rounded p-1.5 text-destructive hover:bg-destructive/10 transition-colors cursor-pointer"
            aria-label="Remove rating"
          >
            <Trash2 className="h-3 w-3" />
          </button>
        )}
      </div>
    </div>
  )
}
