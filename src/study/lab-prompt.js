// The prompt Copy for AI puts on the clipboard in the Platform Lab: the scenario, where the learner stands, and the
// files of the Studio project that matter. The right option of a question is never marked.
export const LAB_KINDS = [
  {
    key: 'current',
    label: 'Only this step (short)',
    about: 'Just the step you are on, the fewest tokens',
    ask: 'Help me with this one step only. In a few short lines, say what is missing and where to click. Do not discuss other steps.',
  },
  {
    key: 'hint',
    label: 'Give me a hint',
    about: 'The next step, without the answer',
    ask: 'Give me one hint for my next step. Do not give the full solution. Say where to click or what to look at, then ask me one question that leads me on.',
  },
  {
    key: 'stuck',
    label: 'I am stuck',
    about: 'Why this step is not ticked yet',
    ask: 'I did something and the step is not marked as done, or I cannot see how to do it. Compare my work with the step and tell me what is missing or in the wrong place, in simple words.',
  },
  {
    key: 'explain',
    label: 'Explain the problem',
    about: 'What happened and why, in plain words',
    ask: 'Explain this production problem in plain words: what happens, why it can happen in MuleSoft, and which idea an interviewer would test with it. Do not do the steps for me.',
  },
  { key: 'context', label: 'Only the lab and my work', about: 'Type your own request after it', ask: null },
  { key: 'question', label: 'Only the question', about: 'Nothing of my work, no request', ask: null },
]

const intro = 'I am practising MuleSoft in a simulator that imitates Anypoint Platform and Anypoint Studio. '
const ask = (kind) => LAB_KINDS.find((k) => k.key === kind)?.ask
const fenced = (path, text) => `### ${path}\n\`\`\`\n${String(text).trim().slice(0, 12000)}\n\`\`\``
const join = (kind, parts) => [intro + (ask(kind) ?? ''), ...parts].filter(Boolean).join('\n\n').trim()

// the files of the lab's Studio projects that the learner has changed
function changedFiles(before, after) {
  const start = new Map((before ?? []).flatMap((p) => Object.entries(p.files ?? {}).map(([path, text]) => [`${p.name}/${path}`, text])))
  return (after ?? []).flatMap((p) => Object.entries(p.files ?? {}).map(([path, text]) => [`${p.name}/${path}`, text])).filter(([path, text]) => start.get(path) !== text)
}

// what was done in the consoles: the lab's state now against its state at the start
const NOISE = new Set(['clock', 'logs', 'mail', 'events', 'traffic', 'seen', 'studio', 'studioTasks', 'jira', 'history', 'metrics', 'audit', 'nextId', 'lastApi', 'lastCalls', 'gateways'])
const SECRET = /secret|password|passphrase|token|accesskey|apikey|api\.key|(^|\.)(sas|key)$|^sas$|appPasswords|^versions$/i
// a value anywhere under one of these is a secret, whatever its own name says
const hidden = (path) => path.split(' > ').some((p) => SECRET.test(p))
// book keeping of the simulator that says nothing about the work: ids, times, owners, counters and the drafts of the screens
const INTERNAL = new Set(['id', 't', 'created', 'createdAt', 'updated', 'updatedAt', 'startedAt', 'lastUsed', 'credits', 'suspendedBy', 'ws', 'sha', 'etag'])
const keep = (k, x) => {
  if (k === 'secrets' && x && typeof x === 'object') return Object.keys(x)
  if (SECRET.test(k) && typeof x === 'string' && x) return '(set)'
  // empty settings are left out
  if (NOISE.has(k) || INTERNAL.has(k) || x === null || x === '' || (typeof x === 'object' && !Object.keys(x).length)) return undefined
  return x
}
const show = (v) => {
  const text = JSON.stringify(v, keep) ?? 'nothing'
  return text.length > 400 ? `${text.slice(0, 400)}...` : text
}
// a statement run on a database is told as it was typed
const ran = (q) => {
  const sql = String(q.sql).replace(/\s+/g, ' ').trim()
  return `ran SQL${q.error ? ' (it failed)' : ''}: ${sql.length > 300 ? `${sql.slice(0, 300)}...` : sql}`
}
const nameOf = (x, i) => x?.name ?? x?.id ?? x?.key ?? i

export function workDone(before, after, path = '', out = []) {
  if (out.length >= 120 || JSON.stringify(before) === JSON.stringify(after)) return out
  const objects = (v) => v !== null && typeof v === 'object'
  if (objects(before) && objects(after) && Array.isArray(before) === Array.isArray(after)) {
    // list entries are matched by name, so a new one at the front does not make every other one look changed
    const entries = (v) => (Array.isArray(v) ? new Map(v.map((x, i) => [nameOf(x, i), x])) : new Map(Object.entries(v)))
    const a = entries(before)
    const b = entries(after)
    for (const key of new Set([...a.keys(), ...b.keys()])) {
      if (NOISE.has(key) || INTERNAL.has(key)) continue
      const at = path ? `${path} > ${key}` : String(key)
      if (!a.has(key)) out.push(path.endsWith('queries') && b.get(key)?.sql ? ran(b.get(key)) : `added ${at}: ${hidden(at) ? '(set)' : show(b.get(key))}`)
      else if (!b.has(key)) out.push(`removed ${at}`)
      else workDone(a.get(key), b.get(key), at, out)
    }
  } else {
    const secret = hidden(path)
    out.push(`changed ${path}: ${secret ? '(set)' : `${show(before)} -> ${show(after)}`}`)
  }
  return out.slice(0, 120)
}

// the latest warnings and errors of the deployed apps: usually where the trouble shows
const appErrors = (state) =>
  (state.apps ?? []).flatMap((a) => (a.logs ?? []).filter((l) => l.level === 'ERROR' || l.level === 'WARN').slice(-4).map((l) => `${a.name}: ${show(l)}`)).slice(-16)

// the screen open now, with what is typed in it and not saved yet
const tidy = (t) => String(t ?? '').replace(/\s+/g, ' ').trim()
function openScreen() {
  const page = typeof document === 'undefined' ? null : document.querySelector('.pc-shell .pc-page')
  if (!page) return ''
  const seen = (el) => el.getClientRects().length > 0 && !el.closest('nav')
  const title = tidy(document.querySelector('.pc-shell .pc-top .pc-grow')?.textContent)
  const headings = [...page.querySelectorAll('h1, h2, h3')].filter(seen).map((h) => tidy(h.textContent)).slice(0, 6)
  const tabs = [...page.querySelectorAll('[role=tab][aria-selected=true], button[aria-pressed=true], .on[type=button]')].filter(seen).map((t) => tidy(t.textContent)).slice(0, 4)
  const alerts = [...page.querySelectorAll('[role=alert], [role=status], .pc-bad, .pc-error')].filter(seen).map((a) => tidy(a.textContent).slice(0, 300)).filter(Boolean).slice(0, 6)
  // fields on one line of a table (a property and its value) are written together, so a secret can be told by its name
  const rows = new Map()
  for (const el of page.querySelectorAll('input, select, textarea')) {
    if (!seen(el) || el.type === 'search' || el.type === 'file') continue
    const label = tidy(el.labels?.[0]?.firstChild?.textContent || el.getAttribute('aria-label') || el.placeholder)
    let value = el.tagName === 'SELECT' ? tidy(el.selectedOptions[0]?.textContent) : el.value
    if (el.type === 'checkbox' || el.type === 'radio') value = el.checked ? 'ticked' : 'not ticked'
    const row = el.closest('tr') ?? el.parentElement
    rows.set(row, [...(rows.get(row) ?? []), { label, value, password: el.type === 'password' }])
  }
  const fields = [...rows.values()].slice(0, 60).map((list) => {
    const secret = list.some((x) => x.password || SECRET.test(x.label) || SECRET.test(x.value))
    return '- ' + list.map((x, i) => {
      // in a row of several fields the first is the name, which is kept
      const hide = secret && x.value && (list.length === 1 || i > 0)
      return `${x.label || 'field'}: ${hide ? '(set)' : x.value.slice(0, 600) || '(empty)'}`
    }).join(' | ')
  })
  const parts = [`## The screen I have open now: ${title}`, headings.join(' / '), tabs.length ? `Selected: ${tabs.join(', ')}` : '', fields.length ? `Typed in the form, maybe not saved yet:\n${fields.join('\n')}` : '', alerts.length ? `Messages on the screen:\n${alerts.join('\n')}` : '']
  return parts.filter(Boolean).join('\n')
}

// The short copy keeps only what bears on one step: the lines of the work and errors that share a word with it.
const words = (text) => new Set(String(text).toLowerCase().match(/[a-z][a-z0-9_.-]{4,}/g) ?? [])
function bearing(lines, step, most) {
  const wanted = words(step)
  wanted.delete('brightmart') // the company is in almost every name, so it says nothing
  return lines.filter((line) => [...words(line)].some((w) => wanted.has(w))).slice(-most).map((line) => (line.length > 220 ? `${line.slice(0, 220)}...` : line))
}
// the part of a file around the element the step is about
function around(text, element, lines = 30) {
  const all = String(text).split('\n')
  const at = element ? all.findIndex((line) => line.includes(`<${element}`)) : -1
  const from = Math.max(0, at - 8)
  return all.slice(from, from + lines).join('\n')
}

// the one step the learner is on: the first without a tick, and nothing about the others
function shortLab({ lab, current, answers, state }) {
  const step = lab.steps[current]
  if (!step) return `Every step of the lab "${lab.title}" is done.`
  const asked = step.ask
    ? [step.ask, ...step.options.map((o, i) => `- ${o}${answers[current] === i ? ' (my choice, marked wrong)' : ''}`)].join('\n')
    : [step.title, step.how, step.code].filter(Boolean).join('\n')
  const start = lab.start()
  const work = bearing(workDone(start, state), asked, 8)
  // only the errors of an app the step names
  const errors = appErrors(state).filter((line) => asked.includes(line.split(':')[0])).slice(-3).map((line) => line.slice(0, 300))
  const file = /studio|\.xml/i.test(asked) ? changedFiles(start.studio, state.studio)[0] : null
  return join('current', [
    `Lab: ${lab.title}`,
    `## The step I am on, not ticked yet\n${asked}`,
    openScreen(),
    work.length ? `## What I did that belongs to it\n${work.join('\n')}` : '',
    errors.length ? `## Errors\n${errors.join('\n')}` : '',
    file ? fenced(file[0], around(file[1])) : '',
  ])
}

// the step panel: { lab, done: [bool], answers, state }
export function labPrompt({ lab, done, answers, state }, kind) {
  const current = done.indexOf(false)
  if (kind === 'current') return shortLab({ lab, current, answers, state })
  const steps = lab.steps.map((s, i) => `${i + 1}. [${done[i] ? 'done' : i === current ? 'current' : 'to do'}] ${s.title}`).join('\n')
  const step = lab.steps[current]
  if (kind === 'question') {
    const asked = step?.ask ? [step.ask, ...step.options.map((o) => `- ${o}`)] : step ? [step.title] : []
    return [`## Lab: ${lab.title}\n${lab.scenario}`, asked.length ? ['## The current step', ...asked].join('\n') : ''].filter(Boolean).join('\n\n')
  }
  let now = ''
  if (step?.ask) now = [`## The current question\n${step.ask}`, ...step.options.map((o, i) => `- ${o}${answers[current] === i ? ' (my choice)' : ''}`)].join('\n')
  else if (step) now = [`## The current step\n${step.title}\n${step.how ?? ''}`, step.code ? `\`\`\`\n${step.code}\n\`\`\`` : ''].filter(Boolean).join('\n')
  const start = lab.start()
  const files = changedFiles(start.studio, state.studio).slice(0, 4)
  const work = workDone(start, state)
  const errors = appErrors(state)
  const consoles = `## What I did in the consoles (compared with the start of the lab)\n${work.length ? work.map((w) => `- ${w}`).join('\n') : 'Nothing is saved yet.'}`
  const logs = errors.length ? `## Latest warnings and errors of the apps\n${errors.join('\n')}` : ''
  return join(kind, [`## Lab: ${lab.title}\n${lab.scenario}`, `## Steps\n${steps}`, now, openScreen(), consoles, logs, files.length ? ['## Files I changed', ...files.map(([p, t]) => fenced(p, t))].join('\n\n') : ''])
}

// the Anypoint Task view in Studio: { title, happened, goal, rows, files: [[path, text]] }
export function taskPrompt({ title, happened, goal, rows, files }, kind) {
  if (kind === 'current') {
    const r = rows.find((x) => !x.done)
    if (!r) return `Every change of the task "${title}" is made.`
    const file = files.find(([path]) => path === r.path)
    const change = [r.say ?? `${r.move ? 'Move' : r.put ? (r.find ? 'Change' : 'Add') : 'Remove'} ${r.component}`, `File: ${r.path}`, r.find ? `Old:\n${r.find}` : '', r.put ? `Expected:\n${r.put}` : ''].filter(Boolean).join('\n')
    return join('current', [`Task: ${title}`, `## The change I am on, not ticked yet\n${change}`, file ? fenced(file[0], around(file[1], r.component)) : ''])
  }
  if (kind === 'question') return `## Task: ${title}\nWhat happened: ${happened}\nWhat I have to do: ${goal}`
  const changes = rows.map((r, i) => `${i + 1}. [${r.done ? 'done' : 'not done'}] ${r.say ?? `${r.move ? 'Move' : r.put ? (r.find ? 'Change' : 'Add') : 'Remove'} ${r.component}`} in ${r.path}`).join('\n')
  return join(kind, [`## Task: ${title}\nWhat happened: ${happened}\nWhat I have to do: ${goal}`, changes ? `## Changes\n${changes}` : '', ['## My files now', ...files.map(([p, t]) => fenced(p, t))].join('\n\n')])
}

// the task view of the other labs in Studio: { title, brief, results: [{ label, pass }], files, active }
export function buildTaskPrompt({ title, brief, results, files, active }, kind) {
  if (kind === 'current') {
    const r = results.find((x) => !x.pass)
    if (!r) return `Every part of the task "${title}" is in place.`
    return join('current', [`Task: ${title}`, `## The part I am on, not ticked yet\n${r.label}`, files[active] !== undefined ? fenced(active, around(files[active], null, 60)) : ''])
  }
  if (kind === 'question') return [`## Task: ${title}\n${brief ?? ''}`, ['## What has to be there', ...results.map((r, i) => `${i + 1}. ${r.label}`)].join('\n')].join('\n\n')
  const parts = results.map((r, i) => `${i + 1}. [${r.pass ? 'done' : 'not done'}] ${r.label}`).join('\n')
  // the file on screen first, then the other Mule files and settings of the project
  const own = Object.keys(files).filter((p) => p.startsWith('src/main/'))
  const paths = [...new Set([active, ...own])].filter((p) => files[p] !== undefined).slice(0, 5)
  return join(kind, [`## Task: ${title}\n${brief ?? ''}`, `## What has to be there\n${parts}`, ['## My files now', ...paths.map((p) => fenced(p, files[p]))].join('\n\n')])
}
