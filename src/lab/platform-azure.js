// What the Azure portal pages do on a storage account beyond platform-systems.js: copy a blob, leases, blob headers and
// versions, CORS and lifecycle rules, and on a file share the quota, rename or move and the last write time.
// Pure: state in, new state out. The new fields are optional, so older saves keep working:
//   blob.lease { duration }   blob.contentType, blob.disposition   blob.versions [{ id, t, content }] (older ones)
//   account.cors [{ origins, methods, allowedHeaders, exposedHeaders, maxAge }]   account.lifecycle { rules }
import { deepClone } from './clone.js'

const edit = (state, account, fn) => {
  const s = deepClone(state)
  const acc = s.systems?.storage?.[account]
  if (!acc) return state
  const said = fn(acc, s)
  if (!said) return state
  acc.log.push({ t: s.clock, who: 'you', op: said[0], path: said[1], ok: true, text: `${said[0]} ${said[1]}` })
  return s
}
const blobIn = (acc, container, path) => acc.containers[container]?.blobs[path]

export const copyBlob = (state, account, container, path, to) =>
  edit(state, account, (acc, s) => {
    const from = blobIn(acc, container, path)
    const target = s.systems.storage[to.account ?? account]?.containers[to.container]
    const name = String(to.name ?? path).replace(/^\/+/, '')
    if (!from || from.tier === 'Archive' || !target || !name || target.blobs[name]) return null
    const copy = structuredClone(from)
    delete copy.lease
    delete copy.versions
    target.blobs[name] = { ...copy, t: s.clock }
    return ['Copy Blob', `${container}/${path} to ${to.container}/${name}`]
  })

export const setLease = (state, account, container, path, leased) =>
  edit(state, account, (acc) => {
    const b = blobIn(acc, container, path)
    if (!b || Boolean(b.lease) === leased) return null
    if (leased) b.lease = { duration: 'Infinite' }
    else delete b.lease
    return [leased ? 'Acquire Blob Lease' : 'Break Blob Lease', `${container}/${path}`]
  })

export const setBlobHeaders = (state, account, container, path, { contentType, disposition }) =>
  edit(state, account, (acc) => {
    const b = blobIn(acc, container, path)
    if (!b) return null
    b.contentType = contentType.trim()
    b.disposition = disposition.trim()
    return ['Set Blob Properties', `${container}/${path}`]
  })

// the old content becomes the current one; what was current stays as an older version
export const makeCurrentVersion = (state, account, container, path, id) =>
  edit(state, account, (acc, s) => {
    const b = blobIn(acc, container, path)
    const v = b?.versions?.find((x) => x.id === id)
    if (!v) return null
    b.versions = [...b.versions, { id: b.version ?? 'current', t: b.t, content: b.content }]
    Object.assign(b, { content: v.content, size: v.content.length, t: s.clock, version: `copy of ${id}` })
    return ['Copy Blob', `${container}/${path} from version ${id}`]
  })

export const setCors = (state, account, rules) =>
  edit(state, account, (acc) => {
    acc.cors = rules
    return ['Set Blob Service Properties', `CORS, ${rules.length} rules`]
  })

// the policy as JSON, as the Code view of Lifecycle management has it
export function parseLifecycle(text) {
  try {
    const policy = JSON.parse(text)
    return Array.isArray(policy?.rules) ? { policy } : { error: 'The policy needs a "rules" array.' }
  } catch (e) {
    return { error: e.message }
  }
}
export const setLifecycle = (state, account, policy) =>
  edit(state, account, (acc) => {
    acc.lifecycle = policy
    return ['Create or Update Management Policy', `${policy.rules.length} rules`]
  })

export const setShareQuota = (state, account, share, quota) =>
  edit(state, account, (acc) => {
    const x = acc.shares[share]
    if (!x || !(quota >= 1)) return null
    x.quota = Math.floor(quota)
    return ['Update Share Quota', `${share} to ${x.quota} GiB`]
  })

// into a folder of the same share; the folder is made when it is missing
export const moveShareFiles = (state, account, share, paths, folder) =>
  edit(state, account, (acc) => {
    const x = acc.shares[share]
    const dir = String(folder).replace(/^\/+|\/+$/g, '')
    if (!x) return null
    let moved = 0
    for (const p of paths) {
      const to = `${dir ? `${dir}/` : ''}${p.split('/').pop()}`
      if (!x.files[p] || x.files[to]) continue
      x.files[to] = x.files[p]
      delete x.files[p]
      moved++
    }
    const parts = dir.split('/').filter(Boolean)
    parts.forEach((_, i) => {
      const d = parts.slice(0, i + 1).join('/')
      if (!x.dirs.includes(d)) x.dirs.push(d)
    })
    return moved ? ['Rename File', `${moved} files to ${share}/${dir}`] : null
  })

export const touchShareFiles = (state, account, share, paths) =>
  edit(state, account, (acc, s) => {
    const x = acc.shares[share]
    const found = paths.filter((p) => x?.files[p])
    found.forEach((p) => (x.files[p].t = s.clock))
    return found.length ? ['Set File Properties', `last write time of ${found.length} files in ${share}`] : null
  })
