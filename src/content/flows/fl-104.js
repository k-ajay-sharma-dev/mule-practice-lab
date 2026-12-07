import { design, flow, source, step } from '../../flow/dsl.js'

export default {
  id: 'fl-104',
  category: 'flows',
  title: 'Exchange Rate API: Call Another API with HTTP Request',
  level: 'BEGINNER',
  tags: ['http-request', 'http', 'rest', 'http-listener'],
  estMinutes: 10,
  flowChecks: [
    {
      label: 'An HTTP Listener has Path /exchange-rates/eur and Allowed methods GET',
      rule: { type: 'source', component: 'http-listener', where: { path: '/exchange-rates/eur', allowedMethods: 'GET' } },
    },
    { label: 'An HTTP Request has Method GET and Path /v1/rates/EUR', rule: { type: 'exists', component: 'http-request', where: { method: 'GET', path: '/v1/rates/EUR' } } },
    { label: 'A Logger comes before the HTTP Request', rule: { type: 'before', first: 'logger', then: 'http-request' } },
    { label: 'A Transform Message comes after the HTTP Request', rule: { type: 'before', first: 'http-request', then: 'transform' } },
    {
      label: 'The Transform Message script outputs currency, usdRate (from payload.rate) and asOf',
      rule: {
        type: 'all',
        rules: [
          { type: 'exists', component: 'transform', where: { script: 'currency' } },
          { type: 'exists', component: 'transform', where: { script: 'usdRate' } },
          { type: 'exists', component: 'transform', where: { script: 'payload.rate' } },
          { type: 'exists', component: 'transform', where: { script: 'asOf' } },
        ],
      },
    },
  ],
  simulation: {
    systems: {
      http: [{ method: 'GET', path: '/v1/rates/EUR', latencyMs: 180, respond: { status: 200, body: { base: 'EUR', quote: 'USD', rate: 1.08, asOf: '2026-11-06' } } }],
    },
    tests: [
      {
        name: 'The app asks for the euro rate',
        about: 'The provider answers with the rate of the day.',
        trigger: { http: { method: 'GET', path: '/exchange-rates/eur' } },
        expect: {
          status: 200,
          body: { currency: 'EUR', usdRate: 1.08, asOf: '2026-11-06' },
          calls: [{ method: 'GET', path: '/v1/rates/EUR', count: 1 }],
          logs: [{}],
        },
      },
      {
        name: 'The provider has a new rate',
        about: 'The provider now answers 1.11 for the next day. The answer follows the provider.',
        trigger: { http: { method: 'GET', path: '/exchange-rates/eur' } },
        overrides: {
          systems: { http: [{ method: 'GET', path: '/v1/rates/EUR', latencyMs: 180, respond: { status: 200, body: { base: 'EUR', quote: 'USD', rate: 1.11, asOf: '2026-11-07' } } }] },
        },
        expect: { status: 200, body: { currency: 'EUR', usdRate: 1.11, asOf: '2026-11-07' } },
      },
      {
        name: 'The provider answers 404',
        about: 'The HTTP Request raises HTTP:NOT_FOUND and the steps after it do not run.',
        trigger: { http: { method: 'GET', path: '/exchange-rates/eur' } },
        overrides: { systems: { http: [{ method: 'GET', path: '/v1/rates/EUR', latencyMs: 60, respond: { status: 404, body: { message: 'No rate for EUR' } } }] } },
        expect: { error: 'HTTP:NOT_FOUND', bodyLacks: { usdRate: 1.08 }, calls: [{ method: 'GET', path: '/v1/rates/EUR', count: 1 }] },
      },
    ],
  },
  referenceFlow: design(
    flow('get-eur-rate', source('http-listener', { path: '/exchange-rates/eur', allowedMethods: 'GET' }), [
      step('logger', { level: 'INFO', message: 'EUR rate requested' }),
      step('http-request', { method: 'GET', path: '/v1/rates/EUR' }),
      step('transform', {
        script: '%dw 2.0\noutput application/json\n---\n{ currency: payload.base, usdRate: payload.rate, asOf: payload.asOf }',
      }),
    ]),
  ),
  description: `
A bank's mobile app shows today's euro exchange rate. The rate comes from an outside provider. The app should not call the provider directly, so the bank puts a small API in front of it.

The app calls \`GET /exchange-rates/eur\`.

**HTTP Request** is the component that calls another API from inside a flow. The provider offers \`GET /v1/rates/EUR\`, which answers with:

\`\`\`json
{ "base": "EUR", "quote": "USD", "rate": 1.08, "asOf": "2026-11-06" }
\`\`\`

**Requirements**
- Log a line when the app calls the API.
- Call the provider.
- Answer the app with this shape:

\`\`\`json
{ "currency": "EUR", "usdRate": 1.08, "asOf": "2026-11-06" }
\`\`\`

**What failures look like**
- The provider has no rate: it answers **404** \`{ "message": "No rate for EUR" }\`. The HTTP Request raises \`HTTP:NOT_FOUND\`, and the steps after it do not run. No handler is needed for this problem.

**Design the flow.** What is in the payload after the HTTP Request?
`,
  answerTemplate: `## Trigger

## Calling the provider

## What the payload holds after the call

## Building the response
`,
  keyPoints: [
    'The HTTP Listener receives the call from the app. The HTTP Request makes the call to the provider.',
    'The host and port of the provider go on the request configuration. The path and method go on the operation.',
    'After the call, the payload is the body of the provider answer.',
    'The status code and headers of the answer are in attributes, for example attributes.statusCode.',
    'A Transform Message keeps the app independent of the field names the provider uses.',
  ],
  solution: `
1. **HTTP Listener**, path \`/exchange-rates/eur\`, allowed method \`GET\`.
2. **Logger**: \`EUR rate requested\`.
3. **HTTP Request**, method \`GET\`, path \`/v1/rates/EUR\`. The provider's host and port are set once on the request configuration.
4. **Transform Message** with this script:

\`\`\`
%dw 2.0
output application/json
---
{ currency: payload.base, usdRate: payload.rate, asOf: payload.asOf }
\`\`\`

The listener returns the final payload to the app. The app never sees the provider's field names, so the bank can change provider without changing the app.
`,
  followUps: [
    {
      q: 'The provider answers with status 404. What happens in the flow?',
      a: 'The HTTP Request raises the error HTTP:NOT_FOUND and the steps after it do not run. A 500 from the provider raises HTTP:INTERNAL_SERVER_ERROR in the same way.',
    },
    {
      q: 'What are attributes in this flow?',
      a: 'Attributes hold details about the message, not the data itself. After the HTTP Request, they hold the status code and headers of the provider answer.',
    },
    {
      q: 'Why not let the mobile app call the provider itself?',
      a: 'The provider credentials would have to live in the app, and every change at the provider would need a new app release. The API keeps both on the server side.',
    },
  ],
}
