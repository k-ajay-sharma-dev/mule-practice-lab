// Adapter Failure Lab: a small simulation of a retail integration and every way it can fail.
// Brightmart (a fictional retailer) runs its merchandising system on Oracle. A planning platform sends it files and
// gets files back. Mule apps in the middle: inbound, outbound and a restart app, with a Job Log and a Run Log in Oracle.
// Everything here is pure: apply(state, action) returns a new state. The page plays actions; scripts/check-failure-sim.js
// runs every scenario and checks where it ends.

export const SYSTEMS = [
  ['scheduler', 'Control-M', 'Triggers the outbound run on a timetable'],
  ['broker', 'ActiveMQ', 'File notices in, acknowledgements and outbound notices out'],
  ['blob', 'Azure Blob', 'The data files. Only their URL travels in a message'],
  ['db', 'Oracle', 'Merchandising staging tables, rejects, Job Log and Run Log'],
  ['load', 'Load service', 'The merchandising system service that loads stock movements'],
  ['notify', 'Notify service', 'Sends acknowledgements back and alert emails'],
]
export const NAME = Object.fromEntries(SYSTEMS.map(([k, n]) => [k, n]))

const STALE = 3 * 3600 // a job PROCESSING this long is treated as dead
const MEMORY_LIMIT = 500000 // records a worker can hold when it parses the whole file at once
const SPLIT_SECONDS = 6

export const newState = (settings = {}) => ({
  clock: 8 * 3600,
  settings: { dupCheck: 'all', write: 'merge', read: 'stream', split: 2000, perFile: 150, lock: 'on', guard: 'on', ...settings },
  up: Object.fromEntries(SYSTEMS.map(([k]) => [k, true])),
  faults: {},
  outbox: [],
  queue: [],
  dlq: [],
  dupq: [],
  acks: [],
  emails: [],
  published: [],
  files: {},
  jobs: [],
  runs: [],
  rejects: [],
  loaded: {},
  staging: 0,
  dupRows: 0,
  dupSent: 0,
  rows: [],
  n: 1,
  events: [],
})

export const time = (sec) => {
  const d = Math.floor(sec / 86400)
  const h = Math.floor((sec % 86400) / 3600)
  const m = Math.floor((sec % 3600) / 60)
  const x = sec % 60
  return `${d ? `Day ${d + 1} ` : ''}${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:${String(x).padStart(2, '0')}`
}
export const num = (n) => Number(n).toLocaleString('en-US')

const ev = (s, who, text, tone = 'info') => {
  s.events.push({ id: s.events.length + 1, t: s.clock, who, text, tone })
}
const tick = (s, sec) => (s.clock += sec)
const run = (s, job, step, status, note = '') => {
  job.updated = s.clock
  s.runs.push({ job: job.id, t: s.clock, step, status, note })
}
const alert = (s, text) => {
  if (s.up.notify) {
    s.emails.push({ t: s.clock, text })
    ev(s, 'Notify', `Alert email to support: ${text}`, 'warn')
  } else ev(s, 'Notify', 'The alert email could not go out either: the notify service is down. The error is in the app log.', 'bad')
}
const errorAck = (s, ref, reason) => {
  if (s.up.notify) {
    s.acks.push({ t: s.clock, ref, ok: false, text: reason })
    ev(s, 'Notify', `Error acknowledgement for ${ref} sent to the planning platform: ${reason}.`, 'warn')
  } else ev(s, 'Notify', `Error acknowledgement for ${ref} could not be sent: the notify service is down.`, 'bad')
}
const newJob = (s, flow, extra) => {
  const job = { id: `J-${100 + s.jobs.length + 1}`, flow, status: 'PROCESSING', step: 'start', reason: '', start: s.clock, updated: s.clock, restarts: 0, ...extra }
  s.jobs.push(job)
  return job
}
const fail = (s, job, step, reason) => {
  Object.assign(job, { status: 'FAILED', step, reason })
  run(s, job, step, 'failed', reason)
  ev(s, job.flow === 'in' ? 'Inbound' : 'Outbound', `${job.id} failed at ${step}: ${reason}. Job Log: FAILED with the reason.`, 'bad')
  alert(s, `${job.id} failed at ${step}: ${reason}`)
}
const crash = (s, job, step, reason) => {
  job.step = step
  ev(s, 'Mule app', `${reason}. The worker restarts and everything in memory is gone. Nothing could write FAILED, so the Job Log still says ${job.id} is PROCESSING.`, 'bad')
}

// ---------- inbound ----------

function sendNotice(s, o) {
  const id = 1000 + s.n++
  const ref = `FN-${id}`
  const records = o.records ?? 10000
  const file = `${(o.kind ?? 'Item').toLowerCase()}-${id}.json`
  if (!o.missingFile) s.files[file] = { kind: 'in', records, bad: o.bad ?? 0, schemaOk: !o.badSchema, committed: false }
  const notice = { ref, file, kind: o.kind ?? 'Item', count: o.countMismatch ? records + 10 : records, malformed: !!o.malformed }
  ev(s, 'Planning platform', `Put ${file} (${num(records)} records) in Azure Blob and published notice ${ref} that points to it.`)
  if (!s.up.broker) {
    s.outbox.push(notice)
    ev(s, 'Planning platform', 'ActiveMQ is down, so the notice waits in the sender\'s outbox until the broker is back.', 'warn')
  } else s.queue.push(notice)
}

function runInbound(s) {
  tick(s, 5)
  if (!s.up.broker) return ev(s, 'Inbound', 'Polls the queue: ActiveMQ unreachable. Messages stay in the broker, nothing is lost. The next poll tries again.', 'warn')
  const msg = s.queue.shift()
  if (!msg) return ev(s, 'Inbound', 'Polled the queue: no notice waiting.')
  ev(s, 'Inbound', `Took notice ${msg.ref} from the queue.`)
  if (msg.malformed) {
    s.dlq.push({ ...msg, reason: 'Notice failed its JSON schema' })
    if (s.up.db) newJob(s, 'in', { ref: msg.ref, file: msg.file, status: 'NOTICE FAILED', step: 'notice', reason: 'Notice failed its JSON schema' })
    ev(s, 'Inbound', 'The notice fails its JSON schema. Job Log: NOTICE FAILED. The notice moves to the dead letter queue. Nothing loads.', 'bad')
    return errorAck(s, msg.ref, 'notice rejected: bad structure')
  }
  if (!s.up.db) {
    s.queue.unshift(msg)
    return ev(s, 'Inbound', 'Oracle is unreachable before the job starts, so no Job Log row. The notice is not acknowledged, so the broker keeps it and redelivers it later.', 'bad')
  }
  const prior = s.jobs.filter((j) => j.flow === 'in' && j.ref === msg.ref)
  const blocked = s.settings.dupCheck === 'all' ? prior.length > 0 : prior.some((j) => j.status === 'COMPLETED')
  if (blocked) {
    s.dupq.push(msg)
    return ev(s, 'Inbound', `${msg.ref} is already in the Job Log (${prior.at(-1).status}). It is a duplicate: parked on the duplicate queue for audit. Nothing loads.`, 'warn')
  }
  if (prior.length) ev(s, 'Inbound', `${msg.ref} is in the Job Log as ${prior.at(-1).status}, but the duplicate check only looks at completed jobs. A second run starts.`, 'warn')
  const job = newJob(s, 'in', { ref: msg.ref, file: msg.file, kind: msg.kind, total: 0, splits: 0, done: [], loaded: 0, rejected: 0, count: msg.count })
  run(s, job, 'received', 'done', 'Job Log row written, notice acknowledged to the broker')
  ev(s, 'Inbound', `Job ${job.id} written to the Job Log as PROCESSING. The notice is acknowledged, so the broker forgets it.`, 'ok')
  processFile(s, job)
}

function processFile(s, job) {
  tick(s, 3)
  if (!s.up.blob) return fail(s, job, 'read', 'Azure Blob unreachable')
  const f = s.files[job.file]
  if (!f) {
    Object.assign(job, { status: 'NOTICE FAILED', step: 'read', reason: 'The file in the notice is not in Blob' })
    run(s, job, 'read', 'failed', job.reason)
    s.dlq.push({ ref: job.ref, file: job.file, reason: job.reason })
    ev(s, 'Inbound', `${job.file} does not exist in Blob. Job Log: NOTICE FAILED. The notice goes to the dead letter queue.`, 'bad')
    return errorAck(s, job.ref, 'file not found')
  }
  if (job.count !== f.records) {
    Object.assign(job, { status: 'NOTICE FAILED', step: 'count', reason: `Notice says ${num(job.count)} records, the file has ${num(f.records)}` })
    run(s, job, 'count', 'failed', job.reason)
    s.dlq.push({ ref: job.ref, file: job.file, reason: job.reason })
    ev(s, 'Inbound', `${job.reason}. Job Log: NOTICE FAILED, notice to the dead letter queue. Nothing loads.`, 'bad')
    return errorAck(s, job.ref, 'record count does not match the notice')
  }
  if (s.settings.read === 'memory' && f.records > MEMORY_LIMIT) {
    run(s, job, 'read', 'started', 'parsing the whole file in memory')
    return crash(s, job, 'read', `Parsing all ${num(f.records)} records in memory: OutOfMemoryError`)
  }
  run(s, job, 'read', 'done', s.settings.read === 'stream' ? 'streamed from Blob' : 'read whole file into memory')
  ev(s, 'Inbound', `Read ${job.file} from Blob by its URL (${s.settings.read === 'stream' ? 'streamed, a piece at a time' : 'whole file in memory'}).`)
  if (!f.schemaOk) {
    Object.assign(job, { status: 'SCHEMA FAILED', step: 'schema', reason: 'File failed the JSON schema' })
    run(s, job, 'schema', 'failed', job.reason)
    s.files[`error-${job.ref}.json`] = { kind: 'error', records: 0, job: job.id }
    ev(s, 'Inbound', 'The file fails the JSON schema. The whole file is rejected, because a broken structure must never partly load. Error file written to Blob.', 'bad')
    return errorAck(s, job.ref, 'file rejected: schema')
  }
  Object.assign(job, { total: f.records, bad: f.bad, splits: Math.ceil(f.records / s.settings.split) })
  run(s, job, 'schema', 'done', `${job.splits} splits of up to ${num(s.settings.split)}`)
  ev(s, 'Inbound', `Schema OK. ${num(job.total)} records in ${num(job.splits)} splits of up to ${num(s.settings.split)}.`, 'ok')
  loadSplits(s, job)
}

const badIn = (job, i) => Math.floor((job.bad * i) / job.splits) - Math.floor((job.bad * (i - 1)) / job.splits)

function loadSplits(s, job) {
  const quiet = job.splits > 10
  for (let i = 1; i <= job.splits; i++) {
    if (job.done.includes(i)) continue
    tick(s, SPLIT_SECONDS)
    if (s.faults.crashAtSplit === i) {
      delete s.faults.crashAtSplit
      run(s, job, `split ${i}`, 'started')
      return crash(s, job, `split ${i}`, `CloudHub restarted the worker during split ${i}`)
    }
    if (s.faults.dbDownAtSplit === i) {
      delete s.faults.dbDownAtSplit
      s.up.db = false
      ev(s, 'Oracle', 'Oracle went down.', 'bad')
    }
    if (s.faults.loadDownAtSplit === i) {
      delete s.faults.loadDownAtSplit
      s.up.load = false
      ev(s, 'Load service', 'The load service went down.', 'bad')
    }
    if (!s.up.db) {
      ev(s, 'Inbound', `Split ${i}: the insert fails. Until Successful retries 3 times; Oracle is still down.`, 'bad')
      ev(s, 'Inbound', `The error handler cannot write FAILED to the Job Log: the Job Log is in Oracle too. ${job.id} stays PROCESSING. The app log has the error.`, 'bad')
      job.step = `split ${i}`
      return alert(s, `${job.id} stopped at split ${i}: Oracle unreachable`)
    }
    if (job.kind === 'InventoryTransaction' && !s.up.load) return fail(s, job, `split ${i}`, 'load service unavailable')
    const size = Math.min(s.settings.split, job.total - (i - 1) * s.settings.split)
    const bad = badIn(job, i)
    const good = size - bad
    const L = (s.loaded[job.ref] ??= { splits: [] })
    let note = `${num(good)} loaded, ${num(bad)} rejected`
    if (L.splits.includes(i)) {
      if (s.settings.write === 'insert') {
        s.dupRows += good
        note += ', DUPLICATE ROWS'
        ev(s, 'Inbound', `Split ${i} was already loaded by an earlier run. INSERT adds its ${num(good)} rows a second time: duplicates in staging.`, 'bad')
      } else ev(s, 'Inbound', `Split ${i} was already loaded by an earlier run. MERGE matches the same keys, so nothing is duplicated.`, 'ok')
    } else {
      L.splits.push(i)
      s.staging += good
    }
    if (bad) s.rejects.push({ job: job.id, ref: job.ref, split: i, count: bad, reason: 'missing item code or invalid date' })
    job.loaded += good
    job.rejected += bad
    job.done.push(i)
    job.step = `split ${i}`
    run(s, job, `split ${i}`, 'done', note)
    if (!quiet || i === job.splits || i % Math.ceil(job.splits / 4) === 0)
      ev(s, 'Inbound', quiet ? `Splits done: ${num(job.done.length)} of ${num(job.splits)}.` : `Split ${i}: ${note}.`, 'ok')
  }
  finishInbound(s, job)
}

function finishInbound(s, job) {
  tick(s, 2)
  if (job.rejected && !s.files[`rejects-${job.ref}.json`]) {
    s.files[`rejects-${job.ref}.json`] = { kind: 'reject', records: job.rejected, job: job.id }
    ev(s, 'Inbound', `${num(job.rejected)} bad records are in the reject table with the reason, and in a reject file in Blob.`, 'warn')
  }
  const f = s.files[job.file]
  if (!f.committed) {
    if (!s.up.blob) return fail(s, job, 'commit', 'Azure Blob unreachable for the commit')
    f.committed = true
    run(s, job, 'commit', 'done', 'file marked processed in Blob')
  }
  if (!s.up.notify) {
    job.ackPending = true
    return fail(s, job, 'ack', 'notify service unavailable, acknowledgement not sent')
  }
  s.acks.push({ t: s.clock, ref: job.ref, ok: true, text: `${num(job.loaded)} loaded, ${num(job.rejected)} rejected` })
  Object.assign(job, { status: 'COMPLETED', step: 'done', reason: '', ackPending: false })
  run(s, job, 'ack', 'done', `${num(job.loaded)} loaded, ${num(job.rejected)} rejected`)
  ev(s, 'Inbound', `${job.id} COMPLETED. Acknowledgement sent: ${num(job.loaded)} loaded, ${num(job.rejected)} rejected.`, 'ok')
}

// ---------- outbound ----------

function seed(s, n) {
  for (let i = 0; i < n; i++) s.rows.push({ id: `ITEM-${5000 + s.rows.length}`, ver: 1, sent: 0, lock: null })
  ev(s, 'Oracle', `${num(n)} item changes waiting in the merchandising system for the next outbound run.`)
}

const stale = (s, j) => j.status === 'PROCESSING' && s.clock - j.updated >= STALE

function selectPhase(s) {
  tick(s, 4)
  ev(s, 'Control-M', 'Calls the outbound process API.')
  if (!s.up.db) return ev(s, 'Outbound', 'Oracle unreachable while selecting. No job row and nothing stamped, so there is nothing to undo. Control-M marks the run failed; the next trigger tries again.', 'bad')
  const running = s.jobs.find((j) => j.flow === 'out' && j.status === 'PROCESSING')
  if (running && s.settings.guard === 'on' && !stale(s, running))
    return ev(s, 'Outbound', `${running.id} is still PROCESSING in the Job Log. Reports "already running" to Control-M and exits. One run at a time keeps load off Oracle.`, 'info')
  const pick = s.rows.filter((r) => r.sent < r.ver && (s.settings.lock === 'off' || r.lock === null))
  const job = newJob(s, 'out', { rows: [], vers: {}, files: [] })
  if (!pick.length) {
    Object.assign(job, { status: 'NOTHING TO SEND', step: 'select' })
    run(s, job, 'select', 'done', 'no rows')
    return ev(s, 'Outbound', `${job.id}: no unsent rows without a processing lock. Nothing to send.`, s.rows.some((r) => r.lock) ? 'ok' : 'info')
  }
  for (const r of pick) {
    r.lock = job.id
    job.vers[r.id] = r.ver
  }
  job.rows = pick.map((r) => r.id)
  job.step = 'lock'
  run(s, job, 'lock', 'done', `${pick.length} rows stamped`)
  ev(s, 'Outbound', `${job.id} selected ${num(pick.length)} changed rows${s.settings.lock === 'on' ? ' and stamped them with its processing lock. Other runs skip stamped rows.' : '. The processing lock is off, so nothing marks them as taken.'}`, s.settings.lock === 'on' ? 'ok' : 'warn')
  return job
}

function finishPhase(s, job) {
  if (!job) return
  tick(s, 4)
  if (s.faults.dbDownAfterLock) {
    delete s.faults.dbDownAfterLock
    s.up.db = false
    ev(s, 'Oracle', 'Oracle went down after the rows were stamped.', 'bad')
    ev(s, 'Outbound', `Cannot write FAILED: the Job Log is in Oracle. ${job.id} stays PROCESSING and its rows stay locked.`, 'bad')
    return alert(s, `${job.id} stopped after stamping: Oracle unreachable`)
  }
  const files = Math.ceil(job.rows.length / s.settings.perFile)
  job.step = 'group'
  run(s, job, 'group', 'done', `${files} files of up to ${s.settings.perFile}, history rows written`)
  ev(s, 'Outbound', `Grouped into ${files} files of up to ${s.settings.perFile} records, each with its own file ID. Rows written to the outbound history table.`)
  if (s.faults.outSchema) {
    delete s.faults.outSchema
    return fail(s, job, 'validate', 'outbound file failed its JSON schema')
  }
  if (!s.up.blob) return fail(s, job, 'write', 'Azure Blob unreachable')
  for (let k = 1; k <= files; k++) {
    const name = `out-${job.id}-${k}.json`
    s.files[name] = { kind: 'out', records: Math.min(s.settings.perFile, job.rows.length - (k - 1) * s.settings.perFile), job: job.id }
    job.files.push(name)
  }
  job.step = 'written'
  run(s, job, 'written', 'done', `${files} files in Blob`)
  ev(s, 'Outbound', `${files} files written to Azure Blob.`, 'ok')
  if (s.faults.crashAfterWrite) {
    delete s.faults.crashAfterWrite
    return crash(s, job, 'written', 'CloudHub restarted the worker after the files were written')
  }
  send(s, job)
}

function send(s, job) {
  tick(s, 3)
  if (!s.up.broker) return fail(s, job, 'send', 'ActiveMQ unreachable while sending the notices')
  let dup = 0
  for (const id of job.rows) {
    const r = s.rows.find((x) => x.id === id)
    const v = job.vers[id]
    if (r.sent >= v) dup++
    else r.sent = v
    if (r.lock === job.id) r.lock = null
  }
  s.dupSent += dup
  for (const f of job.files) s.published.push({ t: s.clock, job: job.id, file: f })
  Object.assign(job, { status: 'PROCESSED', step: 'done', reason: '' })
  run(s, job, 'send', 'done', `${job.files.length} notices published`)
  ev(s, 'Outbound', `${job.id} published ${job.files.length} notices that point to its files. Status: PROCESSED.`, 'ok')
  if (dup) ev(s, 'Outbound', `${num(dup)} of these rows had already been sent by another run: the planning platform gets them twice.`, 'bad')
}

function releaseRows(s, job) {
  let n = 0
  for (const r of s.rows) if (r.lock === job.id) (r.lock = null), n++
  for (const f of job.files ?? []) delete s.files[f]
  return n
}

// ---------- restart ----------

function restart(s) {
  tick(s, 10)
  ev(s, 'Restart', 'The restart app starts its scheduled run.')
  const down = ['broker', 'blob', 'db', 'notify', 'load'].filter((k) => !s.up[k])
  if (down.length) return ev(s, 'Restart', `Health check failed: ${down.map((k) => NAME[k]).join(', ')} down. It skips this run so it does not make things worse, and tries again next time.`, 'warn')
  ev(s, 'Restart', 'Health check passed: ActiveMQ, Azure Blob, Oracle and the services all answer.', 'ok')
  for (const j of s.jobs.filter((x) => x.status === 'PROCESSING' && !stale(s, x)))
    ev(s, 'Restart', `${j.id} is PROCESSING, but only for ${Math.round((s.clock - j.updated) / 60)} min. It may still be running, so restart leaves it until it passes 3 hours.`, 'info')
  const list = s.jobs.filter((j) => j.status === 'FAILED' || stale(s, j))
  if (!list.length) return ev(s, 'Restart', 'No failed or stuck jobs. Nothing to do.')
  for (const job of list) {
    job.restarts++
    if (job.status === 'PROCESSING') ev(s, 'Restart', `${job.id} has been PROCESSING for ${Math.floor((s.clock - job.updated) / 3600)} h with no progress: treated as dead.`, 'warn')
    if (job.flow === 'in') restartIn(s, job)
    else restartOut(s, job)
  }
}

function restartIn(s, job) {
  job.status = 'PROCESSING'
  job.reason = ''
  if (!job.splits) {
    ev(s, 'Restart', `${job.id}: the Run Log shows no split loaded. Case: run the whole job again from the file.`, 'info')
    return processFile(s, job)
  }
  if (job.done.length < job.splits) {
    ev(s, 'Restart', `${job.id}: the Run Log shows ${num(job.done.length)} of ${num(job.splits)} splits done. Case: load only the remaining splits. The file is not committed yet, so it is still in Blob.`, 'info')
    return loadSplits(s, job)
  }
  ev(s, 'Restart', `${job.id}: every split is loaded. Case: only the Blob commit and the acknowledgement are left. Nothing is loaded again.`, 'info')
  finishInbound(s, job)
}

function restartOut(s, job) {
  if (['written', 'send'].includes(job.step) && job.files.length) {
    ev(s, 'Restart', `${job.id}: the files are already in Blob. Case: send the stored files again. Nothing is rebuilt.`, 'info')
    job.status = 'PROCESSING'
    return send(s, job)
  }
  const n = releaseRows(s, job)
  Object.assign(job, { status: 'RESTARTED', reason: 'closed by restart' })
  run(s, job, 'restart', 'done', `${n} rows released`)
  ev(s, 'Restart', n
    ? `${job.id} failed before its files were safely written. Case: release the processing lock on its ${num(n)} rows and close the job as RESTARTED. The next run selects them again with a new Job ID, so it sends current data.`
    : `${job.id} failed before stamping anything. Case: nothing to undo; close it as RESTARTED.`, 'ok')
}

// ---------- actions ----------

export function apply(state, a) {
  const s = structuredClone(state)
  switch (a.type) {
    case 'notice':
      sendNotice(s, a)
      break
    case 'redeliver': {
      const last = [...s.jobs].reverse().find((j) => j.flow === 'in')
      const ref = a.ref ?? last?.ref
      const f = s.jobs.find((j) => j.ref === ref)
      if (!f) break
      s.queue.push({ ref, file: f.file, kind: f.kind ?? 'Item', count: f.count, malformed: false })
      ev(s, 'ActiveMQ', `Delivers notice ${ref} again (at-least-once delivery after a network blip).`, 'warn')
      break
    }
    case 'inbound':
      runInbound(s)
      break
    case 'outbound':
      finishPhase(s, selectPhase(s))
      break
    case 'race': {
      ev(s, 'Control-M', 'Two triggers arrive at the same moment. Both read the Job Log before either writes to it, so both see nothing running.', 'warn')
      const guard = s.settings.guard
      s.settings.guard = 'off'
      const one = selectPhase(s)
      const two = selectPhase(s)
      s.settings.guard = guard
      finishPhase(s, one)
      finishPhase(s, two)
      break
    }
    case 'restart':
      restart(s)
      break
    case 'up': {
      s.up[a.sys] = a.value
      ev(s, NAME[a.sys], a.value ? 'Back up.' : 'Down.', a.value ? 'ok' : 'bad')
      if (a.sys === 'broker' && a.value && s.outbox.length) {
        s.queue.push(...s.outbox)
        ev(s, 'Planning platform', `Publishes the ${s.outbox.length} waiting notice(s) now that the broker is back.`)
        s.outbox = []
      }
      break
    }
    case 'advance':
      tick(s, a.sec)
      ev(s, 'Clock', `${a.sec >= 3600 ? `${a.sec / 3600} hours` : `${a.sec / 60} minutes`} pass.`)
      break
    case 'set':
      s.settings[a.key] = a.value
      ev(s, 'Settings', `${SETTING_NAME[a.key] ?? a.key}: ${a.value}.`)
      break
    case 'fault':
      s.faults[a.key] = a.value
      break
    case 'seed':
      seed(s, a.n)
      break
    case 'change': {
      const pick = [...s.rows.filter((r) => r.lock), ...s.rows.filter((r) => !r.lock)].slice(0, a.n)
      for (const r of pick) r.ver++
      ev(s, 'Oracle', `Buyers updated ${num(pick.length)} items in the merchandising system. Their data is newer than what was stamped.`, 'warn')
      break
    }
  }
  return s
}

export const SETTING_NAME = { dupCheck: 'Duplicate check', write: 'Write mode', read: 'Read mode', lock: 'Processing lock', guard: 'One run at a time' }

// a few words for each action, for the script chips on the page
export function actionLabel(a) {
  switch (a.type) {
    case 'notice':
      return a.label ?? `Platform sends a ${num(a.records ?? 10000)} record file`
    case 'redeliver':
      return 'Broker delivers the notice again'
    case 'inbound':
      return 'Inbound app polls the queue'
    case 'outbound':
      return 'Control-M triggers outbound'
    case 'race':
      return 'Two outbound triggers at once'
    case 'restart':
      return 'Restart app runs'
    case 'up':
      return `${NAME[a.sys]} ${a.value ? 'comes back' : 'goes down'}`
    case 'advance':
      return `Wait ${a.sec >= 3600 ? `${a.sec / 3600} hours` : `${a.sec / 60} minutes`}`
    case 'set':
      return `${SETTING_NAME[a.key]}: ${a.value}`
    case 'fault':
      return 'Arm a failure'
    case 'seed':
      return `${num(a.n)} item changes waiting`
    case 'change':
      return `Buyers change ${num(a.n)} items`
  }
  return a.type
}

// ---------- scenarios ----------

const job = (s, i = 0) => s.jobs.filter((j) => j.flow !== 'x')[i]
const lastOut = (s) => s.jobs.filter((j) => j.flow === 'out').at(-1)
const expect = (cond, text) => (cond ? null : text)

export const SCENARIOS = [
  {
    id: 'in-happy',
    flow: 'in',
    title: 'Everything works',
    setup: [{ type: 'notice', records: 10000 }],
    script: [{ type: 'inbound' }],
    recover: [],
    question: 'Walk me through the inbound flow when everything works.',
    answer: 'The planning platform puts the file in Azure Blob and publishes a small notice with its URL. The inbound app takes the notice, writes a Job Log row and acknowledges the message. It reads the file by URL, validates it against the schema, and loads it in splits, recording each split in the Run Log. Then it marks the file processed in Blob and sends an acknowledgement with the counts.',
    check: (s) => expect(job(s).status === 'COMPLETED' && s.staging === 10000, 'should complete with 10,000 loaded'),
  },
  {
    id: 'in-malformed',
    flow: 'in',
    title: 'Malformed notice',
    setup: [{ type: 'notice', records: 10000, malformed: true, label: 'Platform sends a malformed notice' }],
    script: [{ type: 'inbound' }],
    recover: [],
    question: 'What happens if the notice that arrives on the queue is malformed?',
    answer: 'We validate the notice before any work. It fails its JSON schema, so the job is marked NOTICE FAILED, the notice moves to the dead letter queue and an error acknowledgement goes back. Nothing reaches Oracle. Support fixes the cause and replays it from the dead letter queue.',
    check: (s) => expect(s.dlq.length === 1 && s.staging === 0 && job(s).status === 'NOTICE FAILED', 'notice should go to the DLQ'),
  },
  {
    id: 'in-missing',
    flow: 'in',
    title: 'File missing in Blob',
    setup: [{ type: 'notice', records: 10000, missingFile: true, label: 'Notice points to a file that is not there' }],
    script: [{ type: 'inbound' }],
    recover: [],
    question: 'The notice points to a file that does not exist in Azure Blob. What happens?',
    answer: 'We check the file exists before reading it. It does not, so the job is NOTICE FAILED, the notice goes to the dead letter queue and the sender gets an error acknowledgement. Nothing loads.',
    check: (s) => expect(s.dlq.length === 1 && job(s).status === 'NOTICE FAILED', 'should fail on the missing file'),
  },
  {
    id: 'in-count',
    flow: 'in',
    title: 'Record count mismatch',
    setup: [{ type: 'notice', records: 10000, countMismatch: true, label: 'Notice count differs from the file' }],
    script: [{ type: 'inbound' }],
    recover: [],
    question: 'The notice says 10,010 records but the file has 10,000. Why check that, and what happens?',
    answer: 'A different count means the file was cut short or the notice is wrong, so loading it would leave the merchandising system half updated. We compare the count in the notice with the file before loading. On a mismatch the job is NOTICE FAILED, the notice goes to the dead letter queue and an error acknowledgement goes back.',
    check: (s) => expect(job(s).status === 'NOTICE FAILED' && s.staging === 0, 'should fail on the count'),
  },
  {
    id: 'in-schema',
    flow: 'in',
    title: 'File fails the schema',
    setup: [{ type: 'notice', records: 10000, badSchema: true, label: 'Platform sends a file with a broken structure' }],
    script: [{ type: 'inbound' }],
    recover: [],
    question: 'The file fails the JSON schema. Do you load the parts that are fine?',
    answer: 'No. A broken structure means we cannot trust any of it, so the whole file is rejected before a single record loads. The job is SCHEMA FAILED, an error file goes to Blob and the sender gets an error acknowledgement with the reason.',
    check: (s) => expect(job(s).status === 'SCHEMA FAILED' && s.staging === 0, 'whole file should be rejected'),
  },
  {
    id: 'in-bad',
    flow: 'in',
    title: '300 bad records',
    setup: [{ type: 'notice', records: 10000, bad: 300, label: 'File with 300 bad records' }],
    script: [{ type: 'inbound' }],
    recover: [],
    question: '300 of the 10,000 records have bad data. What happens to them, and to the other 9,700?',
    answer: 'The file passed the schema, so we validate each record. The 9,700 good ones load in splits. The 300 bad ones go to the reject table with the reason and to a reject file in Blob. The Job Log records 9,700 loaded and 300 rejected, and the acknowledgement carries those counts. The source fixes them and sends them again.',
    check: (s) => expect(s.staging === 9700 && job(s).rejected === 300 && job(s).status === 'COMPLETED', '9,700 should load and 300 be rejected'),
  },
  {
    id: 'in-dup',
    flow: 'in',
    title: 'Duplicate delivery',
    setup: [{ type: 'notice', records: 10000 }],
    script: [{ type: 'inbound' }, { type: 'redeliver' }, { type: 'inbound' }],
    recover: [],
    question: 'ActiveMQ delivers the same notice twice. How do you stop a second load?',
    answer: 'Before any work we look up the notice ID in the Job Log, which has a unique key on it. The first copy completed, so the second is a duplicate: it is parked on a duplicate queue for audit and nothing loads.',
    check: (s) => expect(s.dupq.length === 1 && s.staging === 10000 && s.dupRows === 0, 'second copy should be parked'),
  },
  {
    id: 'in-dup-gap',
    flow: 'in',
    title: 'Replay after a partial failure',
    settings: { dupCheck: 'completed', write: 'insert' },
    setup: [{ type: 'notice', records: 10000, kind: 'InventoryTransaction', label: 'Platform sends 10,000 stock movements' }, { type: 'fault', key: 'loadDownAtSplit', value: 3 }],
    script: [{ type: 'inbound' }, { type: 'up', sys: 'load', value: true }, { type: 'redeliver' }, { type: 'inbound' }],
    recover: [],
    question: 'Your duplicate check only looked at completed jobs. What can go wrong?',
    answer: 'A job fails after loading two splits. The same notice is delivered again. The check only blocks completed jobs, so a new run starts and INSERT loads splits 1 and 2 a second time. That is 4,000 duplicate rows. The fix is a unique key per record and MERGE, so loading a record twice does no harm. Switch Write mode to MERGE and run this again: no duplicates.',
    check: (s) => expect(s.dupRows === 4000, 'INSERT should duplicate 4,000 rows'),
  },
  {
    id: 'in-broker',
    flow: 'in',
    title: 'ActiveMQ is down',
    setup: [{ type: 'up', sys: 'broker', value: false }, { type: 'notice', records: 10000 }],
    script: [{ type: 'inbound' }],
    recover: [{ type: 'up', sys: 'broker', value: true }, { type: 'inbound' }],
    question: 'What happens when ActiveMQ is down?',
    answer: 'Inbound gets no work: the poll fails and tries again next time. The sender cannot publish either, so the notice waits on its side. Nothing is lost. When the broker comes back the notice is published and processed as normal.',
    check: (s) => expect(job(s)?.status === 'COMPLETED', 'should complete once the broker is back'),
  },
  {
    id: 'in-blob',
    flow: 'in',
    title: 'Azure Blob is down',
    setup: [{ type: 'notice', records: 10000 }, { type: 'up', sys: 'blob', value: false }],
    script: [{ type: 'inbound' }],
    recover: [{ type: 'restart' }, { type: 'up', sys: 'blob', value: true }, { type: 'restart' }],
    question: 'Azure Blob is unreachable when inbound tries to read the file. What happens?',
    answer: 'The job fails at the read step, before anything loads. It is FAILED in the Job Log with the reason and an alert goes out. The restart app health-checks Blob first, so while Blob is down it does nothing. Once Blob answers, the Run Log shows no split loaded, so restart runs the whole job from the file.',
    check: (s) => expect(job(s).status === 'COMPLETED' && s.staging === 10000, 'restart should complete it'),
  },
  {
    id: 'in-oracle',
    flow: 'in',
    title: 'Oracle down at split 4',
    setup: [{ type: 'notice', records: 10000 }, { type: 'fault', key: 'dbDownAtSplit', value: 4 }],
    script: [{ type: 'inbound' }],
    recover: [{ type: 'restart' }, { type: 'up', sys: 'db', value: true }, { type: 'restart' }, { type: 'advance', sec: 3 * 3600 }, { type: 'restart' }],
    question: 'Three splits loaded, then Oracle goes down. What happens right then, and when it comes back?',
    answer: 'The insert for split 4 fails and Until Successful retries. Oracle stays down, so the error handler sends an alert, but it cannot write FAILED: the Job Log is in Oracle too. The job stays PROCESSING with splits 1 to 3 done in the Run Log. Restart health-checks first and waits for Oracle. A job PROCESSING for over 3 hours is treated as dead, so restart picks it up and loads only splits 4 and 5.',
    check: (s) => expect(job(s).status === 'COMPLETED' && s.staging === 10000 && s.dupRows === 0, 'should finish with no duplicates'),
  },
  {
    id: 'in-load',
    flow: 'in',
    title: 'Load service down',
    setup: [{ type: 'notice', records: 10000, kind: 'InventoryTransaction', label: 'Platform sends 10,000 stock movements' }, { type: 'fault', key: 'loadDownAtSplit', value: 2 }],
    script: [{ type: 'inbound' }],
    recover: [{ type: 'up', sys: 'load', value: true }, { type: 'restart' }],
    question: 'Stock movements go through the merchandising load service, and it goes down at split 2. What happens?',
    answer: 'Split 2 fails, the job is FAILED with the reason, and an alert goes out. Oracle is up, so the failure is recorded. Split 1 is already in the Run Log as done. Once the service is back, restart loads splits 2 to 5 only.',
    check: (s) => expect(job(s).status === 'COMPLETED' && s.staging === 10000, 'should finish'),
  },
  {
    id: 'in-ack',
    flow: 'in',
    title: 'Acknowledgement fails',
    setup: [{ type: 'notice', records: 10000 }, { type: 'up', sys: 'notify', value: false }],
    script: [{ type: 'inbound' }],
    recover: [{ type: 'up', sys: 'notify', value: true }, { type: 'restart' }],
    question: 'All records loaded, but the acknowledgement cannot be sent. How do you recover without loading again?',
    answer: 'The job is FAILED with the reason "acknowledgement not sent", and the data is safely loaded. Restart sees every split done in the Run Log, so it loads nothing. It only sends the acknowledgement. The acknowledgement carries the same notice ID, so a repeat does no harm on the other side.',
    check: (s) => expect(job(s).status === 'COMPLETED' && s.staging === 10000 && s.acks.filter((x) => x.ok).length === 1, 'only the ack should be sent'),
  },
  {
    id: 'in-crash',
    flow: 'in',
    title: 'The app crashes',
    setup: [{ type: 'notice', records: 10000 }, { type: 'fault', key: 'crashAtSplit', value: 3 }],
    script: [{ type: 'inbound' }],
    recover: [{ type: 'restart' }, { type: 'advance', sec: 3 * 3600 }, { type: 'restart' }],
    question: 'CloudHub restarts the worker halfway through a job. How does the design recover?',
    answer: 'A crashed app cannot report its own failure, so the job stays PROCESSING. Restart treats a job PROCESSING for more than 3 hours as dead. That is well over the longest normal run. The Run Log shows splits 1 and 2 done, so restart loads from split 3. Nothing in memory was needed, because the logs are in Oracle.',
    check: (s) => expect(job(s).status === 'COMPLETED' && s.staging === 10000, 'should finish'),
  },
  {
    id: 'in-big',
    flow: 'in',
    title: '2 million record file',
    settings: { read: 'memory' },
    setup: [{ type: 'notice', records: 2000000, label: 'Platform sends 2,000,000 records (about 1.5 GB)' }],
    script: [{ type: 'inbound' }],
    recover: [{ type: 'set', key: 'read', value: 'stream' }, { type: 'advance', sec: 3 * 3600 }, { type: 'restart' }],
    question: 'A file arrives with 2 million records, about 1.5 GB. What happens?',
    answer: 'If the app parses the whole file in memory, the worker runs out of memory and dies. The claim check keeps the file out of messages, but reading must stream too. With a streamed read we hold one split at a time, so memory stays flat. The Run Log tracks all 1,000 splits, so a failure at split 600 resumes at 601.',
    check: (s) => expect(job(s).status === 'COMPLETED' && s.staging === 2000000, 'streaming should load it'),
  },
  {
    id: 'out-happy',
    flow: 'out',
    title: 'Outbound works',
    setup: [{ type: 'seed', n: 450 }],
    script: [{ type: 'outbound' }],
    recover: [],
    question: 'Walk me through the outbound flow.',
    answer: 'Control-M calls the outbound API. It selects the changed rows from Oracle and stamps them with a processing lock. It groups them into files of 150, writes the outbound history, writes the files to Azure Blob and publishes a notice per file. Then the job is PROCESSED and the lock is cleared.',
    check: (s) => expect(lastOut(s).status === 'PROCESSED' && s.published.length === 3, 'should publish 3 files'),
  },
  {
    id: 'out-race',
    flow: 'out',
    title: 'Two triggers at once',
    setup: [{ type: 'seed', n: 450 }],
    script: [{ type: 'race' }],
    recover: [],
    question: 'Two outbound runs start at the same moment. What stops them sending the same records?',
    answer: 'The processing lock. The first run stamps its rows, and every run skips stamped rows, so the second finds nothing to send. Our one-run-at-a-time check alone has a race, because both triggers can read the Job Log before either writes. Turn the processing lock off and run it again: the platform gets every record twice.',
    check: (s) => expect(s.dupSent === 0 && s.published.length === 3, 'lock should stop duplicates'),
  },
  {
    id: 'out-db',
    flow: 'out',
    title: 'Oracle down while selecting',
    setup: [{ type: 'seed', n: 450 }, { type: 'up', sys: 'db', value: false }],
    script: [{ type: 'outbound' }],
    recover: [{ type: 'up', sys: 'db', value: true }, { type: 'outbound' }],
    question: 'Oracle is down when outbound starts selecting. What do you undo?',
    answer: 'Nothing. No job row was written and no row was stamped. Control-M sees the run fail, and the next trigger picks the same rows up as normal.',
    check: (s) => expect(lastOut(s)?.status === 'PROCESSED', 'next trigger should send'),
  },
  {
    id: 'out-lock',
    flow: 'out',
    title: 'Oracle down after stamping',
    setup: [{ type: 'seed', n: 450 }, { type: 'fault', key: 'dbDownAfterLock', value: true }],
    script: [{ type: 'outbound' }],
    recover: [{ type: 'up', sys: 'db', value: true }, { type: 'outbound' }, { type: 'advance', sec: 3 * 3600 }, { type: 'restart' }, { type: 'outbound' }],
    question: 'Rows are stamped with the lock, then Oracle goes down. What happens to those rows?',
    answer: 'The failure cannot be written, so the job stays PROCESSING and its rows stay locked. The next trigger sees a run in progress and backs off. After 3 hours restart treats it as dead, releases the lock for that Job ID and closes it as RESTARTED. The next run selects the rows again under a new Job ID.',
    check: (s) => expect(lastOut(s).status === 'PROCESSED' && s.rows.every((r) => r.sent === r.ver && !r.lock), 'all rows should be sent'),
  },
  {
    id: 'out-blob',
    flow: 'out',
    title: 'Blob down while writing',
    setup: [{ type: 'seed', n: 450 }, { type: 'up', sys: 'blob', value: false }],
    script: [{ type: 'outbound' }],
    recover: [{ type: 'up', sys: 'blob', value: true }, { type: 'restart' }, { type: 'outbound' }],
    question: 'Outbound stamped 450 rows, then Azure Blob failed during the write. What does restart do?',
    answer: 'The files were never safely written, so restart does not resume. It releases the lock on the 450 rows, removes the history for that job and closes it as RESTARTED. The next run selects them fresh with a new Job ID. That way it sends current data, not data from before the failure.',
    check: (s) => expect(lastOut(s).status === 'PROCESSED' && s.jobs.some((j) => j.status === 'RESTARTED'), 'should release then resend'),
  },
  {
    id: 'out-send',
    flow: 'out',
    title: 'Sending fails',
    setup: [{ type: 'seed', n: 450 }, { type: 'up', sys: 'broker', value: false }],
    script: [{ type: 'outbound' }],
    recover: [{ type: 'up', sys: 'broker', value: true }, { type: 'restart' }],
    question: 'The files are written to Blob, but publishing the notices fails. What does restart do?',
    answer: 'This is the one case where restart resumes. The files are already in Blob, so it sends the stored files again without rebuilding anything, and the job becomes PROCESSED.',
    check: (s) => expect(lastOut(s).status === 'PROCESSED' && s.jobs.filter((j) => j.flow === 'out').length === 1, 'should resend the same job'),
  },
  {
    id: 'out-crash',
    flow: 'out',
    title: 'Crash after writing',
    setup: [{ type: 'seed', n: 450 }, { type: 'fault', key: 'crashAfterWrite', value: true }],
    script: [{ type: 'outbound' }, { type: 'outbound' }],
    recover: [{ type: 'advance', sec: 3 * 3600 }, { type: 'restart' }],
    question: 'The worker restarts right after writing the outbound files. What happens next?',
    answer: 'The job stays PROCESSING, so the next trigger sees a run in progress and backs off. After 3 hours restart treats it as dead. The Run Log shows the files written, so it sends the stored files and the job becomes PROCESSED.',
    check: (s) => expect(lastOut(s).status === 'PROCESSED', 'should send stored files'),
  },
  {
    id: 'out-changed',
    flow: 'out',
    title: 'Data changes before restart',
    setup: [{ type: 'seed', n: 450 }, { type: 'up', sys: 'blob', value: false }],
    script: [{ type: 'outbound' }, { type: 'change', n: 50 }],
    recover: [{ type: 'up', sys: 'blob', value: true }, { type: 'restart' }, { type: 'outbound' }],
    question: 'Why release and reselect instead of resending the rows you already picked?',
    answer: 'Between the failure and the restart, buyers changed 50 of those items. Resending what was picked would send old data. Releasing the lock and selecting again sends the current version of every row.',
    check: (s) => expect(s.rows.every((r) => r.sent === r.ver), 'current versions should be sent'),
  },
]

// run a scenario from the start to the end of its recovery; returns the final state
export function playAll(sc) {
  let s = newState(sc.settings)
  for (const a of [...sc.setup, ...sc.script, ...sc.recover]) s = apply(s, a)
  return s
}
