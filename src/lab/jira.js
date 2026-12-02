// The Jira board of the lab team. A lab with a `jira` ticket shows it on the board: its steps are the sub-tasks, the
// status follows the work (To Do, In Progress, In Review) and you close it with a root cause comment. What you change on
// the ticket lives in state.jira, so it is saved with the lab.
import { DAY, HOUR, MINUTE } from './platform.js'
import { OPS } from './platform-kit.js'

export const PROJECT = { key: 'BM', name: 'Brightmart Integrations', sprint: 'BM Sprint 14' }
export const STATUSES = ['To Do', 'In Progress', 'In Review', 'Done']
export const YOU = 'You'
export const PEOPLE = {
  [YOU]: { initials: 'YO', color: '#1f845a' },
  'Priya Nair': { initials: 'PN', color: '#6e5dc6' },
  'Daniel Ortiz': { initials: 'DO', color: '#c25100' },
  'Mei Tanaka': { initials: 'MT', color: '#0c66e4' },
  'Sam Okafor': { initials: 'SO', color: '#ae2e24' },
}
const REVIEWER = 'Daniel Ortiz'

// the other work of the sprint, so the board looks like a real team's board. They open read only.
export const TEAM_ISSUES = [
  { key: 'BM-138', type: 'Story', priority: 'Medium', status: 'In Progress', assignee: 'Mei Tanaka', reporter: 'Priya Nair', summary: 'Orders System API: add paging to GET /orders', description: 'Large customers get thousands of orders back in one call. Add limit and offset query parameters to the RAML and the flow.', labels: ['api', 'orders'], points: 5 },
  { key: 'BM-139', type: 'Bug', priority: 'High', status: 'In Review', assignee: 'Sam Okafor', reporter: 'Daniel Ortiz', summary: 'customer-export writes an empty file when the database is slow', description: 'The query times out after 30 seconds and the flow still writes the file with only the header row.', labels: ['batch', 'database'], points: 3 },
  { key: 'BM-140', type: 'Task', priority: 'Medium', status: 'Done', assignee: 'Mei Tanaka', reporter: 'Daniel Ortiz', summary: 'Rotate the Anypoint MQ client secret of warehouse-consumer', description: 'The secret is due for its yearly rotation. Update the protected property in Sandbox and Production.', labels: ['security'], points: 1 },
  { key: 'BM-141', type: 'Story', priority: 'Low', status: 'To Do', assignee: 'Sam Okafor', reporter: 'Priya Nair', summary: 'Stock file poll: add the region column to the warehouse file', description: 'Finance wants to split the stock report by region. The new column is optional for the first month.', labels: ['files'], points: 3 },
  { key: 'BM-144', type: 'Task', priority: 'Low', status: 'To Do', assignee: null, reporter: 'Daniel Ortiz', summary: 'Write the runbook for the nightly replenishment job', description: 'Support needs one page: what the job does, where it logs, and what to check first when it fails.', labels: ['docs'], points: 2 },
]

// the key of each sub-task, after the ticket's own key: BM-142 has BM-143 and on. Keys of team issues are skipped.
export function childKeys(ticket, count) {
  const used = new Set(TEAM_ISSUES.map((i) => i.key))
  const keys = []
  let n = Number(ticket.key.split('-')[1]) + 1
  while (keys.length < count) {
    const key = `${PROJECT.key}-${n++}`
    if (!used.has(key)) keys.push(key)
  }
  return keys
}

// The status follows the work: a sub-task done moves it to In Progress, all of them to In Review. Done needs your click.
export function statusOf(y, done) {
  if (y?.closed) return 'Done'
  const n = done.filter(Boolean).length
  if (n === done.length) return 'In Review'
  if (n > 0 || y?.started) return 'In Progress'
  return 'To Do'
}

// the mail Jira sends when the ticket is assigned to you, before the lab starts
export const assignedMail = (ticket, t) => ({
  t,
  to: OPS,
  subject: `[JIRA] ${ticket.reporter} assigned ${ticket.key} to you`,
  body: `${ticket.key}: ${ticket.summary}. Priority ${ticket.priority}. Open Jira from the console menu to read it. Its sub-tasks are the steps of the work.`,
  source: 'Jira',
})

const edit = (s, fn) => ({ ...s, jira: fn(s.jira ?? { comments: [] }) })
const mailOf = (s, subject, body) => [...s.mail, { t: s.clock, to: OPS, subject, body, source: 'Jira' }]

export const startWork = (s) => (s.jira?.started ? s : edit(s, (y) => ({ ...y, started: s.clock })))

export function addComment(s, ticket, text) {
  const body = text.trim()
  if (!body) return s
  return edit(s, (y) => ({ ...y, comments: [...(y.comments ?? []), { by: YOU, t: s.clock, text: body }] }))
}

// the reviewer reads the work once every sub-task is done, and asks for the root cause in a comment
export function review(s, ticket) {
  if (s.jira?.review) return s
  const text = `Thanks. The run is green again. Before you close ${ticket.key}, add a comment with the root cause and what you changed, so support can find it next time.`
  const next = edit(s, (y) => ({ ...y, review: s.clock, comments: [...(y.comments ?? []), { by: REVIEWER, t: s.clock, text }] }))
  return { ...next, mail: mailOf(s, `[JIRA] ${REVIEWER} commented on ${ticket.key}`, `${ticket.key} is In Review. ${REVIEWER}: ${text}`) }
}

// closing needs a comment of yours written after the review asked for it
export function closeError(s, status) {
  if (status !== 'In Review') return 'Every sub-task must be done first.'
  const mine = (s.jira?.comments ?? []).filter((c) => c.by === YOU && c.t >= (s.jira?.review ?? Infinity))
  return mine.length ? null : 'Add a comment with the root cause first. The reviewer asked for it.'
}
export function close(s, ticket) {
  const next = edit(s, (y) => ({ ...y, closed: s.clock }))
  return { ...next, mail: mailOf(s, `[JIRA] ${ticket.key} was moved to Done`, `${ticket.key}: ${ticket.summary}. Resolved by you. ${REVIEWER} and ${ticket.reporter} are watching it.`) }
}

// the History tab: what happened to the ticket, oldest first
export function historyOf(ticket, y) {
  const list = [
    { t: ticket.created, by: ticket.reporter, text: 'created the issue' },
    { t: ticket.created + 2 * MINUTE, by: ticket.reporter, text: `changed the Assignee to ${YOU}` },
  ]
  if (y?.started) list.push({ t: y.started, by: YOU, text: 'changed the Status from To Do to In Progress' })
  if (y?.review) list.push({ t: y.review, by: 'Automation for Jira', text: 'changed the Status to In Review: all sub-tasks are Done' })
  if (y?.closed) list.push({ t: y.closed, by: YOU, text: 'changed the Status from In Review to Done' })
  return list
}

// how long ago, as Jira writes it
export function ago(t, now) {
  const d = Math.max(0, now - t)
  const say = (n, unit) => `${n} ${unit}${n === 1 ? '' : 's'} ago`
  if (d < MINUTE) return 'just now'
  if (d < HOUR) return say(Math.floor(d / MINUTE), 'minute')
  if (d < DAY) return say(Math.floor(d / HOUR), 'hour')
  return say(Math.floor(d / DAY), 'day')
}
