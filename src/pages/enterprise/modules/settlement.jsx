// Settlement: the daily reconciliation of the card payments, a view of the Payments module for Finance. Each practice
// night settlement-nightly-job matches the settlement report of Tidewater Pay with SAP FI (src/lab/brightmart-settlement.js);
// here Finance sees per day what the provider paid and what SAP has, clears the exceptions (explain with a note, or post
// a correction in SAP) and reads the audit trail.
// Routes of the Payments module: 'settlement' the days, 'settlement/<day>' one day.
import { useState } from 'react'
import { ACCOUNTS, correctException, explainException, FEES, IN_FOLDER, PROVIDER, rematchDay, reportOf, SETTLEMENT_FLOW, SETTLEMENT_JOB, SFTP_HOST, settlementAudit, settlementDays } from '../../../lab/brightmart-settlement.js'
import { money, when } from '../../../lab/brightmart-sor.js'
import { appNamed } from '../../../lab/platform.js'
import { canOpen } from '../auth.js'
import { routeOf } from '../modules.js'
import { Button, DataTable, Dialog, EmptyState, FormField, KeyFacts, Kpi, KpiGroup, ObjectPage, Page, Section, StatusBadge, TextArea, useConfirm } from '../ui.jsx'

export const SETTLEMENT_ROLES = ['Finance analyst', 'Operations administrator']
export const maySettle = (user) => canOpen(user, 'payments') && SETTLEMENT_ROLES.includes(user?.role)

const ENV = 'Sandbox'
const signed = (n) => (n < 0 ? `- ${money(-n)}` : money(n))
const EX_TONE = { OPEN: 'danger', EXPLAINED: 'info', CORRECTED: 'success', MATCHED: 'success' }
const exLabel = (status) => status.charAt(0) + status.slice(1).toLowerCase()
const dayTone = (r) => (r.status === 'FAILED' ? 'danger' : r.agree ? 'success' : 'warning')
const dayText = (r) => (r.status === 'FAILED' ? 'Failed' : r.agree ? 'Agrees' : 'Exceptions open')
const LINE = { MATCHED: 'Matched', 'NO MONEY': 'No money moved', PSP_NOT_SAP: 'Not in SAP', AMOUNT: 'Amount differs', DUPLICATE: 'Duplicate' }
const openOf = (r) => r.exceptions.filter((x) => x.status === 'OPEN').length

function JobFacts({ state }) {
  const app = appNamed(state, SETTLEMENT_JOB, ENV)
  const schedule = app?.schedules?.find((x) => x.flow === SETTLEMENT_FLOW)
  return (
    <KeyFacts
      items={[
        { label: 'Job', value: <span className="ent-mono">{SETTLEMENT_JOB}</span> },
        { label: 'Status in Runtime Manager', value: app ? <StatusBadge tone={app.status === 'Running' ? 'success' : 'danger'}>{app.status}</StatusBadge> : <StatusBadge tone="danger">Not deployed</StatusBadge> },
        { label: 'Schedule', value: schedule ? `Every day at 04:00 UTC${schedule.enabled ? '' : ' (disabled)'}` : '-' },
        { label: 'Report file', value: <span className="ent-mono">{`${SFTP_HOST}${IN_FOLDER}`}</span> },
      ]}
    />
  )
}

// ---------- the days ----------

function SettlementDays({ state, navigate }) {
  const days = settlementDays(state)
  const ok = days.filter((r) => r.status === 'RECONCILED')
  const open = days.reduce((n, r) => n + openOf(r), 0)
  const clearing = ok.reduce((n, r) => n + (r.sap?.open ?? 0), 0)
  const audit = settlementAudit(state).slice(0, 40)
  return (
    <Page
      title="Daily settlement"
      subtitle={`${PROVIDER} sends the settlement report of each day; ${SETTLEMENT_JOB} matches every line with SAP FI at 04:00 and posts the fees and the payout. Clear what does not match.`}
      actions={<Button onClick={() => navigate('')}>All payments</Button>}
    >
      <Section title="Reconciliation job">
        <JobFacts state={state} />
      </Section>
      <KpiGroup>
        <Kpi label="Days settled" value={ok.length} hint={days.length > ok.length ? `${days.length - ok.length} failed` : undefined} tone={days.length > ok.length ? 'danger' : 'neutral'} />
        <Kpi label="Days that agree" value={`${ok.filter((r) => r.agree).length} of ${ok.length}`} tone={ok.every((r) => r.agree) ? 'success' : 'warning'} />
        <Kpi label="Open exceptions" value={open} tone={open ? 'danger' : 'neutral'} />
        <Kpi label={`Open on card clearing ${ACCOUNTS.clearing}`} value={signed(Math.round(clearing * 100) / 100)} tone={Math.abs(clearing) >= 0.005 ? 'warning' : 'neutral'} />
      </KpiGroup>
      <Section title="Settlement days" description={`Fees of ${PROVIDER}: online ${FEES.online.pct}% + ${money(FEES.online.fixed)}, at the till ${FEES.store.pct}% + ${money(FEES.store.fixed)} per capture.`}>
        {days.length ? (
          <DataTable
            rows={days}
            rowKey="day"
            onRowClick={(r) => navigate(`settlement/${r.day}`)}
            columns={[
              { key: 'day', label: 'Day', mono: true, nowrap: true },
              { key: 'batch', label: 'Batch', mono: true },
              { key: 'status', label: 'Status', render: (r) => <StatusBadge tone={dayTone(r)}>{dayText(r)}</StatusBadge> },
              { key: 'captures', label: 'Captures', align: 'end', sortValue: (r) => r.psp?.captures ?? 0, render: (r) => (r.psp ? money(r.psp.captures) : '-') },
              { key: 'refunds', label: 'Refunds', align: 'end', sortValue: (r) => r.psp?.refunds ?? 0, render: (r) => (r.psp ? money(r.psp.refunds) : '-') },
              { key: 'fees', label: 'Fees', align: 'end', sortValue: (r) => r.psp?.fees ?? 0, render: (r) => (r.psp ? money(r.psp.fees) : '-') },
              { key: 'payout', label: 'Payout', align: 'end', sortValue: (r) => r.psp?.payout ?? 0, render: (r) => (r.psp ? signed(r.psp.payout) : '-') },
              { key: 'open', label: 'Open on clearing', align: 'end', sortValue: (r) => r.sap?.open ?? 0, render: (r) => (r.sap ? signed(r.sap.open) : '-') },
              { key: 'exceptions', label: 'Exceptions', align: 'end', sortValue: openOf, render: (r) => (r.exceptions.length ? `${openOf(r)} open of ${r.exceptions.length}` : '0') },
              { key: 'message', label: 'Note', hidden: true },
            ]}
          />
        ) : (
          <EmptyState title="Nothing settled yet" text={`The first report covers the first practice day with a card payment. ${SETTLEMENT_JOB} settles it at 04:00 the next night: ship an order, then let the clock run past 04:00.`} />
        )}
      </Section>
      <Section title="Audit trail" description="Every run of the job and every decision of Finance, newest first.">
        <AuditTable rows={audit} />
      </Section>
    </Page>
  )
}

function AuditTable({ rows }) {
  return (
    <>
      {rows.length ? (
        <DataTable
          columnChooser={false}
          rows={rows.map((x, i) => ({ ...x, key: i }))}
          rowKey="key"
          columns={[
            { key: 't', label: 'When', nowrap: true, render: (x) => when(x.t) },
            { key: 'day', label: 'Day', mono: true, nowrap: true },
            { key: 'action', label: 'Action', render: (x) => <StatusBadge tone={x.action === 'FAILED' ? 'danger' : x.action === 'RECONCILED' ? 'success' : 'info'}>{exLabel(x.action)}</StatusBadge> },
            { key: 'by', label: 'By' },
            { key: 'text', label: 'What' },
            { key: 'cid', label: 'Correlation ID', hidden: true, mono: true, render: (x) => x.cid ?? '-' },
          ]}
        />
      ) : (
        <EmptyState title="Nothing yet" text="The trail starts with the first run of the job." />
      )}
    </>
  )
}

// ---------- one day ----------

function ResolveDialog({ ex, mode, onClose, onDone }) {
  const [note, setNote] = useState('')
  const correct = mode === 'correct'
  const side = ex.delta > 0 ? 'debit' : 'credit'
  const need = !correct && !note.trim()
  return (
    <Dialog
      open
      title={correct ? `Post a correction for ${ex.id}` : `Explain ${ex.id}`}
      onClose={onClose}
      footer={
        <>
          <Button onClick={onClose}>Cancel</Button>
          <Button variant="primary" type="submit" form="settlement-resolve" disabled={need}>
            {correct ? 'Post in SAP' : 'Mark as explained'}
          </Button>
        </>
      }
    >
      <form
        id="settlement-resolve"
        onSubmit={(e) => {
          e.preventDefault()
          if (!need) onDone(note.trim())
        }}
      >
        <p className="ent-muted">
          {ex.reason}: {ex.text}.{' '}
          {correct ? `SAP gets a manual FI document: card clearing ${ACCOUNTS.clearing} ${side} ${money(Math.abs(ex.delta))}. It cannot be undone, only reversed.` : 'Nothing is posted. The note says why the difference needs no posting.'}
        </p>
        <FormField label={correct ? 'Note (optional)' : 'Why it needs no posting'} required={!correct}>
          <TextArea rows={3} maxLength={300} value={note} onChange={(e) => setNote(e.target.value)} />
        </FormField>
      </form>
    </Dialog>
  )
}

function SettlementDay({ state, user, day, navigate, run }) {
  const confirm = useConfirm()
  const [resolving, setResolving] = useState(null)
  const r = reportOf(state, day)
  if (!r)
    return (
      <Page title={`Settlement ${day}`}>
        <EmptyState title={`No settlement for ${day}`} text="The job has not settled this day." action={<Button onClick={() => navigate('settlement')}>All days</Button>} />
      </Page>
    )
  const by = user?.user ?? user?.name ?? 'Finance'
  const audit = settlementAudit(state).filter((x) => x.day === day)
  const rows = r.psp
    ? [
        { what: 'Captures', psp: r.psp.captures, sap: r.sap.captures },
        { what: 'Refunds', psp: r.psp.refunds, sap: r.sap.refunds },
        { what: `Fees (${ACCOUNTS.fees})`, psp: r.psp.fees, sap: r.sap.fees },
        { what: `Payout to bank clearing ${ACCOUNTS.bank}`, psp: r.psp.payout, sap: r.sap.payout },
        { what: 'Corrections posted by Finance', psp: null, sap: r.sap.corrections },
        { what: `Open on card clearing ${ACCOUNTS.clearing}`, psp: 0, sap: r.sap.open },
      ].map((x) => ({ ...x, diff: x.psp === null ? null : Math.round((x.sap - x.psp) * 100) / 100 }))
    : []
  const orderLink = (ref) => (ref && /^O-\d+$/.test(ref) && canOpen(user, 'orders') ? <Button variant="link" onClick={() => navigate(routeOf('orders', ref))}>{ref}</Button> : (ref ?? '-'))
  const again = async () => {
    if (await confirm({ title: `Match ${day} again?`, message: 'The lines not found in SAP are looked up once more. A posting that came in late closes its exception.', confirmLabel: 'Match again' })) run(rematchDay, { day, by })
  }
  return (
    <ObjectPage
      title={`Settlement ${day}`}
      subtitle={`${PROVIDER} batch ${r.batch}, file ${r.file ?? '-'}`}
      status={[{ label: dayText(r), tone: dayTone(r) }]}
      actions={
        <>
          {r.status === 'RECONCILED' && r.exceptions.some((x) => x.kind === 'PSP_NOT_SAP' && x.status === 'OPEN') && <Button onClick={again}>Match again</Button>}
          <Button variant="ghost" onClick={() => navigate('settlement')}>
            All days
          </Button>
        </>
      }
      facts={[
        { label: 'Run at', value: when(r.t) },
        { label: 'Correlation ID', value: <span className="ent-mono">{r.cid ?? '-'}</span> },
        { label: 'Fee document', value: <span className="ent-mono">{r.posted?.feeDoc ?? '-'}</span> },
        { label: 'Payout document', value: <span className="ent-mono">{r.posted?.payoutDoc ?? '-'}</span> },
        { label: 'Result', value: r.message },
      ]}
      kpis={
        r.psp
          ? [
              { label: 'Captures', value: money(r.psp.captures) },
              { label: 'Refunds', value: money(r.psp.refunds) },
              { label: 'Fees', value: money(r.psp.fees) },
              { label: 'Payout', value: signed(r.psp.payout) },
              { label: `Open on ${ACCOUNTS.clearing}`, value: signed(r.sap.open), tone: Math.abs(r.sap.open) >= 0.005 ? 'warning' : 'success' },
            ]
          : []
      }
      sections={[
        {
          id: 'totals',
          title: 'Report and SAP',
          content: rows.length ? (
            <DataTable
              columnChooser={false}
              pageSize={0}
              rowKey="what"
              rows={rows}
              columns={[
                { key: 'what', label: 'Amount', sortable: false },
                { key: 'psp', label: `${PROVIDER} report`, align: 'end', sortable: false, render: (x) => (x.psp === null ? '-' : signed(x.psp)) },
                { key: 'sap', label: 'SAP FI', align: 'end', sortable: false, render: (x) => signed(x.sap) },
                { key: 'diff', label: 'Difference', align: 'end', sortable: false, render: (x) => (x.diff === null ? '-' : Math.abs(x.diff) < 0.005 ? <StatusBadge tone="success">None</StatusBadge> : <StatusBadge tone="warning">{signed(x.diff)}</StatusBadge>) },
              ]}
            />
          ) : (
            <EmptyState title="Not reconciled" text={r.message} />
          ),
        },
        {
          id: 'exceptions',
          title: 'Exceptions',
          count: r.exceptions.length,
          content: r.exceptions.length ? (
            <DataTable
              columnChooser={false}
              pageSize={0}
              rows={r.exceptions}
              rowActions={(x) =>
                x.status === 'OPEN' && maySettle(user)
                  ? [
                      { label: 'Explain...', onClick: () => setResolving({ ex: x, mode: 'explain' }) },
                      ...(x.delta ? [{ label: 'Post correction...', onClick: () => setResolving({ ex: x, mode: 'correct' }) }] : []),
                    ]
                  : []
              }
              columns={[
                { key: 'id', label: 'Exception', mono: true, nowrap: true },
                { key: 'reason', label: 'Reason' },
                { key: 'ref', label: 'Reference', render: (x) => orderLink(x.ref) },
                { key: 'psp', label: 'Report', align: 'end', render: (x) => (x.psp === null ? '-' : money(x.psp)) },
                { key: 'sap', label: 'SAP', align: 'end', render: (x) => (x.sap === null ? '-' : money(x.sap)) },
                { key: 'text', label: 'Detail' },
                { key: 'status', label: 'Status', render: (x) => <StatusBadge tone={EX_TONE[x.status]}>{exLabel(x.status)}</StatusBadge> },
                { key: 'note', label: 'Resolution', render: (x) => (x.status === 'OPEN' ? '-' : `${x.correction ? `${x.correction}: ` : ''}${x.note}${x.by ? ` (${x.by}, ${when(x.at)})` : ''}`) },
              ]}
            />
          ) : (
            <EmptyState title="No exceptions" text="Every line of the report matches SAP and the order systems." />
          ),
        },
        {
          id: 'lines',
          title: 'Report lines',
          count: r.lines.length,
          content: (
            <DataTable
              rows={r.lines}
              rowKey="no"
              columns={[
                { key: 'no', label: 'Line', align: 'end' },
                { key: 'type', label: 'Type' },
                { key: 'ref', label: 'Reference', render: (l) => orderLink(l.ref) },
                { key: 'paymentId', label: 'Payment', mono: true },
                { key: 'refundId', label: 'Refund', mono: true, render: (l) => l.refundId ?? '-' },
                { key: 'channel', label: 'Channel' },
                { key: 'amount', label: 'Gross', align: 'end', render: (l) => (l.type === 'REFUND' ? `- ${money(l.amount)}` : money(l.amount)) },
                { key: 'fee', label: 'Fee', align: 'end', render: (l) => money(l.fee) },
                { key: 'sapDoc', label: 'SAP document', mono: true, render: (l) => l.sapDoc ?? '-' },
                { key: 'revenue', label: 'Revenue document', mono: true, hidden: true, render: (l) => l.revenue ?? '-' },
                { key: 'status', label: 'Match', render: (l) => <StatusBadge tone={l.status === 'MATCHED' ? 'success' : l.status === 'NO MONEY' ? 'neutral' : 'warning'}>{LINE[l.status] ?? l.status}</StatusBadge> },
                { key: 'booked', label: 'Booked at', nowrap: true },
              ]}
            />
          ),
        },
        { id: 'audit', title: 'Audit trail', count: audit.length, content: <AuditTable rows={audit} /> },
      ]}
    >
      {resolving && (
        <ResolveDialog
          ex={resolving.ex}
          mode={resolving.mode}
          onClose={() => setResolving(null)}
          onDone={(note) => {
            const res = run(resolving.mode === 'correct' ? correctException : explainException, { day, id: resolving.ex.id, by, note })
            if (res?.ok !== false) setResolving(null)
          }}
        />
      )}
    </ObjectPage>
  )
}

export default function Settlement({ state, user, navigate, path, run }) {
  if (!maySettle(user))
    return (
      <Page title="Daily settlement">
        <EmptyState icon="lock" title="Finance only" text="The daily settlement is for the finance analysts and the operations administrator." action={<Button onClick={() => navigate('')}>All payments</Button>} />
      </Page>
    )
  const day = decodeURIComponent(path.split('/')[1] ?? '')
  if (day) return <SettlementDay key={day} state={state} user={user} day={day} navigate={navigate} run={run} />
  return <SettlementDays state={state} navigate={navigate} />
}
