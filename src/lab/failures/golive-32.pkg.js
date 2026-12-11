// The package of partner-orders-eapi in the Brightmart landscape (go-live part 22): the status of an order for a partner
// system, read from orders-prc-api. Only the order number, the status and the tracking number leave the building.
import { needs } from '../platform-log.js'

const URL_KEY = 'orders-prc.url'
const answer = (status, ms, body, extra) => ({ status, ms, flow: 'get:\\partner-orders\\(orderId)', body: JSON.stringify(body), ...extra })

export const PACKAGES = {
  'brightmart-partner-orders-eapi': {
    note: 'Experience API for partner systems: the status of an order, without personal data.',
    layer: 'Experience',
    traced: true,
    calls: [URL_KEY],
    sample: { method: 'GET', path: '/partner-orders/O-2001' },
    boot: needs(URL_KEY, 'client.id', 'client.secret'),
    handle(ctx, req) {
      const id = req.method === 'GET' && /^\/partner-orders\/([\w-]+)$/.exec(req.path.split('?')[0])?.[1]
      if (!id) return answer(404, 8, { message: 'Resource not found' }, { error: 'APIKIT:NOT_FOUND' })
      const r = ctx.call(URL_KEY, { method: 'GET', path: `/orders/${id}`, clientId: ctx.props['client.id'], clientSecret: ctx.props['client.secret'] }, Number(ctx.props['http.timeout']) || 8000)
      if (r.error) {
        const status = r.error === 'HTTP:NOT_FOUND' ? 404 : ['HTTP:TIMEOUT', 'HTTP:CONNECTIVITY', 'HTTP:SERVICE_UNAVAILABLE'].includes(r.error) ? 503 : 500
        return answer(status, r.ms + 10, { message: status === 404 ? 'Order not found' : 'Internal server error' }, { error: r.error })
      }
      const order = JSON.parse(r.body)
      return answer(200, r.ms + 12, { orderId: order.orderId ?? id, status: order.status, trackingId: order.trackingId ?? null })
    },
  },
}
