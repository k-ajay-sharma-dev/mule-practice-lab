// A tab that was left open runs the build it started with, and asks for that build's files the first time a screen is
// opened. A deploy that only publishes the new files takes them away, and the screen fails. So the files of earlier
// builds are copied from the live site into the new build before it is published.
//   node scripts/keep-old-assets.js <live site URL> [dist folder]
// assets-kept.json in the site lists every asset with the time it was last part of a build; a file that has not been
// part of one for DAYS days is let go. On the first run there is no list, so the live files are found by following the
// names the page and its scripts mention.
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

const DAYS = 14
const MAX_BYTES = 600 * 1024 * 1024 // GitHub Pages allows a site of 1 GB
const [site, dist = 'dist'] = process.argv.slice(2)
if (!site) throw new Error('usage: node scripts/keep-old-assets.js <live site URL> [dist folder]')
const base = site.endsWith('/') ? site : `${site}/`
const folder = join(dist, 'assets')
mkdirSync(folder, { recursive: true })
const now = Date.now()
const built = new Set(readdirSync(folder))
const NAME = /[\w.-]+-[\w-]{8}\.(?:js|css|woff2?|svg|png|jpg|webp|json|wasm)\b/g

async function get(path) {
  try {
    const res = await fetch(new URL(path, base), { signal: AbortSignal.timeout(30000) })
    return res.ok ? Buffer.from(await res.arrayBuffer()) : null
  } catch {
    return null
  }
}

async function liveNames() {
  const listed = await get('assets-kept.json')
  if (listed) {
    try {
      return Object.entries(JSON.parse(listed.toString())).filter(([, t]) => now - t < DAYS * 86400000)
    } catch {
      console.log('assets-kept.json of the live site cannot be read; following the file names instead')
    }
  }
  const page = await get('index.html')
  return page ? [...new Set(page.toString().match(NAME) ?? [])].map((name) => [name, now]) : []
}

const queue = await liveNames()
const follow = !(await get('assets-kept.json'))
const seen = new Set()
const kept = Object.fromEntries([...built].map((name) => [name, now]))
let copied = 0
let bytes = 0
async function worker() {
  while (queue.length && bytes < MAX_BYTES) {
    const [name, t] = queue.shift()
    if (seen.has(name) || !/^[\w.-]+$/.test(name)) continue
    seen.add(name)
    const fresh = built.has(name)
    // an unchanged file still names others, which may be gone from the new build
    if (fresh && !follow) continue
    const body = fresh ? readFileSync(join(folder, name)) : await get(`assets/${name}`)
    if (!body) continue
    if (!fresh) {
      writeFileSync(join(folder, name), body)
      kept[name] = t
      copied += 1
      bytes += body.length
    }
    if (follow && /\.(js|css)$/.test(name)) for (const next of body.toString().match(NAME) ?? []) queue.push([next, now])
  }
}
// several at a time; a round that adds names while others are idle is picked up by the next round
while (queue.length && bytes < MAX_BYTES) await Promise.all(Array.from({ length: 8 }, worker))
writeFileSync(join(dist, 'assets-kept.json'), JSON.stringify(kept))
console.log(`kept ${copied} files of earlier builds (${(bytes / 1048576).toFixed(1)} MB) beside ${built.size} new ones${existsSync(join(dist, 'index.html')) ? '' : ' (no index.html in the folder!)'}`)
