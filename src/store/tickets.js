import { useSyncExternalStore } from 'react'
import { mergeSolvedLabs } from './labs.js'
import { onLocalChange, onRemoteChange, writeLocal } from './local.js'

// The support tickets of the Brightmart apps you solved: { ticketId: time it was first solved }. This is study progress,
// not part of the practice environment, so "Reset to default" keeps it; cloud sync and backup files carry it.
export const TICKET_SOLVED_KEY = 'pl.lab.tickets'

// the same shape as the solved labs: solved on any device stays solved, with the earliest time
export const mergeSolvedTickets = mergeSolvedLabs

function read() {
  try {
    return localStorage.getItem(TICKET_SOLVED_KEY)
  } catch {
    return null
  }
}

export function readSolvedTickets() {
  try {
    return mergeSolvedTickets(JSON.parse(read()), {})
  } catch {
    return {}
  }
}

export function writeSolvedTickets(solved) {
  writeLocal(TICKET_SOLVED_KEY, JSON.stringify(mergeSolvedTickets(solved, {})))
}

export function markTicketSolved(id) {
  const solved = readSolvedTickets()
  if (!solved[id]) writeSolvedTickets({ ...solved, [id]: new Date().toISOString() })
}

function subscribe(listener) {
  const changed = (key) => key === TICKET_SOLVED_KEY && listener()
  const offLocal = onLocalChange(changed)
  const offRemote = onRemoteChange(changed)
  const storage = (e) => (e.key === TICKET_SOLVED_KEY || e.key === null) && listener()
  window.addEventListener('storage', storage)
  return () => {
    offLocal()
    offRemote()
    window.removeEventListener('storage', storage)
  }
}

let last = { raw: null, value: {} }
function snapshot() {
  const raw = read()
  if (raw !== last.raw) last = { raw, value: readSolvedTickets() }
  return last.value
}

export function useSolvedTickets() {
  return useSyncExternalStore(subscribe, snapshot, snapshot)
}
