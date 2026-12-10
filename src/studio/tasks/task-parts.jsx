import { useMemo } from 'react'
import { systemsIn } from '../../flow/systems.js'

// The small checklist icon of the Task tab.
export function TaskIcon({ size = 16 }) {
  return (
    <svg width={size} height={size} viewBox="0 0 16 16" aria-hidden="true">
      <rect x="2" y="2" width="12" height="12" rx="2" fill="none" stroke="#2f7fd1" strokeWidth="1.300" />
      <path d="m4.800 8 2 2 4-4.200" fill="none" stroke="var(--st-ok, #2e7d32)" strokeWidth="1.600" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  )
}

// One circle for a requirement: grey (not yet), green check (met) or red cross (failed after Check my work).
function Mark({ state }) {
  if (state === 'pass') {
    return (
      <svg className="tk-mark" width="14" height="14" viewBox="0 0 14 14" aria-label="Met" role="img">
        <circle cx="7" cy="7" r="6" fill="#2e7d32" />
        <path d="m4 7.200 2 2 4-4.400" fill="none" stroke="#fff" strokeWidth="1.600" strokeLinecap="round" strokeLinejoin="round" />
      </svg>
    )
  }
  if (state === 'fail') {
    return (
      <svg className="tk-mark" width="14" height="14" viewBox="0 0 14 14" aria-label="Not met" role="img">
        <circle cx="7" cy="7" r="6" fill="#d32f2f" />
        <path d="m4.800 4.800 4.400 4.400m0-4.400-4.400 4.400" fill="none" stroke="#fff" strokeWidth="1.600" strokeLinecap="round" />
      </svg>
    )
  }
  return (
    <svg className="tk-mark" width="14" height="14" viewBox="0 0 14 14" aria-label="Not yet" role="img">
      <circle cx="7" cy="7" r="5.500" fill="none" stroke="#9aa0a6" strokeWidth="1.300" />
    </svg>
  )
}

// A group of requirements. results[i] is { pass } or undefined (nothing evaluated yet). hintFor(i) gives the one line hint.
function Group({ title, rows, results, checked, hintFor }) {
  if (!rows.length) return null
  return (
    <div className="tk-group">
      <div className="tk-group-title">{title}</div>
      <ul className="tk-list">
        {rows.map(({ check, index }) => {
          const pass = Boolean(results?.[index]?.pass)
          const state = pass ? 'pass' : checked && results ? 'fail' : 'idle'
          return (
            <li key={index} data-state={state}>
              <Mark state={state} />
              <span className="tk-line">
                <span className="tk-label">{check.label}</span>
                {state === 'fail' && <span className="tk-hint">{hintFor(index)}</span>}
                {state !== 'fail' && !/^Run:/.test(check.label) && (
                  <details className="tk-how">
                    <summary>{pass ? 'How it was done' : 'How to do it'}</summary>
                    <div className="tk-how-part">{hintFor(index)}</div>
                  </details>
                )}
              </span>
            </li>
          )
        })}
      </ul>
    </div>
  )
}

// The requirements: "How it is built" first, then "When it runs" (the simulator tests, labels start with "Run:").
export function Requirements({ checks, results, checked, hintFor }) {
  const { built, runs } = useMemo(() => {
    const built = []
    const runs = []
    checks.forEach((check, index) => (/^Run:/.test(check.label) ? runs : built).push({ check, index }))
    return { built, runs }
  }, [checks])
  return (
    <div className="tk-reqs">
      <Group title="How it is built" rows={built} results={results} checked={checked} hintFor={hintFor} />
      <Group title="When it runs" rows={runs} results={results} checked={checked} hintFor={hintFor} />
    </div>
  )
}

// The systems the task lets you call, as a compact list.
export function SystemsBrief({ design }) {
  const groups = useMemo(() => {
    const byKind = new Map()
    for (const s of design ? systemsIn(design) : []) byKind.set(s.kind, [...(byKind.get(s.kind) ?? []), s.name])
    return [...byKind]
  }, [design])
  if (!groups.length) return null
  return (
    <div className="tk-systems">
      <div className="tk-group-title">Systems you can call</div>
      <dl>
        {groups.map(([kind, names]) => (
          <div key={kind} className="tk-sys-row">
            <dt>{kind}</dt>
            <dd>
              {names.map((n) => (
                <code key={n}>{n}</code>
              ))}
            </dd>
          </div>
        ))}
      </dl>
    </div>
  )
}

export const clock = (ms) => {
  const s = Math.max(0, Math.round(ms / 1000))
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`
}
