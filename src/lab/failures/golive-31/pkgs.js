// The behaviour of the stock file job of go-live part 13, for the jar the learner builds. The stock-file-poll of the open
// console only logs a line; this one really polls /in on the SFTP server, loads dbo.stock and moves the file to /archive.
// It is registered when this file loads and used only by the jar of the lab's Studio project (registerBuild).
import { info, line, needs } from '../../platform-log.js'
import { registerPackages } from '../../platform-packages.js'
import { registerBuild } from '../../studio-build.js'
import { DB, DB_HOST, STOCK, STOCK_VARIANT } from './names.js'

const FLOW = 'stock-file-flow'
const UPDATE = 'UPDATE dbo.stock SET qty = :qty, warehouse = :warehouse WHERE sku = :sku'
const INSERT = 'INSERT INTO dbo.stock (sku, warehouse, qty, reserved) VALUES (:sku, :warehouse, :qty, 0)'

const linesOf = (text) => String(text).split(/\r?\n/).slice(1).map((l) => l.split(',')).filter((c) => c.length >= 3 && c[0] && Number.isFinite(Number(c[2]))).map((c) => ({ sku: c[0].trim(), warehouse: c[1].trim(), qty: Number(c[2]) }))

function poll({ props, systems, db }) {
  const log = [info('Starting ' + FLOW)]
  const failed = (type, text) => ({ ok: false, ms: 3000, errorType: type, log: [...log, line('ERROR', type + ' ' + text + ' The file stays in /in for the next run.')] })
  const sftp = systems.files(String(props['sftp.host'] ?? '').trim(), { user: 'mule_stock', password: props['sftp.password'] })
  const list = sftp.list('/in')
  if (!list.ok) return failed('SFTP:CONNECTIVITY', 'Could not read /in on ' + props['sftp.host'] + ': ' + (list.text ?? list.message ?? list.error ?? 'login failed') + '.')
  const files = list.files.filter((f) => !f.dir && !f.writing && /^stock-.*[.]csv$/i.test(f.name))
  if (!files.length) return { ok: true, ms: 800, log: [...log, info('No stock file in /in.')] }
  const login = { user: 'mule_etl', password: props['stockdb.password'] }
  if (String(props['db.host'] ?? '').trim() !== DB_HOST) return failed('DB:CONNECTIVITY', 'Could not connect to the database host ' + props['db.host'] + '.')
  for (const f of files) {
    const got = sftp.read('/in/' + f.name)
    if (!got.ok) return failed('SFTP:CONNECTIVITY', 'Could not read ' + f.name + '.')
    const rows = linesOf(got.content)
    for (const row of rows) {
      let r = db.update(DB, login, UPDATE, row)
      if (r.ok && !r.affectedRows && !r.affected) r = db.insert(DB, login, INSERT, row)
      if (!r.ok) return failed('DB:CONNECTIVITY', r.text ?? 'The database refused the statement.')
    }
    const moved = sftp.move('/in/' + f.name, '/archive/' + f.name)
    if (!moved.ok) return failed('SFTP:ACCESS_DENIED', 'Could not move ' + f.name + ' to /archive.')
    log.push(info('Loaded ' + rows.length + ' line(s) of ' + f.name + ' into dbo.stock and moved it to /archive.'))
  }
  return { ok: true, ms: 6000, log: [...log, info('Job finished.')] }
}

registerPackages({
  [STOCK_VARIANT]: {
    note: 'Reads the stock files of the suppliers from SFTP every 15 minutes and loads dbo.stock.',
    boot: needs('sftp.host', 'sftp.password', 'db.host', 'stockdb.password'),
    schedules: [{ flow: FLOW, type: 'fixed', value: 15, unit: 'minutes', enabled: true }],
    run: { [FLOW]: poll },
  },
})
registerBuild('golive-31:' + STOCK, () => STOCK_VARIANT)
