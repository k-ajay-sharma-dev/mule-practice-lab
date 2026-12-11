// GitHub, Secrets pipeline: the "Deploy secrets from Key Vault" workflow of Brightmart, the drift of every application
// against the vault, the identity the workflow signs in with and the logs of its runs (lab/brightmart-secrets.js).
import { useState } from 'react'
import { deploySecrets, PIPELINE, PIPELINE_ROLE, secretRows, VAULT } from '../../lab/brightmart-secrets.js'
import { dayText } from '../../lab/platform.js'
import { ACCESS_MODELS, vaultPerms } from '../../lab/platform-systems.js'

export function RunLog({ run, open: first = false }) {
  const [open, setOpen] = useState(first)
  return (
    <div className="gh-box">
      <button type="button" className="gh-run-row" aria-expanded={open} onClick={() => setOpen(!open)}>
        <span className="gh-run-main">
          <b>
            {run.status === 'succeeded' ? '✓' : '✗'} Deploy secrets from Key Vault #{run.id}
          </b>
          <span className="gh-dim small">
            {run.app ?? 'all applications'} · {run.env === 'all' ? 'Sandbox and Production' : run.env} · {run.restarted.length} restarted · {run.status}
          </span>
        </span>
        <span className="gh-dim small gh-run-result">{dayText(run.t)}</span>
      </button>
      {open && (
        <ol className="fx-log" aria-label={`Log of run ${run.id}`}>
          {run.lines.map((l, i) => (
            <li key={i} className={l.level === 'ERROR' ? 'fx-error' : l.level === 'WARN' ? 'fx-warn' : undefined}>
              {l.text}
            </li>
          ))}
        </ol>
      )}
    </div>
  )
}

export default function SecretsPipeline({ state, update, go }) {
  const [env, setEnv] = useState('Sandbox')
  const [find, setFind] = useState('')
  const rows = secretRows(state, { env })
  const apps = new Map()
  for (const r of rows) {
    const key = `${r.env}|${r.app}`
    apps.set(key, [...(apps.get(key) ?? []), r])
  }
  const behind = (list) => list.some((r) => r.status !== 'in sync')
  const shown = [...apps.values()].filter((l) => l[0].app.includes(find.trim().toLowerCase())).sort((a, b) => behind(b) - behind(a))
  const drifted = [...apps.values()].filter(behind).length
  const vault = state.systems?.vaults?.[VAULT]
  const rights = vault ? vaultPerms(vault, PIPELINE) : []
  const run = (options) => update((s) => deploySecrets(s, options).state)
  const runs = state.secretRuns ?? []
  return (
    <>
      <section className="gh-box gh-pad">
        <h3 className="gh-h ghc-h3">Deploy secrets from Key Vault</h3>
        <p className="small">
          Key Vault <b>{VAULT}</b> (the master copy) → this pipeline → protected property → Mule application. Nobody types a secret. For each application the run reads its secrets, sets them as protected properties and restarts it if one changed.
        </p>
        <p className="small">
          <label>
            Environment{' '}
            <select className="gh-input" value={env} onChange={(e) => setEnv(e.target.value)}>
              <option value="Sandbox">Sandbox</option>
              <option value="Production">Production</option>
              <option value="all">Sandbox and Production</option>
            </select>
          </label>{' '}
          <button type="button" className="gh-btn gh-btn-green" onClick={() => run({ env })}>
            Deploy all applications
          </button>{' '}
          <span role="status">{drifted ? `${drifted} application${drifted === 1 ? ' is' : 's are'} behind the vault.` : 'Every application matches the vault.'}</span>
        </p>
      </section>

      {runs.length > 0 && <RunLog key={runs[0].id} run={runs[0]} open />}

      <input className="gh-input ghc-find" type="search" aria-label="Find an application" placeholder="Find an application..." value={find} onChange={(e) => setFind(e.target.value)} />
      <div className="gh-box">
        <table className="ghc-files">
          <tbody>
            {shown.map((list) => (
              <tr key={`${list[0].env}|${list[0].app}`}>
                <td>
                  <b className="mono">{list[0].app}</b>
                  <br />
                  <span className="gh-dim small">{list[0].env}</span>
                </td>
                <td className="small">
                  {list.map((r) => (
                    <div key={r.key}>
                      <span className="mono">{r.key}</span> ← <span className="mono">{r.name}</span>{' '}
                      {r.status === 'in sync' ? (
                        <span className="gh-dim">✓ in sync, version {r.version}</span>
                      ) : (
                        <b>
                          ⚠ {r.status}
                          {r.status === 'out of date' ? `: app has ${r.version}, vault has ${r.latest}` : ''}
                        </b>
                      )}
                    </div>
                  ))}
                </td>
                <td>
                  <button type="button" className="gh-btn gh-btn-sm" aria-label={`Deploy secrets of ${list[0].app} in ${list[0].env}`} onClick={() => run({ app: list[0].app, env: list[0].env })}>
                    Deploy
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <section className="gh-box gh-pad">
        <h3 className="gh-h ghc-h3">How the pipeline signs in to the vault</h3>
        <p className="small">
          It is an app registration in Microsoft Entra ID called <b className="mono">{PIPELINE}</b> with a <b>federated credential</b>: Entra ID trusts the short-lived token GitHub gives to a job of this organisation (OpenID Connect), so there is no client secret or password to store, leak or rotate. A pipeline that runs inside Azure would use a managed identity the same way.
        </p>
        <p className="small">
          Rights on {VAULT} now: <b>{rights.length ? rights.join(', ') : 'none'}</b> ({vault?.model === ACCESS_MODELS[1] ? `role ${PIPELINE_ROLE}` : 'access policy'}). Get and list are enough: it can read secrets and cannot change or delete them.{' '}
          <button type="button" className="pc-link" onClick={() => go?.({ product: 'Azure Key Vault' })}>
            Open the key vault
          </button>
        </p>
        <p className="small gh-dim">Naming rule in the vault: owner, kind and environment, such as psp-apikey-sbx or erp-password-prd. One secret that two applications use is stored once.</p>
      </section>

      {runs.slice(1).map((r) => (
        <RunLog key={r.id} run={r} />
      ))}
    </>
  )
}
