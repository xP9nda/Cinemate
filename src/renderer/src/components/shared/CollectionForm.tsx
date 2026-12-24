import { useState } from 'react'
import { Loader2 } from 'lucide-react'
import { useStore } from '../../lib/store'
import { dayKey, parseDateMs, uid } from '../../lib/utils'
import { Button } from '../ui/button'
import { Input } from '../ui/input'
import { Label } from '../ui/label'
import { Textarea } from '../ui/textarea'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '../ui/select'
import { DialogFooter } from '../ui/dialog'
import { DatePicker } from '../ui/date-picker'
import { toast } from 'sonner'
import type { CollectionEntry, CollectionFormat, MediaType } from '../../types'

export const FORMAT_LABELS: Record<CollectionFormat, string> = {
  'blu-ray': 'Blu-ray',
  '4k': '4K UHD',
  'dvd': 'DVD',
  'vhs': 'VHS',
  'digital': 'Digital',
  'other': 'Other'
}

export const FORMAT_COLORS: Record<CollectionFormat, string> = {
  '4k': 'text-info bg-info/10',
  'blu-ray': 'text-primary bg-primary/10',
  'dvd': 'text-teal bg-teal/10',
  'digital': 'text-success bg-success/10',
  'vhs': 'text-warning bg-warning/10',
  'other': 'text-muted-foreground bg-muted'
}

interface CollectionFormProps {
  existing?: CollectionEntry
  initial?: {
    mediaId?: string | null
    title?: string
    posterPath?: string | null
    mediaType?: MediaType
  }
  onClose: () => void
  onSaved: () => void
}

export function CollectionForm({ existing, initial, onClose, onSaved }: CollectionFormProps) {
  const setCollectionEntry = useStore(s => s.setCollectionEntry)
  const [title, setTitle] = useState(existing?.title ?? initial?.title ?? '')
  const [format, setFormat] = useState<CollectionFormat>(existing?.format ?? 'blu-ray')
  const [mediaType, setMediaType] = useState<MediaType>(existing?.mediaType ?? initial?.mediaType ?? 'movie')
  const [purchasedDate, setPurchasedDate] = useState(() => {
    const at = parseDateMs(existing?.purchasedDate)
    return at === null ? '' : dayKey(at)
  })
  const [notes, setNotes] = useState(existing?.notes ?? '')
  const [saving, setSaving] = useState(false)

  const isLinked = !!(existing?.mediaId ?? initial?.mediaId)

  const handleSave = async () => {
    if (!title.trim()) { toast.error('Title is required'); return }
    setSaving(true)
    try {
      const entry: CollectionEntry = {
        id: existing?.id ?? `col:${uid()}`,
        mediaId: existing?.mediaId ?? initial?.mediaId ?? null,
        title: title.trim(),
        posterPath: existing?.posterPath ?? initial?.posterPath ?? null,
        mediaType,
        format,
        purchasedDate: purchasedDate || null,
        addedDate: existing?.addedDate ?? Date.now(),
        notes
      }
      await setCollectionEntry(entry)
      toast.success(existing ? 'Updated' : 'Added to collection')
      onSaved()
    } catch {
      toast.error('Failed to save')
    } finally {
      setSaving(false)
    }
  }

  return (
    <div className="space-y-4">
      <div className="space-y-1.5">
        <Label htmlFor="col-title">Title</Label>
        <Input id="col-title" value={title} onChange={(e) => setTitle(e.target.value)} placeholder="Movie or show title" readOnly={isLinked} className={isLinked ? 'cursor-default opacity-60' : ''} />
      </div>

      <div className="grid grid-cols-2 gap-3">
        <div className="space-y-1.5">
          <Label htmlFor="col-format">Format</Label>
          <Select value={format} onValueChange={(v) => setFormat(v as CollectionFormat)}>
            <SelectTrigger id="col-format" className="h-9">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {(Object.keys(FORMAT_LABELS) as CollectionFormat[]).map((f) => (
                <SelectItem key={f} value={f}>{FORMAT_LABELS[f]}</SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="col-type">Type</Label>
          <Select value={mediaType} onValueChange={(v) => setMediaType(v as MediaType)}>
            <SelectTrigger id="col-type" className="h-9">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="movie">Movie</SelectItem>
              <SelectItem value="tv">TV Show</SelectItem>
              <SelectItem value="anime">Anime</SelectItem>
            </SelectContent>
          </Select>
        </div>
      </div>

      <div className="space-y-1.5">
        <Label>Date Purchased <span className="text-muted-foreground font-normal">(optional)</span></Label>
        <DatePicker value={purchasedDate} onChange={setPurchasedDate} placeholder="Pick a date" className="h-9 w-full text-sm" />
      </div>

      <div className="space-y-1.5">
        <Label htmlFor="col-notes">Notes <span className="text-muted-foreground font-normal">(optional)</span></Label>
        <Textarea id="col-notes" value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="Edition, condition, etc." rows={2} />
      </div>

      <DialogFooter className="gap-2 pt-2">
        <Button variant="ghost" onClick={onClose}>Cancel</Button>
        <Button onClick={handleSave} disabled={saving} className="gap-1.5">
          {saving && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
          {saving ? 'Saving' : existing ? 'Save' : 'Add'}
        </Button>
      </DialogFooter>
    </div>
  )
}
