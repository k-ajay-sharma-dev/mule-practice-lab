// "What went in, what came out" for one API call: the request on the left, the answer on the right (call-exchange.js).
// Used by Live trace and by Behind the screen.
import './callexchange.css'

const NOTE = {
  recorded: 'Both bodies are the real ones of this call.',
  built: 'The bodies are built from the real answer of this action for this panel: the lab keeps the status and time of this call, not its body.',
  none: 'The lab keeps only the status and the time of this call, not its body.',
}

function Headers({ list }) {
  if (!list.length) return null
  return (
    <dl className="cx-headers">
      {list.map(([k, v]) => (
        <div key={k}>
          <dt>{k}</dt>
          <dd>{v}</dd>
        </div>
      ))}
    </dl>
  )
}

export default function CallExchange({ data }) {
  const { request: q, response: r } = data
  return (
    <div className="cx" role="group" aria-label={`Request and response of ${q.line}`}>
      <div className="cx-grid">
        <section className="cx-side cx-req">
          <h5>
            Request <span className="cx-flow">{q.from} → {q.to}</span>
          </h5>
          <code className="cx-line">{q.line}</code>
          <Headers list={q.headers} />
          {q.body ? <pre className="cx-body">{q.body}</pre> : <p className="cx-none">No body: the answer depends on the path.</p>}
        </section>
        <span className="cx-arrow" aria-hidden="true">
          →
        </span>
        <section className={`cx-side cx-res${r.failed ? ' is-failed' : ''}`}>
          <h5>
            Response <span className="cx-flow">{q.to} → {q.from}</span>
          </h5>
          <code className="cx-line">
            {r.line}
            {r.ms != null && <span className="cx-ms"> · {r.ms} ms</span>}
          </code>
          <Headers list={r.headers} />
          {r.body ? <pre className="cx-body">{r.body}</pre> : <p className="cx-none">No body kept.</p>}
        </section>
      </div>
      <p className="cx-note">{NOTE[data.source]}</p>
    </div>
  )
}
