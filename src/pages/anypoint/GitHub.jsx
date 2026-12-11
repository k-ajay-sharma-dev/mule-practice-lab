// GitHub in the console, in the style of github.com: the organization brightmart-foods with one repository per Mule
// application. Code shows what a Mule repository holds around the flows (README, POM, properties, the release
// workflow), Actions shows a run for every deploy, and you work the way the team does: a branch named after the Jira
// ticket, a pull request, a review, a merge. No code is written in the lab.
import { useState } from 'react'
import '../lab/platform-skin.css'
import SecretsPipeline, { RunLog } from './SecretsPipeline.jsx'
import { deploySecrets, secretKeysOf } from '../../lab/brightmart-secrets.js'
import './skins/github-actions.css'
import { dayText } from '../../lab/platform.js'
import * as gh from '../../lab/github.js'
import { since } from '../../lab/git.js'

const Mark = ({ status }) => {
  const [sign, cls, label] = { passed: ['✓', 'ok', 'Success'], failed: ['✕', 'bad', 'Failure'], running: ['●', 'run', 'In progress'], waiting: ['●', 'wait', 'Waiting'] }[status] ?? ['●', 'wait', status]
  return (
    <span className={`ghc-mark ghc-${cls}`} role="img" aria-label={label} title={label}>
      {sign}
    </span>
  )
}
const Who = ({ name }) => <span className={`gr-avatar${name === 'You' ? ' you' : ''}`} aria-hidden="true">{name === 'You' ? 'YO' : name.split(' ').map((w) => w[0]).join('')}</span>

export default function GitHub({ state, update, place, go }) {
  const [repoName, setRepoName] = useState(null)
  const [find, setFind] = useState('')
  const repos = gh.reposOf(state)
  const repo = repos.find((r) => r.name === repoName)
  return (
    <main className="pc-main ghc-app">
      <div className="gh gha-skin lab-skin-light ghc-frame">
        {place?.page === 'Secrets' ? (
          <>
            <OrgHeader repos={repos.length} on="Secrets" go={(next) => (setRepoName(null), go?.(next))} />
            <div className="ghc-page">
              <SecretsPipeline state={state} update={update} go={go} />
            </div>
          </>
        ) : repo ? (
          <Repo key={repo.name} state={state} update={update} repo={repo} back={() => setRepoName(null)} />
        ) : (
          <>
            <OrgHeader repos={repos.length} go={go} />
            <div className="ghc-page">
              <input className="gh-input ghc-find" type="search" aria-label="Find a repository" placeholder="Find a repository..." value={find} onChange={(e) => setFind(e.target.value)} />
              {repos.length === 0 && <p className="gh-dim">No repositories yet. Each application deployed in Runtime Manager has one.</p>}
              <ul className="ghc-repos">
                {repos
                  .filter((r) => r.name.includes(find.trim().toLowerCase()))
                  .map((r) => {
                    const last = gh.commitsOf(state, r)[0]
                    return (
                      <li key={r.name}>
                        <button type="button" className="ghc-repo-link" onClick={() => setRepoName(r.name)}>
                          {r.name}
                        </button>
                        <span className="gh-pill">Private</span>
                        <p className="gh-dim small">Mule 4 application. Runs in {r.apps.map((a) => a.env).join(' and ') || 'no environment yet'}.</p>
                        <span className="gh-dim small">
                          <span className="ghc-lang" aria-hidden="true" /> Mule · Updated {since(last.t, state.clock)}
                        </span>
                      </li>
                    )
                  })}
              </ul>
            </div>
          </>
        )}
      </div>
    </main>
  )
}

function OrgHeader({ repos, on = 'Repositories', go }) {
  const tab = (name, page, text) => (
    <button type="button" className={`gh-tab gr-tab${on === name ? ' gh-tab-on' : ''}`} aria-current={on === name ? 'page' : undefined} onClick={() => go?.(page ? { page } : {})}>
      {text}
    </button>
  )
  return (
    <header className="gh-repo">
      <div className="gh-repo-title">
        <span className="ghc-org" aria-hidden="true">
          BF
        </span>
        <b>{gh.ORG}</b>
      </div>
      <nav className="gh-tabs" aria-label="Organization">
        {tab('Repositories', null, `Repositories ${repos}`)}
        {tab('Secrets', 'Secrets', 'Secrets pipeline')}
        <span className="gh-tab">People 4</span>
        <span className="gh-tab">Settings</span>
      </nav>
    </header>
  )
}

function Repo({ state, update, repo, back }) {
  const [tab, setTab] = useState('code')
  const mine = state.github?.repos?.[repo.name] ?? { branches: [], prs: [] }
  const open = mine.prs.filter((p) => p.status === 'open').length
  return (
    <>
      <header className="gh-repo">
        <div className="gh-repo-title">
          <button type="button" className="ghc-crumb gh-owner" onClick={back}>
            {gh.ORG}
          </button>
          <span className="gh-slash">/</span>
          <b>{repo.name}</b>
          <span className="gh-pill">Private</span>
        </div>
        <nav className="gh-tabs" aria-label="Repository">
          {[
            ['code', 'Code'],
            ['pulls', 'Pull requests'],
            ['actions', 'Actions'],
            ['settings', 'Settings'],
          ].map(([k, label]) => (
            <button key={k} type="button" className={`gh-tab gr-tab${tab === k ? ' gh-tab-on' : ''}`} aria-current={tab === k ? 'page' : undefined} onClick={() => setTab(k)}>
              {label}
              {k === 'pulls' && open > 0 && <span className="gr-count">{open}</span>}
            </button>
          ))}
        </nav>
      </header>
      <div className="ghc-page">
        {tab === 'code' && <Code state={state} update={update} repo={repo} mine={mine} openPulls={() => setTab('pulls')} />}
        {tab === 'pulls' && <Pulls state={state} update={update} repo={repo} mine={mine} />}
        {tab === 'actions' && <Actions state={state} update={update} repo={repo} />}
        {tab === 'settings' && <Settings />}
      </div>
    </>
  )
}

// ---------- Code ----------

function Code({ state, update, repo, mine, openPulls }) {
  const [file, setFile] = useState(null)
  const [history, setHistory] = useState(false)
  const [branchForm, setBranchForm] = useState(null)
  const [message, setMessage] = useState(null) // null keeps the message that follows the ticket in the branch name
  const [error, setError] = useState('')
  const key = branchForm ? gh.ticketIn(branchForm) : null
  const shownMessage = message ?? (key ? `${key}: ` : '')
  const [compare, setCompare] = useState(null) // the branch of a pull request being written
  const files = gh.filesOf(state, repo)
  const commits = gh.commitsOf(state, repo)
  const last = commits[0]
  const fresh = mine.branches.filter((b) => !mine.prs.some((p) => p.branch === b.name && p.status === 'open'))
  if (compare) return <NewPull state={state} update={update} repo={repo} branch={compare} done={() => (setCompare(null), openPulls())} cancel={() => setCompare(null)} />
  if (file !== null)
    return (
      <div className="gh-box">
        <div className="gr-file-head">
          <button type="button" className="pc-link" onClick={() => setFile(null)}>
            {repo.name}
          </button>
          <span className="mono small">/ {file}</span>
        </div>
        <ol className="gr-lines mono">
          {files[file].split('\n').map((l, i) => (
            <li key={i}>{l || ' '}</li>
          ))}
        </ol>
      </div>
    )
  return (
    <div className="gr-code">
      {fresh.map((b) => (
        <div key={b.name} className="ghc-push">
          <span>
            <b className="mono">{b.name}</b> had recent pushes{since(b.t, state.clock) === 'now' ? '' : ` ${since(b.t, state.clock)}`}
          </span>
          <button type="button" className="gh-btn gh-btn-sm gh-btn-green" onClick={() => setCompare(b.name)}>
            Compare &amp; pull request
          </button>
        </div>
      ))}
      <div className="gr-bar">
        <span className="gh-btn gh-btn-sm gr-branch-btn">⑂ main</span>
        <span className="gh-dim small">
          {1 + mine.branches.length} {mine.branches.length ? 'branches' : 'branch'}
        </span>
        <span className="lab-grow" />
        {branchForm === null ? (
          <button type="button" className="gh-btn gh-btn-sm" onClick={() => (setBranchForm(''), setMessage(null), setError(''))}>
            New branch
          </button>
        ) : (
          <span className="ghc-new-branch">
            <input
              className="gh-input mono"
              aria-label="Branch name"
              placeholder="BM-142-short-name"
              autoFocus
              value={branchForm}
              onChange={(e) => setBranchForm(e.target.value)}
              onKeyDown={(e) => e.key === 'Escape' && setBranchForm(null)}
            />
            <input
              className="gh-input ghc-commit-msg"
              aria-label="Commit message"
              placeholder="BM-142: what you changed"
              value={shownMessage}
              onChange={(e) => setMessage(e.target.value)}
              onKeyDown={(e) => e.key === 'Escape' && setBranchForm(null)}
            />
            <button
              type="button"
              className="gh-btn gh-btn-sm gh-btn-green"
              onClick={() => {
                const why = gh.branchError(state, repo.name, branchForm) ?? gh.commitError(shownMessage.replace(/^[A-Z][A-Z0-9]+-\d+:\s*$/, ''))
                if (why) return setError(why)
                update((s) => gh.createBranch(s, repo.name, branchForm, shownMessage))
                setBranchForm(null)
                setError('')
              }}
            >
              Create branch and commit
            </button>
            <button type="button" className="gh-btn gh-btn-sm" onClick={() => setBranchForm(null)}>
              Cancel
            </button>
          </span>
        )}
      </div>
      {error && (
        <p className="ghc-error" role="alert">
          {error}
        </p>
      )}
      {branchForm !== null && <p className="gh-dim small">Name the branch after the Jira ticket, such as BM-142-vendor-password. Start the commit message with the ticket key too, as in BM-142: Update the vendor password. Jira then shows the branch and the commit on the ticket.</p>}
      <div className="gh-box">
        <div className="gr-last">
          <Who name={last.author} />
          <b>{last.author === 'You' ? 'you' : last.author}</b>
          <span className="gr-msg">{last.message}</span>
          <span className="lab-grow" />
          <span className="mono gh-dim small">{last.sha}</span>
          <span className="gh-dim small">{since(last.t, state.clock)}</span>
          <button type="button" className="gh-btn gh-btn-sm" aria-pressed={history} onClick={() => setHistory(!history)}>
            🕒 {commits.length} {commits.length === 1 ? 'commit' : 'commits'}
          </button>
        </div>
        {history ? (
          <ul className="gr-commits">
            {commits.map((c) => (
              <li key={c.sha}>
                <span className="gr-commit-main">
                  <b>{c.message}</b>
                  <span className="gh-dim small">
                    <Who name={c.author} /> {c.author === 'You' ? 'you' : c.author} committed on {dayText(c.t)}
                  </span>
                </span>
                <span className="mono small gr-sha">{c.sha}</span>
              </li>
            ))}
          </ul>
        ) : (
          <table className="ghc-files">
            <tbody>
              {Object.entries(files).map(([path, text]) => (
                <tr key={path}>
                  <td>
                    {text === null ? (
                      <span className="mono">
                        <span aria-hidden="true">📁</span> {path}
                      </span>
                    ) : (
                      <button type="button" className="pc-link mono" onClick={() => setFile(path)}>
                        <span aria-hidden="true">📄</span> {path}
                      </button>
                    )}
                  </td>
                  <td className="gh-dim small">{text === null ? (path.includes('test') ? 'The MUnit suites' : 'The flows of the application') : path.endsWith('.yaml') ? 'Properties of the environment' : path.includes('workflows') ? 'The release pipeline' : ''}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
      <div className="gh-box">
        <div className="gh-box-head small">README.md</div>
        <Readme text={files['README.md']} />
      </div>
    </div>
  )
}

function Readme({ text }) {
  return (
    <div className="ghc-readme">
      {text.split('\n').map((l, i) => {
        if (l.startsWith('# ')) return <h2 key={i}>{l.slice(2)}</h2>
        if (l.startsWith('## ')) return <h3 key={i}>{l.slice(3)}</h3>
        if (/^(- |\d+\. )/.test(l)) return <p key={i} className="ghc-li">{l}</p>
        return l ? <p key={i}>{l}</p> : null
      })}
    </div>
  )
}

// ---------- Pull requests ----------

function NewPull({ update, repo, branch, done, cancel }) {
  const key = gh.ticketIn(branch)
  const [title, setTitle] = useState(key ? `${key}: ${branch.slice(key.length + 1).replace(/[-_]/g, ' ')}`.trim() : branch.replace(/[-_]/g, ' '))
  const [body, setBody] = useState(key ? `Jira: ${key}\n\nWhat changes:\n\nHow it was tested:\n` : '')
  return (
    <div className="gh-box gh-pad ghc-newpr">
      <h2 className="gh-h">Open a pull request</h2>
      <p className="small">
        <span className="mono ghc-ref">main</span> ← <span className="mono ghc-ref">{branch}</span> <span className="gr-open">✓ Able to merge.</span>
      </p>
      <label className="gh-field">
        <span>Title</span>
        <input className="gh-input" value={title} onChange={(e) => setTitle(e.target.value)} />
      </label>
      <label className="gh-field">
        <span>Description</span>
        <textarea className="gh-input" rows={6} value={body} onChange={(e) => setBody(e.target.value)} />
      </label>
      <div className="gr-row ghc-row">
        <button
          type="button"
          className="gh-btn gh-btn-green"
          disabled={!title.trim()}
          onClick={() => {
            update((s) => gh.openPullRequest(s, repo.name, { branch, title, body }))
            done()
          }}
        >
          Create pull request
        </button>
        <button type="button" className="gh-btn" onClick={cancel}>
          Cancel
        </button>
      </div>
    </div>
  )
}

function Pulls({ state, update, repo, mine }) {
  const [openId, setOpenId] = useState(null)
  const [show, setShow] = useState('open')
  const pr = mine.prs.find((p) => p.id === openId)
  if (pr) return <Pull state={state} update={update} repo={repo} pr={pr} back={() => setOpenId(null)} />
  const list = mine.prs.filter((p) => (show === 'open' ? p.status === 'open' : p.status !== 'open')).toReversed()
  return (
    <div className="gh-box">
      <div className="gh-box-head gr-pr-head">
        <button className={show === 'open' ? 'on' : ''} onClick={() => setShow('open')}>
          ◯ {mine.prs.filter((p) => p.status === 'open').length} Open
        </button>
        <button className={show === 'closed' ? 'on' : ''} onClick={() => setShow('closed')}>
          ✓ {mine.prs.filter((p) => p.status !== 'open').length} Closed
        </button>
      </div>
      {list.length === 0 && (
        <div className="gh-empty">
          <b>{show === 'open' ? 'There are no open pull requests.' : 'No closed pull requests.'}</b>
          <span className="gh-dim">Create a branch on the Code tab, then open a pull request from it.</span>
        </div>
      )}
      {list.map((p) => (
        <button key={p.id} className="gr-pr-row" onClick={() => setOpenId(p.id)}>
          <span className={`gr-pr-icon gr-${p.status}`}>⇄</span>
          <span>
            <b>{p.title}</b>
            <span className="gh-dim small">
              #{p.id} opened {since(p.t, state.clock)} by you · {p.reviews.length ? 'Approved' : 'Review required'}
            </span>
          </span>
        </button>
      ))}
    </div>
  )
}

function Pull({ state, update, repo, pr, back }) {
  const [confirm, setConfirm] = useState(false)
  const [error, setError] = useState('')
  const approved = pr.reviews.some((x) => x.state === 'approved')
  const label = { open: 'Open', merged: 'Merged', closed: 'Closed' }[pr.status]
  const sbx = repo.apps.find((a) => a.env === 'Sandbox')
  const pushed = pr.commits ?? state.github?.repos?.[repo.name]?.branches?.find((b) => b.name === pr.branch)?.commits ?? []
  const run = pr.status === 'merged' ? gh.runsOf(state, repo).find((r) => r.title.startsWith(`Merge pull request #${pr.id} `)) : null
  return (
    <div className="gr-pr">
      <button className="gh-back" onClick={back}>
        ← Pull requests
      </button>
      <h2 className="gr-pr-title">
        {pr.title} <span className="gh-dim">#{pr.id}</span>
      </h2>
      <p className="gr-pr-meta">
        <span className={`gr-state gr-${pr.status}`}>⇄ {label}</span>
        <span className="small">
          <b>you</b> {pr.status === 'merged' ? 'merged' : 'want to merge'} into <code>main</code> from <code>{pr.branch}</code>
        </span>
      </p>
      <div className="gh-box gr-comment">
        <div className="gr-comment-head small">
          <b>you</b> commented {since(pr.t, state.clock)}
        </div>
        <p className="ghc-pre">{pr.body || <span className="gh-dim">No description provided.</span>}</p>
      </div>
      {pushed.length > 0 && (
        <ul className="gh-box gr-commits">
          {pushed.map((c) => (
            <li key={c.sha}>
              <span className="gr-commit-main">
                <b>{c.message}</b>
                <span className="gh-dim small">
                  <Who name={c.author} /> you committed {since(c.t, state.clock)}
                </span>
              </span>
              <span className="mono small gr-sha">{c.sha}</span>
            </li>
          ))}
        </ul>
      )}
      {pr.reviews.map((r, i) => (
        <div key={i} className="gh-box gr-comment">
          <div className="gr-comment-head small">
            <b>{r.by}</b> approved these changes
          </div>
          <p>Looks good to me. The build is green and the ticket is linked.</p>
        </div>
      ))}
      <div className="gh-box gr-merge">
        <ul className="ghc-checks">
          <li>
            <Mark status={approved ? 'passed' : 'waiting'} /> {approved ? `Changes approved by ${gh.REVIEWER}` : 'Review required: at least 1 approving review is required by the rule on main'}
            {!approved && pr.status === 'open' && (
              <button type="button" className="gh-btn gh-btn-sm" onClick={() => (update((s) => gh.approve(s, repo.name, pr.id)), setError(''))}>
                Request review from {gh.REVIEWER}
              </button>
            )}
          </li>
          <li>
            <Mark status="passed" /> All checks have passed: Release / build (pull_request)
          </li>
        </ul>
        {pr.status === 'open' ? (
          <div className="gr-row ghc-row">
            {confirm ? (
              <>
                <p className="ghc-warn small">
                  {sbx
                    ? `Merging runs the release: ${sbx.name} is deployed to Sandbox again as a new configuration and restarts. Lab steps that count from its last deploy, such as test calls or watched runs, need doing again afterwards.`
                    : `No application of ${repo.name} runs in Sandbox, so the release has nothing to deploy.`}
                </p>
                <button type="button" className="gh-btn gh-btn-green" onClick={() => update((s) => gh.merge(s, repo.name, pr.id))}>
                  Confirm merge
                </button>
                <button type="button" className="gh-btn" onClick={() => setConfirm(false)}>
                  Cancel
                </button>
              </>
            ) : (
              <button
                type="button"
                className={`gh-btn${approved ? ' gh-btn-green' : ''}`}
                onClick={() => {
                  const why = gh.mergeError(pr)
                  if (why) return setError(why)
                  setConfirm(true)
                }}
              >
                Merge pull request
              </button>
            )}
            <span className="lab-grow" />
            <button type="button" className="gh-btn" onClick={() => update((s) => gh.closePr(s, repo.name, pr.id))}>
              Close pull request
            </button>
          </div>
        ) : (
          <>
            <p>
              <b>{pr.status === 'merged' ? `Merged into main on ${dayText(pr.merged)}. The branch was deleted.` : 'Closed without a merge.'}</b>
            </p>
            {run && (
              <ul className="ghc-checks">
                {run.jobs.map(([name, status]) => (
                  <li key={name}>
                    <Mark status={status} /> Release / {name}
                  </li>
                ))}
                <li className="gh-dim small">{run.note}</li>
              </ul>
            )}
          </>
        )}
        {error && (
          <p className="ghc-error" role="alert">
            {error}
          </p>
        )}
      </div>
    </div>
  )
}

// ---------- Actions and Settings ----------

function Actions({ state, update, repo }) {
  const [openId, setOpenId] = useState(null)
  const runs = gh.runsOf(state, repo)
  const run = runs.find((r) => r.id === openId)
  if (run)
    return (
      <div className="gr-pr">
        <button className="gh-back" onClick={() => setOpenId(null)}>
          ← All workflows
        </button>
        <h2 className="gr-pr-title">
          <Mark status={run.status} /> {run.title}
        </h2>
        <p className="gh-dim small">
          Release · triggered via {run.event} · {dayText(run.t)}
        </p>
        <div className="gh-box">
          <ul className="ghc-jobs">
            {run.jobs.map(([name, status]) => (
              <li key={name}>
                <Mark status={status} /> <span className="mono">{name}</span>
              </li>
            ))}
          </ul>
          <p className="ghc-note small">{run.note}</p>
        </div>
      </div>
    )
  const names = [...new Set(repo.apps.filter((a) => secretKeysOf(state, a).length).map((a) => a.name))]
  const secretRuns = (state.secretRuns ?? []).filter((r) => names.includes(r.app))
  return (
    <>
    {names.length > 0 && (
      <div className="gh-box gh-pad">
        <button type="button" className="gh-btn gh-btn-green" onClick={() => update((s) => names.reduce((next, app) => deploySecrets(next, { app }).state, s))}>
          Deploy secrets from Key Vault
        </button>{' '}
        <span className="gh-dim small">.github/workflows/deploy-secrets.yml, for this application only</span>
      </div>
    )}
    {secretRuns.map((r, i) => (
      <RunLog key={r.id} run={r} open={i === 0} />
    ))}
    <div className="gh-box">
      <div className="gh-box-head">
        {runs.length} workflow {runs.length === 1 ? 'run' : 'runs'} · .github/workflows/release.yml
      </div>
      {runs.map((r) => (
        <button key={r.id + r.t} className="gh-run-row" onClick={() => setOpenId(r.id)}>
          <Mark status={r.status} />
          <span className="gh-run-main">
            <b>{r.title}</b>
            <span className="gh-dim small">
              Release · {r.event}
              {r.env ? ` · ${r.env}` : ''}
            </span>
          </span>
          <span className="gh-dim small gh-run-result">{dayText(r.t)}</span>
        </button>
      ))}
    </div>
    </>
  )
}

function Settings() {
  return (
    <div className="ghc-settings">
      <section className="gh-box gh-pad">
        <h3 className="gh-h ghc-h3">Branch protection rule: main</h3>
        <ul className="ghc-rules">
          <li>☑ Require a pull request before merging</li>
          <li>☑ Require approvals: 1</li>
          <li>☑ Require status checks to pass: Release / build</li>
          <li>☑ Do not allow bypassing the above settings</li>
        </ul>
      </section>
      <section className="gh-box gh-pad">
        <h3 className="gh-h ghc-h3">Environments</h3>
        <table className="ghc-files">
          <tbody>
            <tr>
              <td className="mono">Sandbox</td>
              <td className="gh-dim small">Deploys after every merge into main</td>
            </tr>
            <tr>
              <td className="mono">Production</td>
              <td className="gh-dim small">Required reviewer: {gh.REVIEWER}. A deploy waits for the approval.</td>
            </tr>
          </tbody>
        </table>
      </section>
      <section className="gh-box gh-pad">
        <h3 className="gh-h ghc-h3">Actions secrets</h3>
        <p className="gh-dim small">Secrets are encrypted. Nobody can read a value after it is saved, not even an admin. The workflow reads them as {'${{ secrets.NAME }}'}.</p>
        <table className="ghc-files">
          <tbody>
            {gh.SECRETS.map(([name, text]) => (
              <tr key={name}>
                <td className="mono">🔒 {name}</td>
                <td className="gh-dim small">{text}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>
    </div>
  )
}
