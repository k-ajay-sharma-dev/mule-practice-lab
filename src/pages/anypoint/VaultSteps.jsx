// The Key Vault part of a lab step: the step puts a secret on an app, and at Brightmart the master copy of every
// secret is in Azure Key Vault. Which steps these are is worked out from the labs (scripts/build-vault-steps.js).
import { useEffect, useState } from 'react'

let loaded // one lazy load for every step
export default function VaultSteps({ labId, title }) {
  const [all, setAll] = useState(null)
  useEffect(() => {
    let live = true
    loaded ??= import('../../lab/vault-steps.json')
    loaded.then((m) => live && setAll(m.default), () => (loaded = undefined))
    return () => (live = false)
  }, [])
  const rows = all?.[labId]?.[title]
  if (!rows) return null
  // [app, env, property, name in the vault, already in the vault]
  const missing = rows.filter((r) => !r[4])
  const envs = [...new Set(rows.map((r) => r[1]))]
  return (
    <div className="pl-vault">
      <b>Then keep the secret in Azure Key Vault</b>
      <p>Runtime Manager only holds a copy. Until you do this, it warns that the secrets differ from Key Vault.</p>
      <ol>
        {missing.length > 0 && (
          <li>
            Azure, Key vaults, brightmart-kv, Secrets, Generate/Import. Create each one with the value that property has in Runtime Manager, the one you typed for that app (a name that is already in the list needs nothing):
            <ul>
              {missing.map(([app, env, key, name]) => (
                <li key={name + app}>
                  Name <code>{name}</code>: the value of <code>{key}</code> ({app}, {env})
                </li>
              ))}
            </ul>
          </li>
        )}
        <li>
          Once for the vault, if brightmart-cicd is not listed yet: let the pipeline read it. Access policies, Create, Principal <code>brightmart-cicd</code>, secret permissions Get and List. (If the vault uses role-based access: Access control (IAM), Add role assignment, Key Vault Secrets User, brightmart-cicd.)
        </li>
        <li>
          GitHub, Secrets pipeline. Environment {envs.join(' and then ')}, Deploy all applications. The run reads the vault and sets the protected properties.
        </li>
        <li>Check: the app in Runtime Manager no longer shows the Key Vault warning.</li>
      </ol>
    </div>
  )
}
