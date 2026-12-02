// The Code and Pull requests tabs of brightmart-foods/orders-papi, laid out like GitHub. You edit files in the browser,
// then commit to main, which starts release.yml, or commit to a new branch and open a pull request that you merge later.
import { useState } from 'react'
import { APP, flowPath, flowXml } from '../../lab/pipeline-munit.js'
import { branchName, closePullRequest, commitToMain, diffCounts, gitOf, lineDiff, mergePullRequest, openPullRequest, OWNER, since } from '../../lab/git.js'

const when = (t, now) => (t < 0 ? now + t : t)
const Avatar = ({ who }) => (
  <span className={`gr-avatar${who === 'You' ? ' you' : ''}`} aria-hidden="true">
    {who === 'You' ? 'YO' : who.split(' ').map((w) => w[0]).join('')}
  </span>
)
const fileOrder = (p) => (p.startsWith('.github') ? 0 : p === 'pom.xml' ? 1 : p.startsWith('src/main') ? 2 : 3)

// `drafts` holds the edited files that are not committed yet; `onPush` gets { config, commit } for a commit on main
export function CodeTab({ config, setConfig, drafts, setDrafts, runs, onPush, onOpenRun, onLoadProject, StatusIcon }) {
  const [now] = useState(Date.now)
  const [picked, setPicked] = useState('.github/workflows/release.yml')
  const [editing, setEditing] = useState(false)
  const [history, setHistory] = useState(false)
  const [dialog, setDialog] = useState(null)
  const [note, setNote] = useState('')
  const g = gitOf(config)
  const munit = config.munit
  if (!munit)
    return (
      <section className="gh-box gh-pad" aria-label="Code">
        <h2 className="gh-h">{OWNER}/orders-papi</h2>
        <p className="gh-dim small">The lab has no copy of the project files yet. The pipeline uses the sample numbers in Workflow options until you clone the project.</p>
        <div>
          <button className="gh-btn gh-btn-green" onClick={onLoadProject}>
            Clone the project files
          </button>
        </div>
      </section>
    )
  const editable = Object.keys(munit.files).sort((a, b) => fileOrder(a) - fileOrder(b) || a.localeCompare(b))
  const flows = APP.map((f) => flowPath(f.file))
  const path = [...editable, ...flows].includes(picked) ? picked : editable[0]
  const readOnly = flows.includes(path)
  const text = readOnly ? flowXml(APP.find((f) => flowPath(f.file) === path).file) : (drafts[path] ?? munit.files[path] ?? '')
  const changed = Object.keys(drafts).filter((p) => drafts[p] !== munit.files[p])
  const statusOf = (c) => {
    const r = runs.find((x) => x.id === c.run)
    return r ? (!r.done ? 'running' : r.result === 'Failed' ? 'failed' : r.result === 'Passed' ? 'passed' : 'warned') : null
  }
  const last = g.commits[0]

  function commit(d) {
    const files = Object.fromEntries(changed.map((p) => [p, drafts[p]]))
    const t = Date.now()
    if (d.target === 'main') {
      const started = onPush(commitToMain(config, { files, message: d.message, description: d.description, t }))
      setNote(started ? '' : 'Committed to main. No run started, because a run is in progress. Use Run workflow when it ends.')
    } else {
      setConfig(openPullRequest(config, { files, title: d.message, description: d.description, branch: d.branch, t }))
      setNote(`Opened a pull request from ${d.branch}. Open the Pull requests tab to review and merge it.`)
    }
    setDrafts({})
    setEditing(false)
    setDialog(null)
  }

  return (
    <div className="gr-code">
      <div className="gr-bar">
        <span className="gh-btn gh-btn-sm gr-branch-btn">
          <span aria-hidden="true">⑂</span> main
        </span>
        <span className="gh-dim small">{1 + g.prs.filter((p) => p.status === 'open').length === 1 ? '1 branch' : `${1 + g.prs.filter((p) => p.status === 'open').length} branches`}</span>
        <span className="lab-grow" />
        {changed.length > 0 && (
          <>
            <span className="gh-dim small">
              {changed.length} changed {changed.length === 1 ? 'file' : 'files'}
            </span>
            <button className="gh-btn gh-btn-sm" onClick={() => (setDrafts({}), setEditing(false))}>
              Discard changes
            </button>
            <button className="gh-btn gh-btn-sm gh-btn-green" onClick={() => setDialog({ message: `Update ${changed[0].split('/').pop()}`, description: '', target: 'main', branch: branchName(config) })}>
              Commit changes...
            </button>
          </>
        )}
      </div>
      {note && (
        <p className="gr-flash small" role="status">
          {note}
        </p>
      )}
      <div className="gh-box">
        <div className="gr-last">
          <Avatar who={last.author} />
          <b>{last.author === 'You' ? 'you' : last.author}</b>
          <span className="gr-msg">{last.message}</span>
          {statusOf(last) && <StatusIcon status={statusOf(last)} />}
          <span className="lab-grow" />
          <span className="mono gh-dim small">{last.sha}</span>
          <span className="gh-dim small">{since(when(last.t, now), now)}</span>
          <button className="gh-btn gh-btn-sm" aria-pressed={history} onClick={() => setHistory(!history)}>
            🕒 {g.commits.length} commits
          </button>
        </div>
        {history ? (
          <ul className="gr-commits">
            {g.commits.map((c) => (
              <li key={c.sha}>
                <span className="gr-commit-main">
                  <b>{c.message}</b>
                  <span className="gh-dim small">
                    <Avatar who={c.author} /> {c.author === 'You' ? 'you' : c.author} committed {since(when(c.t, now), now)}
                    {c.files.length > 0 && ` · ${c.files.join(', ')}`}
                  </span>
                </span>
                {statusOf(c) && (
                  <button className="gr-check" title="Open the workflow run" onClick={() => onOpenRun(c.run)}>
                    <StatusIcon status={statusOf(c)} />
                  </button>
                )}
                <span className="mono small gr-sha">{c.sha}</span>
              </li>
            ))}
          </ul>
        ) : (
          <div className="gr-browser">
            <nav className="gr-tree" aria-label="Files">
              {[...editable, ...flows].map((f) => (
                <button key={f} className={`mono${f === path ? ' on' : ''}`} aria-current={f === path ? 'true' : undefined} onClick={() => (setPicked(f), setEditing(false))}>
                  <span aria-hidden="true">📄</span> {f}
                  {changed.includes(f) && <span className="gr-dot" title="Changed, not committed" />}
                </button>
              ))}
            </nav>
            <div className="gr-file">
              <div className="gr-file-head">
                <span className="mono small">{path}</span>
                <span className="lab-grow" />
                {readOnly ? (
                  <span className="gh-dim small">Read only in the lab</span>
                ) : (
                  <button className="gh-btn gh-btn-sm" aria-pressed={editing} onClick={() => setEditing(!editing)}>
                    {editing ? 'Preview' : '✎ Edit'}
                  </button>
                )}
              </div>
              {editing && !readOnly ? (
                <textarea className="gr-editor mono" aria-label={`Edit ${path}`} spellCheck={false} value={text} onChange={(e) => setDrafts({ ...drafts, [path]: e.target.value })} />
              ) : (
                <ol className="gr-lines mono">
                  {text.split('\n').map((l, i) => (
                    <li key={i}>{l || ' '}</li>
                  ))}
                </ol>
              )}
            </div>
          </div>
        )}
      </div>
      <p className="gh-dim small">release.yml runs on every push to main, and from Run workflow on the Actions tab. A commit straight to main starts it at once. A pull request starts it when you merge. The version it publishes comes from Workflow options: a second push with the same fixed version fails with 409, because Exchange never takes a stable version twice.</p>
      {dialog && <CommitDialog dialog={dialog} setDialog={setDialog} onCommit={commit} />}
    </div>
  )
}

function CommitDialog({ dialog: d, setDialog, onCommit }) {
  const set = (patch) => setDialog({ ...d, ...patch })
  const ok = d.message.trim() && (d.target === 'main' || /^[\w./-]+$/.test(d.branch.trim()))
  return (
    <div className="gr-modal-back" onMouseDown={(e) => e.target === e.currentTarget && setDialog(null)}>
      <div className="gr-modal" role="dialog" aria-modal="true" aria-label="Commit changes">
        <div className="gr-modal-head">
          <b>Commit changes</b>
          <button className="gr-x" aria-label="Close" onClick={() => setDialog(null)}>
            ✕
          </button>
        </div>
        <div className="gr-modal-body">
          <label className="gh-field">
            <span>Commit message</span>
            <input className="gh-input" value={d.message} onChange={(e) => set({ message: e.target.value })} />
          </label>
          <label className="gh-field">
            <span>Extended description</span>
            <textarea className="gh-input" rows={3} placeholder="Add an optional extended description..." value={d.description} onChange={(e) => set({ description: e.target.value })} />
          </label>
          <label className="gr-radio">
            <input type="radio" name="target" checked={d.target === 'main'} onChange={() => set({ target: 'main' })} />
            <span>
              Commit directly to the <code>main</code> branch
              <small className="gh-dim">The release workflow starts on the push.</small>
            </span>
          </label>
          <label className="gr-radio">
            <input type="radio" name="target" checked={d.target === 'branch'} onChange={() => set({ target: 'branch' })} />
            <span>
              Create a <b>new branch</b> for this commit and start a pull request
              <small className="gh-dim">main stays as it is until the pull request is merged.</small>
            </span>
          </label>
          {d.target === 'branch' && <input className="gh-input mono" aria-label="Branch name" value={d.branch} onChange={(e) => set({ branch: e.target.value })} />}
        </div>
        <div className="gr-modal-foot">
          <button className="gh-btn" onClick={() => setDialog(null)}>
            Cancel
          </button>
          <button className="gh-btn gh-btn-green" disabled={!ok} onClick={() => onCommit({ ...d, message: d.message.trim(), branch: d.branch.trim() })}>
            {d.target === 'main' ? 'Commit changes' : 'Propose changes'}
          </button>
        </div>
      </div>
    </div>
  )
}

const PR_BADGE = { open: ['Open', 'gr-open'], merged: ['Merged', 'gr-merged'], closed: ['Closed', 'gr-closed'] }

export function PullRequests({ config, setConfig, onPush }) {
  const [now] = useState(Date.now)
  const [openId, setOpenId] = useState(null)
  const [show, setShow] = useState('open')
  const g = gitOf(config)
  const pr = g.prs.find((p) => p.id === openId)
  if (pr) return <PullRequest pr={pr} now={now} back={() => setOpenId(null)} onMerge={() => onPush(mergePullRequest(config, pr.id, Date.now()))} onClose={() => setConfig(closePullRequest(config, pr.id, Date.now()))} />
  const list = g.prs.filter((p) => (show === 'open' ? p.status === 'open' : p.status !== 'open')).toReversed()
  return (
    <div className="gh-box">
      <div className="gh-box-head gr-pr-head">
        <button className={show === 'open' ? 'on' : ''} onClick={() => setShow('open')}>
          ◯ {g.prs.filter((p) => p.status === 'open').length} Open
        </button>
        <button className={show === 'closed' ? 'on' : ''} onClick={() => setShow('closed')}>
          ✓ {g.prs.filter((p) => p.status !== 'open').length} Closed
        </button>
      </div>
      {list.length === 0 && (
        <div className="gh-empty">
          <b>{show === 'open' ? 'There are no open pull requests.' : 'No closed pull requests.'}</b>
          <span className="gh-dim">Edit a file on the Code tab and choose Create a new branch when you commit.</span>
        </div>
      )}
      {list.map((p) => (
        <button key={p.id} className="gr-pr-row" onClick={() => setOpenId(p.id)}>
          <span className={`gr-pr-icon ${PR_BADGE[p.status][1]}`} aria-label={PR_BADGE[p.status][0]}>
            ⇄
          </span>
          <span>
            <b>{p.title}</b>
            <span className="gh-dim small">
              #{p.id} opened {since(p.t, now)} by you · {p.branch}
            </span>
          </span>
        </button>
      ))}
    </div>
  )
}

function PullRequest({ pr, now, back, onMerge, onClose }) {
  const [tab, setTab] = useState('conversation')
  const [confirm, setConfirm] = useState(false)
  const diffs = Object.keys(pr.files).map((p) => [p, lineDiff(pr.base[p] ?? '', pr.files[p])])
  const total = diffs.reduce((n, [, d]) => ({ added: n.added + diffCounts(d).added, removed: n.removed + diffCounts(d).removed }), { added: 0, removed: 0 })
  const [label, cls] = PR_BADGE[pr.status]
  return (
    <div className="gr-pr">
      <button className="gh-back" onClick={back}>
        ← Pull requests
      </button>
      <h2 className="gr-pr-title">
        {pr.title} <span className="gh-dim">#{pr.id}</span>
      </h2>
      <p className="gr-pr-meta">
        <span className={`gr-state ${cls}`}>⇄ {label}</span>
        <span className="small">
          <b>you</b> {pr.status === 'merged' ? 'merged' : 'wants to merge'} 1 commit into <code>main</code> from <code>{pr.branch}</code>
        </span>
      </p>
      <div className="gr-pr-tabs" role="tablist">
        <button role="tab" aria-selected={tab === 'conversation'} onClick={() => setTab('conversation')}>
          Conversation
        </button>
        <button role="tab" aria-selected={tab === 'files'} onClick={() => setTab('files')}>
          Files changed <span className="gr-count">{diffs.length}</span>
        </button>
        <span className="lab-grow" />
        <span className="small">
          <span className="gr-add">+{total.added}</span> <span className="gr-del">−{total.removed}</span>
        </span>
      </div>
      {tab === 'conversation' ? (
        <>
          <div className="gh-box gr-comment">
            <div className="gr-comment-head small">
              <b>you</b> commented {since(pr.t, now)}
            </div>
            <p>{pr.description || <span className="gh-dim">No description provided.</span>}</p>
          </div>
          <div className="gh-box gr-merge">
            {pr.status === 'open' ? (
              <>
                <p>
                  <b>✓ This branch has no conflicts with the base branch.</b>
                  <br />
                  <span className="gh-dim small">Merging writes the changes to main, and the push to main starts release.yml: build, MUnit, publish and deploy.</span>
                </p>
                <div className="gr-row">
                  {confirm ? (
                    <>
                      <button className="gh-btn gh-btn-green" onClick={onMerge}>
                        Confirm merge
                      </button>
                      <button className="gh-btn" onClick={() => setConfirm(false)}>
                        Cancel
                      </button>
                    </>
                  ) : (
                    <button className="gh-btn gh-btn-green" onClick={() => setConfirm(true)}>
                      Merge pull request
                    </button>
                  )}
                  <span className="lab-grow" />
                  <button className="gh-btn" onClick={onClose}>
                    Close pull request
                  </button>
                </div>
              </>
            ) : (
              <p>
                <b>{pr.status === 'merged' ? `Pull request merged as ${pr.mergeSha}.` : 'This pull request was closed without a merge.'}</b>
              </p>
            )}
          </div>
        </>
      ) : (
        diffs.map(([p, lines]) => (
          <div key={p} className="gh-box">
            <div className="gh-box-head mono small">
              {p} <span className="gr-add">+{diffCounts(lines).added}</span> <span className="gr-del">−{diffCounts(lines).removed}</span>
            </div>
            <table className="gr-diff mono">
              <tbody>
                {lines.map((l, i) => (
                  <tr key={i} className={l.type === '+' ? 'gr-d-add' : l.type === '-' ? 'gr-d-del' : ''}>
                    <td className="gr-ln">{l.old ?? ''}</td>
                    <td className="gr-ln">{l.now ?? ''}</td>
                    <td className="gr-d-sign">{l.type}</td>
                    <td className="gr-d-text">{l.text}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ))
      )}
    </div>
  )
}
