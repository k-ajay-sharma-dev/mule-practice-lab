// Your own component icons. The built-in icons are original drawings. If you want the pictures of your own Anypoint Studio
// install, import them here: the files stay in this browser only (they are never uploaded, synced or added to the repo).
// A file is matched to a component by its name: logger.png, "HTTP Listener.png", set-variable.svg ... The name is compared
// with the component type and with its label, ignoring case, spaces, dashes and underscores.
import { useSyncExternalStore } from 'react'
import { COMPONENTS } from '../../flow/catalog.js'

const KEY = 'st.iconpack'
const EVENT = 'st-iconpack'

const norm = (s) => String(s).toLowerCase().replace(/[^a-z0-9]/g, '')
let cache = { raw: undefined, value: {} }

function read() {
  let raw = null
  try {
    raw = localStorage.getItem(KEY)
  } catch {
    // storage blocked: no pack
  }
  if (raw === cache.raw) return cache.value
  let value = {}
  try {
    const v = JSON.parse(raw)
    if (v && typeof v === 'object' && !Array.isArray(v)) value = v
  } catch {
    value = {}
  }
  cache = { raw, value }
  return value
}

function subscribe(fn) {
  window.addEventListener(EVENT, fn)
  return () => window.removeEventListener(EVENT, fn)
}

export const useIconPack = () => useSyncExternalStore(subscribe, read, read)

// the lookup table: normalized name -> component type
function names() {
  const by = new Map()
  for (const [type, def] of Object.entries(COMPONENTS)) {
    by.set(norm(type), type)
    if (def.label) by.set(norm(def.label), type)
  }
  return by
}

const toDataUrl = (file) =>
  new Promise((resolve, reject) => {
    const r = new FileReader()
    r.onload = () => resolve(r.result)
    r.onerror = () => reject(r.error)
    r.readAsDataURL(file)
  })

// files: FileList or array. Returns { matched: [type], unmatched: [file name], failed: boolean }
export async function importIcons(files) {
  const by = names()
  const next = { ...read() }
  const matched = []
  const unmatched = []
  for (const file of Array.from(files)) {
    if (!/^image\//.test(file.type) && !/\.(png|svg|gif|jpe?g|webp)$/i.test(file.name)) {
      unmatched.push(file.name)
      continue
    }
    const type = by.get(norm(file.name.replace(/\.[^.]+$/, '')))
    if (!type) {
      unmatched.push(file.name)
      continue
    }
    next[type] = await toDataUrl(file)
    matched.push(type)
  }
  let failed = false
  try {
    localStorage.setItem(KEY, JSON.stringify(next))
    window.dispatchEvent(new Event(EVENT))
  } catch {
    failed = true // too large for this browser's storage
  }
  return { matched, unmatched, failed }
}

export function resetIconPack() {
  try {
    localStorage.removeItem(KEY)
  } catch {
    // nothing stored
  }
  window.dispatchEvent(new Event(EVENT))
}

export const iconPackCount = () => Object.keys(read()).length
