// Every Java Lab problem: its solution run by the site's runner prints what the tests expect (what real Java printed
// when the problem was written), and its starter code runs.
import { readdirSync } from 'node:fs'
import { runJava } from '../src/java/interpreter.js'
import { programOf } from '../src/java/run.js'

const dir = new URL('../src/content/java/', import.meta.url)
let problems = 0
let failed = 0
for (const file of readdirSync(dir)) {
  const p = (await import(new URL(file, dir))).default
  if (!p.starterCode) continue
  problems++
  for (const t of [p.sample, ...p.tests]) {
    const r = runJava(programOf(p.solution, t.run))
    if (!r.ok || r.output !== t.expected) {
      failed++
      console.log(`FAIL ${p.id} ${t.name}: ${r.error ?? JSON.stringify(r.output)}`)
    }
  }
  const s = runJava(programOf(p.starterCode, p.sample.run))
  if (!s.ok) {
    failed++
    console.log(`FAIL ${p.id} starter: ${s.error}`)
  }
}
console.log(`java lab: ${problems} coding problems, ${failed} failures`)
process.exit(failed ? 1 : 0)
