import iconUrl from '../../assets/icon.svg'

/** Electron draws the window buttons over the right end (titleBarOverlay in src/main/index.ts). */
export function TitleBar() {
  return (
    <div className="titlebar-drag flex h-[var(--titlebar-height)] flex-shrink-0 items-center justify-center gap-2 bg-background text-xs text-muted-foreground">
      <img src={iconUrl} width={16} height={16} alt="" draggable={false} />
      Cinemate
    </div>
  )
}
