import { design, flow, handler, route, router, source, step } from '../../flow/dsl.js'
import { HANDLERS, handlerStatus } from '../../flow/rules.js'

const errorBody = (code, message) => step('set-payload', { value: `#[output application/json --- { code: "${code}", message: ${message}, correlationId: correlationId }]` })

export default {
  id: 'fl-055',
  category: 'flows',
  title: 'Order Submission Across Three Layers with Error Translation at Each Hop',
  level: 'ADVANCED',
  tags: ['api-led', 'error-handling', 'error-propagation', 'orders', 'architecture'],
  estMinutes: 70,
  flowChecks: [
    { label: 'Experience, process and two system APIs are separate flows', rule: { type: 'flows', kind: 'flow', min: 4 } },
    {
      label: 'The order is validated at the edge before any downstream call',
      rule: {
        type: 'all',
        rules: [
          { type: 'before', first: 'http-listener', firstWhere: { path: 'exp-' }, then: 'validation' },
          { type: 'before', first: 'validation', then: 'http-request', thenWhere: { path: 'prc-' } },
        ],
      },
    },
    {
      label: 'The Experience API calls the Process API over HTTP Request',
      rule: { type: 'exists', component: 'http-request', where: { path: 'prc-' } },
    },
    {
      label: 'The Process API calls the payment and order System APIs',
      rule: { type: 'exists', component: 'http-request', where: { path: 'sys-' }, min: 2 },
    },
    {
      label: 'A declined payment (HTTP 200 + status) becomes a typed error in the payment System API',
      rule: {
        type: 'all',
        rules: [
          { type: 'before', first: 'http-listener', firstWhere: { path: 'sys-pay' }, then: 'raise-error', thenWhere: { type: 'APP:' } },
          { type: 'inside', component: 'raise-error', where: { type: 'APP:' }, within: 'choice' },
        ],
      },
    },
    {
      label: 'Business rejections (422/409) from the layer below become typed APP errors in the process and experience layers too (APP:PAYMENT_DECLINED and APP:DUPLICATE_ORDER in the Process API)',
      rule: {
        type: 'all',
        rules: [
          { type: 'before', first: 'http-listener', firstWhere: { path: 'prc-' }, then: 'raise-error', thenWhere: { type: 'PAYMENT_DECLINED' } },
          { type: 'before', first: 'http-listener', firstWhere: { path: 'prc-' }, then: 'raise-error', thenWhere: { type: 'DUPLICATE_ORDER' } },
          { type: 'before', first: 'http-listener', firstWhere: { path: 'exp-' }, then: 'raise-error', thenWhere: { type: 'APP:' } },
        ],
      },
    },
    {
      label: 'Each layer turns its APP errors into a 422 for its caller (handlers for PAYMENT_DECLINED in two layers, DUPLICATE_ORDER and ORDER_REJECTED)',
      rule: {
        type: 'all',
        rules: [
          { type: 'inside', component: 'set-variable', where: { value: '422' }, within: HANDLERS, withinWhere: { type: 'PAYMENT_DECLINED' }, min: 2 },
          handlerStatus('DUPLICATE_ORDER', '422'),
          handlerStatus('ORDER_REJECTED', '422'),
        ],
      },
    },
    {
      label: 'Each layer that calls another passes an outage up as 503',
      rule: { type: 'inside', component: 'set-variable', where: { value: '503' }, within: HANDLERS, withinWhere: { type: 'SERVICE_UNAVAILABLE' }, min: 3 },
    },
    {
      label: 'Downstream timeouts are translated (504/503), not left as 500',
      rule: { type: 'exists', component: ['on-error-propagate', 'on-error-continue'], where: { type: 'TIMEOUT' } },
    },
    {
      label: 'Database errors in the order System API are mapped (duplicate 409, down 503)',
      rule: {
        type: 'all',
        rules: [
          { type: 'exists', component: ['on-error-propagate', 'on-error-continue'], where: { type: 'DB:' } },
          handlerStatus('DB:', { oneOf: ['409', '422'] }),
          handlerStatus('DB:', '503'),
        ],
      },
    },
    { label: 'At the edge, invalid input is answered with 400', rule: handlerStatus({ oneOf: ['SCHEMA', 'VALIDATION', 'JSON:'] }, '400') },
    { label: 'At the edge, a declined card or duplicate is answered with 422', rule: handlerStatus('APP:', '422') },
    { label: 'At the edge, a slow downstream is answered with 504', rule: handlerStatus('TIMEOUT', '504') },
    { label: 'A downstream outage is answered with 503', rule: handlerStatus('SERVICE_UNAVAILABLE', '503') },
    {
      label: 'Anything else is a 500 that carries the correlation ID',
      rule: {
        type: 'all',
        rules: [
          handlerStatus('ANY', '500'),
          {
            type: 'any',
            rules: [
              { type: 'inside', component: 'set-payload', where: { value: 'correlationId' }, within: HANDLERS, withinWhere: { type: 'ANY' } },
              { type: 'inside', component: 'transform', where: { script: 'correlationId' }, within: HANDLERS, withinWhere: { type: 'ANY' } },
            ],
          },
        ],
      },
    },
  ],
  simulation: {
    systems: {
      schemas: {
        'web-order.json': {
          type: 'object',
          required: ['orderId', 'customerId', 'total', 'items'],
          properties: { orderId: { type: 'string' }, customerId: { type: 'string' }, total: { type: 'number', exclusiveMinimum: 0 }, items: { type: 'array', minItems: 1 } },
        },
      },
      http: [
        {
          method: 'POST',
          path: '/prc-orders/v1/orders',
          latencyMs: 1500,
          respond: (req) => ({ status: 200, body: { orderId: req.body?.orderId, status: 'ACCEPTED', authorisationId: 'AUTH-77120' } }),
        },
        {
          method: 'POST',
          path: '/sys-payment/v1/authorisations',
          latencyMs: 600,
          respond: (req) => ({ status: 200, body: { id: 'AUTH-77120', amount: req.body?.total, status: 'AUTHORISED' } }),
        },
        {
          method: 'POST',
          path: '/sys-oms/v1/orders',
          latencyMs: 250,
          // The order System API needs the order itself, not the payment answer.
          respond: (req) => (req.body?.orderId && req.body?.customerId ? { status: 201, body: { orderId: req.body.orderId } } : { status: 400, body: { message: 'orderId and customerId are required' } }),
        },
        {
          method: 'POST',
          path: '/v1/payment_intents',
          latencyMs: 700,
          respond: (req) => ({ status: 200, body: { id: 'pi_3QkT81', amount: req.body?.total, status: 'succeeded' } }),
        },
      ],
      db: {
        tables: {
          orders: {
            columns: ['order_id', 'customer_id', 'total', 'payment_ref', 'status'],
            key: 'order_id',
            rows: [{ order_id: 'WEB-10031', customer_id: 'CU-2201', total: 58.5, payment_ref: 'AUTH-77001', status: 'NEW' }],
          },
        },
        latencyMs: 12,
      },
    },
    tests: [
      {
        name: 'An order goes through',
        about: 'The Process API authorises the payment, then sends the order itself to the order System API.',
        trigger: { http: { method: 'POST', path: '/prc-orders/v1/orders', body: { orderId: 'WEB-10045', customerId: 'CU-3150', total: 129.9, items: [{ sku: 'KETTLE-01', quantity: 1 }] } } },
        expect: {
          noError: true,
          bodyHas: { orderId: 'WEB-10045' },
          calls: [
            { method: 'POST', path: '/sys-payment/v1/authorisations', count: 1 },
            { method: 'POST', path: '/sys-oms/v1/orders', count: 1 },
          ],
        },
      },
      {
        name: 'The payment System API is down',
        about: 'sys-payment answers 503. No order is created and the outage is passed up as 503.',
        trigger: { http: { method: 'POST', path: '/prc-orders/v1/orders', body: { orderId: 'WEB-10046', customerId: 'CU-3151', total: 42, items: [{ sku: 'MUG-02', quantity: 2 }] } } },
        overrides: { systems: { http: [{ method: 'POST', path: '/sys-payment/v1/authorisations', respond: { status: 503, body: { code: 'PSP_UNAVAILABLE' } } }] } },
        expect: { status: 503, calls: [{ method: 'POST', path: '/sys-oms/v1/orders', count: 0 }] },
      },
      {
        name: 'The card is declined',
        about: 'The PSP answers 200 with status declined. The payment System API must not report it as a success.',
        trigger: { http: { method: 'POST', path: '/sys-payment/v1/authorisations', body: { orderId: 'WEB-10047', customerId: 'CU-3152', total: 310 } } },
        overrides: { systems: { http: [{ method: 'POST', path: '/v1/payment_intents', respond: { status: 200, body: { id: 'pi_3QkT90', status: 'declined', decline_code: 'insufficient_funds' } } }] } },
        expect: { status: 422, bodyLacks: { status: 'AUTHORISED' } },
      },
      {
        name: 'The Process API hears of a decline',
        about: 'sys-payment answers 422. The Process API turns it into its own 422 with the code PAYMENT_DECLINED and creates no order.',
        trigger: { http: { method: 'POST', path: '/prc-orders/v1/orders', body: { orderId: 'WEB-10050', customerId: 'CU-3155', total: 89, items: [{ sku: 'TOASTER-4', quantity: 1 }] } } },
        overrides: { systems: { http: [{ method: 'POST', path: '/sys-payment/v1/authorisations', respond: { status: 422, body: { code: 'DECLINED', reason: 'Card declined by issuer' } } }] } },
        expect: { status: 422, bodyHas: { code: 'PAYMENT_DECLINED' }, calls: [{ method: 'POST', path: '/sys-oms/v1/orders', count: 0 }] },
      },
      {
        name: 'The order does not match the schema',
        about: 'An order with no items is answered with 400 at the edge, before any downstream call.',
        trigger: { http: { method: 'POST', path: '/exp-web/v1/orders', body: { orderId: 'WEB-10051', customerId: 'CU-3156', total: 0, items: [] } } },
        expect: { status: 400, calls: [{ method: 'POST', path: '/prc-orders/v1/orders', count: 0 }] },
      },
      {
        name: 'The shopper sees the decline',
        about: 'The Process API answers 422 PAYMENT_DECLINED. The edge answers 422 with that business code, not a 500.',
        trigger: { http: { method: 'POST', path: '/exp-web/v1/orders', body: { orderId: 'WEB-10052', customerId: 'CU-3157', total: 249, items: [{ sku: 'BLENDER-9', quantity: 1 }] } } },
        overrides: { systems: { http: [{ method: 'POST', path: '/prc-orders/v1/orders', respond: { status: 422, body: { code: 'PAYMENT_DECLINED', reason: 'declined' } } }] } },
        expect: { status: 422, bodyHas: { code: 'PAYMENT_DECLINED' } },
      },
      {
        name: 'The order id already exists',
        about: 'The insert breaks the unique key, so the order System API fails the call and the order is not stored twice.',
        trigger: { http: { method: 'POST', path: '/sys-oms/v1/orders', body: { orderId: 'WEB-10031', customerId: 'CU-2201', total: 58.5, paymentRef: 'AUTH-77002' } } },
        expect: { error: 'DB:QUERY_EXECUTION', db: { orders: { count: 1, lacks: [{ payment_ref: 'AUTH-77002' }] } } },
      },
    ],
  },
  optionalSteps: [
    {
      type: 'on-error-propagate',
      flow: 'prc-orders-submit',
      why: 'The catch-all handler of the Process API only sets 500, which Mule answers by default. The edge still turns it into its own 500 with a correlation id.',
    },
    {
      type: 'on-error-propagate',
      flow: 'sys-payment-authorisations',
      why: 'A PSP 401 still ends as a 500 at the edge through the catch-all handlers above it. Logging the credential problem on its own helps support but is not required.',
    },
  ],
  referenceFlow: design(
    flow(
      'exp-web-orders',
      source('http-listener', { path: '/exp-web/v1/orders', allowedMethods: 'POST' }),
      [
        step('validation', { check: 'json-schema', expression: 'schemas/web-order.json', message: 'Order does not match the web order schema' }),
        // Response validator: success-status-code-validator values="200..299,422", so a 422 business
        // rejection comes back as a normal response (the HTTP connector has no HTTP:UNPROCESSABLE_ENTITY type).
        step('http-request', { method: 'POST', path: '/prc-orders/v1/orders', responseTimeout: 8000, successStatusCodes: '200..299,422' }),
        router(
          'choice',
          {},
          [
            route({ expression: '#[attributes.statusCode == 422]' }, [
              step('set-variable', { variableName: 'rejection', value: '#[payload]' }),
              step('raise-error', { type: 'APP:ORDER_REJECTED', description: 'Order rejected by the Process API' }),
            ]),
          ],
          {
            otherwise: [
              step('transform', {
                script: '%dw 2.0\noutput application/json\n---\n{ orderNumber: payload.orderId, status: payload.status, message: "Thank you for your order" }',
              }),
              step('set-variable', { variableName: 'httpStatus', value: '201' }),
            ],
          },
        ),
      ],
      [
        handler('on-error-propagate', { type: 'JSON:SCHEMA_NOT_HONOURED' }, [
          step('set-variable', { variableName: 'httpStatus', value: '400' }),
          errorBody('INVALID_ORDER', 'error.description'),
        ]),
        handler('on-error-propagate', { type: 'APP:ORDER_REJECTED' }, [
          step('set-variable', { variableName: 'httpStatus', value: '422' }),
          step('set-payload', {
            value: '#[output application/json --- { code: vars.rejection.code default "REJECTED", message: "We could not accept this order: " ++ (vars.rejection.reason default "please check your details"), correlationId: correlationId }]',
          }),
        ]),
        handler('on-error-propagate', { type: 'HTTP:TIMEOUT' }, [
          step('set-variable', { variableName: 'httpStatus', value: '504' }),
          errorBody('ORDER_PENDING', '"Your order is taking longer than usual - check your order history before retrying"'),
        ]),
        handler('on-error-propagate', { type: 'HTTP:SERVICE_UNAVAILABLE' }, [
          step('set-variable', { variableName: 'httpStatus', value: '503' }),
          errorBody('TRY_LATER', '"Ordering is temporarily unavailable"'),
        ]),
        handler('on-error-propagate', { type: 'ANY' }, [
          step('logger', { level: 'ERROR', message: '#[correlationId ++ " " ++ error.detailedDescription]' }),
          step('set-variable', { variableName: 'httpStatus', value: '500' }),
          errorBody('INTERNAL', '"Something went wrong"'),
        ]),
      ],
    ),
    flow(
      'prc-orders-submit',
      source('http-listener', { path: '/prc-orders/v1/orders', allowedMethods: 'POST' }),
      [
        step('set-variable', { variableName: 'order', value: '#[payload]' }),
        // Response validator values="200..299,422": a declined card comes back as a response, not an error.
        step('http-request', { method: 'POST', path: '/sys-payment/v1/authorisations', responseTimeout: 3000, successStatusCodes: '200..299,422' }),
        router('choice', {}, [
          route({ expression: '#[attributes.statusCode == 422]' }, [
            step('set-variable', { variableName: 'declineReason', value: '#[payload.reason default "declined"]' }),
            step('raise-error', { type: 'APP:PAYMENT_DECLINED', description: 'Payment declined' }),
          ]),
        ]),
        step('set-variable', { variableName: 'authorisation', value: '#[payload]' }),
        // The payment call replaced the payload with the authorisation, so the order is rebuilt for the OMS from vars.order.
        step('transform', {
          script: '%dw 2.0\noutput application/json\n---\nvars.order ++ { paymentRef: vars.authorisation.id }',
        }),
        // Response validator values="200..299,409": a duplicate order comes back as a response (there is no HTTP:CONFLICT type).
        step('http-request', { method: 'POST', path: '/sys-oms/v1/orders', responseTimeout: 3000, successStatusCodes: '200..299,409' }),
        router('choice', {}, [
          route({ expression: '#[attributes.statusCode == 409]' }, [
            step('raise-error', { type: 'APP:DUPLICATE_ORDER', description: 'Order already submitted' }),
          ]),
        ]),
        step('transform', {
          script: '%dw 2.0\noutput application/json\n---\n{ orderId: payload.orderId, status: "ACCEPTED", authorisationId: vars.authorisation.id }',
        }),
      ],
      [
        handler('on-error-propagate', { type: 'APP:PAYMENT_DECLINED' }, [
          step('set-variable', { variableName: 'httpStatus', value: '422' }),
          step('set-payload', { value: '#[output application/json --- { code: "PAYMENT_DECLINED", reason: vars.declineReason default "declined" }]' }),
        ]),
        handler('on-error-propagate', { type: 'APP:DUPLICATE_ORDER' }, [
          step('set-variable', { variableName: 'httpStatus', value: '422' }),
          step('set-payload', { value: '#[output application/json --- { code: "DUPLICATE_ORDER", reason: "Order already submitted" }]' }),
        ]),
        handler('on-error-propagate', { type: 'HTTP:SERVICE_UNAVAILABLE, HTTP:TIMEOUT' }, [
          step('set-variable', { variableName: 'httpStatus', value: '503' }),
        ]),
        handler('on-error-propagate', { type: 'ANY' }, [step('set-variable', { variableName: 'httpStatus', value: '500' })]),
      ],
    ),
    flow(
      'sys-payment-authorisations',
      source('http-listener', { path: '/sys-payment/v1/authorisations', allowedMethods: 'POST' }),
      [
        step('http-request', { method: 'POST', path: '/v1/payment_intents', responseTimeout: 2500 }),
        router(
          'choice',
          {},
          [
            route({ expression: '#[payload.status == "declined"]' }, [
              step('raise-error', { type: 'APP:PAYMENT_DECLINED', description: 'Card declined by issuer' }),
            ]),
          ],
          { otherwise: [step('transform', { script: '%dw 2.0\noutput application/json\n---\n{ id: payload.id, amount: payload.amount, status: "AUTHORISED" }' })] },
        ),
      ],
      [
        handler('on-error-propagate', { type: 'APP:PAYMENT_DECLINED' }, [
          step('set-variable', { variableName: 'httpStatus', value: '422' }),
          step('set-payload', { value: '#[output application/json --- { code: "DECLINED", reason: error.description }]' }),
        ]),
        handler('on-error-propagate', { type: 'HTTP:CONNECTIVITY, HTTP:TIMEOUT, HTTP:SERVICE_UNAVAILABLE' }, [
          step('set-variable', { variableName: 'httpStatus', value: '503' }),
        ]),
        handler('on-error-propagate', { type: 'HTTP:UNAUTHORIZED, HTTP:FORBIDDEN' }, [
          step('logger', { level: 'ERROR', message: '#["PSP rejected our credentials"]' }),
          step('set-variable', { variableName: 'httpStatus', value: '500' }),
        ]),
      ],
    ),
    flow(
      'sys-oms-orders',
      source('http-listener', { path: '/sys-oms/v1/orders', allowedMethods: 'POST' }),
      [
        step('set-variable', { variableName: 'orderId', value: '#[payload.orderId]' }),
        step('db-insert', {
          sql: 'INSERT INTO orders (order_id, customer_id, total, payment_ref, status) VALUES (:orderId, :customerId, :total, :paymentRef, \'NEW\')',
        }),
        step('transform', { script: '%dw 2.0\noutput application/json\n---\n{ orderId: vars.orderId }' }),
      ],
      [
        handler('on-error-propagate', { type: 'DB:QUERY_EXECUTION' }, [step('set-variable', { variableName: 'httpStatus', value: '409' })]),
        handler('on-error-propagate', { type: 'DB:CONNECTIVITY' }, [step('set-variable', { variableName: 'httpStatus', value: '503' })]),
      ],
    ),
  ),
  description: `
An online shop's checkout submits orders through three layers:

- \`exp-web\`: called by the web checkout (~20 orders/s at peak, 10 s browser timeout).
- \`prc-orders\`: authorises the payment, then creates the order.
- \`sys-payment\`: wraps the payment service provider (PSP). **Quirk:** a declined card is HTTP **200** with \`"status": "declined"\`; a wrong API key is 401.
- \`sys-oms\`: wraps the order database (a duplicate order id violates a unique key).

**What is wrong now**

The current implementation returns **500 "Internal Server Error"** for everything. Declined cards, duplicate submits, PSP outages and timeouts look the same to the shopper, and support cannot tell them apart.

**Required behaviour at the edge**
- Invalid input: **400**.
- Declined card or duplicate: **422** with a business code.
- Downstream outage: **503**.
- Slow downstream: **504** (with a hint not to resubmit blindly).
- Anything else: **500** with a correlation id and no internals.

**Facts**
- The team's custom error types live in the \`APP\` namespace: \`APP:PAYMENT_DECLINED\` (declined card), \`APP:DUPLICATE_ORDER\` (order id already exists) and \`APP:ORDER_REJECTED\` (a business rejection passed up from the layer below).
- Business codes in the 422 body are \`PAYMENT_DECLINED\` and \`DUPLICATE_ORDER\`. A 422 body is \`{ code, reason }\` between layers and \`{ code, message, correlationId }\` at the edge.
- An order is \`{ orderId, customerId, total, items }\`. The project's schema \`schemas/web-order.json\` requires all four, a \`total\` above 0 and at least one item.
- Paths: \`POST /exp-web/v1/orders\`, \`POST /prc-orders/v1/orders\`, \`POST /sys-payment/v1/authorisations\` and \`POST /sys-oms/v1/orders\`. The PSP itself is \`POST /v1/payment_intents\`, answering \`{ id, status }\`.
- \`sys-payment\` answers a decline with **422** \`{ code: "DECLINED", reason }\`. \`sys-oms\` answers a duplicate order id with **409** and an unreachable database with **503**.
- \`sys-oms\` inserts into the \`orders\` table (\`order_id\` unique, \`customer_id\`, \`total\`, \`payment_ref\`, \`status\`) and answers \`{ orderId }\`. The Process API answers \`{ orderId, status, authorisationId }\`.

**What each system sends back**
- The PSP answers **200** \`{ "id": "pi_3QkT81", "amount": 129.9, "status": "succeeded" }\`, or **200** \`{ "id": "pi_3QkT90", "status": "declined", "decline_code": "insufficient_funds" }\` for a declined card.
- \`sys-payment\` answers **200** \`{ "id": "AUTH-77120", "amount": 129.9, "status": "AUTHORISED" }\`. Its answer replaces the payload, so keep the order for the \`sys-oms\` call.
- \`sys-oms\` answers **201** \`{ "orderId": "WEB-10045" }\`. It answers **400** if the body has no \`orderId\` or \`customerId\`.

**What failures look like**
- A 422 or 409 from the layer below raises no named HTTP error type. List it in the HTTP Request's success status codes and branch on \`attributes.statusCode\`; the body (\`{ code, reason }\`) is then in \`payload\`.
- A 503 from the layer below raises \`HTTP:SERVICE_UNAVAILABLE\`; a call that passes its response timeout raises \`HTTP:TIMEOUT\`; a PSP that cannot be reached raises \`HTTP:CONNECTIVITY\`; a PSP 401 raises \`HTTP:UNAUTHORIZED\`.
- In \`sys-oms\`, an insert that breaks the unique key raises \`DB:QUERY_EXECUTION\` (answer **409**). An unreachable database raises \`DB:CONNECTIVITY\` (answer **503**).
- A body that breaks the schema at the edge raises \`JSON:SCHEMA_NOT_HONOURED\` (answer **400**).

**Convention for API-led problems:** one canvas holds the whole application network. Draw each API as a separate flow whose name starts with its layer prefix (\`exp-\`, \`prc-\`, \`sys-\`), give it an HTTP Listener whose path shows the API (e.g. \`/prc-orders/v1/orders\`), and let layers call each other with HTTP Request pointing at the lower API's path.

**Design the flow(s):** all four APIs, and for each layer which errors it raises, which it receives from below, and how it translates them for its caller.
`,
  answerTemplate: `## Layers and calls

## System layer: raising meaningful errors

## Process layer: translating to business errors

## Experience layer: translating for the shopper

## Timeouts

## Error body and correlation id
`,
  keyPoints: [
    'Each layer translates errors into its own vocabulary: system (DECLINED, 409, 503) → process (PAYMENT_DECLINED, DUPLICATE_ORDER) → experience (shopper message + status).',
    'An HTTP Request raises a typed error only for the statuses the connector maps (e.g. HTTP:BAD_REQUEST, HTTP:NOT_FOUND, HTTP:SERVICE_UNAVAILABLE, HTTP:GATEWAY_TIMEOUT; the body is in error.errorMessage.payload). There is no HTTP:CONFLICT or HTTP:UNPROCESSABLE_ENTITY, so add 409/422 to the request\'s success-status-code-validator and branch on attributes.statusCode with a Choice.',
    'Quirks are fixed at the bottom: "200 + declined" becomes APP:PAYMENT_DECLINED → 422 in the System API; our own bad PSP credentials are a 500, not the caller\'s fault.',
    'Validation happens at the edge so bad input never costs downstream calls; schema errors become 400.',
    'Timeouts shrink down the stack (8 s → 3 s → 2.5 s) and a timeout is reported as 504 "pending". The order may still have been created, so the shopper must not blindly resubmit (idempotency key next step).',
    'A consistent error body { code, message, correlationId } at every layer lets support trace one failing order through all logs.',
  ],
  solution: `
\`\`\`
   Web checkout
        |  POST /exp-web/v1/orders                      400 / 422 / 503 / 504 / 500
        v
 +-----------------------------------------------------------------------+
 | exp-web-orders     validate schema -> POST /prc-orders/v1/orders (8 s) | EXPERIENCE
 |   JSON:SCHEMA_NOT_HONOURED -> 400                                      |
 |   status 422 -> APP:ORDER_REJECTED -> 422 (code from body)             |
 |   HTTP:TIMEOUT -> 504 | HTTP:SERVICE_UNAVAILABLE -> 503 | ANY -> 500   |
 +-----------------------------------------------------------------------+
        v
 +-----------------------------------------------------------------------+
 | prc-orders-submit  POST sys-payment (3 s) -> POST sys-oms (3 s)        | PROCESS
 |   status 422 -> APP:PAYMENT_DECLINED -> 422 PAYMENT_DECLINED           |
 |   status 409 -> APP:DUPLICATE_ORDER -> 422 DUPLICATE_ORDER             |
 |   503/TIMEOUT -> 503                                                   |
 +-----------------------------------------------------------------------+
        v                                        v
 +------------------------------------+  +-------------------------------+
 | sys-payment-authorisations         |  | sys-oms-orders                | SYSTEM
 |  200+declined -> APP:PAYMENT_DECLINED|  |  DB:QUERY_EXECUTION -> 409    |
 |     -> 422 DECLINED                |  |  DB:CONNECTIVITY -> 503       |
 |  CONNECTIVITY/TIMEOUT -> 503       |  +-------------------------------+
 |  401/403 from PSP -> 500 (our bug) |
 +------------------------------------+
\`\`\`

**System layer** raises errors that describe the *system*: the PSP quirk is fixed with a Choice + Raise Error \`APP:PAYMENT_DECLINED\` → 422 \`DECLINED\`; connectivity → 503; PSP 401/403 → 500 and an alert (a caller cannot fix our credentials). \`sys-oms\` maps a unique-key violation to 409 and \`DB:CONNECTIVITY\` to 503.

**Process layer** receives 422, 409 and 503 from the System APIs. The HTTP connector has no \`HTTP:UNPROCESSABLE_ENTITY\` or \`HTTP:CONFLICT\` error types, so each HTTP Request lists the expected business status in its response validator (\`<http:success-status-code-validator values="200..299,422"/>\`, \`"200..299,409"\` for sys-oms); a Choice on \`attributes.statusCode\` raises \`APP:PAYMENT_DECLINED\` / \`APP:DUPLICATE_ORDER\`, which the handler translates into *business* codes \`PAYMENT_DECLINED\`, \`DUPLICATE_ORDER\` (both 422). A 503 does have its own type (\`HTTP:SERVICE_UNAVAILABLE\`) and is mapped to 503 together with \`HTTP:TIMEOUT\`. The payment call replaces the payload with the authorisation, so the order is kept in \`vars.order\` and rebuilt with the payment reference before the OMS call.

**Experience layer** validates first (\`JSON:SCHEMA_NOT_HONOURED\` → 400), then translates for the shopper: its request also accepts 422, and a Choice keeps the Process API's body (\`vars.rejection\`) and raises \`APP:ORDER_REJECTED\`, whose handler passes the business code on. Timeout → 504 with "check your order history before retrying". Everything else → 500 with the correlation id only.

All layers propagate (On Error Propagate) so the HTTP status reaches the caller; the status is set in \`vars.httpStatus\` and used by each listener's error response.
`,
  followUps: [
    {
      q: 'The payment was authorised but sys-oms fails with 503. What is wrong with this design?',
      a: 'The money is reserved but no order exists. The Process API needs compensation (void the authorisation in a Try/On Error Propagate around the OMS call) or an async retry of order creation; see the order-to-cash design for the full pattern.',
    },
    {
      q: 'How do you stop a shopper who got a 504 from creating a second order?',
      a: 'Require an Idempotency-Key header at the Experience API and pass it down; the Process API (or sys-oms with a unique key) returns the original result for a repeated key instead of creating a new order.',
    },
    {
      q: 'Why not pass the System API error body straight through to the browser?',
      a: 'It leaks internal system names and codes, couples the web to the PSP\'s vocabulary and can expose sensitive details. Each layer owns its contract, including its error contract.',
    },
  ],
}
