import Markdown from '../Markdown.jsx'
import '../../studio/tasks/task.css'

// The Anypoint Task view of a flow design problem, shown inside Studio while the requirement panel is hidden: the
// scenario on the left, the requirements on the right. They tick as on the Checks tab of the page.
export default function StudioTask({ problem, checks, shown, passed, graded, solved, hintFor, onCheck, canCheck, children }) {
  return (
    <div className="tk-root tk-flow">
      <div className="tk-head">
        <b className="tk-title">{problem.title}</b>
        <span className="tk-tag">{problem.id.toUpperCase()}</span>
        <span className="tk-spacer" />
        {checks.length > 0 && (
          <button type="button" className="btn btn-sm btn-primary" onClick={onCheck} disabled={!canCheck}>
            Check design
          </button>
        )}
      </div>
      <div className="tk-cols">
        <div className="tk-brief">
          <div className="tk-md">
            <Markdown>{problem.description}</Markdown>
            {children}
          </div>
        </div>
        <div className="tk-side">
          {solved && (
            <div className="tk-solved" role="status">
              <span>All requirements are met. Solved.</span>
            </div>
          )}
          {checks.length ? (
            <>
              <div className="tk-bar">
                <b className="tk-count">{shown ? `${passed} of ${checks.length} requirements met` : `${checks.length} requirements`}</b>
              </div>
              <ul className="tk-reqs" style={{ paddingLeft: 0 }}>
                {checks.map((c, i) => {
                  const r = shown?.[i]
                  return (
                    <li key={i} style={{ listStyle: 'none', color: r?.pass ? 'var(--st-ok, var(--green, #2e7d32))' : r && graded ? 'var(--st-error, #c62828)' : 'inherit' }}>
                      {r?.pass ? '✔' : r && graded ? '✗' : '○'} {c.label}
                      {/* the help stays after a requirement is met, to look back at how it was done */}
                      {hintFor && (
                        <details className="tk-how" open={graded && Boolean(r) && !r.pass ? true : undefined}>
                          <summary>{r?.pass ? 'How it was done' : 'How to do it'}</summary>
                          <div className="tk-how-part">{hintFor(i)}</div>
                        </details>
                      )}
                    </li>
                  )
                })}
              </ul>
            </>
          ) : (
            <p>This problem is self-assessed: design your flow, then compare it with the reference answer.</p>
          )}
        </div>
      </div>
    </div>
  )
}
