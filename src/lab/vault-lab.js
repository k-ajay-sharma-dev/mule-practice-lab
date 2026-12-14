// Secrets come from Azure Key Vault, so a lab that deploys an app with a secret gets a step of its own before the
// deploy: put the secret in the vault. The deploy step then says to type the placeholder and run the Secrets pipeline.
// Which steps these are is worked out from the labs (scripts/build-vault-steps.js writes vault-steps.json).
import STEPS from './vault-steps.json' with { type: 'json' }
import { STEP_NOTES } from './step-notes.js'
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
      ? `Azure, Key vaults, brightmart-kv, Secrets, Generate/Import: create the missing secrets below with the listed values. Where it says your own value, it is one you made or copied earlier (a client secret is in Exchange, My applications). ${ACCESS}`
      : `Azure, Key vaults, brightmart-kv, Secrets: verify the required secrets exist. ${ACCESS}`,
    ...(missing.length && { code: missing.map(([app, env, key, name, , , value]) => `${name}\n   ${value ? `value: ${value}` : `your own value`} (${key}, ${app}, ${env})`).join('\n') }),
    done: (s) => allowed(s) && rows.every((r) => stored(s, r[3])),
    vaultStep: true,
  }
}

// a step text as its sentences: the panel shows one numbered line for each
export const sentences = (text) => String(text ?? '').split(/(?<=[.;])\s+(?=[A-Z0-9(])|\n+/).map((x) => x.trim()).filter(Boolean)

// The deploy step in the order it is done: what to type for a secret comes first, the Secrets pipeline right after the
// Deploy, and nothing that reads as "type the real value here".
function deployHow(how, rows) {
  const apps = unique(rows.map((r) => r[0])).join(' and ')
  const envs = unique(rows.map((r) => r[1])).join(' and ')
  const keys = unique(rows.map((r) => r[2]))
  let text = String(how ?? '').replace(/Deploy, (then|wait) /g, (m, word) => `Deploy. ${word === 'then' ? 'Then' : 'Wait'} `)
  for (const key of keys) text = text.replace(new RegExp(`${key.replace(/\./g, '\\.')}( with the value)? from the mail`, 'g'), `${key} with the value from-key-vault`)
  for (const key of keys) text = text.replace(new RegExp(`${key.replace(/\./g, '\\.')}( with Protect| as a protected property| \\(protected\\))`, 'g'), `${key} = from-key-vault with Protect`)
  const lines = sentences(text).filter((x) => !/^Do not (enter|type) the /.test(x))
  const pipeline = `Now GitHub, Secrets pipeline: choose ${envs} and press Deploy on the row of ${apps} (not Deploy all applications). The app gets the real value only now, so do this before any test.`
  let at = lines.findIndex((x) => /^(Then )?Deploy( Application| application)?\.$/.test(x))
  if (at < 0) at = lines.findLastIndex((x) => keys.some((k) => x.includes(k)) || /propert/i.test(x))
  lines.splice(at < 0 ? lines.length : at + 1, 0, pipeline)
  return [`In Runtime Manager never type the real secret: for ${keys.join(', ')} type from-key-vault and press Protect.`, ...lines].join('\n')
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
    const note = STEP_NOTES[lab.id]?.[step.title]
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
      const made = vaultStep(rows, title)
      // where the values are found belongs to the step that stores them, not to the deploy
      steps.push(note ? { ...made, how: `${made.how} ${note}` } : made)
    }
    // the note moves only when there is a Key Vault step to take it
    const moves = note && rows.some((r) => !r[4] || !r[5])
    const plain = moves ? String(step.how ?? '').replace(note, '').trim() : step.how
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
    steps.push({ ...step, how: deployHow(plain, rows), ...(code !== undefined && { code }) })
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
