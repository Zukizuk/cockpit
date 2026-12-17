// What the orb's face shows: one mood at a time, the most pressing first. Done is a happy look for a moment after an
// answer lands, before it goes back to resting.
export type Mood = 'idle' | 'listening' | 'waking' | 'thinking' | 'working' | 'speaking' | 'attention' | 'done' | 'off'

/** How long the orb looks pleased after an answer lands. */
export const DONE_FOR = 2_400

export type MoodOf = {
  /** not installed or not signed in */
  off: boolean
  /** an Allow, or a question, waits on you */
  needsYou: boolean
  /** working, nothing back yet */
  waking: boolean
  /** its words are still coming in */
  speaking: boolean
  /** on a step (a tool) */
  stepping: boolean
  working: boolean
  /** the chat is open and the line to type in has focus */
  listening: boolean
  /** when the last answer landed (0: none) */
  answeredAt: number
  now: number
}

export const orbMood = (s: MoodOf): Mood =>
  s.off ? 'off'
  : s.needsYou ? 'attention'
  : s.waking ? 'waking'
  : s.speaking ? 'speaking'
  : s.stepping ? 'working'
  : s.working ? 'thinking'
  : s.listening ? 'listening'
  : s.answeredAt && s.now - s.answeredAt < DONE_FOR ? 'done'
  : 'idle'

/** When the turn ended, as seen here: now, the moment working stops; otherwise what it was. (Timed here, not from
 *  the answer's own time: that is when its first words came, and a long reply streams for longer than DONE_FOR.
 *  A page opened after the turn never saw it work, so it shows no done.) */
export const turnEnd = (wasWorking: boolean, working: boolean, endedAt: number, now: number) => (wasWorking && !working ? now : endedAt)

/** When done starts: the end of a turn that gave an answer and didn't end in an error (0: no done). */
export const answeredAt = (endedAt: number, answered: boolean, failed: boolean) => (answered && !failed ? endedAt : 0)
