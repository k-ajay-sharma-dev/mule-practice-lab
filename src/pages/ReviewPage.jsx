import { lazy, Suspense, useState } from 'react'
import { Link } from 'react-router-dom'
import { problemById } from '../data/problems.js'
import { REVIEW_INTERVALS, removeReview, reviewOutcome, todayKey, useProgress, useReview } from '../store/progress.js'
import { isDesign, sawAnswer } from '../study/independence.js'
import ProblemList from '../components/ProblemList.jsx'

import { AREAS, dueLabel as dueIn } from './review/lab-cards.js'
import './review/lab-review.css'

// the Platform Lab and Failure Lab cards, with their data, load only when this page shows them
const LabReview = lazy(() => import('./review/LabReview.jsx'))
const AREA_KEY = 'pl.review.area'

const dueLabel = (due) => dueIn(due, todayKey())

function readArea() {
  try {
    const a = localStorage.getItem(AREA_KEY)
    return AREAS.some(([k]) => k === a) ? a : 'all'
  } catch {
    return 'all'
  }
}

export default function ReviewPage() {
  const review = useReview()
  const progress = useProgress()
  const [area, setArea] = useState(readArea)
  const pickArea = (a) => {
    setArea(a)
    try {
      localStorage.setItem(AREA_KEY, a)
    } catch {
      // storage blocked: the filter resets on the next visit
    }
  }
  const showProblems = area === 'all' || area === 'problems'
  const today = todayKey()
  const items = Object.entries(review)
    .map(([id, r]) => ({ ...r, problem: problemById.get(id) }))
    .filter((r) => r.problem)
    .sort((a, b) => a.due.localeCompare(b.due))
  // design problems whose answer you opened come back first, to rebuild on the canvas without looking
  const toRebuild = (r) => isDesign(r.problem) && sawAnswer(progress[r.problem.id])
  const rebuild = items.filter((r) => r.due <= today && toRebuild(r))
  const due = items.filter((r) => r.due <= today && !toRebuild(r))
  const upcoming = items.filter((r) => r.due > today)
  const byId = new Map(items.map((r) => [r.problem.id, r]))

  const stage = (p) => {
    const r = byId.get(p.id)
    return (
      <span className="review-meta small">
        <span className={r.due <= today ? 'warn-text' : 'muted'}>{dueLabel(r.due)}</span>
        <span className="muted">
          · step {r.step + 1} of {REVIEW_INTERVALS.length}
        </span>
      </span>
    )
  }

  return (
    <div className="review-page">
      <p className="eyebrow">// spaced review</p>
      <h1>Review</h1>
      <p className="muted">
        Problems you missed, rated <b>Partial</b> or marked <b>Revisit</b> come back after{' '}
        {REVIEW_INTERVALS.join(', ')} days. Solve one again when it is due, or explain it out loud and mark it below,
        to push it further out. After the last step it leaves the list. Labs you solved in the Platform Lab and failures
        you solved in the Failure Lab come back on the same days, as a question with the lesson after it.
      </p>

      <div className="review-filters" role="group" aria-label="Show review items from">
        {AREAS.map(([key, label]) => (
          <button key={key} className={`chip-btn${area === key ? ' active' : ''}`} aria-pressed={area === key} onClick={() => pickArea(key)}>
            {label}
          </button>
        ))}
      </div>

      {showProblems && (
        <>

      {rebuild.length > 0 && (
        <>
          <h2 className="section-heading">
            Rebuild today <span className="muted">({rebuild.length})</span>
          </h2>
          <p className="muted small">
            You opened the answer to these. Open each one, press <b>Rebuild from memory</b> on the Scenario tab, and
            build it without looking. Passing the checks moves it along.
          </p>
          <div className="review-due">
            {rebuild.map((r) => (
              <div key={r.problem.id} className="review-card">
                <ProblemList items={[r.problem]} extra={stage} />
              </div>
            ))}
          </div>
        </>
      )}

      <h2 className="section-heading">
        Due now <span className="muted">({due.length})</span>
      </h2>
      {due.length ? (
        <div className="review-due">
          {due.map((r) => (
            <div key={r.problem.id} className="review-card">
              <ProblemList items={[r.problem]} extra={stage} />
              <div className="review-actions">
                <span className="muted small">Explained it without looking?</span>
                <button className="btn btn-sm" onClick={() => reviewOutcome(r.problem.id, true)}>
                  Got it
                </button>
                <button className="btn btn-sm btn-ghost" onClick={() => reviewOutcome(r.problem.id, false)}>
                  Again
                </button>
              </div>
            </div>
          ))}
        </div>
      ) : (
        <div className="empty-row muted problem-table">No problems due. Nice work. Keep solving new ones.</div>
      )}

      <h2 className="section-heading">
        Coming up <span className="muted">({upcoming.length})</span>
      </h2>
      <ProblemList
        items={upcoming.map((r) => r.problem)}
        extra={(p) => (
          <span className="review-meta small">
            {stage(p)}
            <button
              className="link-btn small"
              onClick={(e) => {
                e.preventDefault()
                removeReview(p.id)
              }}
            >
              remove
            </button>
          </span>
        )}
        empty="Nothing scheduled yet. Missed answers, Partial and Revisit ratings land here."
      />
        </>
      )}

      {area !== 'problems' && (
        <Suspense fallback={<p className="muted small">Loading the labs…</p>}>
          <LabReview area={area} />
        </Suspense>
      )}
      <p className="muted small">
        Tip: use <Link to="/flashcards">Flashcards</Link> for a quick daily warm-up on interview follow-ups.
      </p>
    </div>
  )
}
