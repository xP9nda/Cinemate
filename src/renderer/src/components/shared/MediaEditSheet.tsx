import { useState } from 'react'
import { toast } from 'sonner'
import { Loader2 } from 'lucide-react'
import {
  Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter
} from '../ui/dialog'
import { Button } from '../ui/button'
import { Label } from '../ui/label'
import { Textarea } from '../ui/textarea'
import { RatingInput } from './RatingInput'
import { DateTimePicker } from '../ui/date-time-picker'
import { useStore } from '../../lib/store'
import { localDT, parseDateMs } from '../../lib/utils'
import type { LibraryEntry } from '../../types'

interface MediaEditSheetProps {
  open: boolean
  onClose: () => void
  entry: LibraryEntry
}

export function MediaEditSheet({ open, onClose, entry }: MediaEditSheetProps) {
  const settings = useStore(s => s.settings)
  const setLibraryEntry = useStore(s => s.setLibraryEntry)
  const setOverallRating = useStore(s => s.setOverallRating)
  const setReview = useStore(s => s.setReview)
  const [rating, setRating] = useState(entry.userRating)
  const [note, setNote] = useState(entry.review)
  // Null until the user picks one, so saving a note doesn't date an undated title today.
  const [pickedDate, setPickedDate] = useState<Date | null>(null)
  const [saving, setSaving] = useState(false)

  // Status and media type are intentionally not editable here: those transitions
  // run through MediaActions on the detail page so tvProgress, watch history and
  // watchlist restore stay consistent. This sheet only edits plain metadata.
  const handleSave = async () => {
    setSaving(true)
    try {
      await setOverallRating(entry, rating)
      await setReview(entry, note)
      // Read again: the two saves above made newer versions of the entry.
      const saved = useStore.getState().library[entry.id]
      if (pickedDate && saved) await setLibraryEntry({ ...saved, watchedDate: localDT(pickedDate) })
      toast.success('Updated')
      onClose()
    } catch {
      toast.error('Failed to save')
    } finally {
      setSaving(false)
    }
  }

  return (
    <Dialog open={open} onOpenChange={(v) => !v && onClose()}>
      <DialogContent className="max-w-md">
        <DialogHeader>
          <DialogTitle className="line-clamp-1">{entry.title}</DialogTitle>
        </DialogHeader>

        <div className="space-y-4">
          {entry.status === 'watched' && (
            <div className="space-y-1.5">
              <Label>Date Watched</Label>
              <DateTimePicker
                value={pickedDate ?? new Date(parseDateMs(entry.watchedDate) ?? Date.now())}
                onChange={setPickedDate}
                allowFuture={settings.allowFutureDates}
              />
            </div>
          )}

          <div className="space-y-1.5">
            <Label>Your Rating</Label>
            <RatingInput value={rating} onChange={setRating} system={settings.ratingSystem} />
          </div>

          <div className="space-y-1.5">
            <Label htmlFor="review">Note <span className="text-muted-foreground font-normal">(optional)</span></Label>
            <Textarea
              id="review"
              placeholder="Add a personal note..."
              value={note}
              onChange={(e) => setNote(e.target.value)}
              rows={4}
            />
          </div>
        </div>

        <DialogFooter className="gap-2">
          <Button variant="ghost" onClick={onClose}>Cancel</Button>
          <Button onClick={handleSave} disabled={saving} className="gap-1.5">
            {saving && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
            {saving ? 'Saving' : 'Save Changes'}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
