// Vite plugin: exposes `virtual:practice-counts`, the number of labs in the Platform Lab and of failures in the Failure
// Lab, so the sidebar and the dashboard can show "solved/total" without loading the large lab and failure modules.
// `virtual:practice-groups` adds the ids and titles per Platform Lab group and per Failure Lab system, for the
// Dashboard and Weak Spots pages (it loads with them, not with the sidebar).
// Both are counted from the data itself at build time, so a new lab, a new failure or a new system in
// src/failure-lab/systems/index.js is counted on its own and nothing can drift.
import { execFileSync } from 'node:child_process'
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'

const VIRTUAL_ID = 'virtual:practice-counts'
const RESOLVED_ID = '\0' + VIRTUAL_ID
const GROUPS_ID = 'virtual:practice-groups'
const RESOLVED_GROUPS_ID = '\0' + GROUPS_ID

// Run in a fresh Node process, so an edited lab or failure file is read again in dev (Node caches imported modules).
// The Platform Lab total and groups are the lists the page uses (ALL and SECTIONS in src/pages/lab/GuidedLabsScreen.jsx).
function count(root) {
  const url = (p) => pathToFileURL(resolve(root, p)).href
  const code = `
    const { GROUPS, PLATFORM_LABS } = await import(${JSON.stringify(url('src/lab/platform-labs.js'))})
    const { PIPELINE_LABS } = await import(${JSON.stringify(url('src/lab/pipeline-labs.js'))})
    const { GUIDED_LABS } = await import(${JSON.stringify(url('src/lab/labs.js'))})
    const { SYSTEMS } = await import(${JSON.stringify(url('src/failure-lab/systems/index.js'))})
    const labs = new Set([...PLATFORM_LABS, ...PIPELINE_LABS, ...GUIDED_LABS].map((l) => l.id)).size
    const failures = new Set(SYSTEMS.flatMap((s) => s.failures.map((f) => f.id))).size
    const pick = (list) => list.map((l) => ({ id: l.id, title: l.title }))
    const platform = [
      ...GROUPS.map((name) => [name, PLATFORM_LABS.filter((l) => l.group === name)]),
      ['CI/CD with GitHub Actions', PIPELINE_LABS],
      ['Policies and quotas', GUIDED_LABS.filter((l) => l.kind !== 'runtime')],
      ['Deployments', GUIDED_LABS.filter((l) => l.kind === 'runtime')],
    ].map(([name, list]) => ({ name, labs: pick(list) }))
    const failure = SYSTEMS.map((s) => ({ id: s.id, name: s.name, group: s.group, failures: s.failures.map((f) => ({ id: f.id, title: f.title, symptom: f.symptom })) }))
    console.log(JSON.stringify({ counts: { platformLabs: labs, failureLabs: failures }, groups: { platform, failure } }))
  `
  const out = execFileSync(process.execPath, ['--input-type=module', '-e', code], { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], maxBuffer: 16 * 1024 * 1024 })
  return JSON.parse(out.trim().split('\n').pop())
}

export default function practiceCounts() {
  let root = process.cwd()
  let strict = true
  let built = null
  return {
    name: 'practice-counts',
    configResolved(config) {
      root = config.root
      strict = config.command === 'build'
    },
    resolveId(id) {
      if (id === VIRTUAL_ID) return RESOLVED_ID
      if (id === GROUPS_ID) return RESOLVED_GROUPS_ID
    },
    load(id) {
      if (id !== RESOLVED_ID && id !== RESOLVED_GROUPS_ID) return
      if (!built) {
        try {
          built = count(root)
        } catch (err) {
          // a file mid-edit should not take the whole dev site down; a production build must fail
          if (strict) throw new Error(`practice counts: ${err.stderr || err.message}`)
          console.warn(`[practice-counts] could not count the labs: ${err.stderr || err.message}`)
          return id === RESOLVED_ID ? 'export default { platformLabs: 0, failureLabs: 0 }' : 'export default { platform: [], failure: [] }'
        }
      }
      return `export default ${JSON.stringify(id === RESOLVED_ID ? built.counts : built.groups)}`
    },
    configureServer(server) {
      const refresh = (file) => {
        const f = file.replace(/\\/g, '/')
        if (!f.includes('/src/lab/') && !f.includes('/src/failure-lab/')) return
        built = null
        for (const id of [RESOLVED_ID, RESOLVED_GROUPS_ID]) {
          const mod = server.moduleGraph.getModuleById(id)
          if (mod) server.reloadModule(mod)
        }
      }
      server.watcher.on('change', refresh)
      server.watcher.on('add', refresh)
      server.watcher.on('unlink', refresh)
    },
  }
}
