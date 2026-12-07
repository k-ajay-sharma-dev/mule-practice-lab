import { design, flow, handler, route, router, source, step, subFlow } from '../../flow/dsl.js'
import { handlerStatus } from '../../flow/rules.js'

const errorBody = (code) => step('transform', {
  script: `%dw 2.0\noutput application/json\n---\n{ code: "${code}", message: error.description, correlationId: correlationId }`,
})

export default {
  id: 'fl-034',
  category: 'flows',
  title: 'Synchronous Order Validation Chain with Country Routing',
  level: 'ADVANCED',
  tags: ['sub-flow', 'flow-reference', 'validation', 'choice', 'routing', 'error-mapping', 'sla'],
  estMinutes: 35,
  flowChecks: [
    { label: 'Orders are accepted through an HTTP Listener', rule: { type: 'source', component: ['http-listener'] } },
    { label: 'Validation and enrichment are reusable sub-flows', rule: { type: 'flows', kind: 'sub-flow', min: 2 } },
    { label: 'Every Flow Reference points to an existing flow', rule: { type: 'refs' } },
    {
      label: 'Validation and the customer lookup live in reusable sub-flows, not inline in the API flow',
      rule: {
        type: 'all',
        rules: [
          { type: 'exists', component: 'validation' },
          { type: 'exists', component: 'db-select' },
          { type: 'absent', component: ['validation', 'db-select'], inFlowWith: { component: 'http-listener' } },
        ],
      },
    },
    {
      label: 'Lookup results are stored in a target variable so the order payload is preserved (set Target variable on the Flow Reference)',
      rule: { type: 'exists', component: 'flow-ref', where: { target: { set: true } } },
    },
    {
      label: 'A Choice routes by country to at least two fulfilment systems, with a default',
      rule: { type: 'routes', component: 'choice', min: 2 },
    },
    {
      label: 'An unsupported country raises a custom APP: error from the country Choice',
      rule: {
        type: 'all',
        rules: [
          { type: 'inside', component: 'raise-error', where: { type: 'APP:' }, within: 'choice' },
          { type: 'before', first: 'http-listener', then: 'raise-error', thenWhere: { type: 'APP:' } },
        ],
      },
    },
    {
      label: 'An unknown customer raises a custom APP: error right after the customer lookup',
      rule: { type: 'before', first: 'db-select', then: 'raise-error', thenWhere: { type: 'APP:' } },
    },
    {
      label: 'Every downstream call has a timeout that fits the 2 s SLA',
      rule: {
        type: 'all',
        rules: [
          { type: 'exists', component: 'http-request', where: { responseTimeout: { gte: 1, lte: 2000 } } },
          { type: 'absent', component: 'http-request', where: { responseTimeout: { gte: 2001 } } },
        ],
      },
    },
    {
      label: 'An invalid order is answered with 400',
      rule: handlerStatus({ oneOf: ['VALIDATION', 'JSON:', 'SCHEMA'] }, '400'),
    },
    {
      label: 'An unknown customer or unsupported country is answered with 422',
      rule: handlerStatus('APP:', '422'),
    },
    {
      label: 'A dependency that is down or timing out is answered with 503',
      rule: handlerStatus({ oneOf: ['TIMEOUT', 'CONNECTIVITY', 'SERVICE_UNAVAILABLE'] }, '503'),
    },
  ],
  simulation: {
    systems: {
      db: {
        tables: {
          customers: {
            key: 'CUSTOMER_ID',
            rows: [
              { CUSTOMER_ID: 'C-1042', TIER: 'GOLD', CREDIT_BLOCKED: 0 },
              { CUSTOMER_ID: 'C-2077', TIER: 'STANDARD', CREDIT_BLOCKED: 0 },
            ],
          },
        },
        latencyMs: 15,
      },
      schemas: {
        'order.json': {
          type: 'object',
          required: ['orderId', 'customerId', 'shipTo', 'lines'],
          properties: {
            orderId: { type: 'string' },
            customerId: { type: 'string' },
            shipTo: { type: 'object', required: ['country'], properties: { country: { type: 'string' } } },
            lines: { type: 'array', items: { type: 'object', required: ['sku', 'qty'], properties: { sku: { type: 'string' }, qty: { type: 'integer' } } } },
          },
        },
      },
      http: [
        { method: 'POST', path: '/pricing/quote', latencyMs: 300, respond: { status: 200, body: { lines: [{ sku: 'BRK-220', qty: 4, unitPrice: 38.5 }], total: 154.0, currency: 'EUR' } } },
        { method: 'POST', path: '/eu-fulfilment/orders', latencyMs: 450, respond: (req) => ({ status: 201, body: { orderId: req.body?.orderId, reference: 'EU-FUL-77310' } }) },
        { method: 'POST', path: '/na-fulfilment/orders', latencyMs: 450, respond: (req) => ({ status: 201, body: { orderId: req.body?.orderId, reference: 'NA-FUL-12008' } }) },
      ],
    },
    tests: [
      {
        name: 'An EU order is accepted',
        about: 'A known customer ships to Germany, so the order goes to EU Fulfilment and the portal gets 201 inside the SLA.',
        trigger: { http: { method: 'POST', path: '/api/orders', body: { orderId: 'PO-9001', customerId: 'C-1042', shipTo: { country: 'DE' }, lines: [{ sku: 'BRK-220', qty: 4 }] } } },
        expect: {
          status: 201,
          calls: [
            { method: 'POST', path: '/eu-fulfilment/orders', count: 1 },
            { method: 'POST', path: '/na-fulfilment/orders', count: 0 },
          ],
          maxMs: 2000,
        },
      },
      {
        name: 'An order with no lines',
        about: 'The lines list is empty, so the answer is 400 and no fulfilment system is called.',
        trigger: { http: { method: 'POST', path: '/api/orders', body: { orderId: 'PO-9002', customerId: 'C-1042', shipTo: { country: 'DE' }, lines: [] } } },
        expect: { status: 400, calls: [{ path: '/eu-fulfilment/orders', count: 0 }] },
      },
      {
        name: 'An unknown customer',
        about: 'No customer C-5555 exists, so the answer is 422 and nothing is sent for fulfilment.',
        trigger: { http: { method: 'POST', path: '/api/orders', body: { orderId: 'PO-9003', customerId: 'C-5555', shipTo: { country: 'US' }, lines: [{ sku: 'BRK-220', qty: 1 }] } } },
        expect: { status: 422, calls: [{ path: '/na-fulfilment/orders', count: 0 }] },
      },
      {
        name: 'An unsupported country',
        about: 'The order ships to Japan, which neither fulfilment system serves, so the answer is 422.',
        trigger: { http: { method: 'POST', path: '/api/orders', body: { orderId: 'PO-9004', customerId: 'C-2077', shipTo: { country: 'JP' }, lines: [{ sku: 'BRK-220', qty: 2 }] } } },
        expect: {
          status: 422,
          calls: [
            { path: '/eu-fulfilment/orders', count: 0 },
            { path: '/na-fulfilment/orders', count: 0 },
          ],
        },
      },
      {
        name: 'The Pricing API hangs',
        about: 'Pricing takes 6 seconds. The portal gets 503 with its correlation ID inside the 2 second SLA.',
        trigger: { http: { method: 'POST', path: '/api/orders', headers: { 'x-correlation-id': 'po-9005-trace' }, body: { orderId: 'PO-9005', customerId: 'C-1042', shipTo: { country: 'FR' }, lines: [{ sku: 'BRK-220', qty: 1 }] } } },
        overrides: { systems: { http: [{ method: 'POST', path: '/pricing/quote', latencyMs: 6000, respond: { status: 200, body: {} } }] } },
        expect: { status: 503, bodyHas: { correlationId: 'po-9005-trace' }, calls: [{ path: '/eu-fulfilment/orders', count: 0 }], maxMs: 2000 },
      },
    ],
  },
  referenceFlow: design(
    flow(
      'post-order',
      source('http-listener', { path: '/api/orders', allowedMethods: 'POST' }),
      [
        step('flow-ref', { name: 'validate-order' }),
        step('flow-ref', { name: 'lookup-customer', target: 'customer' }),
        step('flow-ref', { name: 'price-order', target: 'pricing' }),
        step('transform', {
          script:
            '%dw 2.0\noutput application/json\n---\n(payload - "lines") ++ { customerTier: vars.customer.tier, lines: vars.pricing.lines, total: vars.pricing.total, currency: vars.pricing.currency }',
        }),
        router(
          'choice',
          {},
          [
            route({ expression: '#[["DE", "AT", "CH", "FR", "NL"] contains payload.shipTo.country]' }, [
              step('http-request', { method: 'POST', path: '/eu-fulfilment/orders', responseTimeout: 1000 }),
            ]),
            route({ expression: '#[["US", "CA"] contains payload.shipTo.country]' }, [
              step('http-request', { method: 'POST', path: '/na-fulfilment/orders', responseTimeout: 1000 }),
            ]),
          ],
          {
            otherwise: [
              step('raise-error', { type: 'APP:UNSUPPORTED_COUNTRY', description: '#["We do not ship to " ++ payload.shipTo.country]' }),
            ],
          },
        ),
        step('set-variable', { variableName: 'httpStatus', value: '#[201]' }),
        step('transform', {
          script:
            '%dw 2.0\noutput application/json\n---\n{ orderId: payload.orderId, fulfilmentRef: payload.reference, status: "ACCEPTED" }',
        }),
      ],
      [
        handler('on-error-propagate', { type: 'JSON:SCHEMA_NOT_HONOURED, VALIDATION:INVALID_BOOLEAN' }, [
          step('set-variable', { variableName: 'httpStatus', value: '#[400]' }),
          errorBody('INVALID_ORDER'),
        ]),
        handler('on-error-propagate', { type: 'APP:CUSTOMER_NOT_FOUND, APP:UNSUPPORTED_COUNTRY' }, [
          step('set-variable', { variableName: 'httpStatus', value: '#[422]' }),
          errorBody('ORDER_NOT_PROCESSABLE'),
        ]),
        handler('on-error-propagate', { type: 'HTTP:TIMEOUT, HTTP:CONNECTIVITY, HTTP:SERVICE_UNAVAILABLE' }, [
          step('set-variable', { variableName: 'httpStatus', value: '#[503]' }),
          errorBody('DEPENDENCY_UNAVAILABLE'),
        ]),
      ],
    ),
    subFlow('validate-order', [
      step('validation', { check: 'json-schema', expression: 'schemas/order.json', message: 'Order does not match schema' }),
      step('validation', {
        check: 'is-true',
        expression: '#[do { var n = sizeOf(payload.lines default []) --- n >= 1 and n <= 200 }]',
        message: 'An order needs between 1 and 200 lines',
      }),
    ]),
    subFlow('lookup-customer', [
      step('db-select', { sql: 'SELECT customer_id, tier, credit_blocked FROM customers WHERE customer_id = :customerId' }),
      router(
        'choice',
        {},
        [route({ expression: '#[isEmpty(payload)]' }, [step('raise-error', { type: 'APP:CUSTOMER_NOT_FOUND', description: 'Unknown customer' })])],
        { otherwise: [step('set-payload', { value: '#[output application/json --- { id: payload[0].CUSTOMER_ID, tier: payload[0].TIER }]' })] },
      ),
    ]),
    subFlow('price-order', [step('http-request', { method: 'POST', path: '/pricing/quote', responseTimeout: 800 })]),
  ),
  description: `
The B2B portal submits orders synchronously to \`POST /api/orders\` and waits for an answer. The **SLA is p95 < 2 s**; load is ~15 orders/s.

For every order the API must:
1. **Validate** it: the JSON schema, plus 1 to 200 lines.
2. **Enrich** it: look up the customer (Customer DB; unknown customers are rejected) and get prices from the **Pricing API** (~300 ms).
3. **Route by ship-to country**: EU countries → **EU Fulfilment API**, US/CA → **NA Fulfilment API**. Any other country is rejected.
4. **Respond** \`201\` with the fulfilment reference.

Error responses: invalid order → **400**; unknown customer or unsupported country → **422**; a dependency down or timing out → **503**. Every error body is \`{ code, message, correlationId }\`. Even when a dependency hangs, the portal must get its answer inside 2 s. Business rejections use custom error types in the \`APP\` namespace, for example \`APP:UNSUPPORTED_COUNTRY\`.

**Facts**
- An order is \`{ orderId, customerId, shipTo: { country }, lines: [{ sku, qty }] }\`. The project's schema \`schemas/order.json\` describes it.
- The Customer DB has a \`customers\` table with \`customer_id\`, \`tier\` and \`credit_blocked\`.
- The Pricing API is \`POST /pricing/quote\`. It takes the lines and answers \`{ lines, total, currency }\` with a \`unitPrice\` on each line.
- EU Fulfilment is \`POST /eu-fulfilment/orders\` and NA Fulfilment is \`POST /na-fulfilment/orders\`. Both answer with a \`reference\`.
- Countries are ISO codes such as \`DE\`, \`FR\`, \`US\` and \`CA\`.

**What each system sends back**
- The customer select returns a list of rows with upper case column names, or an empty list for an unknown customer: \`[ { "CUSTOMER_ID": "C-1042", "TIER": "GOLD", "CREDIT_BLOCKED": 0 } ]\`.
- The Pricing API answers **200** with:
\`\`\`json
{ "lines": [ { "sku": "BRK-220", "qty": 4, "unitPrice": 38.5 } ], "total": 154.0, "currency": "EUR" }
\`\`\`
- Each fulfilment API answers **201** with \`{ "orderId": "PO-9001", "reference": "EU-FUL-77310" }\`.

**What failures look like**
- An order that breaks the schema: \`JSON:SCHEMA_NOT_HONOURED\`. A failed Is true check (no lines, or more than 200): \`VALIDATION:INVALID_BOOLEAN\`. Both answer **400**.
- A dependency that hangs past the HTTP Request's response timeout raises \`HTTP:TIMEOUT\`; one that is down raises \`HTTP:CONNECTIVITY\`. Both answer **503**, and nothing goes to fulfilment.

The validation and enrichment logic will also be reused by a bulk-upload flow next quarter.

**Design the flow(s):**
- How do you structure the chain so validation and enrichment are reusable?
- How do you keep the original order while calling lookups that return other data?
- How do you route by country, and what happens for an unsupported country?
- How do you map each failure to the right status code within the SLA?
`,
  answerTemplate: `## Flow structure

## Validation

## Enrichment without losing the order

## Country routing

## Error mapping and SLA
`,
  keyPoints: [
    'One API flow orchestrates the chain; validation, customer lookup and pricing live in sub-flows called via Flow Reference so the bulk flow can reuse them.',
    'Flow Reference with a target variable (vars.customer, vars.pricing) keeps the order as the payload; a Transform then merges the results.',
    'A Choice routes by shipTo.country to the EU or NA fulfilment API; the default route raises APP:UNSUPPORTED_COUNTRY instead of silently dropping the order.',
    'Business failures are custom APP: errors; the flow error handler maps schema/validation errors (JSON:SCHEMA_NOT_HONOURED, VALIDATION:*) to 400, APP:* to 422 and HTTP timeouts/connectivity to 503.',
    'Response timeouts on every call add up on a sequential chain: 800 ms pricing + 1000 ms fulfilment keeps the worst case inside the 2 s SLA.',
  ],
  solution: `
**Flow \`post-order\`** (HTTP Listener \`POST /api/orders\`):
1. **Flow Ref \`validate-order\`**: sub-flow with **Validate json-schema** (JSON module, \`schemas/order.json\`, raises \`JSON:SCHEMA_NOT_HONOURED\`) and **Validate is-true** (1 to 200 lines, raises \`VALIDATION:INVALID_BOOLEAN\`).
2. **Flow Ref \`lookup-customer\`**, \`target="customer"\`: Database Select → Choice: empty → **Raise Error \`APP:CUSTOMER_NOT_FOUND\`**, else return \`{ id, tier }\`.
3. **Flow Ref \`price-order\`**, \`target="pricing"\`: HTTP Request \`POST /pricing/quote\`, \`responseTimeout 800\`.
   Steps 2 and 3 are independent. If latency is tight, run them in a **Scatter-Gather** instead. Two things change then: the Scatter-Gather replaces the payload with its route results, so keep the order in a variable and put it back after the scope; and a failing route surfaces as \`MULE:COMPOSITE_ROUTING\`, so the handlers must look at \`error.errorMessage.payload.failures\` to tell an \`APP:\` rejection (422) from a dependency outage (503).
4. **Transform**: merge order + customer tier + priced lines.
5. **Choice** on \`payload.shipTo.country\`:
   - EU list → HTTP Request EU Fulfilment (\`responseTimeout 1000\`)
   - US/CA → HTTP Request NA Fulfilment
   - **otherwise → Raise Error \`APP:UNSUPPORTED_COUNTRY\`**
6. \`httpStatus = 201\` and the response body.

**Error handler** (On Error Propagate, each sets \`vars.httpStatus\` + \`{ code, message, correlationId }\`):
- \`JSON:SCHEMA_NOT_HONOURED, VALIDATION:INVALID_BOOLEAN\` → 400
- \`APP:CUSTOMER_NOT_FOUND, APP:UNSUPPORTED_COUNTRY\` → 422
- \`HTTP:TIMEOUT, HTTP:CONNECTIVITY, HTTP:SERVICE_UNAVAILABLE\` → 503

The country lists belong in properties (or a config table), not hard-coded in the Choice.
`,
  followUps: [
    {
      q: 'Sub-flow or private flow for validate-order?',
      a: 'A sub-flow: it runs in the caller\'s context, errors propagate straight to post-order\'s handler, and it has no overhead. Use a private flow only if it needs its own error handler.',
    },
    {
      q: 'Why is the default route a Raise Error rather than a 422 Set Payload?',
      a: 'Raising an error keeps all status mapping in one place (the error handler), stops the flow immediately and makes the failure visible in monitoring as an error.',
    },
    {
      q: 'What if a fulfilment call times out but the order was actually created?',
      a: 'Send the orderId as an idempotency key so a client retry does not create a duplicate. Return 503 with the correlation ID so support can check, or switch the fulfilment hand-off to asynchronous with a 202.',
    },
  ],
}
