// The code of the running Brightmart apps, for Anypoint Studio in the practice console. Every app is built in one of the
// go-live labs, so its project is the one those labs' model answers leave. This script solves the labs and writes the
// projects to src/lab/app-code.json. Run it after a lab's Studio project changes:  npm run build:app-code
// With --check it writes nothing and fails when the file is out of date.
import { readFileSync, writeFileSync } from 'node:fs'
import { PLATFORM_LABS } from '../src/lab/platform-labs.js'
import { openConsole } from '../src/lab/platform-project.js'

const OUT = new URL('../src/lab/app-code.json', import.meta.url)
// later labs win: the labs that build an app from the requirement come after the first go-live
const LABS = [9, 15, 16, 26, 31, 33, 32, 29, 30, 27, 28].map((n) => `p-golive-${n}`)
const running = new Set(openConsole().apps.map((a) => a.name))

const code = {}
for (const id of LABS) {
  const lab = PLATFORM_LABS.find((l) => l.id === id)
  let state = lab.start()
  const tasks = state.studioTasks ?? {}
  lab.steps.forEach((step, i) => {
    if (step.solve) state = step.solve(state, i) ?? state
  })
  for (const p of state.studio ?? []) {
    const name = running.has(p.name) ? p.name : running.has(p.assetId) ? p.assetId : null
    // the finished code is the model answer of the Studio task: the main flow file and the other files it changes
    const task = tasks[p.assetId]
    const files = { ...p.files, ...task?.fixedFiles, ...(task?.fixed && { [p.open ?? `src/main/mule/${p.name}.xml`]: task.fixed }) }
    if (name && Object.keys(files).some((f) => /^src\/main\/mule\/.*\.xml$/.test(f))) code[name] = { from: id, files }
  }
}

const missing = [...running].filter((n) => !code[n]).sort()
const text = `${JSON.stringify(Object.fromEntries(Object.entries(code).sort()))}\n`
console.log(`${Object.keys(code).length} of ${running.size} apps have a project (${Math.round(text.length / 1024)} KB)`)
if (missing.length) console.log(`no project: ${missing.join(', ')}`)
if (process.argv.includes('--check')) {
  let current = ''
  try {
    current = readFileSync(OUT, 'utf8').replace(/\r\n/g, '\n')
  } catch {
    // not written yet
  }
  if (current !== text) {
    console.error('src/lab/app-code.json is out of date: run npm run build:app-code')
    process.exit(1)
  }
} else writeFileSync(OUT, text)
