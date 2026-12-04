// Studio inside the Platform Lab: a project imported from Exchange gets the APIkit scaffold, its flows read in the Studio
// reader, and what the learner does in Studio (API Autodiscovery in the main file, then Commit and push) moves the steps of
// the guide: "Import the specification into Studio" and "Add API Autodiscovery and commit it".
import { fromXml } from '../src/flow/import.js'
import { commitStudio } from '../src/lab/github.js'
import { importSpec, newPlatform, saveStudioFiles, setStudio } from '../src/lab/platform.js'
import { e2eKit } from '../src/lab/platform-e2e-kit.js'
import { autodiscoveryOf, scaffoldXml, studioFiles } from '../src/studio/scaffold.js'
import { checkLabTask, projectCounts, requirementsOf, wrapMule } from '../src/studio/lab-task.js'

const problems = []
const ASSET = 'supplier-stock-api'
const RAML = `#%RAML 1.0
title: Supplier Stock API
version: v1
mediaType: application/json
/stock-files:
  get:
    description: The files
    responses:
      200:
        body:
          example: |
            [{"file":"a.csv","status":"loaded"}]
/stock-files/{name}:
  get:
    description: One file
    responses:
      200:
        body:
          example: |
            {"file":"a.csv","status":"loaded"}
`
const kit = e2eKit({ title: 'Supplier Stock API', assetId: ASSET, raml: RAML, calls: [['GET', '/stock-files']], mock: 'GET /stock-files', pkg: 'stock-pkg', name: 'supplier-stock', client: { name: 'Supply Ops Portal' }, label: 'stock' })

const base = kit.solve.design(newPlatform({ studioPkgs: { [ASSET]: 'stock-pkg' } }))
let s = base
if (!kit.check.published(s)) problems.push('the test setup did not publish the API')

// File > Import > API specification from Exchange
s = importSpec(s, ASSET)
const step = kit.steps.studio()
if (!step.done(s)) problems.push('importing the API does not finish the step "Import the specification into Studio"')
let project = s.studio.find((p) => p.name === ASSET)
const files = studioFiles(project)
const main = `src/main/mule/${ASSET}.xml`
const xml = files[main]
try {
  const d = fromXml(xml).design
  const names = d.flows.map((f) => f.name)
  if (!names.includes(`${ASSET}-main`)) problems.push(`the scaffold has no main flow (${names.join(', ')})`)
  if (d.flows.length < 3) problems.push(`the scaffold has ${d.flows.length} flows, expected the main flow and one per method`)
} catch (e) {
  problems.push(`the Studio reader cannot read the scaffold: ${e.message}`)
}
if (scaffoldXml(project) !== xml) problems.push('studioFiles does not use the scaffold')

// without autodiscovery the export step is not done; the learner adds the element in Studio, then Commit and push
if (kit.steps.export('', '').done(s)) problems.push('the export step is done before anything was added')
const edited = { ...files, [main]: xml.replace(`  <flow name="${ASSET}-main">`, `  <api-gateway:autodiscovery apiId="\${api.id}" flowRef="${ASSET}-main" doc:name="API Autodiscovery"/>\n\n  <flow name="${ASSET}-main">`) }
const found = autodiscoveryOf(edited, ASSET)
if (!found || found.apiId !== '${api.id}' || found.flowRef !== `${ASSET}-main`) problems.push(`the autodiscovery is not read back from the file: ${JSON.stringify(found)}`)
s = setStudio(saveStudioFiles(s, ASSET, edited), ASSET, { autodiscovery: found })
s = commitStudio(s, ASSET)
if (!kit.steps.export('', '').done(s)) problems.push('Commit and push after API Autodiscovery does not finish the export step')

// a wrong flow name must not finish it
let t = importSpec(base, ASSET)
t = commitStudio(setStudio(t, ASSET, { autodiscovery: { apiId: '${api.id}', flowRef: 'wrong-flow' } }), ASSET)
if (kit.steps.export('', '').done(t)) problems.push('a wrong flow name finishes the export step')

// the Studio task of the labs: the scaffold alone does not tick it, the model answer in the project does, and the lab
// accepts a project that carries the finished task (the solve of the guide marks it)
for (const lab of ['e2e-sftp', 'e2e-ftp', 'e2e-azure-blob']) {
  const mod = await import(`../src/lab/failures/${lab}.lab.js`)
  const l = mod.LABS[0]
  const st = l.start()
  const entry = Object.entries(st.studioTasks ?? {})[0]
  if (!entry) {
    problems.push(`${lab}: the lab has no Studio task`)
    continue
  }
  const [assetId, task] = entry
  let reqs
  try {
    reqs = requirementsOf(task.xml)
  } catch (e) {
    problems.push(`${lab}: the model answer does not read in Studio: ${e.message}`)
    continue
  }
  const designOf = (text) => ({ design: fromXml(text).design })
  const model = { 'src/main/mule/x.xml': wrapMule(task.xml) }
  const have = projectCounts(model, (p) => designOf(model[p]))
  if (!checkLabTask(reqs, have).every((r) => r.pass)) problems.push(`${lab}: the model answer does not tick its own task`)
  const scaffold = { 'src/main/mule/x.xml': scaffoldXml({ name: assetId, version: '1.0.0', raml: `#%RAML 1.0\ntitle: t\n/x:\n  get:\n    responses:\n      200:\n        body:\n          example: |\n            {"a":1}\n` }) }
  const bare = projectCounts(scaffold, (p) => designOf(scaffold[p]))
  if (checkLabTask(reqs, bare).every((r) => r.pass)) problems.push(`${lab}: the scaffold alone already ticks the task`)
  const task2 = l.steps.find((x) => x.title === 'Import the specification into Studio and build the flow')
  if (!task2) problems.push(`${lab}: no step for the Studio task`)
}

if (problems.length) {
  console.error(problems.join('\n'))
  process.exit(1)
}
console.log('Studio in the lab: import, scaffold, API Autodiscovery and Commit and push all move the steps.')
