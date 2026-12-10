// Monitoring: the operations view of the estate for the administrator, the way a NOC screen shows it. The golden signals
// of the Sandbox APIs over the last practice hour (availability against its SLO, p95 latency, 5xx rate, throughput), the
// alerts the rules raise (monitoring-model.js RULES), each API with its counts and a sparkline, the health of the
// messaging (Kafka consumer lag and dead letters, Service Bus, Anypoint MQ), the systems of record and the open
// ServiceNow incidents. Read-only: every fix happens where the link opens (Runtime Manager, Kafka, Backends,
// ServiceNow); the writes are the acknowledgement of an alert (state.monitoring.acks) and the replay of the dead letters
// of a subscriber once its cause is fixed (administrator only, recorded in state.monitoring.replays). Copies that topic
// retention deleted (lost) cannot be replayed: they are listed apart, with the way to the system of record.
import { when } from '../../../lab/brightmart-sor.js'
import { canOpen } from '../auth.js'
import { acknowledge, ENV, mayReplay, monitoringView, replayDeadLetter, REPLAY_ROLE, RULES, SLO, unacknowledge } from '../monitoring-model.js'
import { Button, DataTable, Kpi, KpiGroup, Page, Section, StatusBadge, statusTone, useConfirm, useToast } from '../ui.jsx'

const SEVERITY_TONE = { Critical: 'danger', High: 'danger', Medium: 'warning', Low: 'info' }
const SYSTEM_TONE = { Up: 'success', Slow: 'warning', Down: 'danger' }
const PRIORITY_TONE = { 1: 'danger', 2: 'danger', 3: 'warning', 4: 'info', 5: 'neutral' }
const num = (v, unit = '') => (v === null || v === undefined ? '-' : `${v}${unit}`)
const clock = (t) => (Number.isFinite(t) ? when(t).slice(11, 16) : '-')

// A small line of the calls of the hour (12 points of 5 minutes) with the server errors under it
export function Sparkline({ calls, errors, label }) {
  const W = 96
  const H = 24
  const top = Math.max(1, ...calls)
  const x = (i) => 1 + (i * (W - 2)) / Math.max(1, calls.length - 1)
  const y = (v) => H - 2 - (v / top) * (H - 4)
  const line = calls.map((v, i) => `${i ? 'L' : 'M'}${x(i).toFixed(1)} ${y(v).toFixed(1)}`).join(' ')
  const total = calls.reduce((n, v) => n + v, 0)
  const failed = errors.reduce((n, v) => n + v, 0)
  return (
    <svg width={W} height={H} viewBox={`0 0 ${W} ${H}`} role="img" aria-label={`${label}: ${total} calls, ${failed} server errors in the last hour`} style={{ display: 'block' }}>
      <line x1="0" x2={W} y1={H - 1.5} y2={H - 1.5} stroke="var(--e-border)" strokeWidth="1" />
      {errors.map((v, i) => (v ? <rect key={i} x={x(i) - 2} y={y(v)} width="4" height={H - 2 - y(v)} fill="var(--e-danger-fg)" opacity="0.8" /> : null))}
      {total > 0 && <path d={line} fill="none" stroke="var(--e-accent)" strokeWidth="1.5" strokeLinejoin="round" strokeLinecap="round" />}
    </svg>
  )
}

function useOpen(openPlatform) {
  const allowed = Boolean(openPlatform)
  return { allowed, to: (place) => allowed && place && openPlatform(place) }
}

const ack = (a) => (a.acked ? `Acknowledged by ${a.ack.by} at ${clock(a.ack.at)}` : 'Triggered')
const replayText = (r) => (r ? `${clock(r.at)} by ${r.by}: ${r.delivered} delivered${r.failed ? `, ${r.failed} failed again` : ''}${r.waiting ? `, ${r.waiting} waiting` : ''}` : '-')

// Replays the dead letters of one subscriber after a confirmation that says what is re-sent and whether it can work now
function useReplay(act, user) {
  const confirm = useConfirm()
  const toast = useToast()
  const allowed = canOpen(user, 'monitoring') && mayReplay(user)
  const run = async (d) => {
    if (!allowed) return toast(`Your role (${user?.role ?? 'none'}) may not replay dead letters. Ask an ${REPLAY_ROLE}.`, 'error')
    const ok = await confirm({
      title: `Replay ${d.dead} dead letter(s) of ${d.name}?`,
      message: [
        `The ${d.dead} event(s) in ${d.deadLetter ?? 'the dead letters'} go back to ${d.consumer ?? 'the consumer'} (${d.via === 'Kafka' ? `consumer group ${d.group}` : `subscription ${d.group}`}) with a fresh delivery count and are tried once now.`,
        `Fix the cause first${d.lastError ? ` (last error: ${d.lastError})` : ''}: a message that fails again is retried every lab minute and goes back to the dead letters after the maximum delivery count.`,
        d.blocker ? `Warning: ${d.blocker}` : null,
      ]
        .filter(Boolean)
        .join(' '),
      confirmLabel: d.blocker ? 'Replay anyway' : `Replay ${d.dead}`,
      tone: d.blocker ? 'danger' : undefined,
    })
    if (!ok) return
    const r = act(replayDeadLetter, d.id, user)
    // act() reports a clean replay; one where messages failed again or wait is a warning
    if (r?.ok && !r.clean) toast(r.summary, 'warning')
  }
  return { allowed, run }
}

export default function MonitoringModule({ state, act, user, openPlatform }) {
  const open = useOpen(openPlatform)
  const v = monitoringView(state)
  const o = v.overview
  const m = v.messaging
  const active = v.alerts.filter((a) => !a.acked)
  const down = v.apis.filter((a) => a.status === 'Stopped' || a.status === 'Failed').length
  const systemsDown = v.systems.filter((x) => x.status !== 'Up').length
  const by = user?.name ?? user?.user ?? 'admin'
  const replay = useReplay(act, user)
  const dead = v.deadLetters.filter((d) => d.dead > 0)
  const lost = v.deadLetters.filter((d) => d.lost > 0)
  const deadOf = (id) => dead.find((d) => d.id === id) ?? null
  return (
    <Page
      title="Monitoring"
      subtitle={`The APIs, messaging and systems of Brightmart in ${ENV}, over the last practice hour (${clock(o.from)} to ${clock(o.to)} lab time).`}
      status={[
        { label: active.length ? `${active.length} alert(s) open` : 'No open alerts', tone: active.some((a) => a.severity === 'Critical') ? 'danger' : active.length ? 'warning' : 'success' },
        { label: o.sloMet === null ? 'No traffic' : o.sloMet ? 'SLO met' : 'SLO missed', tone: o.sloMet === null ? 'neutral' : o.sloMet ? 'success' : 'danger' },
      ]}
      actions={
        open.allowed && (
          <>
            <Button icon="external" onClick={() => open.to({ product: 'Runtime Manager' })}>
              Runtime Manager
            </Button>
            <Button icon="external" onClick={() => open.to({ product: 'Monitoring' })}>
              Anypoint Monitoring
            </Button>
            <Button icon="external" onClick={() => open.to({ product: 'ServiceNow', page: 'incident' })}>
              ServiceNow
            </Button>
          </>
        )
      }
    >
      <KpiGroup>
        <Kpi label="Availability" value={num(o.availability)} unit={o.availability === null ? undefined : '%'} tone={o.sloMet === null ? 'neutral' : o.sloMet ? 'success' : 'danger'} hint={`Calls without a server error. SLO ${SLO}%`} />
        <Kpi label="Error budget left" value={num(o.budgetLeft)} unit={o.budgetLeft === null ? undefined : '%'} tone={o.budgetLeft === null ? 'neutral' : o.budgetLeft > 50 ? 'success' : o.budgetLeft > 0 ? 'warning' : 'danger'} hint={o.burn === null ? 'No calls in the hour' : `Burn rate ${o.burn}`} />
        <Kpi label="Latency p95" value={num(o.p95)} unit={o.p95 === null ? undefined : 'ms'} tone={o.p95 > 2000 ? 'warning' : 'neutral'} hint="95% of the calls answered faster" />
        <Kpi label="Server errors" value={num(o.errorRate)} unit={o.errorRate === null ? undefined : '%'} tone={o.errorRate > 5 ? 'danger' : o.errorRate > 0 ? 'warning' : 'success'} hint={`${o.c5xx} 5xx, ${o.c4xx} 4xx of ${o.calls} calls`} />
        <Kpi label="Throughput" value={o.perMinute} unit="calls/min" hint={`${o.calls} calls in the hour`} />
        <Kpi label="APIs not running" value={down} tone={down ? 'danger' : 'success'} hint={`of ${v.apis.length} in ${ENV}`} />
      </KpiGroup>

      <Section id="alerts" title={`Alerts (${v.alerts.length})`} description="Raised by the rules below from what the environment records now. Acknowledge one to tell the others you work on it; it resolves by itself once its cause is gone." flush>
        <DataTable
          rowKey="id"
          pageSize={10}
          rows={v.alerts}
          emptyText="No rule is breached. Stop an API, a consumer or a system to see one."
          rowActions={(a) => [
            { label: a.link ?? 'Open', disabled: !open.allowed, onClick: () => open.to(a.place) },
            a.acked ? { label: 'Remove acknowledgement', onClick: () => act(unacknowledge, a.id) } : { label: 'Acknowledge', onClick: () => act(acknowledge, a.id, by) },
          ]}
          columns={[
            { key: 'severity', label: 'Severity', render: (a) => <StatusBadge tone={SEVERITY_TONE[a.severity]}>{a.severity}</StatusBadge>, sortValue: (a) => ['Critical', 'High', 'Medium', 'Low'].indexOf(a.severity) },
            // the details show under the title (a tooltip reaches neither the keyboard nor a touch screen)
            {
              key: 'title',
              label: 'Alert',
              render: (a) => (
                <>
                  <span>{a.title}</span>
                  {a.text && <span className="ent-muted" style={{ display: 'block', fontSize: 12 }}>{a.text}</span>}
                </>
              ),
            },
            { key: 'ruleName', label: 'Rule' },
            { key: 'state', label: 'State', render: (a) => <StatusBadge tone={a.acked ? 'info' : 'warning'}>{a.acked ? 'Acknowledged' : 'Triggered'}</StatusBadge>, sortValue: (a) => Number(a.acked) },
            { key: 'since', label: 'Since', render: (a) => clock(a.since), sortValue: (a) => a.since ?? 0, nowrap: true },
            { key: 'incident', label: 'Incident', mono: true, render: (a) => a.incident ?? '-' },
            { key: 'ack', label: 'Acknowledgement', hidden: true, render: ack },
          ]}
        />
      </Section>

      <Section id="apis" title={`APIs in ${ENV} (${v.apis.length})`} description="Calls, errors and latency of each app over the last hour; the line shows the calls in 5-minute steps, red bars the server errors." flush>
        <DataTable
          rowKey="name"
          pageSize={15}
          rows={v.apis}
          rowActions={(a) => [{ label: 'Logs', disabled: !open.allowed, onClick: () => open.to(a.place) }]}
          columns={[
            { key: 'name', label: 'API', mono: true },
            { key: 'status', label: 'Status', render: (a) => <StatusBadge tone={statusTone(a.status)}>{a.status}</StatusBadge> },
            { key: 'spark', label: 'Last hour', sortable: false, render: (a) => <Sparkline calls={a.spark.calls} errors={a.spark.errors} label={a.name} /> },
            { key: 'calls', label: 'Calls', align: 'end' },
            { key: 'c4xx', label: '4xx', align: 'end', render: (a) => (a.c4xx ? <StatusBadge tone="warning">{a.c4xx}</StatusBadge> : 0) },
            { key: 'c5xx', label: '5xx', align: 'end', render: (a) => (a.c5xx ? <StatusBadge tone="danger">{a.c5xx}</StatusBadge> : 0) },
            { key: 'errorRate', label: 'Error rate', align: 'end', render: (a) => num(a.errorRate, '%'), sortValue: (a) => a.errorRate ?? -1 },
            { key: 'p95', label: 'p95 (ms)', align: 'end', render: (a) => num(a.p95), sortValue: (a) => a.p95 ?? -1 },
            { key: 'perMinute', label: 'Calls/min', align: 'end', hidden: true },
            { key: 'messages', label: 'Messages', align: 'end', hidden: true, render: (a) => (a.messagesFailed ? `${a.messages} (${a.messagesFailed} failed)` : a.messages) },
            { key: 'lastCall', label: 'Last call', hidden: true, render: (a) => clock(a.lastCall), sortValue: (a) => a.lastCall ?? 0 },
            { key: 'lastError', label: 'Last error in the log', hidden: true, render: (a) => (a.lastError ? `${clock(a.lastError.t)} ${a.lastError.text}` : '-'), sortValue: (a) => a.lastError?.t ?? 0 },
            { key: 'replicas', label: 'Replicas', align: 'end', hidden: true, render: (a) => num(a.replicas) },
          ]}
        />
      </Section>

      <Section id="messaging" title="Messaging" description={`Consumer lag and dead letters of the event backbone (Kafka ${m.cluster?.name ?? 'not set up'}), the Service Bus entities and the Anypoint MQ queues.`}>
        <KpiGroup>
          <Kpi label="Consumer lag" value={m.totals.lag} unit="messages" tone={m.totals.lag ? 'warning' : 'success'} hint={`${m.totals.lagging} consumer(s) behind`} />
          <Kpi label="Dead letters" value={m.totals.deadLetters} tone={m.totals.deadLetters ? 'danger' : 'success'} hint="Waiting for a replay" />
          <Kpi label="Kafka DLT records" value={m.totals.dltMessages} hint="Kept on the .dlt topics" />
          <Kpi label="Anypoint MQ depth" value={m.totals.mqDepth} unit="messages" />
          <Kpi label="Kafka brokers up" value={m.cluster ? `${m.cluster.brokersUp}/${m.cluster.brokers}` : '-'} tone={m.cluster && m.cluster.brokersUp < m.cluster.brokers ? 'danger' : 'neutral'} />
        </KpiGroup>
      </Section>
      <Section title="Consumers" flush>
        <DataTable
          rowKey="id"
          pageSize={0}
          rows={m.consumers}
          initialSort={{ key: 'lag', dir: 'desc' }}
          rowActions={(c) => [
            { label: c.via === 'Kafka' ? 'Consumer group' : 'Service Bus', disabled: !open.allowed, onClick: () => open.to(c.place) },
            { label: 'Logs', disabled: !open.allowed || !c.app, onClick: () => open.to({ product: 'Runtime Manager', app: c.app, tab: 'Logs' }) },
            ...(replay.allowed && deadOf(c.id) ? [{ label: `Replay ${c.dead} dead letter(s)`, onClick: () => replay.run(deadOf(c.id)) }] : []),
          ]}
          columns={[
            { key: 'name', label: 'Subscriber' },
            { key: 'group', label: 'Group or subscription', mono: true },
            { key: 'via', label: 'Via' },
            { key: 'app', label: 'Consumer app', mono: true, render: (c) => c.app ?? '-' },
            { key: 'appStatus', label: 'Consumer', render: (c) => <StatusBadge tone={statusTone(c.appStatus)}>{c.appStatus}</StatusBadge> },
            { key: 'lag', label: 'Lag', align: 'end', render: (c) => (c.lag ? <StatusBadge tone="warning">{c.lag}</StatusBadge> : 0) },
            { key: 'lagMinutes', label: 'Waiting for', align: 'end', render: (c) => (c.oldest === null ? '-' : `${c.lagMinutes} min`), sortValue: (c) => c.lagMinutes },
            { key: 'retrying', label: 'Retrying', align: 'end' },
            { key: 'dead', label: 'Dead letters', align: 'end', render: (c) => (c.dead ? <StatusBadge tone="danger">{c.dead}</StatusBadge> : 0) },
          ]}
        />
      </Section>
      <Section
        id="dead-letters"
        title={`Dead letters to replay (${dead.reduce((n, d) => n + d.dead, 0)})`}
        description={`Events a subscriber gave up on after the maximum delivery count. Fix the cause (start the system or the consumer), then replay them: each goes back to its consumer with a fresh delivery count.${replay.allowed ? '' : ` Only an ${REPLAY_ROLE} may replay.`}`}
        flush
      >
        <DataTable
          rowKey="id"
          pageSize={0}
          rows={dead}
          emptyText="No subscriber has dead letters."
          rowActions={(d) => [
            ...(replay.allowed ? [{ label: `Replay ${d.dead} dead letter(s)`, onClick: () => replay.run(d) }] : []),
            { label: d.via === 'Kafka' ? 'Consumer group' : 'Service Bus', disabled: !open.allowed, onClick: () => open.to(d.place) },
            { label: d.systemLink, disabled: !open.allowed, onClick: () => open.to(d.systemPlace) },
          ]}
          columns={[
            { key: 'name', label: 'Subscriber' },
            { key: 'deadLetter', label: 'Dead-letter queue or topic', mono: true, render: (d) => d.deadLetter ?? '-' },
            { key: 'dead', label: 'Dead letters', align: 'end', render: (d) => <StatusBadge tone="danger">{d.dead}</StatusBadge> },
            { key: 'blocker', label: 'Can it work now', render: (d) => (d.blocker ? <StatusBadge tone="warning">{d.blocker}</StatusBadge> : <StatusBadge tone="success">Consumer and system up</StatusBadge>), sortValue: (d) => Number(Boolean(d.blocker)) },
            { key: 'lastError', label: 'Last error', render: (d) => d.lastError ?? '-' },
            { key: 'lastReplay', label: 'Last replay', render: (d) => replayText(d.lastReplay), sortValue: (d) => d.lastReplay?.at ?? -1 },
          ]}
        />
        {replay.allowed && dead.length > 0 && (
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, padding: 12 }}>
            {dead.map((d) => (
              <Button key={d.id} size="sm" variant={d.blocker ? 'secondary' : 'primary'} onClick={() => replay.run(d)}>
                {`Replay ${d.dead} dead letter(s): ${d.name}`}
              </Button>
            ))}
          </div>
        )}
      </Section>
      {lost.length > 0 && (
        <Section id="lost" title={`Lost: replay from the system of record (${lost.reduce((n, d) => n + d.lost, 0)})`} description="Topic retention deleted these events before the consumer read them. They are not in any dead-letter queue and cannot be replayed from here: send them again from the system of record that holds the business data." flush>
          <DataTable
            rowKey="id"
            pageSize={0}
            rows={lost}
            rowActions={(d) => [{ label: d.systemLink, disabled: !open.allowed, onClick: () => open.to(d.systemPlace) }]}
            columns={[
              { key: 'name', label: 'Subscriber' },
              { key: 'group', label: 'Consumer group', mono: true },
              { key: 'lost', label: 'Lost', align: 'end', render: (d) => <StatusBadge tone="danger">{d.lost}</StatusBadge> },
              { key: 'lostKeys', label: 'Business keys', mono: true, render: (d) => (d.lostKeys.length > 6 ? `${d.lostKeys.slice(0, 6).join(', ')} and ${d.lostKeys.length - 6} more` : d.lostKeys.join(', ') || '-'), sortable: false },
              { key: 'systemLink', label: 'Where to recover', render: (d) => (open.allowed ? <Button size="sm" variant="link" icon="external" onClick={() => open.to(d.systemPlace)}>{d.systemLink}</Button> : d.systemLink), sortable: false },
            ]}
          />
        </Section>
      )}
      <Section title="Queues and dead-letter topics" flush>
        <DataTable
          rowKey="key"
          pageSize={0}
          rows={[
            ...m.deadLetterTopics.map((t) => ({ key: `dlt:${t.name}`, product: 'Kafka', name: t.name, kind: 'Dead-letter topic', depth: t.messages, dead: t.messages, place: t.place })),
            ...m.serviceBus.map((x) => ({ key: `sb:${x.namespace}/${x.path}`, product: 'Azure Service Bus', name: `${x.namespace}/${x.path}`, kind: x.kind, depth: x.active, dead: x.deadLetter, place: x.place })),
            ...m.mq.map((q) => ({ key: `mq:${q.name}`, product: 'Anypoint MQ', name: q.name, kind: q.isDlq ? 'Dead letter queue' : 'Queue', depth: q.depth, dead: q.isDlq ? q.depth : 0, place: q.place })),
          ]}
          emptyText="No queue is set up."
          rowActions={(q) => [{ label: `Open ${q.product}`, disabled: !open.allowed, onClick: () => open.to(q.place) }]}
          columns={[
            { key: 'product', label: 'Broker' },
            { key: 'name', label: 'Queue, topic or subscription', mono: true },
            { key: 'kind', label: 'Kind' },
            { key: 'depth', label: 'Messages', align: 'end' },
            { key: 'dead', label: 'Dead letters', align: 'end', render: (q) => (q.dead ? <StatusBadge tone="danger">{q.dead}</StatusBadge> : 0) },
          ]}
        />
      </Section>

      <Section id="systems" title={`Systems of record and infrastructure (${systemsDown ? `${systemsDown} not healthy` : 'all up'})`} flush>
        <DataTable
          rowKey="id"
          pageSize={0}
          rows={v.systems}
          rowActions={(x) => [
            { label: x.link ?? 'Backends', disabled: !open.allowed, onClick: () => open.to(x.place) },
            { label: 'Logs of the API', disabled: !open.allowed || !x.app, onClick: () => open.to({ product: 'Runtime Manager', app: x.app, tab: 'Logs' }) },
          ]}
          columns={[
            { key: 'name', label: 'System' },
            { key: 'status', label: 'Status', render: (x) => <StatusBadge tone={SYSTEM_TONE[x.status]}>{x.status}</StatusBadge>, sortValue: (x) => ['Down', 'Slow', 'Up'].indexOf(x.status) },
            { key: 'ms', label: 'Answers in (ms)', align: 'end', render: (x) => (x.status === 'Down' || x.ms === null ? '-' : x.ms) },
            { key: 'app', label: 'System API', mono: true, render: (x) => x.app ?? '-' },
            { key: 'appStatus', label: 'API status', render: (x) => (x.appStatus ? <StatusBadge tone={statusTone(x.appStatus)}>{x.appStatus}</StatusBadge> : '-') },
            // infrastructure: why it is down and where its incident is, in words beside the red badge
            { key: 'reason', label: 'Details', sortable: false, render: (x) => (x.infra && x.status !== 'Up' ? [x.reason, x.incident ? `incident ${x.incident} with ${x.group}` : x.queued ? `incident for ${x.group} queued until ServiceNow answers` : null].filter(Boolean).join('; ') || '-' : '-') },
            { key: 'since', label: 'Changed', hidden: true, render: (x) => clock(x.since) },
          ]}
        />
      </Section>

      <Section id="incidents" title={`Open incidents in ServiceNow (${v.incidents.length})`} flush>
        <DataTable
          rowKey="id"
          pageSize={10}
          rows={v.incidents}
          emptyText="No incident is open. The consumers open one when a message is dead-lettered or waits for 30 minutes."
          rowActions={(i) => [{ label: 'Open in ServiceNow', disabled: !open.allowed, onClick: () => open.to(i.place) }]}
          columns={[
            { key: 'number', label: 'Number', mono: true },
            { key: 'priority', label: 'Priority', render: (i) => <StatusBadge tone={PRIORITY_TONE[i.priority]}>{i.priorityText}</StatusBadge> },
            { key: 'short', label: 'Short description' },
            { key: 'stateText', label: 'State' },
            { key: 'group', label: 'Assignment group', render: (i) => i.group || '-' },
            { key: 'opened', label: 'Opened', nowrap: true, render: (i) => (i.opened ? String(i.opened).slice(0, 16) : '-') },
            { key: 'correlation', label: 'Correlation ID', mono: true, hidden: true },
          ]}
        />
      </Section>

      <Section id="rules" title="Alert rules" description="The rules the alerts above come from. They are evaluated every time the page draws, on the state the environment keeps." flush>
        <DataTable
          rowKey="id"
          pageSize={0}
          columnChooser={false}
          rows={RULES.map((r) => ({ ...r, firing: v.alerts.filter((a) => a.rule === r.id).length }))}
          columns={[
            { key: 'name', label: 'Rule' },
            { key: 'text', label: 'Condition' },
            { key: 'severity', label: 'Severity', render: (r) => <StatusBadge tone={SEVERITY_TONE[r.severity]}>{r.severity}</StatusBadge> },
            { key: 'firing', label: 'Firing', align: 'end', render: (r) => (r.firing ? <StatusBadge tone="danger">{r.firing}</StatusBadge> : 0) },
          ]}
        />
      </Section>
    </Page>
  )
}
