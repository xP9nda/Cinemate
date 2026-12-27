import React, { Fragment, useRef, useState } from 'react'
import { Check, Zap } from 'lucide-react'
import { toast } from 'sonner'
import type { MediaTarget } from '../../lib/mediaActions'
import { useStore } from '../../lib/store'
import { cn } from '../../lib/utils'
import { Button } from '../ui/button'
import { Input } from '../ui/input'
import { Popover, PopoverContent, PopoverTrigger } from '../ui/popover'

/** Popover on `children` with every list, to put a title or an episode in or start a new list with it. */
export function ListPicker({ itemId, target, align, modal, children }: {
  itemId: string
  target?: MediaTarget       // for a title, which can be listed without being in the library
  align: 'start' | 'end'
  modal?: boolean            // on something clickable, so the click that closes it does nothing else
  children: React.ReactElement
}) {
  // Focus going back to the button would open its tooltip away from the mouse.
  const closedByMouse = useRef(false)
  return (
    <Popover modal={modal}>
      <PopoverTrigger asChild>{children}</PopoverTrigger>
      <PopoverContent
        className="w-64 p-2"
        align={align}
        onClick={(e) => e.stopPropagation()}
        onPointerDownOutside={() => { closedByMouse.current = true }}
        onCloseAutoFocus={(e) => {
          if (closedByMouse.current) e.preventDefault()
          closedByMouse.current = false
        }}
      >
        <ListChoices itemId={itemId} target={target} />
      </PopoverContent>
    </Popover>
  )
}

function ListChoices({ itemId, target }: { itemId: string; target?: MediaTarget }) {
  const lists = useStore(s => s.lists)
  const toggleListItem = useStore(s => s.toggleListItem)
  const createListWith = useStore(s => s.createListWith)
  const [name, setName] = useState('')
  const smart = lists.filter((l) => l.rules?.enabled)
  const manual = lists.filter((l) => !l.rules?.enabled)

  const handleCreate = async () => {
    if (!name.trim()) return
    const list = await createListWith(name, itemId, target)
    setName('')
    toast.success(`Added to "${list.name}"`)
  }

  return (
    <>
      <p className="text-xs font-medium text-muted-foreground px-1 pb-1.5 border-b border-border/50 mb-1.5">Your Lists</p>
      {manual.length === 0 && (
        <p className="text-xs text-muted-foreground px-1 py-2">No lists yet. Create one below.</p>
      )}
      <div className="space-y-0.5 mb-2 max-h-60 overflow-y-auto">
        {[...manual, ...smart].map((list) => {
          const isSmart = !!list.rules?.enabled
          const inList = list.itemIds.includes(itemId)
          return (
            <Fragment key={list.id}>
              {list === smart[0] && <p className="text-xs font-medium text-muted-foreground px-1 pt-2 pb-1">Smart Lists</p>}
              <button
                role="checkbox"
                aria-checked={inList}
                onClick={() => toggleListItem(list, itemId, target)}
                disabled={isSmart}
                title={isSmart ? 'Smart list - items determined by rules' : undefined}
                className={cn(
                  'flex items-center gap-2 w-full px-2 py-1.5 rounded-md transition-colors text-left',
                  isSmart ? 'cursor-not-allowed opacity-60' : 'hover:bg-secondary cursor-pointer'
                )}
              >
                <div className={cn('h-4 w-4 rounded border flex-shrink-0 flex items-center justify-center transition-colors', inList ? 'bg-primary border-primary' : 'border-border')}>
                  {inList && <Check className="h-2.5 w-2.5 text-primary-foreground" />}
                </div>
                <span className="text-sm truncate flex-1">{list.name}</span>
                {isSmart && <Zap className="h-2.5 w-2.5 text-primary flex-shrink-0" />}
              </button>
            </Fragment>
          )
        })}
      </div>
      <div className="border-t border-border/50 pt-2">
        <p className="text-xs text-muted-foreground px-1 mb-1.5">Create new list</p>
        <div className="flex gap-1.5">
          <Input
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="List name..."
            aria-label="New list name"
            className="h-7 text-xs"
            onKeyDown={(e) => e.key === 'Enter' && handleCreate()}
          />
          <Button size="sm" className="h-7 px-2 text-xs flex-shrink-0" onClick={handleCreate} disabled={!name.trim()}>
            Create
          </Button>
        </div>
      </div>
    </>
  )
}
