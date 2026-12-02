import { pausedMs } from '../quiz/pause.js'

// The setup choice: allow a Pause button during the round.
export function AllowPause({ value, onChange, noun }) {
  return (
    <label className="exam-details small muted">
      <input type="checkbox" checked={value} onChange={(e) => onChange(e.target.checked)} />
      Allow pause: a Pause button stops the clock during the {noun}, and the questions hide until you resume
    </label>
  )
}

// The Pause button for the bar of a running round.
export function PauseButton({ session, onPause }) {
  if (!session.allowPause) return null
  return (
    <button className="btn btn-sm" onClick={onPause}>
      Pause
    </button>
  )
}

const fmt = (ms) => {
  const m = Math.floor(ms / 60000)
  return m ? `${m} min` : `${Math.floor(ms / 1000)} s`
}

// Shown in place of the questions while paused.
export function PausedPanel({ session, remaining, onResume, noun }) {
  const mins = Math.floor(remaining / 60000)
  const secs = Math.floor((remaining % 60000) / 1000)
  return (
    <div className="mock-page paused-panel" role="status">
      <p className="eyebrow">// paused</p>
      <h1>The {noun} is paused</h1>
      <p className="muted">
        The clock is stopped at{' '}
        <b className="mono">
          {String(mins).padStart(2, '0')}:{String(secs).padStart(2, '0')}
        </b>{' '}
        left. The questions are hidden until you resume. Your answers are saved, and you can resume on any device where you are signed in.
      </p>
      <p className="muted small">
        Paused {session.pauses ?? 1} {(session.pauses ?? 1) === 1 ? 'time' : 'times'}, {fmt(pausedMs(session))} in all.
      </p>
      <button className="btn btn-primary" onClick={onResume}>
        Resume
      </button>
    </div>
  )
}
