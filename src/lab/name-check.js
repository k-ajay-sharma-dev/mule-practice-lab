// The steps of a lab find its apps by the names the lab gives them. An app deployed with another name (a typo, or a name
// of your own) does the work but no step sees it. This finds such apps, so the guide can say which name the lab expects.

const textOf = (lab) => [lab.scenario, lab.why, ...lab.steps.flatMap((x) => [x.title, x.how, x.ask, ...(x.options ?? [])])].filter(Boolean).join('\n')
const mailOf = (state) => (state.mail ?? []).map((m) => `${m.subject}\n${m.body}`).join('\n')
// the whole words of a text, so a name is not found inside a longer one (dock-booking-sap in dock-booking-sapi)
// A version and what follows it go first, so inventory-sapi-2.0.0-mule-application.jar gives inventory-sapi and no
// inventory-sapi-2.
const wordsOf = (text) => new Set(text.replace(/-\d+(?:\.\d+)+[\w.-]*/g, ' ').split(/[^A-Za-z0-9_-]+/).filter(Boolean))
const sameStart = (a, b) => {
  let i = 0
  while (i < a.length && a[i] === b[i]) i++
  return i
}

function distance(a, b) {
  const row = Array.from({ length: b.length + 1 }, (_, i) => i)
  for (let i = 1; i <= a.length; i++) {
    let prev = row[0]
    row[0] = i
    for (let j = 1; j <= b.length; j++) {
      const keep = row[j]
      row[j] = Math.min(row[j] + 1, row[j - 1] + 1, prev + (a[i - 1] === b[j - 1] ? 0 : 1))
      prev = keep
    }
  }
  return row[b.length]
}

// Labs whose steps find the apps by the file they were made from, so any name works and no note is needed.
// scripts/check-platform.js renames the apps of each solved lab and fails when this list is out of date.
export const ANY_NAME = new Set(['p-raml-to-monitoring', 'p-api-deploy', 'p-e2e-workday', 'p-e2e-servicenow', 'p-e2e-epic', 'p-e2e-hl7', 'p-e2e-aws', 'p-e2e-snowflake', 'p-e2e-kafka', 'p-e2e-anypoint-mq', 'p-e2e-activemq', 'p-e2e-service-bus', 'p-e2e-mail'])

const ownWords = new WeakMap()
const allWords = new WeakMap()

// `labs` is every lab: a name that any lab uses (an app of an earlier go-live part, say) is a known name.
export function strayApps(lab, state, labs) {
  if (!state?.apps?.length || ANY_NAME.has(lab.id)) return []
  if (!ownWords.has(lab)) ownWords.set(lab, wordsOf(textOf(lab)))
  if (!allWords.has(labs)) allWords.set(labs, wordsOf(labs.map(textOf).join('\n')))
  const own = new Set([...ownWords.get(lab), ...wordsOf(mailOf(state))])
  const every = allWords.get(labs)
  const known = new Set(state.apps.map((a) => a.name))
  // names look like app names: parts joined by hyphens
  const names = [...own].filter((w) => w.includes('-') && !known.has(w))
  const out = []
  for (const a of state.apps) {
    const name = String(a.name ?? '')
    if (!name || own.has(name) || every.has(name) || out.some((x) => x.name === name)) continue
    // the file it was made from is the usual name; else a name of the lab text that is close to it
    let expected = a.pkg && a.pkg !== name && a.pkg.includes('-') && own.has(a.pkg) && !known.has(a.pkg) ? a.pkg : null
    if (!expected) {
      const near = names.map((w) => [w, distance(name, w)]).filter(([, d]) => d <= Math.max(2, Math.floor(name.length / 6))).sort((x, y) => x[1] - y[1] || sameStart(name, y[0]) - sameStart(name, x[0]))
      expected = near[0]?.[0] ?? null
    }
    if (expected) out.push({ name, env: a.env, expected })
  }
  return out
}
