// A few words at the bottom of the screen for a moment.
import { useEffect, useState } from 'react'

let tell: (text: string) => void = () => {}
/** Says it, over whatever is there. */
export const say = (text: string) => tell(text)

export function Toast() {
  const [said, setSaid] = useState<{ text: string; n: number } | null>(null)
  useEffect(() => {
    let n = 0
    tell = text => setSaid({ text, n: ++n })
    return () => void (tell = () => {})
  }, [])
  useEffect(() => {
    if (!said) return
    const t = setTimeout(() => setSaid(null), 3200)
    return () => clearTimeout(t)
  }, [said])
  return (
    <div className="said-room" role="status">
      {said && (
        <div key={said.n} className="said">
          {said.text}
        </div>
      )}
    </div>
  )
}
