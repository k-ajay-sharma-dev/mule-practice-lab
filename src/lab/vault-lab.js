// Secrets come from Azure Key Vault, so a lab that deploys an app with a secret gets a step of its own before the
// deploy: put the secret in the vault. The deploy step then says to type the placeholder and run the Secrets pipeline.
// Which steps these are is worked out from the labs (scripts/build-vault-steps.js writes vault-steps.json).
import STEPS from './vault-steps.json' with { type: 'json' }
import { addVersion, PIPELINE, PIPELINE_ROLE, VAULT } from './brightmart-secrets.js'
import { setVaultAccess, setVaultRoles, vaultPerms } from './platform-systems.js'

const unique = (list) => [...new Set(list)]
const vaultOf = (s) => s.systems?.vaults?.[VAULT]
const stored = (s, name) => Boolean(vaultOf(s)?.secrets[name]?.versions.at(-1)?.enabled)
const allowed = (s) => Boolean(vaultOf(s)) && vaultPerms(vaultOf(s), PIPELINE).includes('get')
const ACCESS =
  'Access policies: create brightmart-cicd with Get and List.'

// rows: [app, env, property, name in the vault, 1 when the vault already holds it, 1 when the pipeline may read it]
function vaultStep(rows, title) {
  const missing = rows.filter((r) => !r[4])
  return {
    title,
    how: missing.length
      ? `Azure, Key vaults, brightmart-kv, Secrets, Generate/Import: create the missing secrets below with the listed values. ${ACCESS}`
      : `Azure, Key vaults, brightmart-kv, Secrets: verify the required secrets exist. ${ACCESS}`,
    ...(missing.length && { code: missing.map(([app, env, key, name]) => `${name}\n   value of ${key} (${app}, ${env})`).join('\n') }),
    done: (s) => allowed(s) && rows.every((r) => stored(s, r[3])),
    vaultStep: true,
  }
}

const deployNote = (rows) => {
  const apps = unique(rows.map((r) => r[0]))
  const envs = unique(rows.map((r) => r[1]))
  const keys = unique(rows.map((r) => r[2]))
  const appText = apps.length === 1 ? apps[0] : apps.join(' and ')
  return [
    `Secrets prerequisite: the real values are already in brightmart-kv. Do not copy a secret into Runtime Manager.`,
    `Runtime Manager: deploy or open ${appText}. Set protected ${keys.join(', ')} to from-key-vault and press Protect.`,
    `GitHub, Secrets pipeline: choose ${envs.join(' and ')} and press Deploy on the row for ${appText}. Do not use Deploy all applications.`,
  ].join('\n\n')
}

// what the solution of the lab leaves in the vault
function solveVault(state, rows) {
  let s = state
  for (const [app, env, key, name] of rows) {
    const value = s.apps.find((a) => a.name === app && a.env === env)?.secrets?.[key]
    if (value !== undefined && !stored(s, name)) s = addVersion(s, name, String(value))
  }
  if (!allowed(s)) s = setVaultRoles(setVaultAccess(s, VAULT, PIPELINE, ['get', 'list']), VAULT, PIPELINE, [PIPELINE_ROLE])
  return s
}

// The go-live labs whose vault already holds the secrets, and whose deploy steps type the placeholder: there is nothing to
// create, so the step before the deploy is a look into the vault with one question.
const PLACEHOLDER = /from-key-vault|set-by-pipeline/
const APP = /\b[a-z0-9]+(?:-[a-z0-9]+)*-(?:api(?:-v1)?|eapi|papi|sapi|job|sync)\b/g
const deploys = (s) => !s.ask && PLACEHOLDER.test(`${s.how ?? ''} ${s.code ?? ''}`) && /deploy/i.test(`${s.title} ${s.how ?? ''}`)

function withVaultChecks(lab) {
  if (!/^p-golive-/.test(lab.id) || !lab.steps.some(deploys)) return lab
  const titles = new Set()
  const steps = []
  const vaultAt = []
  for (const step of lab.steps) {
    if (deploys(step)) {
      const apps = unique(`${step.title} ${step.how}`.match(APP) ?? [])
      const env = /Production/.test(`${step.title} ${step.how}`) ? 'Production' : 'Sandbox'
      const of = apps.length === 0 ? 'the apps' : apps.length > 2 ? `${apps.length} apps` : apps.join(' and ')
      let title = `Key Vault: check the ${env} secrets of ${of}`
      while (titles.has(title)) title += ' (again)'
      titles.add(title)
      vaultAt.push(steps.length)
      steps.push({
        title,
        ask: `Before you deploy, open Azure, Key vaults, brightmart-kv, Secrets, and find the names that end in -${env === 'Production' ? 'prd' : 'sbx'} for this deploy: the credentials are already stored there. What do you type for a protected property in Runtime Manager?`,
        options: ['The placeholder the next step names, with Protect: the Secrets pipeline then puts in the real value', 'The real value, copied out of Key Vault', 'Nothing: the property is left out'],
        right: 0,
        reason: 'Key Vault is the only place that holds the real value. The pipeline reads it with its own identity and sets the protected property, so nobody types or sees it.',
      })
    }
    steps.push(step)
  }
  const move = (i) => vaultAt.reduce((n, at) => (n >= at ? n + 1 : n), i)
  const answers = Object.fromEntries([...Object.entries(lab.answers ?? {}).map(([i, v]) => [move(Number(i)), v]), ...vaultAt.map((at) => [at, 0])])
  return { ...lab, base: lab, steps, vaultAt, answers, start: () => ({ ...lab.start(), vaultSteps: lab.id }) }
}

export function withVaultSteps(lab) {
  const mine = STEPS[lab.id]
  if (!mine) return withVaultChecks(lab)
  const titles = new Set()
  const steps = []
  const vaultAt = [] // where the new steps are, to move the answers of a run saved before they were there
  for (const step of lab.steps) {
    const rows = mine[step.title]
    if (!rows) {
      steps.push(step)
      continue
    }
    if (rows.some((r) => !r[4] || !r[5])) {
      const apps = unique(rows.map((r) => r[0]))
      let title = `Key Vault: the ${unique(rows.map((r) => r[1])).join(' and ')} secrets of ${apps.length > 2 ? `${apps.length} apps` : apps.join(' and ')}`
      while (titles.has(title)) title += ' (again)'
      titles.add(title)
      vaultAt.push(steps.length)
      steps.push(vaultStep(rows, title))
    }
    const protectedKeys = new Set(rows.map((r) => r[2]))
    const code = typeof step.code === 'string'
      ? step.code
          .split('\n')
          .map((line) => {
            const match = line.match(/^(\s*)([A-Za-z][A-Za-z0-9_.-]*)=(.*)$/)
            return match && protectedKeys.has(match[2]) ? `${match[1]}${match[2]}=from-key-vault` : line
          })
          .join('\n')
      : step.code
    steps.push({ ...step, how: `${deployNote(rows)} ${step.how ?? ''}`, ...(code !== undefined && { code }) })
  }
  const all = Object.values(mine).flat()
  const move = (i) => vaultAt.reduce((n, at) => (n >= at ? n + 1 : n), i)
  return {
    ...lab,
    base: lab,
    steps,
    vaultAt,
    ...(lab.answers && { answers: Object.fromEntries(Object.entries(lab.answers).map(([i, v]) => [move(Number(i)), v])) }),
    start: () => ({ ...lab.start(), vaultSteps: lab.id }),
    ...(lab.solve && { solve: (s) => solveVault(lab.solve(s), all) }),
  }
}
