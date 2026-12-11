// Every product screen of the console is rendered with the state of every Platform Lab, at its start and, where the lab
// can solve itself, solved. A screen that cannot draw a lab's state crashes the page when it is picked in the menu.
import { createElement } from 'react'
import { renderToString } from 'react-dom/server'
import { createServer } from 'vite'

const memory = new Map()
globalThis.localStorage = { getItem: (k) => memory.get(k) ?? null, setItem: (k, v) => memory.set(k, String(v)), removeItem: (k) => memory.delete(k) }
globalThis.sessionStorage = globalThis.localStorage
// enough of a browser for modules that look around when they load
const nothing = () => {}
globalThis.window = globalThis
globalThis.matchMedia = () => ({ matches: false, addEventListener: nothing, removeEventListener: nothing })
globalThis.addEventListener ??= nothing
globalThis.removeEventListener ??= nothing
globalThis.location = { hash: '', pathname: '/', search: '', origin: 'http://localhost' }
globalThis.document = { documentElement: { classList: { add: nothing, remove: nothing, contains: () => false }, dataset: {} }, addEventListener: nothing, removeEventListener: nothing, querySelector: () => null, createElement: () => ({ style: {}, setAttribute: nothing }), body: {}, head: { appendChild: nothing } }

const PAGES = ['ApiManager', 'DesignCenter', 'Exchange', 'Monitoring', 'RuntimeManager', 'Tools:ApiClient', 'Tools:Backends', 'Tools:Inbox', 'AnypointMQ', 'Servers:DataCenter', 'KafkaUI', 'SftpClient', 'AzurePortal:BlobStorage', 'AzurePortal:FileShares', 'AzurePortal:KeyVault', 'DbConsole', 'MailServer', 'ServiceBus', 'JmsBroker', 'PrivateSpaces', 'FlowEditor', 'BatchMonitor', 'Visualizer', 'Salesforce', 'SapGui', 'Splunk', 'RuntimeFabric', 'FlexGateway', 'PartnerManager', 'Governance', 'AccessManagement', 'ReleaseBoard', 'SecureProps', 'CapacityPlanner', 'EpicFhir', 'Hl7Engine', 'Workday', 'ServiceNow', 'Snowflake', 'AwsConsole', 'Dynamics', 'Shopify', 'MerchHub', 'Jira', 'GitHub', 'Landscape']

const server = await createServer({ server: { middlewareMode: true, hmr: false, watch: null }, appType: 'custom', ssr: { external: ['react-router-dom'] }, logLevel: 'silent', optimizeDeps: { noDiscovery: true } })
const { PLATFORM_LABS } = await server.ssrLoadModule('/src/lab/platform-labs.js')
const { withTicket } = await server.ssrLoadModule('/src/lab/jira.js')
const { ENVS } = await server.ssrLoadModule('/src/lab/platform.js')
const { MemoryRouter } = await import('react-router-dom')

const pages = []
for (const entry of PAGES) {
  const [file, name = 'default'] = entry.split(':')
  pages.push([entry, (await server.ssrLoadModule(`/src/pages/anypoint/${file}.jsx`))[name]])
}

const found = new Map()
const note = (key, lab) => (found.has(key) ? found.get(key).add(lab) : found.set(key, new Set([lab])))
const quiet = console.error
console.error = () => {}
let renders = 0
// CP_SHARD=<i>/<n> renders only the labs whose index is i modulo n (check-all runs the n shards in parallel)
const [shard, shards] = (process.env.CP_SHARD ?? '0/1').split('/').map(Number)
for (const [index, base] of PLATFORM_LABS.entries()) {
  if (index % shards !== shard) continue
  const lab = withTicket(base, index)
  const states = []
  try {
    const start = lab.start()
    states.push(['start', start])
    if (lab.solve) states.push(['solved', lab.solve(start)])
  } catch (e) {
    note(`state: ${e.message}`, base.id)
  }
  const ticket = { issue: lab.jira, steps: lab.steps, done: lab.steps.map(() => false) }
  for (const [stage, state] of states) {
    for (const env of ENVS) {
      for (const [page, Page] of pages) {
        renders++
        try {
          renderToString(createElement(MemoryRouter, null, createElement(Page, { state: { ...state, env }, update: () => {}, place: { product: page }, go: () => {}, openEnv: () => {}, ticket })))
        } catch (e) {
          note(`${page} (${stage}, ${env}): ${e.message}\n      ${(e.stack.split('\n').find((l) => l.includes('/src/')) ?? '').trim()}`, base.id)
        }
      }
    }
  }
}
console.error = quiet
await server.close()
if (found.size) {
  for (const [what, labs] of [...found].slice(0, 40)) console.log(`${what}\n      ${labs.size} lab(s): ${[...labs].slice(0, 3).join(', ')}`)
  console.log(`${found.size} problems in ${renders} renders`)
  process.exit(1)
}
console.log(`All ${renders} console screens render.`)
