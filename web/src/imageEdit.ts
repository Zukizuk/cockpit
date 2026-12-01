// Opening a picture to draw on (views/ImageEditor, which loads as its own file a moment after the board): asked for
// before the editor has loaded, the picture is kept and opened as soon as it's there.
import { emit } from './lib'

let waiting: string | null = null

/** Opens the picture of this item in the editor. */
export function editImage(id: string) {
  waiting = id
  emit('image-edit', { id })
}

/** The picture asked for before the editor was there, if any (the editor takes it once, as it comes up). */
export function takeWaitingEdit() {
  const id = waiting
  waiting = null
  return id
}
