import { useEffect, useMemo, useState } from 'react'
import { REVIEW_INTERVALS, todayKey } from '../../store/progress.js'
import { Link } from 'react-router-dom'
import { readSolvedLabs } from '../../store/labs.js'
import { solvedFailureIds, solvedPlatformLabIds, useLabProgress } from '../../store/lab-progress.js'
import { failureLink, platformLabLink } from '../../store/lab-groups.js'
import { labReviewOutcome, removeLabReview, scheduleSolved, useLabReview } from '../../store/lab-review.js'
import { askFor, dueLabel, failureCards, platformCards } from './lab-cards.js'

const FIRST_DUE = 8
const linkOf = (card) => (card.area === 'failure' ? failureLink(card.sysId, card.id) : platformLabLink(card.id))

// The lab data is large, so it loads only when the Review page shows the labs
function useLabData(area) {
  const [data, setData] = useState({ systems: null, labs: null })
  const wantFailures = area === 'all' || area === 'failure'
  const wantLabs = area === 'all' || area === 'platform'
  useEffect(() => {
    let live = true
    if (wantFailures && !data.systems)
      import('../../failure-lab/systems/index.js').then((m) => live && setData((d) => ({ ...d, systems: m.SYSTEMS })))
    if (wantLabs && !data.labs) import('../../lab/platform-labs.js').then((m) => live && setData((d) => ({ ...d, labs: m.PLATFORM_LABS })))
    return () => {
      live = false
    }
  }, [wantFailures, wantLabs, data.systems, data.labs])
  const loading = (wantFailures && !data.systems) || (wantLabs && !data.labs)
  return { ...data, loading }
}

export default function LabReview({ area }) {
  const { systems, labs, loading } = useLabData(area)
  // changes when a lab or a failure is solved, here or through a sync
  const { platform, failure } = useLabProgress()
  const labCount = platform.solved
  const failureCount = failure.solved
  const review = useLabReview()
  const today = todayKey()
  const [showAll, setShowAll] = useState(false)

  const cards = useMemo(() => {
    const out = []
    if (systems) out.push(...failureCards(systems, solvedFailureIds()))
    if (labs) {
      // the shared list of solved ids, with the time each was solved from the same store
      const at = readSolvedLabs()
      out.push(...platformCards(labs, Object.fromEntries(solvedPlatformLabIds().map((id) => [id, at[id]]))))
    }
    return out
    // the counts stand for the solved stores, which are read from storage
  }, [systems, labs, labCount, failureCount]) // eslint-disable-line react-hooks/exhaustive-deps

  // a solved lab joins the schedule the first time it is seen here
  useEffect(() => {
    if (cards.length) scheduleSolved(cards.map((c) => ({ key: c.key, day: c.solvedDay ?? null })))
  }, [cards])

  const shown = cards.filter((c) => area === 'all' || c.area === area)
  const items = shown
    .map((card) => ({ card, r: review[card.key] }))
    .filter(({ r }) => r && !r.done)
    .sort((a, b) => a.r.due.localeCompare(b.r.due) || a.card.title.localeCompare(b.card.title))
  const due = items.filter(({ r }) => r.due <= today)
  const upcoming = items.filter(({ r }) => r.due > today)
  const visible = showAll ? due : due.slice(0, FIRST_DUE)

  const what = area === 'failure' ? 'failures' : area === 'platform' ? 'labs' : 'labs and failures'
  if (loading) return <p className="muted small">Loading the solved {what}…</p>
  if (!shown.length)
    return (
      <>
        <h2 className="section-heading">Labs</h2>
        <div className="empty-row muted problem-table">
          Solve a lab in the <a href="#/platform-lab">Platform Lab</a> or a <a href="#/platform-lab?incidents">production failure</a> and it comes back here the next day.
        </div>
      </>
    )

  return (
    <>
      <h2 className="section-heading">
        Labs due now <span className="muted">({due.length})</span>
      </h2>
      {due.length ? (
        <div className="review-due">
          {visible.map(({ card, r }) =>
            card.area === 'failure' ? (
              <FailureCard key={card.key} card={card} r={r} today={today} />
            ) : (
              <PlatformCard key={card.key} card={card} r={r} today={today} />
            ),
          )}
          {due.length > visible.length && (
            <button className="btn btn-sm btn-ghost lr-more" onClick={() => setShowAll(true)}>
              Show all {due.length}
            </button>
          )}
        </div>
      ) : (
        <div className="empty-row muted problem-table">No solved {what} are due today.</div>
      )}

      <h2 className="section-heading">
        Labs coming up <span className="muted">({upcoming.length})</span>
      </h2>
      {upcoming.length ? (
        <ul className="lr-upcoming">
          {upcoming.map(({ card, r }) => (
            <li key={card.key}>
              <span className="lr-tag">{card.area === 'failure' ? 'Failure Lab' : 'Platform Lab'}</span>
              <Link to={linkOf(card)}>{card.title}</Link>
              <Stage r={r} today={today} />
              <button className="link-btn small" onClick={() => removeLabReview(card.key)}>
                remove
              </button>
            </li>
          ))}
        </ul>
      ) : (
        <div className="empty-row muted problem-table">Nothing else is scheduled.</div>
      )}
    </>
  )
}

function Stage({ r, today }) {
  return (
    <span className="review-meta small">
      <span className={r.due <= today ? 'warn-text' : 'muted'}>{dueLabel(r.due, today)}</span>
      <span className="muted">
        · step {r.step + 1} of {REVIEW_INTERVALS.length}
      </span>
    </span>
  )
}

function Options({ options, picked, isRight, onPick }) {
  return (
    <div className="lr-options">
      {options.map((label, i) => {
        const state = picked === null ? '' : isRight(i) ? ' right' : picked === i ? ' wrong' : ' faded'
        return (
          <button key={i} className={`lr-option${state}`} disabled={picked !== null} onClick={() => onPick(i)}>
            {label}
          </button>
        )
      })}
    </div>
  )
}

function FailureCard({ card, r, today }) {
  const [picked, setPicked] = useState(null)
  const right = card.options.findIndex((o) => o.ok)
  const ok = picked === right
  return (
    <div className="review-card lr-card">
      <div className="lr-head">
        <span className="lr-tag">Failure Lab · {card.system}</span>
        <b>{card.title}</b>
        {card.severity && <span className="lr-sev">{card.severity}</span>}
        <Stage r={r} today={today} />
      </div>
      <div className="lr-body">
        <p>{card.symptom}</p>
        {card.error && <pre className="lr-error">{card.error}</pre>}
        <p className="lr-question">What is the permanent fix, and where do you change it?</p>
        <Options options={card.options.map((o) => o.label)} picked={picked} isRight={(i) => i === right} onPick={setPicked} />
        {picked !== null && (
          <div className="lr-answer">
            <p className={ok ? 'lr-ok' : 'lr-no'}>
              <b>{ok ? 'Right.' : 'Not this one.'}</b> {card.options[picked].note}
            </p>
            {!ok && (
              <p>
                <b>The fix:</b> {card.options[right].label}. {card.options[right].note}
              </p>
            )}
            {(card.where || card.file) && (
              <p>
                <b>Where:</b> {card.where}
                {card.file && <code className="lr-file">{card.file}</code>}
              </p>
            )}
            {card.cause && (
              <p>
                <b>Cause:</b> {card.cause}
              </p>
            )}
            <div className="lr-runbook">
              <p className="lr-runbook-title">Runbook</p>
              {card.runbook.quick && (
                <p>
                  <b>Tonight:</b> {card.runbook.quick}
                </p>
              )}
              {card.runbook.permanent && (
                <p>
                  <b>For good:</b> {card.runbook.permanent}
                </p>
              )}
              {card.runbook.where.length > 0 && (
                <>
                  <p>
                    <b>Where to change it:</b>
                  </p>
                  <ul>
                    {card.runbook.where.map((w) => (
                      <li key={w}>{w}</li>
                    ))}
                  </ul>
                </>
              )}
              {card.runbook.prevent.length > 0 && (
                <>
                  <p>
                    <b>So it does not happen again:</b>
                  </p>
                  <ul>
                    {card.runbook.prevent.map((w) => (
                      <li key={w}>{w}</li>
                    ))}
                  </ul>
                </>
              )}
            </div>
          </div>
        )}
      </div>
      <div className="review-actions">
        <Link className="small" to={linkOf(card)}>
          Run it again in the Failure Lab
        </Link>
        {picked !== null && (
          <button className="btn btn-sm" onClick={() => labReviewOutcome(card.key, ok)}>
            {ok ? 'Next' : 'Next (back tomorrow)'}
          </button>
        )}
      </div>
    </div>
  )
}

function PlatformCard({ card, r, today }) {
  const ask = askFor(card, r.step)
  const [picked, setPicked] = useState(null)
  const [shown, setShown] = useState(false)
  const answered = ask ? picked !== null : shown
  const ok = ask && picked === ask.right
  return (
    <div className="review-card lr-card">
      <div className="lr-head">
        <span className="lr-tag">Platform Lab · {card.group}</span>
        <b>{card.title}</b>
        <Stage r={r} today={today} />
      </div>
      <div className="lr-body">
        <p>{card.scenario}</p>
        {ask ? (
          <>
            <p className="lr-question">
              {ask.title}: {ask.ask}
            </p>
            <Options options={ask.options} picked={picked} isRight={(i) => i === ask.right} onPick={setPicked} />
            {picked !== null && (
              <p className={ok ? 'lr-ok' : 'lr-no'}>
                <b>{ok ? 'Right.' : `The answer: ${ask.options[ask.right]}.`}</b> {ask.reason}
              </p>
            )}
          </>
        ) : (
          <p className="lr-question">Say the steps of this lab out loud and why they matter. Then show the answer.</p>
        )}
        {answered && (
          <div className="lr-answer">
            {!ask && card.steps.length > 0 && (
              <ol className="lr-steps">
                {card.steps.map((s, i) => (
                  <li key={i}>{s}</li>
                ))}
              </ol>
            )}
            {card.why && (
              <p>
                <b>Why:</b> {card.why}
              </p>
            )}
            {card.docs && (
              <p className="small">
                <a href={card.docs} target="_blank" rel="noreferrer">
                  MuleSoft documentation
                </a>
              </p>
            )}
          </div>
        )}
      </div>
      <div className="review-actions">
        <Link className="small" to={linkOf(card)}>
          Do the lab again
        </Link>
        {!answered && !ask && (
          <button className="btn btn-sm" onClick={() => setShown(true)}>
            Show the answer
          </button>
        )}
        {answered && ask && (
          <button className="btn btn-sm" onClick={() => labReviewOutcome(card.key, ok)}>
            {ok ? 'Next' : 'Next (back tomorrow)'}
          </button>
        )}
        {answered && !ask && (
          <>
            <span className="muted small">Did you have it?</span>
            <button className="btn btn-sm" onClick={() => labReviewOutcome(card.key, true)}>
              Got it
            </button>
            <button className="btn btn-sm btn-ghost" onClick={() => labReviewOutcome(card.key, false)}>
              Again
            </button>
          </>
        )}
      </div>
    </div>
  )
}
