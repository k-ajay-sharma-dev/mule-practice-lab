// The Jira board of the lab team. Every guided lab comes as a ticket assigned to you: you move it to In Progress before
// any work counts, its steps are the sub-tasks, automation moves it to In Review when they are done, the reviewer asks
// for a comment, and you close it. What you change on the ticket lives in state.jira, so it is saved with the lab.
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

// groups whose labs build something new come as a Story; the rest are problems to fix and come as a Bug
const STORY_GROUPS = ['Brightmart go-live', 'Full life cycle', 'End to end by system', 'API-led project', 'Versioning without breaking consumers', 'Your own servers', 'Scaling and release', 'Governance and access', 'Observability']
const REPORTERS = ['Priya Nair', 'Mei Tanaka', 'Sam Okafor']
const FIB = [1, 2, 3, 5, 8]
const slug = (text) => text.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 24)

// The place a lab had before the go-live parts were reordered: parts 9 to 16 came before the labs of parts 17 to 24 in the
// list (ids 26 to 33). Ticket keys come from that place, so the mails and comments of saved runs keep their ticket.
function keyPlace(lab, index) {
  const n = Number(/^p-golive-(\d+)$/.exec(lab.id)?.[1])
  if (n >= 9 && n <= 16) return index - 8
  if (n >= 26 && n <= 33) return index + 8
  return index
}

// The ticket of a lab: the one written in the lab, or one made from its title, scenario and group. `index` is the
// lab's place in the list.
export function ticketFor(lab, index) {
  if (lab.jira) return lab.jira
  const story = STORY_GROUPS.includes(lab.group)
  const place = keyPlace(lab, index)
  return {
    key: `${PROJECT.key}-${200 + place * 20}`,
    type: story ? 'Story' : 'Bug',
    priority: story ? 'Medium' : 'High',
    reporter: REPORTERS[place % REPORTERS.length],
    summary: lab.title,
    description: [lab.scenario],
    acceptance: story
      ? ['Every sub-task is Done and checked in the console', 'A comment explains what was built and how it was checked']
      : ['The problem is fixed and the fix is checked in the console', 'The root cause and the fix are written in a comment on this ticket'],
    labels: [story ? 'feature' : 'prod-support', ...(lab.group ? [slug(lab.group)] : [])], // a mystery has no group
    component: lab.group,
    points: FIB.find((n) => n * 5 >= (lab.minutes ?? 10)) ?? 8,
  }
}
const isStory = (ticket) => ticket.type === 'Story'

// Every lab runs through its ticket: a first step picks it up, every other step counts only once it is In Progress,
// and a last step closes it. The assignment mail is in the Inbox when the lab starts.
export function withTicket(lab, index) {
  const ticket = ticketFor(lab, index)
  const pick = { ticket: true, title: `Move ${ticket.key} to In Progress`, how: `Open Jira from the console menu, open ${ticket.key} and set its status to In Progress. Pick up a ticket before you start, so the team sees who works on it. No other step counts until you do.`, done: (s) => Boolean(s.jira?.started) }
  const close = {
    ticket: true,
    title: `Close ${ticket.key} in Jira`,
    how: isStory(ticket)
      ? `When every sub-task is done the ticket moves to In Review and ${REVIEWER} comments. Add a comment that sums up what you built and how you checked it, then set the status to Done.`
      : `When every sub-task is done the ticket moves to In Review and ${REVIEWER} comments. Add a comment with the root cause and the fix, then set the status to Done.`,
    done: (s) => Boolean(s.jira?.closed),
  }
  const gated = lab.steps.map((step) => (step.ask ? step : { ...step, done: (s) => Boolean(s.jira?.started) && Boolean(step.done(s)) }))
  return {
    ...lab,
    jira: ticket,
    steps: [pick, ...gated, close],
    start: () => {
      const s = lab.start()
      const created = ticket.created ?? s.clock - 50 * MINUTE
      return { ...s, mail: [...s.mail, assignedMail(ticket, created + 2 * MINUTE)].sort((a, b) => a.t - b.t), jira: { created, comments: [] } }
    },
  }
}

// The status follows the work: In Progress once you pick it up, In Review when every sub-task is done, Done by your click
export function statusOf(y, done) {
  if (y?.closed) return 'Done'
  if (!y?.started) return 'To Do'
  return done.every(Boolean) ? 'In Review' : 'In Progress'
}

// the mail Jira sends when the ticket is assigned to you, before the lab starts
export const assignedMail = (ticket, t) => ({
  t,
  to: OPS,
  subject: `[JIRA] ${ticket.reporter} assigned ${ticket.key} to you`,
  body: `${ticket.key}: ${ticket.summary}. ${ticket.type}, priority ${ticket.priority}. Open Jira from the console menu, move it to In Progress and start. Its sub-tasks are the steps of the work.`,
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

// the reviewer reads the work once every sub-task is done, and asks for a comment before it is closed
export function review(s, ticket) {
  if (s.jira?.review) return s
  const text = isStory(ticket)
    ? `Thanks, this looks good. Before you close ${ticket.key}, add a comment that sums up what you built and how you checked it, so the team can find it later.`
    : `Thanks. It works again. Before you close ${ticket.key}, add a comment with the root cause and what you changed, so support can find it next time.`
  const next = edit(s, (y) => ({ ...y, review: s.clock, comments: [...(y.comments ?? []), { by: REVIEWER, t: s.clock, text }] }))
  return { ...next, mail: mailOf(s, `[JIRA] ${REVIEWER} commented on ${ticket.key}`, `${ticket.key} is In Review. ${REVIEWER}: ${text}`) }
}

// closing needs a comment of yours written after the review asked for it
export function closeError(s, status, ticket) {
  if (status !== 'In Review') return 'Every sub-task must be done first.'
  const mine = (s.jira?.comments ?? []).filter((c) => c.by === YOU && c.t >= (s.jira?.review ?? Infinity))
  if (mine.length) return null
  return ticket && isStory(ticket) ? 'Add a comment that sums up the work first. The reviewer asked for it.' : 'Add a comment with the root cause first. The reviewer asked for it.'
}
export function close(s, ticket) {
  const next = edit(s, (y) => ({ ...y, closed: s.clock }))
  return { ...next, mail: mailOf(s, `[JIRA] ${ticket.key} was moved to Done`, `${ticket.key}: ${ticket.summary}. Resolved by you. ${REVIEWER} and ${ticket.reporter} are watching it.`) }
}

// the History tab: what happened to the ticket, oldest first
export function historyOf(ticket, y) {
  const created = y?.created ?? ticket.created ?? 0
  const list = [
    { t: created, by: ticket.reporter, text: 'created the issue' },
    { t: created + 2 * MINUTE, by: ticket.reporter, text: `changed the Assignee to ${YOU}` },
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
