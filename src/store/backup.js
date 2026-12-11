import { BACKUP_KEYS, writeLocal } from './local.js'
import { LAB_SOLVED_KEY, mergeSolvedLabs, readSolvedLabs, writeSolvedLabs } from './labs.js'
import { mergeSolvedTickets, readSolvedTickets, TICKET_SOLVED_KEY, writeSolvedTickets } from './tickets.js'
import { FAILURE_SOLVED_KEY, mergeSolvedFailures, readSolvedFailures, writeSolvedFailures } from './failures.js'

// A backup file you keep yourself: everything that cloud sync carries except the runner settings, in one JSON file.
const APP = 'mule-practice-lab'

export function exportBackup() {
  const data = {}
  for (const key of BACKUP_KEYS) {
    const value = localStorage.getItem(key)
    if (value != null) data[key] = value
  }
  const file = { app: APP, version: 1, exportedAt: new Date().toISOString(), data }
  const url = URL.createObjectURL(new Blob([JSON.stringify(file, null, 2)], { type: 'application/json' }))
  const a = document.createElement('a')
  a.href = url
  a.download = `mule-practice-lab-backup-${new Date().toLocaleDateString('en-CA')}.json`
  a.click()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}

const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v)
const parse = (s) => {
  try {
    return JSON.parse(s)
  } catch {
    return null
  }
}

// Restores a backup into this browser. Problems merge — for each one the newer version wins, so restoring an
// old file never throws away newer work; practice days, solved labs and solved failures are combined; everything else is taken from the file.
// Returns the number of problems in the file. Throws with a readable message for a wrong file.
export async function importBackup(file) {
  const backup = parse(await file.text())
  if (!isObject(backup) || backup.app !== APP || !isObject(backup.data)) {
    throw new Error("That file isn't a Mule Practice Lab backup.")
  }
  const { data } = backup

  const fromFile = parse(data['pl.progress'])
  const progress = isObject(parse(localStorage.getItem('pl.progress'))) ? parse(localStorage.getItem('pl.progress')) : {}
  let problems = 0
  if (isObject(fromFile)) {
    for (const [id, entry] of Object.entries(fromFile)) {
      if (!isObject(entry)) continue
      problems++
      if (!isObject(progress[id]) || (progress[id].updatedAt ?? '') < (entry.updatedAt ?? '')) progress[id] = entry
    }
    writeLocal('pl.progress', JSON.stringify(progress))
  }

  const days = parse(data['pl.activity'])
  if (isObject(days)) {
    const merged = isObject(parse(localStorage.getItem('pl.activity'))) ? parse(localStorage.getItem('pl.activity')) : {}
    for (const [day, v] of Object.entries(days)) {
      if (!isObject(v)) continue
      const mine = isObject(merged[day]) ? merged[day] : { actions: 0, solved: 0 }
      merged[day] = { actions: Math.max(mine.actions || 0, v.actions || 0), solved: Math.max(mine.solved || 0, v.solved || 0) }
    }
    writeLocal('pl.activity', JSON.stringify(merged))
  }

  // a lab solved before stays solved
  const labs = parse(data[LAB_SOLVED_KEY])
  if (isObject(labs)) writeSolvedLabs(mergeSolvedLabs(readSolvedLabs(), labs))
  // and a solved support ticket
  const tickets = parse(data[TICKET_SOLVED_KEY])
  if (isObject(tickets)) writeSolvedTickets(mergeSolvedTickets(readSolvedTickets(), tickets))
  // and so does a failure of the Failure Lab
  const failures = parse(data[FAILURE_SOLVED_KEY])
  if (Array.isArray(failures)) writeSolvedFailures(mergeSolvedFailures(readSolvedFailures(), failures))

  for (const key of BACKUP_KEYS) {
    if (key === 'pl.progress' || key === 'pl.activity' || key === LAB_SOLVED_KEY || key === TICKET_SOLVED_KEY || key === FAILURE_SOLVED_KEY) continue
    if (typeof data[key] === 'string') writeLocal(key, data[key])
  }
  return problems
}
