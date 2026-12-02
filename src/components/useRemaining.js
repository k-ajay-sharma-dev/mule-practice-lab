import { useEffect, useState } from 'react'
import { endMs } from '../quiz/pause.js'

// Milliseconds left in a timed session. Measured against the start time and the time spent paused, so a sleeping
// tab cannot stretch it, and it stands still while the session is paused.
export default function useRemaining(session) {
  const [now, setNow] = useState(Date.now())
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 1000)
    return () => clearInterval(t)
  }, [])
  return Math.max(0, endMs(session, now) - now)
}
