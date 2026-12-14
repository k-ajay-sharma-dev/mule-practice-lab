// Which lab steps put a secret on a deployed app without saying anything about Azure Key Vault? Each lab is solved, and src/lab/vault-steps.json lists, per lab and step title, the secrets the step sets: [app, env, property, name in
// the vault, 1 when the vault already holds it,
// 1 when the pipeline may already read the vault]. The step panel turns this into the Key Vault steps. Every entry is tried:
// with the secret in the vault, the pipeline "Deploy secrets from Key Vault" has to succeed for the app.
// `--check` fails when the file is out of date.
import { readFileSync, writeFileSync } from 'node:fs'
import { addVersion, deploySecrets, PIPELINE, PIPELINE_ROLE, secretNameFor, VAULT } from '../src/lab/brightmart-secrets.js'
import { PLATFORM_LABS } from '../src/lab/platform-labs.js'
import { setVaultAccess, setVaultRoles, vaultPerms } from '../src/lab/platform-systems.js'
import { STEP_NOTES } from '../src/lab/step-notes.js'

const FILE = new URL('../src/lab/vault-steps.json', import.meta.url)
const SAID = /Deploy secrets from Key Vault|from-key-vault|set-by-pipeline|Add no secret|nobody types|Secrets pipeline/i
const out = {}
const broken = []
const lost = []
for (const given of PLATFORM_LABS) {
  const lab = given.base ?? given // without the steps made from this list
  const start = lab.start()
  const vault = start.systems?.vaults?.[VAULT]
  if (!vault || !lab.solve) continue
  const end = lab.solve(start)
  const had = new Map((start.apps ?? []).map((a) => [`${a.env} ${a.name}`, a.secrets ?? {}]))
  const rows = (end.apps ?? []).flatMap((a) =>
    Object.entries(a.secrets ?? {})
      .filter(([key, value]) => had.get(`${a.env} ${a.name}`)?.[key] !== value)
      .map(([key, value]) => ({ app: a.name, env: a.env, key, value, name: secretNameFor(a.name, key, a.env) })),
  )
  if (!rows.length) continue
  // the step that sets a secret: the first that deploys the app (or protects the property), best one naming both
  const texts = lab.steps.map((s) => (s.ask || /^Studio:/.test(s.title) ? '' : `${s.title} ${s.how ?? ''} ${s.code ?? ''}`))
  // the app by its whole name: `x-sys-api` is not `x-sys-api-v1`
  const names = (t, app) => new RegExp(`(^|[^a-z0-9-])${app}($|[^a-z0-9-]|-\\d+\\.)`).test(t)
  const production = (t) => /Production/.test(t)
  const stepOf = ({ app, env, key }) => {
    const fits = [
      (t) => names(t, app) && t.includes(key) && /deploy|protect/i.test(t),
      (t) => names(t, app) && /deploy/i.test(t),
      (t) => t.includes(key) && /deploy|protect/i.test(t),
    ]
    for (const fit of fits) {
      const found = texts.map((t, i) => (fit(t) ? i : -1)).filter((i) => i >= 0)
      if (found.length) return env === 'Production' ? (found.find((i) => production(texts[i])) ?? found[0]) : found[0]
    }
    return -1
  }
  // the pipeline reads the vault with its own identity, which a lab has to give it once
  const allowed = vaultPerms(vault, PIPELINE).includes('get') ? 1 : 0
  // a value the lab itself states (a sheet, a mail, a step) is repeated in the Key Vault step; one the learner makes is not
  const stated = JSON.stringify([start.mail, start.jira, lab.scenario, lab.steps.map((s) => [s.title, s.how, s.code])])
  let tried = setVaultRoles(setVaultAccess(end, VAULT, PIPELINE, ['get', 'list']), VAULT, PIPELINE, [PIPELINE_ROLE])
  for (const r of rows) if (!tried.systems.vaults[VAULT].secrets[r.name]) tried = addVersion(tried, r.name, String(r.value))
  for (const r of rows) {
    const i = stepOf(r)
    if (i < 0) {
      lost.push(`${lab.id} ${r.env} ${r.app} ${r.key}`)
      continue
    }
    const step = lab.steps[i]
    if (SAID.test(texts[i])) continue
    const list = ((out[lab.id] ??= {})[step.title] ??= [])
    const add = (key, name, value) => list.some((x) => x[3] === name) || list.push([r.app, r.env, key, name, vault.secrets[name] ? 1 : 0, allowed, ...(!vault.secrets[name] && stated.includes(String(value)) ? [String(value)] : [])])
    add(r.key, r.name, r.value)
    // the pipeline reads every secret of the app, so an older one that the vault lacks has to be stored too
    for (const [key, value] of Object.entries(end.apps.find((a) => a.name === r.app && a.env === r.env).secrets ?? {})) {
      const name = secretNameFor(r.app, key, r.env)
      if (vault.secrets[name]) continue
      if (!tried.systems.vaults[VAULT].secrets[name]) tried = addVersion(tried, name, String(value))
      add(key, name, value)
    }
  }
  for (const app of new Set(rows.map((r) => `${r.env} ${r.app}`))) {
    const [env, name] = app.split(' ')
    // the learner types a placeholder in Runtime Manager and the pipeline puts the value in: try exactly that
    const typed = structuredClone(tried)
    const mine = rows.filter((r) => r.env === env && r.app === name)
    const target = typed.apps.find((a) => a.name === name && a.env === env)
    for (const r of mine) target.secrets[r.key] = 'from-key-vault'
    const { state: after, run } = deploySecrets(typed, { env, app: name })
    const now = after.apps.find((a) => a.name === name && a.env === env)
    const wrong = mine.filter((r) => now.secrets[r.key] !== String(r.value))
    if (run.status === 'succeeded' && wrong.length) broken.push(`${lab.id} ${app}: the vault gives another value for ${wrong.map((r) => r.key).join(', ')}`)
    // Production only changes under an approved change, which is closed again at the end of the lab
    const gated = run.lines.filter((l) => l.level === 'ERROR').some((l) => /No approved change/.test(l.text))
    if (run.status !== 'succeeded' && !gated) broken.push(`${lab.id} ${app}: ${run.lines.find((l) => l.level === 'ERROR')?.text}`)
  }
}

for (const [id, notes] of Object.entries(STEP_NOTES)) for (const title of Object.keys(notes)) if (!PLATFORM_LABS.find((l) => l.id === id)?.steps.some((s) => s.title === title)) broken.push(`step-notes.js: no step "${title}" in ${id}`)

const text = `${JSON.stringify(out)}\n`
const steps = Object.values(out).reduce((n, lab) => n + Object.keys(lab).length, 0)
console.log(`${steps} steps in ${Object.keys(out).length} labs set a secret (${Math.round(text.length / 1024)} KB)`)
if (lost.length) console.log(`No step found for ${lost.length}: ${lost.slice(0, 12).join('; ')}`)
if (broken.length) console.log(`Problems:\n${broken.join('\n')}`)
if (process.argv.includes('--check')) {
  const old = (() => {
    try {
      return readFileSync(FILE, 'utf8').replace(/\r\n/g, '\n')
    } catch {
      return ''
    }
  })()
  if (old !== text) {
    console.log('src/lab/vault-steps.json is out of date: run npm run build:vault-steps')
    process.exit(1)
  }
} else writeFileSync(FILE, text)
if (broken.length) process.exit(1)
