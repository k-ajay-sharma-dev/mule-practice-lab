// The full verification in parallel: the build, eslint and every check script as child processes, at most one per CPU
// but one. The two long suites are split into shards: check-brightmart by its sections (BM_LIST lists them, BM_PARTS
// runs a set of them), check-console-pages by lab (CP_SHARD=i/n). Each job's output is kept; a job prints one PASS or
// FAIL line with its time, a failed job prints its whole output, and the run exits 1 if any job failed.
//   npm run check:all                      everything
//   npm run check:part -- <section name>   one check-brightmart section (BM_ONLY: a part of the name is enough)
import { spawn, spawnSync } from 'node:child_process'
import { cpus } from 'node:os'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const node = process.execPath

if (process.argv[2] === '--part') {
  const name = process.argv.slice(3).join(' ')
  if (!name) {
    console.log(spawnSync(node, ['scripts/check-brightmart.js'], { cwd: root, env: { ...process.env, BM_LIST: '1' }, encoding: 'utf8' }).stdout.split('\n').filter((l) => l.startsWith('PART ')).map((l) => l.slice(5)).join('\n'))
    process.exit(0)
  }
  const r = spawnSync(node, ['scripts/check-brightmart.js'], { cwd: root, env: { ...process.env, BM_ONLY: name, BM_TIMES: '1' }, stdio: 'inherit' })
  process.exit(r.status ?? 1)
}

const slots = Number(process.env.CHECK_SLOTS) || Math.max(2, cpus().length - 1)
const CHECKS = ['check-java', 'check-golive-27', 'check-platform', 'check-lab', 'check-lab-platform', 'check-landscape', 'check-systems', 'check-incident-labs', 'check-undefined', 'check-jira', 'check-failure-sim', 'check-review-labs', 'check-golive-26', 'check-app-code', 'check-vault-steps', 'check-golive-33']
// each console-pages shard pays ~1 min of vite module loading, so few shards; brightmart sections start fast
const CP_SHARDS = Number(process.env.CP_SHARDS) || 2
const BM_SHARDS = Number(process.env.BM_SHARDS) || 3
const TIMEOUT = 1500_000
// the last run's times, to start the long jobs first and balance the brightmart shards
const cacheFile = join(root, 'node_modules', '.cache', 'check-all-times.json')
const times = existsSync(cacheFile) ? JSON.parse(readFileSync(cacheFile, 'utf8')) : { jobs: {}, parts: {} }

const jobs = [
  { name: 'build', args: ['node_modules/vite/bin/vite.js', 'build'] },
  { name: 'eslint', args: ['node_modules/eslint/bin/eslint.js', 'src', 'scripts', '--cache', '--cache-location', 'node_modules/.cache/eslint/'] },
  ...CHECKS.map((c) => ({ name: c, args: [`scripts/${c}.js`] })),
  ...Array.from({ length: CP_SHARDS }, (_, i) => ({ name: `check-console-pages ${i + 1}/${CP_SHARDS}`, args: ['scripts/check-console-pages.js'], env: { CP_SHARD: `${i}/${CP_SHARDS}` } })),
]

// the brightmart sections, dealt to the shards longest first (by the last run's times, else in file order)
const listing = spawnSync(node, ['scripts/check-brightmart.js'], { cwd: root, env: { ...process.env, BM_LIST: '1' }, encoding: 'utf8' })
const parts = listing.stdout.split('\n').filter((l) => l.startsWith('PART ')).map((l) => l.slice(5).trim())
if (listing.status !== 0 || !parts.length) {
  console.log(`FAIL  check-brightmart: cannot list its sections\n${listing.stdout}${listing.stderr}`)
  process.exit(1)
}
const shards = Array.from({ length: BM_SHARDS }, () => ({ parts: [], load: 0 }))
for (const p of [...parts].sort((a, b) => (times.parts[b] ?? 0) - (times.parts[a] ?? 0))) {
  const s = shards.reduce((m, x) => (x.load < m.load ? x : m))
  s.parts.push(p)
  s.load += times.parts[p] ?? 1
}
shards.forEach((s, i) => s.parts.length && jobs.push({ name: `check-brightmart ${i + 1}/${BM_SHARDS}`, args: ['scripts/check-brightmart.js'], env: { BM_PARTS: s.parts.join('|'), BM_TIMES: '1' }, parts: s.parts }))
// longest first; a console-pages shard not timed yet (new shard count) is the long pole anyway
const estimate = (j) => times.jobs[j.name] ?? (j.name.startsWith('check-console-pages') ? Infinity : 0)
jobs.sort((a, b) => estimate(b) - estimate(a) || 0)

const run = (job) =>
  new Promise((done) => {
    const t0 = performance.now()
    let out = ''
    const child = spawn(node, job.args, { cwd: root, env: { ...process.env, ...job.env, FORCE_COLOR: '0' } })
    const timer = setTimeout(() => {
      out += `\n(timed out after ${TIMEOUT / 1000} s)`
      child.kill()
    }, TIMEOUT)
    child.stdout.on('data', (d) => (out += d))
    child.stderr.on('data', (d) => (out += d))
    child.on('close', (code) => {
      clearTimeout(timer)
      done({ job, code, out, seconds: (performance.now() - t0) / 1000 })
    })
  })

const started = performance.now()
const results = []
let next = 0
const worker = async () => {
  while (next < jobs.length) {
    const r = await run(jobs[next++])
    let ok = r.code === 0
    if (r.job.parts) {
      // a shard must have run exactly its sections
      const ran = [...r.out.matchAll(/^\s*([\d.]+) s {2}(.+)$/gm)].map((m) => ((times.parts[m[2].trim()] = Number(m[1])), m[2].trim()))
      const missing = r.job.parts.filter((p) => !ran.includes(p))
      if (missing.length) {
        ok = false
        r.out += `\nsections not run: ${missing.join(', ')}`
      }
      r.checks = Number(r.out.match(/all (\d+) checks passed/)?.[1] ?? 0) + Number(r.out.match(/(\d+) failed, (\d+) passed/)?.slice(1).reduce((a, b) => a + Number(b), 0) ?? 0)
    }
    r.ok = ok
    times.jobs[r.job.name] = r.seconds
    results.push(r)
    console.log(`${ok ? 'PASS' : 'FAIL'}  ${r.seconds.toFixed(1).padStart(6)} s  ${r.job.name}`)
  }
}
console.log(`${jobs.length} jobs on ${slots} slots (${parts.length} brightmart sections in ${BM_SHARDS} shards, console pages in ${CP_SHARDS})`)
await Promise.all(Array.from({ length: slots }, worker))

const failed = results.filter((r) => !r.ok)
for (const r of failed) console.log(`\n===== ${r.job.name} (exit ${r.code}) =====\n${r.out.trimEnd()}`)
const bm = results.filter((r) => r.job.parts)
const renders = results.filter((r) => r.job.name.startsWith('check-console-pages')).reduce((n, r) => n + Number(r.out.match(/(?:All|in) (\d+) (?:console screens|renders)/)?.[1] ?? 0), 0)
console.log(`\nbrightmart: ${bm.reduce((n, r) => n + r.checks, 0)} checks in ${bm.reduce((n, r) => n + r.job.parts.length, 0)}/${parts.length} sections; console pages: ${renders} renders`)
mkdirSync(dirname(cacheFile), { recursive: true })
writeFileSync(cacheFile, JSON.stringify(times, null, 1))
console.log(`${((performance.now() - started) / 1000).toFixed(1)} s wall`)
console.log(`ALL DONE fail=${failed.length}`)
process.exit(failed.length ? 1 : 0)
