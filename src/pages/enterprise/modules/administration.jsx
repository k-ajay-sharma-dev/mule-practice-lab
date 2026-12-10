// Administration: the users and roles of the company sign-in, the access changes that Workday made through
// hr-identity-sync, and the sign-in audit kept in the shared practice state. Nobody creates an account here: a hire, a
// new job or a termination in Workday does (lab/brightmart-staff.js).
// Routes: '' users, 'roles', 'access', 'audit', 'users/<user name>' (object page of one user).
import { useState } from 'react'
import { PORTALS, roleOf, ROLES, USERS } from '../auth.js'
import { moduleOf, MODULES } from '../modules.js'
import { accessChanges, ROLE_OF_JOB, staffAccounts, SYNC_APP, syncInfo, syncNow } from '../../../lab/brightmart-staff.js'
import { when } from '../../../lab/brightmart-sor.js'
import TrafficControl from '../../brightmart/TrafficControl.jsx'
import { applyFilters, Button, DataTable, EmptyState, FilterBar, formatDateTime, ObjectPage, Page, StatusBadge, Tabs, Timeline, useConfirm, useToast } from '../ui.jsx'

const TABS = [
  { id: 'users', label: 'Users' },
  { id: 'roles', label: 'Roles' },
  { id: 'access', label: 'Access changes' },
  { id: 'audit', label: 'Sign-in audit' },
]
const resultTone = (r) => (r === 'Success' ? 'success' : r === 'Signed out' ? 'neutral' : 'danger')
const statusTone = (s) => (s === 'Active' ? 'success' : s === 'Not started' ? 'warning' : 'danger')
// the accounts of the directory with the portal of their role
const accountsOf = (state) => staffAccounts(state).map((a) => ({ ...a, portal: roleOf(a.role)?.portal ?? 'ops' }))
const EVENT_NAMES = { 'sign-out': 'Sign-out', 'audit-cleared': 'Audit cleared', 'session-ended': 'Session ended' }

// where the accounts come from: the app, its last run, and a run on demand
function SyncBar({ state, act, openPlatform }) {
  const info = syncInfo(state)
  const last = info.last
  return (
    <div className="ent-alert" role="status">
      <span>
        Accounts come from Workday through <span className="ent-mono">{SYNC_APP}</span> ({info.app ? info.app.status : 'not deployed'}).{' '}
        {last ? `Last run ${when(last.t)}: ${last.ok ? `${last.events} event(s), ${last.changed} change(s)` : last.error}` : 'It has not run yet: the accounts are the ones seeded at go-live.'}
      </span>{' '}
      <Button size="sm" onClick={() => act(syncNow)} disabled={info.app?.status !== 'Running'}>
        Sync now
      </Button>{' '}
      {openPlatform && (
        <Button size="sm" variant="ghost" onClick={() => openPlatform({ product: 'Workday', view: 'Workers' })}>
          Open Workday
        </Button>
      )}
    </div>
  )
}
const auditOf = (state) => [...(state.identity?.audit ?? [])].reverse()
const appNames = (role) =>
  (roleOf(role)?.modules ?? [])
    .filter((m) => m !== 'home')
    .map((m) => moduleOf(m)?.name ?? m)
    .join(', ')

function UsersTab({ state, navigate }) {
  const audit = auditOf(state)
  const rows = accountsOf(state).map((u) => {
    const last = audit.find((a) => a.who === u.user && a.result === 'Success')
    return { ...u, roleName: u.role ?? 'No role', portalName: PORTALS[u.portal].name, last: last?.when ?? null, failed: audit.filter((a) => a.who === u.user && a.event === 'sign-in' && a.result !== 'Success').length }
  })
  return (
    <DataTable
      title="Users"
      rowKey="user"
      rows={rows}
      onRowClick={(u) => navigate(`users/${encodeURIComponent(u.user)}`)}
      initialSort={{ key: 'name', dir: 'asc' }}
      columns={[
        { key: 'name', label: 'Name' },
        { key: 'user', label: 'User name', mono: true },
        { key: 'roleName', label: 'Role' },
        { key: 'status', label: 'Status', render: (u) => <StatusBadge tone={statusTone(u.status)}>{u.status}</StatusBadge> },
        { key: 'source', label: 'Source' },
        { key: 'employeeId', label: 'Employee ID', mono: true, hidden: true },
        { key: 'sync', label: 'Last sync', render: (u) => (u.sync === null || u.sync === undefined ? 'Seeded at go-live' : when(u.sync)), nowrap: true },
        { key: 'portalName', label: 'Portal', hidden: true },
        { key: 'team', label: 'Team', hidden: true },
        { key: 'last', label: 'Last sign-in', render: (u) => formatDateTime(u.last), nowrap: true },
        { key: 'failed', label: 'Failed attempts', align: 'end', render: (u) => (u.failed ? <StatusBadge tone="danger">{u.failed}</StatusBadge> : 0) },
      ]}
    />
  )
}

function RolesTab({ state }) {
  const accounts = accountsOf(state)
  const jobs = (role) => Object.entries(ROLE_OF_JOB).filter(([, r]) => r === role).map(([j]) => j).join(', ')
  const rows = ROLES.map((r) => ({ ...r, portalName: PORTALS[r.portal].name, apps: appNames(r.id), jobs: jobs(r.id), users: accounts.filter((u) => u.role === r.id && u.status === 'Active').length }))
  return (
    <DataTable
      title="Roles"
      rows={rows}
      pageSize={0}
      columns={[
        { key: 'id', label: 'Role' },
        { key: 'portalName', label: 'Portal' },
        { key: 'apps', label: 'Apps' },
        { key: 'jobs', label: 'Workday job profiles', render: (r) => <span className="ent-mono">{r.jobs || '-'}</span> },
        { key: 'extra', label: 'Also', sortable: false, render: (r) => [r.handheld && 'Handheld', r.platform && 'Anypoint Platform', r.partners && 'Partner portal'].filter(Boolean).join(', ') || '-' },
        { key: 'users', label: 'Users', align: 'end' },
        { key: 'text', label: 'Description', hidden: true },
      ]}
    />
  )
}

const AUDIT_FILTERS = [
  { key: 'result', label: 'Result', options: ['Success', 'Failed', 'Signed out'], test: (row, v) => (v === 'Failed' ? row.result.startsWith('Failed') : row.result === v) },
  { key: 'who', label: 'User', options: USERS.map((u) => u.user) },
  { key: 'role', label: 'Role', options: ROLES.map((r) => r.id) },
]

function AuditTab({ state, update, user }) {
  const [values, setValues] = useState({})
  const [search, setSearch] = useState('')
  const confirm = useConfirm()
  const toast = useToast()
  const all = auditOf(state).map((a, i) => ({ ...a, key: `${a.when}-${i}` }))
  const rows = applyFilters(all, AUDIT_FILTERS, values, search, (a) => `${a.who} ${a.role} ${a.result} ${a.portal}`)
  const clear = async () => {
    const ok = await confirm({ title: 'Clear the sign-in audit?', message: `All ${all.length} lines are deleted. A line saying who cleared it stays.`, confirmLabel: 'Clear audit', tone: 'danger' })
    if (!ok) return
    update((s) => ({ ...s, identity: { ...s.identity, audit: [{ who: user.user, role: user.role, portal: user.portal, event: 'audit-cleared', result: 'Audit cleared', when: new Date().toISOString() }] } }))
    toast('The sign-in audit is cleared.', 'success')
  }
  return (
    <>
      <FilterBar filters={AUDIT_FILTERS} values={values} onChange={setValues} search={search} onSearch={setSearch} searchPlaceholder="User, role or result" onReset={() => (setValues({}), setSearch(''))} />
      <DataTable
        title="Sign-in audit"
        rowKey="key"
        rows={rows}
        emptyText={all.length ? 'No lines match the filters.' : 'No sign-ins recorded yet.'}
        toolbar={
          <Button size="sm" variant="danger" disabled={!all.length} onClick={clear}>
            Clear audit
          </Button>
        }
        columns={[
          { key: 'when', label: 'When', render: (a) => formatDateTime(a.when), nowrap: true },
          { key: 'who', label: 'User', mono: true },
          { key: 'role', label: 'Role', render: (a) => a.role || '-' },
          { key: 'portal', label: 'Portal', render: (a) => PORTALS[a.portal]?.name ?? '-' },
          { key: 'event', label: 'Event', render: (a) => EVENT_NAMES[a.event] ?? 'Sign-in' },
          { key: 'result', label: 'Result', render: (a) => <StatusBadge tone={resultTone(a.result)}>{a.result}</StatusBadge> },
        ]}
      />
    </>
  )
}

// the access audit trail: what hr-identity-sync changed, because of which Workday event, with the correlation id of the
// run (the same id is in the log of the app, in Splunk and on the event staff.access-changed)
const changeRows = (list) => [...list].reverse().map((c, i) => ({ ...c, key: `${c.t}-${c.employeeId}-${i}` }))
function AccessTab({ state, navigate }) {
  const [search, setSearch] = useState('')
  const all = changeRows(accessChanges(state))
  const rows = applyFilters(all, [], {}, search, (c) => `${c.user} ${c.name} ${c.what} ${c.bp} ${c.cid}`)
  return (
    <>
      <FilterBar filters={[]} values={{}} onChange={() => {}} search={search} onSearch={setSearch} searchPlaceholder="User, change, Workday event or correlation id" onReset={() => setSearch('')} />
      <DataTable
        title="Access changes"
        rowKey="key"
        rows={rows}
        onRowClick={(c) => navigate(`users/${encodeURIComponent(c.user)}`)}
        emptyText={all.length ? 'No changes match.' : 'No access changes yet. Hire, move or terminate a worker in Workday.'}
        columns={[
          { key: 't', label: 'When', render: (c) => when(c.t), nowrap: true },
          { key: 'user', label: 'User', mono: true },
          { key: 'what', label: 'Change' },
          { key: 'bp', label: 'Because of' },
          { key: 'by', label: 'By', mono: true },
          { key: 'cid', label: 'Correlation id', mono: true, hidden: true },
        ]}
      />
    </>
  )
}

function UserPage({ state, name, navigate }) {
  const u = accountsOf(state).find((x) => x.user === name)
  if (!u)
    return (
      <Page title="User not found">
        <EmptyState title={`There is no user ${name}`} action={<Button onClick={() => navigate('')}>All users</Button>} />
      </Page>
    )
  const role = roleOf(u.role)
  const history = auditOf(state).filter((a) => a.who === u.user)
  const ok = history.filter((a) => a.result === 'Success')
  const failed = history.filter((a) => a.event === 'sign-in' && a.result !== 'Success')
  const changes = changeRows(accessChanges(state).filter((c) => c.employeeId === u.employeeId))
  return (
    <ObjectPage
      title={u.name}
      subtitle={u.team}
      status={[{ label: u.role ?? 'No role', tone: 'info' }, { label: u.status, tone: statusTone(u.status) }]}
      actions={<Button onClick={() => navigate('roles')}>View roles</Button>}
      facts={[
        { label: 'User name', value: <span className="ent-mono">{u.user}</span> },
        { label: 'Portal', value: PORTALS[u.portal].product },
        { label: 'Team', value: u.team },
        { label: 'Source', value: `${u.source}, employee ID ${u.employeeId}, job profile ${u.job}` },
        { label: 'Last sync', value: u.sync === null || u.sync === undefined ? 'Seeded at go-live' : `${when(u.sync)} by ${SYNC_APP}` },
        ...(u.reason ? [{ label: 'Why', value: u.reason }] : []),
        { label: 'Sign-in method', value: 'Company sign-in, practice password' },
      ]}
      kpis={[
        { label: 'Sign-ins', value: ok.length },
        { label: 'Failed attempts', value: failed.length, tone: failed.length ? 'danger' : 'neutral' },
        { label: 'Last sign-in', value: ok[0] ? formatDateTime(ok[0].when).slice(11) : '-', hint: ok[0] ? formatDateTime(ok[0].when).slice(0, 10) : 'Never' },
      ]}
      sections={[
        {
          id: 'access',
          title: 'Access',
          content: (
            <DataTable
              columnChooser={false}
              pageSize={0}
              rows={MODULES.map((m) => ({ ...m, allowed: u.status === 'Active' && (role?.modules ?? []).includes(m.id), portalName: m.portals.map((p) => PORTALS[p].name).join(', ') }))}
              columns={[
                { key: 'name', label: 'App' },
                { key: 'portalName', label: 'Portal' },
                { key: 'text', label: 'What it does' },
                { key: 'allowed', label: 'Access', render: (m) => <StatusBadge tone={m.allowed ? 'success' : 'neutral'}>{m.allowed ? 'Allowed' : 'No access'}</StatusBadge> },
              ]}
            />
          ),
        },
        {
          id: 'history',
          title: 'Sign-in history',
          count: history.length,
          content: <Timeline items={history.map((a, i) => ({ id: i, kind: 'event', title: a.event === 'sign-out' ? 'Signed out' : a.event === 'session-ended' ? 'Session ended: account disabled' : a.result === 'Success' ? 'Signed in' : `Sign-in refused: ${a.result.replace(/^Failed: /, '')}`, author: PORTALS[a.portal]?.name, when: formatDateTime(a.when), tone: resultTone(a.result) === 'danger' ? 'danger' : undefined }))} emptyText="This user has not signed in yet." />,
        },
        {
          id: 'changes',
          title: 'Access changes from Workday',
          count: changes.length,
          content: <Timeline items={changes.map((c) => ({ id: c.key, kind: 'event', title: c.what, text: `${c.bp}. Correlation id ${c.cid}.`, author: c.by, when: when(c.t), tone: /disabled/i.test(c.what) ? 'danger' : undefined }))} emptyText="No changes since go-live: the account is as it was seeded from Workday." />,
        },
      ]}
    />
  )
}

export default function AdministrationModule({ state, update, act, user, navigate, path, query, openPlatform }) {
  const [first, second] = path.split('/')
  if (first === 'users' && second) return <UserPage state={state} name={decodeURIComponent(second)} navigate={navigate} />
  const tab = TABS.some((t) => t.id === first) ? first : query.get('view') === 'audit' ? 'audit' : 'users'
  const failed = (state.identity?.audit ?? []).filter((a) => a.event === 'sign-in' && a.result !== 'Success').length
  return (
    <Page title="Administration" subtitle="Who can sign in, what each role may open, and every sign-in. Workday decides who works here.">
      <SyncBar state={state} act={act} openPlatform={openPlatform} />
      <Tabs label="Administration" value={tab} onChange={(id) => navigate(id === 'users' ? '' : id)} tabs={TABS.map((t) => (t.id === 'audit' ? { ...t, count: failed || undefined } : t))} />
      {tab === 'users' && <UsersTab state={state} navigate={navigate} />}
      {tab === 'roles' && <RolesTab state={state} />}
      {tab === 'access' && <AccessTab state={state} navigate={navigate} />}
      {tab === 'audit' && <AuditTab state={state} update={update} user={user} />}
      {tab === 'users' && <TrafficControl lines={5} />}
    </Page>
  )
}
