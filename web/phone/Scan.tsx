// The camera, to scan the code Cockpit shows on the computer: a page on the Home Screen can't be reached by the phone's
// own camera, which opens the link in the browser. What the camera sees stays on the phone.
import { useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { X } from 'lucide-react'
import jsQR from 'jsqr'
import { codeIn } from './store'

/** The picture is looked at this many pixels across: enough for the code held at arm's length, and quick. */
const ACROSS = 640

export function Scan({ onCode, onClose }: { onCode: (text: string) => void; onClose: () => void }) {
  const video = useRef<HTMLVideoElement>(null)
  const [bad, setBad] = useState('')
  const found = useRef(onCode)
  found.current = onCode
  useEffect(() => {
    let over = false
    let timer = 0
    let stream: MediaStream | undefined
    const canvas = document.createElement('canvas')
    const ctx = canvas.getContext('2d', { willReadFrequently: true })!
    const see = () => {
      const v = video.current
      if (over) return
      if (v && v.readyState >= 2 && v.videoWidth) {
        const k = Math.min(1, ACROSS / Math.max(v.videoWidth, v.videoHeight))
        canvas.width = Math.round(v.videoWidth * k)
        canvas.height = Math.round(v.videoHeight * k)
        ctx.drawImage(v, 0, 0, canvas.width, canvas.height)
        const read = jsQR(ctx.getImageData(0, 0, canvas.width, canvas.height).data, canvas.width, canvas.height, { inversionAttempts: 'dontInvert' })
        if (read && codeIn(read.data)) return found.current(read.data)
        setBad(read ? "That isn't Cockpit's code." : '')
      }
      timer = window.setTimeout(see, 120)
    }
    const start = async () => {
      try {
        const s = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment', width: { ideal: 1280 } }, audio: false })
        if (over) return s.getTracks().forEach(t => t.stop())
        stream = s
        video.current!.srcObject = s
        await video.current!.play()
        see()
      } catch (e) {
        if (!over) setBad((e as Error)?.name === 'NotAllowedError' ? 'Your phone keeps the camera from Cockpit. Allow it and try again, or copy the code and paste it.' : "The camera can't be used here. Copy the code and paste it instead.")
      }
    }
    void start()
    return () => {
      over = true
      clearTimeout(timer)
      stream?.getTracks().forEach(t => t.stop())
    }
  }, [])
  return createPortal(
    <div className="scan" role="dialog" aria-modal="true" aria-label="Scan the code">
      <video ref={video} muted playsInline />
      <i aria-hidden />
      <p role="status">{bad || 'Point it at the code on your computer'}</p>
      <button type="button" className="round" aria-label="Close the camera" onClick={onClose} autoFocus>
        <X strokeWidth={1.75} />
      </button>
    </div>,
    document.body,
  )
}
