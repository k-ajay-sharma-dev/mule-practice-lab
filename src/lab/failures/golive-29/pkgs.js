// The package of warehouse-consumer that go-live part 19 builds: the same app as the one of the console (it takes the order
// events off the queue), that also writes one pick file for each order to the warehouse SFTP folder. The queue, the MQ
// client app, the SFTP user and the folder are those of the consoles, so what the app does shows there. It is registered
// when this file loads; Studio builds the jar of this package under the app name warehouse-consumer.
import { info, muleError, needs } from '../../platform-log.js'
import { registerPackages } from '../../platform-packages.js'

export const CONSUMER = 'warehouse-consumer'
export const CONSUMER_PKG = 'warehouse-consumer-sftp'
export const FLOW = 'warehouse-flow'

const parse = (text) => {
  try {
    return JSON.parse(text) ?? {}
  } catch {
    return {}
  }
}

registerPackages({
  [CONSUMER_PKG]: {
    note: 'Takes order events from a queue and writes one pick file for each order to the warehouse SFTP folder.',
    layer: 'Process',
    boot: needs('queue.name', 'mq.clientId', 'mq.clientSecret', 'sftp.host', 'sftp.user', 'warehouse.sftp.password', 'sftp.folder'),
    consumes: 'queue.name',
    rate: 10,
    consume(ctx, message) {
      const order = parse(message.body)
      const host = ctx.props['sftp.host']
      const path = `${String(ctx.props['sftp.folder']).replace(/\/$/, '')}/${order.orderId ?? message.id}.csv`
      const csv = ['orderId,sku,qty', ...(order.items ?? []).map((i) => `${order.orderId},${i.sku},${i.qty}`)].join('\n')
      const r = ctx.systems.files(host, { user: ctx.props['sftp.user'], password: ctx.props['warehouse.sftp.password'] }).write(path, `${csv}\n`, { overwrite: true })
      if (!r.ok) {
        const error = { message: r.error, type: r.type ?? 'SFTP:CONNECTIVITY', flow: FLOW, file: CONSUMER, at: 2, name: 'Write the pick file', dsl: '<sftp:write doc:name="Write the pick file" config-ref="SFTP_Config">' }
        return { ok: false, flow: FLOW, errorType: error.type, error, log: [muleError(error)] }
      }
      return { ok: true, flow: FLOW, log: [info(`Order ${order.orderId} handed to the warehouse: ${path} written to ${host}`)] }
    },
  },
})
