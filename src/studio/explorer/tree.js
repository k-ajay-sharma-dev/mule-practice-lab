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

export function buildTree(projectName, files, extraFolders) {
  const paths = Object.keys(files)
  const children = []
  for (const r of ROOTS) {
    children.push({ key: 'd:' + r, path: r, label: r, kind: 'folder', root: true, children: childrenOf(r, paths, extraFolders) })
  }
  children.push({
    key: 'lib',
    label: 'Mule Libraries',
    kind: 'library',
    readOnly: true,
    children: [
      { key: 'lib:server', label: 'Mule Server 4.6.0 EE', kind: 'library-item', readOnly: true },
      { key: 'lib:jre', label: 'JRE System Library [JavaSE-17]', kind: 'library-item', readOnly: true },
    ],
  })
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

// the keys of every folder above a file path
export function ancestorKeys(path) {
  const keys = [PROJECT_KEY]
  const parts = path.split('/')
  for (let i = 1; i < parts.length; i++) keys.push('d:' + parts.slice(0, i).join('/'))
  return keys
}

export const dirName = (p) => (p.includes('/') ? p.slice(0, p.lastIndexOf('/')) : '')
export const baseName = (p) => p.slice(p.lastIndexOf('/') + 1)
export const MINIMAL_MULE = '<?xml version="1.0" encoding="UTF-8"?>\n<mule xmlns="http://www.mulesoft.org/schema/mule/core"/>\n'
