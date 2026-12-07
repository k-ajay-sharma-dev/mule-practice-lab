// Builds the tree of the Package Explorer from the flat files of the project.
const ROOTS = ['src/main/mule', 'src/main/resources', 'src/test/munit', 'src/test/resources']
const TAIL = ['mule-artifact.json', 'pom.xml']

export const PROJECT_KEY = 'project'

const byName = (a, b) => {
  if (a.kind !== b.kind) return a.kind === 'folder' ? -1 : 1
  return a.label.localeCompare(b.label)
}

// children of one folder path: sub folders (from file paths and from extra empty folders) and files
function childrenOf(base, paths, extra, readOnly) {
  const prefix = base ? base + '/' : ''
  const folders = new Set()
  const files = []
  for (const p of paths) {
    if (!p.startsWith(prefix)) continue
    const rest = p.slice(prefix.length)
    const i = rest.indexOf('/')
    if (i === -1) files.push(p)
    else folders.add(prefix + rest.slice(0, i))
  }
  for (const f of extra) {
    if (!f.startsWith(prefix)) continue
    const rest = f.slice(prefix.length)
    if (rest) folders.add(prefix + rest.split('/')[0])
  }
  const out = []
  for (const f of folders) {
    out.push({ key: 'd:' + f, path: f, label: f.slice(prefix.length), kind: 'folder', children: childrenOf(f, paths, extra, readOnly) })
  }
  for (const p of files) out.push({ key: 'f:' + p, path: p, label: p.slice(prefix.length), kind: 'file' })
  return out.sort(byName)
}

const SERVER_JARS = [
  'mule-core-4.6.0.jar', 'mule-module-service-4.6.0.jar', 'mule-module-extensions-support-4.6.0.jar', 'mule-module-launcher-4.6.0.jar',
  'mule-module-deployment-4.6.0.jar', 'mule-module-artifact-4.6.0.jar', 'mule-api-1.6.0.jar', 'mule-sdk-api-0.9.0.jar',
  'mule-runtime-impl-bom-4.6.0.jar', 'mule-module-logging-4.6.0.jar', 'mule-tests-unit-4.6.0.jar', 'mule-service-scheduler-1.6.0.jar',
]
const JRE_MODULES = ['java.base', 'java.logging', 'java.management', 'java.naming', 'java.sql', 'java.xml', 'jdk.httpserver']

// the library nodes, side by side under the project as in Studio: one per dependency of pom.xml, the JRE and the runtime
function libraries(pom) {
  const jar = (key, label) => ({ key, label, kind: 'library-item', jar: true, readOnly: true })
  const lib = (key, label, jars) => ({ key, label, kind: 'library-item', readOnly: true, children: jars.map((j) => jar(key + ':' + j, j)) })
  const deps = []
  for (const m of pom.matchAll(/<dependency>([\s\S]*?)<\/dependency>/g)) {
    const art = /<artifactId>([^<]+)<\/artifactId>/.exec(m[1])?.[1]
    const ver = /<version>([^<]+)<\/version>/.exec(m[1])?.[1]?.trim()
    if (!art) continue
    // mule-http-connector shows as HTTP, mule-db-connector as DB
    const short = art.replace(/^mule4?-|-(connector|module)$/g, '')
    const name = short.length <= 4 ? short.toUpperCase() : short.split('-').map((w) => w[0].toUpperCase() + w.slice(1)).join(' ')
    deps.push(lib('lib:dep:' + art, name + (ver ? ` [v${ver}]` : ''), [art + (ver ? '-' + ver : '') + '.jar']))
  }
  return [...deps, lib('lib:jre', 'JRE System Library [JDK 17 (Embedded)]', JRE_MODULES), lib('lib:server', 'Mule Server 4.6.0 EE', SERVER_JARS)]
}

export function buildTree(projectName, files, extraFolders) {
  const paths = Object.keys(files)
  const children = []
  for (const r of ROOTS) {
    children.push({ key: 'd:' + r, path: r, label: r, kind: 'folder', root: true, children: childrenOf(r, paths, extraFolders) })
  }
  children.push(...libraries(files['pom.xml'] ?? ''))
  const inRoots = (p) => ROOTS.some((r) => p.startsWith(r + '/'))
  const rest = paths.filter((p) => !inRoots(p) && !TAIL.includes(p) && !p.startsWith('target/'))
  const restExtra = extraFolders.filter((f) => !ROOTS.some((r) => f === r || f.startsWith(r + '/')) && f !== 'target' && !f.startsWith('target/'))
  const target = childrenOf('target', paths, extraFolders)
  children.push({ key: 'd:target', path: 'target', label: 'target', kind: 'folder', root: true, children: target })
  children.push(...childrenOf('', rest, restExtra))
  for (const t of TAIL) {
    if (t in files) children.push({ key: 'f:' + t, path: t, label: t, kind: 'file' })
  }
  return { key: PROJECT_KEY, label: projectName, kind: 'project', children }
}

// the visible rows, in order, for the set of expanded keys
export function flatten(root, expanded) {
  const rows = []
  const walk = (n, depth, parent) => {
    rows.push({ node: n, depth, parent })
    if (n.children && expanded.has(n.key)) for (const c of n.children) walk(c, depth + 1, n.key)
  }
  walk(root, 0, null)
  return rows
}

// every key that has children, to show all of them while a filter is on
export function allKeys(root) {
  const keys = new Set()
  const walk = (n) => {
    if (!n.children) return
    keys.add(n.key)
    n.children.forEach(walk)
  }
  walk(root)
  return keys
}

// the tree with only the nodes whose name has the text, and the folders above them
export function filterTree(node, text) {
  const q = text.toLowerCase()
  const walk = (n) => {
    const hit = n.label.toLowerCase().includes(q)
    if (!n.children) return hit ? n : null
    const kids = n.children.map(walk).filter(Boolean)
    if (kids.length || hit) return { ...n, children: kids }
    return null
  }
  return walk(node) ?? { ...node, children: [] }
}

// the keys of every folder above a file path
export function ancestorKeys(path) {
  const keys = [PROJECT_KEY]
  const parts = path.split('/')
  for (let i = 1; i < parts.length; i++) keys.push('d:' + parts.slice(0, i).join('/'))
  return keys
}

export const dirName = (p) => (p.includes('/') ? p.slice(0, p.lastIndexOf('/')) : '')
export const baseName = (p) => p.slice(p.lastIndexOf('/') + 1)
export const MINIMAL_MULE = '<?xml version="1.0" encoding="UTF-8"?>\n<mule xmlns="http://www.mulesoft.org/schema/mule/core">\n</mule>\n'
