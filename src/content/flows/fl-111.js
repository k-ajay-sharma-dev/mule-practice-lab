import { design, flow, handler, scope, source, step } from '../../flow/dsl.js'

export default {
  id: 'fl-111',
  category: 'flows',
  title: 'Order Confirmation: Protect the Loyalty Call with a Try Scope',
  level: 'BEGINNER',
  tags: ['myproject', 'try', 'on-error-continue', 'error-handling', 'http', 'database', 'loyalty', 'retail'],
  estMinutes: 10,
  flowChecks: [
    {
      label: 'A Set Variable (Name order, Value #[payload]) comes before the Database Insert',
      rule: { type: 'before', first: 'set-variable', firstWhere: { variableName: 'order', value: 'payload]' }, then: 'db-insert' },
    },
    {
      label: 'The Database Insert comes before the Try',
      rule: { type: 'before', first: 'db-insert', then: 'try' },
    },
    {
      label: 'The Database Insert is not inside the Try, so a failed insert still fails the request',
      rule: {
        type: 'all',
        rules: [
          { type: 'exists', component: 'db-insert' },
          { type: 'absent', component: 'db-insert', within: 'try' },
        ],
      },
    },
    {
      label: 'A Transform Message with customerId and amount comes before the HTTP Request',
      rule: {
        type: 'all',
        rules: [
          { type: 'before', first: 'transform', firstWhere: { script: 'customerId' }, then: 'http-request' },
          { type: 'before', first: 'transform', firstWhere: { script: 'amount' }, then: 'http-request' },
        ],
      },
    },
    {
      label: 'Inside a Try, the HTTP Request has a Path containing /loyalty',
      rule: { type: 'inside', component: 'http-request', within: 'try', where: { path: '/loyalty' } },
    },
    {
      label: 'The Try has an On Error Continue in its error handling',
      rule: { type: 'handler', component: 'on-error-continue', within: 'try' },
    },
    {
      label: 'Inside the On Error Continue, a Logger has Level WARN',
      rule: { type: 'inside', component: 'logger', within: 'on-error-continue', where: { level: 'WARN' } },
    },
    {
      label: 'After the Try, on the main path, a Set Payload or Transform Message returns CONFIRMED',
      rule: {
        type: 'any',
        rules: [
          { type: 'before', first: 'try', then: 'set-payload', thenWhere: { value: 'CONFIRMED' }, outside: true },
          { type: 'before', first: 'try', then: 'transform', thenWhere: { script: 'CONFIRMED' }, outside: true },
        ],
      },
    },
  ],
  simulation: {
    systems: {
      http: [{ method: 'POST', path: '/loyalty/points', latencyMs: 180, respond: { status: 200, body: { customerId: 'C-4417', pointsAdded: 90, balance: 1340 } } }],
      db: { tables: { orders: { columns: ['order_id', 'customer_id', 'total'], key: 'order_id', rows: [{ order_id: 'ORD-7000', customer_id: 'C-2080', total: 42 }] } }, latencyMs: 12 },
    },
    tests: [
      {
        name: 'An order is confirmed and earns points',
        about: 'The order is saved, the loyalty service adds the points, and the caller gets CONFIRMED.',
        trigger: { http: { method: 'POST', path: '/orders', body: { orderId: 'ORD-7001', customerId: 'C-4417', total: 89.5 } } },
        expect: {
          status: 200,
          body: { orderId: 'ORD-7001', status: 'CONFIRMED' },
          db: { orders: { count: 2, has: [{ order_id: 'ORD-7001', customer_id: 'C-4417', total: 89.5 }] } },
          calls: [{ method: 'POST', path: '/loyalty/points', count: 1 }],
        },
      },
      {
        name: 'The loyalty service is down',
        about: 'The connection to the loyalty service is refused. The order still goes through, with a warning in the log.',
        trigger: { http: { method: 'POST', path: '/orders', body: { orderId: 'ORD-7002', customerId: 'C-5120', total: 24.99 } } },
        overrides: { systems: { http: [{ method: 'POST', path: '/loyalty/points', respond: { fault: 'CONNECTIVITY' } }] } },
        expect: {
          status: 200,
          body: { orderId: 'ORD-7002', status: 'CONFIRMED' },
          db: { orders: { has: [{ order_id: 'ORD-7002', customer_id: 'C-5120' }] } },
          logs: [{ level: 'WARN' }],
        },
      },
      {
        name: 'The loyalty service answers with a server error',
        about: 'The loyalty service answers 500. That must not fail the order either.',
        trigger: { http: { method: 'POST', path: '/orders', body: { orderId: 'ORD-7003', customerId: 'C-0931', total: 150 } } },
        overrides: { systems: { http: [{ method: 'POST', path: '/loyalty/points', respond: { status: 500, body: { message: 'Points ledger unavailable' } } }] } },
        expect: {
          status: 200,
          body: { orderId: 'ORD-7003', status: 'CONFIRMED' },
          db: { orders: { has: [{ order_id: 'ORD-7003' }] } },
          logs: [{ level: 'WARN' }],
        },
      },
      {
        name: 'The database is down',
        about: 'The order cannot be saved, so it does not exist. The caller must not get CONFIRMED and no points are added.',
        trigger: { http: { method: 'POST', path: '/orders', body: { orderId: 'ORD-7004', customerId: 'C-4417', total: 61.2 } } },
        overrides: { systems: { db: { fault: 'CONNECTIVITY' } } },
        expect: { error: 'DB:CONNECTIVITY', bodyLacks: { status: 'CONFIRMED' }, calls: [{ method: 'POST', path: '/loyalty/points', count: 0 }] },
      },
    ],
  },
  referenceFlow: design(
    flow('confirm-order', source('http-listener', { path: '/orders', allowedMethods: 'POST' }), [
      step('set-variable', { variableName: 'order', value: '#[payload]' }),
      step('db-insert', {
        database: 'MySQL',
        sql: 'INSERT INTO orders (order_id, customer_id, total) VALUES (:orderId, :customerId, :total)',
      }),
      step('transform', {
        script: '%dw 2.0\noutput application/json\n---\n{\n  customerId: vars.order.customerId,\n  amount: vars.order.total\n}',
      }),
      scope('try', {}, [step('http-request', { method: 'POST', path: '/loyalty/points', responseTimeout: 2000 })], {
        errorHandlers: [
          handler('on-error-continue', { type: 'ANY' }, [
            step('logger', { level: 'WARN', message: '#["Loyalty points not added for order " ++ vars.order.orderId]' }),
          ]),
        ],
      }),
      step('set-payload', { value: '#[output application/json --- { orderId: vars.order.orderId, status: "CONFIRMED" }]' }),
    ]),
  ),
  description: `
A retailer's \`POST /orders\` API does two things with each order:

1. Saves it in the \`orders\` table. This must work, or the order does not exist.
2. Adds loyalty points by calling \`/loyalty/points\`. This is a nice extra. The points can be added by hand later.

Last week the loyalty service was down for an hour and every order failed, even though the orders themselves were fine. A failed loyalty call must no longer fail the order.

A **Try scope** is a box around one or more steps with its own error handlers. An error inside it can be dealt with there, and the flow carries on with the step **after** the Try.

**Requirements**
- Save the whole order in a variable called \`order\`, because later steps replace the payload.
- Insert the order into the database.
- Build the loyalty request with \`customerId\` and \`amount\` (the order \`total\`).
- Call the loyalty service inside a Try, with an On Error Continue that logs a warning.
- Always finish with the reply \`{ "orderId": "...", "status": "CONFIRMED" }\`.

**Facts**
- The body is \`{ "orderId": "ORD-7001", "customerId": "C-4417", "total": 89.5 }\`.
- The \`orders\` table has the columns \`order_id\`, \`customer_id\` and \`total\`.
- The loyalty call is \`POST /loyalty/points\`. Wait at most 2 seconds for it.

**What each system sends back**
- Database Insert replaces the payload with the insert result (the number of rows changed), not the order.
- The loyalty service answers **200** with \`{ "customerId": "C-4417", "pointsAdded": 90, "balance": 1340 }\`. The flow does not need it.

**What failures look like**
- The loyalty service refuses the connection: \`HTTP:CONNECTIVITY\`. It answers **500** \`{ "message": "Points ledger unavailable" }\`: \`HTTP:INTERNAL_SERVER_ERROR\`. Neither may fail the order.
- The database is down: the insert raises \`DB:CONNECTIVITY\`. The caller must get an error, not \`CONFIRMED\`, and no points are added.

**Design the flow.**
`,
  answerTemplate: `## Saving the order

## What goes inside the Try

## What happens when the loyalty call fails

## The reply
`,
  keyPoints: [
    'A Try scope limits error handling to the steps inside it. Only the loyalty call is protected.',
    'The Database Insert stays outside the Try, so a failed insert still fails the request.',
    'On Error Continue inside a Try ends the Try as a success, and the flow carries on with the next step after it.',
    'A flow level On Error Continue would end the whole flow at that point, and the steps after the failure would be skipped.',
    'The Insert and the HTTP Request both replace the payload, so the order is kept in a variable and the reply is set at the end.',
  ],
  solution: `
1. **HTTP Listener**: \`POST /orders\`.
2. **Set Variable** \`order\`: \`#[payload]\`.
3. **Database Insert**: the order row. If this fails, the error is not caught and the caller gets an error response, which is correct.
4. **Transform Message**: builds the loyalty request from \`vars.order\`.
5. **Try**
   - **HTTP Request**: \`POST /loyalty/points\`.
   - **On Error Continue** with type \`ANY\` and a **Logger** at WARN level, including the order ID so the points can be added later. \`ANY\` is safe here because the loyalty call is the only step in the Try. A 500 from the loyalty service must not fail the order either.
6. **Set Payload**: \`#[output application/json --- { orderId: vars.order.orderId, status: "CONFIRMED" }]\`.

**Both paths meet at step 6:**
- Loyalty works: the Try ends normally and the flow moves on.
- Loyalty fails: the handler logs, the Try ends as a success, and the flow moves on.

The payload differs between the two paths, which is why the reply is built from the variable and not from the payload.
`,
  followUps: [
    {
      q: 'What if the handler inside the Try were On Error Propagate?',
      a: 'The Try would end with the error, and it would pass up to the flow. With no other handler, the request would fail and the reply step would not run. That is the old problem again.',
    },
    {
      q: 'Why not put the Database Insert inside the Try too?',
      a: 'The On Error Continue would then cover the insert as well, and the caller could get CONFIRMED for an order that was never saved. Keep the Try around only the step that is allowed to fail.',
    },
    {
      q: 'How could the missed points be added later without reading logs?',
      a: 'In the handler, publish the failed request to a queue or write it to a table, and let a separate flow retry it. The Logger is the simplest first step.',
    },
  ],
}
