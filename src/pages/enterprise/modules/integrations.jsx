// Integrations: the connections between the apps of Brightmart and the systems behind them (source app -> API -> system),
// counted from the calls and messages the practice environment still keeps (brightmart-control.js integrations()).
// For the operations administrator: which link fails, the recent failures, and the way into Runtime Manager and the system.
// Routes: '' the list of connections, '<source>~<api>' one connection (both parts URI-encoded).
import { integrations } from '../../../lab/brightmart-control.js'
import { appNamed } from '../../../lab/platform.js'
import { when } from '../../../lab/brightmart-sor.js'
import { canOpen } from '../auth.js'
import { Button, DataTable, Kpi, KpiGroup, ListReport, ObjectPage, Section, StatusBadge, statusTone, Timeline } from '../ui.jsx'
import { NotFoundPage } from './store.jsx'

const ENV = 'Sandbox'
const keyOf = (r) => `${encodeURIComponent(r.source)}~${encodeURIComponent(r.api)}`
const lastResult = (r) => (r.lastOk === null ? 'No calls' : r.lastOk ? 'OK' : 'Failed')
const RESULT_TONE = { OK: 'success', Failed: 'danger', 'No calls': 'neutral' }
const isOk = (e) => (e.k === 'in' ? e.s > 0 && e.s < 400 : e.s === 'ok')
// the calls and messages of the environment, newest first
const callsOf = (state) => (state?.events ?? []).filter((e) => e.env === ENV && e.app && (e.k === 'in' || e.k === 'msg')).reverse()
const sourceOf = (e) => (e.k === 'msg' ? 'order-events queue' : e.c || 'Unknown client')
const callText = (e) => (e.k === 'msg' ? `Message ${e.s === 'ok' ? 'processed' : `not processed (${e.s})`}` : `${e.m ?? ''} ${e.p ?? ''} answered ${e.s}`.trim())
const failureItem = (e, i) => ({ id: `f-${i}-${e.t}`, kind: 'event', title: `${e.app}: ${callText(e)}`, text: [e.e, e.pol && `Policy ${e.pol}`].filter(Boolean).join('. ') || undefined, author: sourceOf(e), when: when(e.t), tone: 'danger' })

function rowsOf(state) {
  return integrations(state).map((r) => ({ ...r, key: keyOf(r), result: lastResult(r), calls: r.ok + r.failed, notRunning: r.appStatus !== 'Running' }))
}

function useOpen(user, openPlatform) {
  const allowed = canOpen(user, 'integrations') && Boolean(openPlatform)
  return {
    allowed,
    logs: (api) => allowed && openPlatform({ product: 'Runtime Manager', app: api, tab: 'Logs' }),
    app: (api) => allowed && openPlatform({ product: 'Runtime Manager', app: api }),
    system: (product) => allowed && product && openPlatform({ product }),
    to: (product) => allowed && openPlatform({ product }),
  }
}

function IntegrationList({ state, navigate, query, open }) {
  const rows = rowsOf(state)
  const failures = callsOf(state).filter((e) => !isOk(e))
  const failing = rows.filter((r) => r.lastOk === false).length
  const down = new Set(rows.filter((r) => r.notRunning).map((r) => r.api)).size
  return (
    <ListReport
      id="integrations"
      title="Integrations"
      subtitle={`The links between the apps and the systems of Brightmart in ${ENV}, counted from the calls the environment keeps.`}
      actions={
        open.allowed && (
          <>
            <Button icon="external" onClick={() => open.to('Runtime Manager')}>
              Runtime Manager
            </Button>
            <Button icon="external" onClick={() => open.to('API Manager')}>
              API Manager
            </Button>
          </>
        )
      }
      headerContent={
        <>
          <KpiGroup>
            <Kpi label="Connections" value={rows.length} />
            <Kpi label="Failing now" value={failing} tone={failing ? 'danger' : 'success'} hint="The last call failed" />
            <Kpi label="APIs not running" value={down} tone={down ? 'warning' : 'success'} />
            <Kpi label="Failed calls kept" value={failures.length} tone={failures.length ? 'warning' : 'neutral'} />
          </KpiGroup>
          <Section title="Recent failures" description="The newest calls and messages that failed, from every connection.">
            <Timeline items={failures.slice(0, 8).map(failureItem)} emptyText="No call has failed. Failures show here as soon as an app or a system stops answering." />
          </Section>
        </>
      }
      rows={rows}
      rowKey="key"
      initialVariant={query.get('view') ?? undefined}
      variants={[
        { id: 'failing', name: 'Failing', filters: { result: 'Failed' } },
        { id: 'not-running', name: 'APIs not running', filters: { notRunning: true } },
        { id: 'busy', name: 'Most used', sort: { key: 'calls', dir: 'desc' } },
      ]}
      filters={[
        { key: 'result', label: 'Last call', options: ['OK', 'Failed', 'No calls'] },
        { key: 'appStatus', label: 'API status', options: [...new Set(rows.map((r) => r.appStatus))] },
        { key: 'system', label: 'System', options: [...new Set(rows.map((r) => r.system))] },
        { key: 'notRunning', label: 'API not running', type: 'toggle' },
      ]}
      searchPlaceholder="App, API or system"
      searchText={(r) => `${r.source} ${r.api} ${r.system}`}
      onRowClick={(r) => navigate(r.key)}
      rowActions={(r) => [
        { label: 'Logs', disabled: !open.allowed, onClick: () => open.logs(r.api) },
        { label: r.product ? `Open ${r.product}` : 'No system page', disabled: !open.allowed || !r.product, onClick: () => open.system(r.product) },
      ]}
      emptyText={rows.length ? undefined : 'No connections are known yet.'}
      columns={[
        { key: 'source', label: 'Source', mono: true },
        { key: 'api', label: 'API', mono: true },
        { key: 'system', label: 'System' },
        { key: 'appStatus', label: 'API status', render: (r) => <StatusBadge tone={statusTone(r.appStatus)}>{r.appStatus}</StatusBadge> },
        { key: 'calls', label: 'Calls', align: 'end' },
        { key: 'failed', label: 'Failed', align: 'end', render: (r) => (r.failed ? <StatusBadge tone="danger">{r.failed}</StatusBadge> : 0) },
        { key: 'last', label: 'Last call', render: (r) => when(r.last), sortValue: (r) => r.last ?? 0, nowrap: true },
        { key: 'result', label: 'Last result', render: (r) => <StatusBadge tone={RESULT_TONE[r.result]}>{r.result}</StatusBadge> },
        { key: 'product', label: 'Console page', hidden: true, render: (r) => r.product ?? '-' },
      ]}
    />
  )
}

function IntegrationPage({ state, id, navigate, open }) {
  // the router may hand the path over decoded or not
  let plain = id
  try {
    plain = decodeURIComponent(id)
  } catch {
    // a lone % stays as it is
  }
  const row = rowsOf(state).find((r) => r.key === id || `${r.source}~${r.api}` === plain || `${r.source}~${r.api}` === id)
  if (!row) return <NotFoundPage what="Connection" onBack={() => navigate('')} backLabel="All integrations" />
  const calls = callsOf(state).filter((e) => e.app === row.api && sourceOf(e) === row.source)
  const failures = calls.filter((e) => !isOk(e))
  const timed = calls.filter((e) => Number(e.ms) > 0)
  const avg = timed.length ? Math.round(timed.reduce((n, e) => n + Number(e.ms), 0) / timed.length) : null
  const rate = row.calls ? Math.round((row.ok / row.calls) * 100) : null
  const app = appNamed(state, row.api, ENV)
  const logs = [...(app?.logs ?? [])].reverse().slice(0, 30)
  return (
    <ObjectPage
      title={`${row.source} to ${row.api}`}
      subtitle={`${row.source} calls ${row.api}, which works with ${row.system}.`}
      status={[
        { label: row.appStatus, tone: statusTone(row.appStatus) },
        { label: `Last call: ${row.result}`, tone: RESULT_TONE[row.result] },
      ]}
      actions={
        <>
          <Button onClick={() => navigate('')}>All integrations</Button>
          {open.allowed && (
            <>
              <Button icon="external" onClick={() => open.app(row.api)}>
                Open the API
              </Button>
              <Button variant="primary" icon="external" onClick={() => open.logs(row.api)}>
                Logs in Runtime Manager
              </Button>
              {row.product && (
                <Button icon="external" onClick={() => open.system(row.product)}>
                  Open {row.product}
                </Button>
              )}
            </>
          )}
        </>
      }
      facts={[
        { label: 'Source', value: <span className="ent-mono">{row.source}</span> },
        { label: 'API', value: <span className="ent-mono">{row.api}</span> },
        { label: 'System', value: row.system },
        { label: 'Environment', value: ENV },
        { label: 'Replicas', value: app ? (app.replicas ?? 1) : '-' },
        { label: 'Last call', value: when(row.last) },
      ]}
      kpis={[
        { label: 'Calls', value: row.calls },
        { label: 'Failed', value: row.failed, tone: row.failed ? 'danger' : 'neutral' },
        { label: 'Success rate', value: rate === null ? '-' : rate, unit: rate === null ? undefined : '%', tone: rate === null ? 'neutral' : rate < 90 ? 'warning' : 'success' },
        { label: 'Average time', value: avg === null ? '-' : avg, unit: avg === null ? undefined : 'ms' },
      ]}
      sections={[
        {
          id: 'calls',
          title: 'Recent calls',
          count: calls.length,
          content: (
            <DataTable
              rowKey="n"
              rows={calls.map((e, n) => ({ ...e, n, ok: isOk(e) }))}
              emptyText="No call of this connection is kept. Use the web shop, the store tablet or the partner portal to make one."
              initialSort={{ key: 't', dir: 'desc' }}
              columns={[
                { key: 't', label: 'When', render: (e) => when(e.t), nowrap: true },
                { key: 'm', label: 'Method', render: (e) => (e.k === 'msg' ? 'Message' : e.m) },
                { key: 'p', label: 'Path', mono: true, render: (e) => e.p ?? '-' },
                { key: 's', label: 'Answer', align: 'end', render: (e) => <StatusBadge tone={e.ok ? 'success' : 'danger'}>{String(e.s)}</StatusBadge> },
                { key: 'ms', label: 'Time (ms)', align: 'end', render: (e) => e.ms ?? '-' },
                { key: 'e', label: 'Error', render: (e) => e.e ?? '-', hidden: true },
                { key: 'pol', label: 'Policy', render: (e) => e.pol ?? '-', hidden: true },
              ]}
            />
          ),
        },
        { id: 'failures', title: 'Failures', count: failures.length, content: <Timeline items={failures.map(failureItem)} emptyText="No call of this connection has failed." /> },
        {
          id: 'logs',
          title: `Log of ${row.api}`,
          count: logs.length,
          actions: open.allowed && (
            <Button size="sm" icon="external" onClick={() => open.logs(row.api)}>
              All lines
            </Button>
          ),
          content: (
            <DataTable
              rowKey="n"
              pageSize={10}
              rows={logs.map((l, n) => ({ ...l, n }))}
              emptyText={app ? 'The app has written no lines yet.' : `${row.api} is not deployed in ${ENV}.`}
              columns={[
                { key: 't', label: 'When', render: (l) => when(l.t), nowrap: true },
                { key: 'level', label: 'Level', render: (l) => <StatusBadge tone={l.level === 'ERROR' ? 'danger' : l.level === 'WARN' ? 'warning' : 'neutral'}>{l.level}</StatusBadge> },
                { key: 'text', label: 'Message', mono: true, sortable: false },
                { key: 'pod', label: 'Replica', mono: true, hidden: true },
              ]}
            />
          ),
        },
      ]}
    />
  )
}

export default function IntegrationsModule({ state, user, navigate, path, query, openPlatform }) {
  const open = useOpen(user, openPlatform)
  if (path) return <IntegrationPage state={state} id={path} navigate={navigate} open={open} />
  return <IntegrationList state={state} navigate={navigate} query={query} open={open} />
}
