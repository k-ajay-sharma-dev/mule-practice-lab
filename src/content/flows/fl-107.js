import { design, flow, handler, source, step } from '../../flow/dsl.js'
import { handlerBody } from '../../flow/rules.js'

export default {
  id: 'fl-107',
  category: 'flows',
  title: 'Money Transfer API: Return 503 When Core Banking Is Down',
  level: 'BEGINNER',
  tags: ['http', 'error-handling', 'on-error-propagate', 'http-status', 'banking'],
  estMinutes: 10,
  flowChecks: [
    {
      label: 'An HTTP Listener has Path /transfers and Allowed methods POST',
      rule: { type: 'source', component: 'http-listener', where: { path: '/transfers', allowedMethods: 'POST' } },
    },
    {
      label: 'An HTTP Request has Method POST and a Path containing /core-banking',
      rule: { type: 'exists', component: 'http-request', where: { method: 'POST', path: '/core-banking' } },
    },
    {
      label: 'A Set Payload or Transform Message comes after the HTTP Request',
      rule: { type: 'before', first: 'http-request', then: ['set-payload', 'transform'] },
    },
    {
      label: 'On Error Propagate handles HTTP:CONNECTIVITY and HTTP:TIMEOUT, and no On Error Continue catches them or ANY',
      rule: {
        type: 'all',
        rules: [
          { type: 'handler', component: 'on-error-propagate', errorType: 'HTTP:CONNECTIVITY' },
          { type: 'handler', component: 'on-error-propagate', errorType: 'HTTP:TIMEOUT' },
          { type: 'absent', component: 'on-error-continue', where: { type: { oneOf: ['CONNECTIVITY', 'TIMEOUT', 'ANY'] } } },
        ],
      },
    },
    {
      label: 'Inside the On Error Propagate for HTTP:CONNECTIVITY, a Set Variable has Name httpStatus and Value 503',
      rule: {
        type: 'inside',
        component: 'set-variable',
        within: 'on-error-propagate',
        withinWhere: { type: { oneOf: ['HTTP:CONNECTIVITY', 'ANY'] } },
        where: { variableName: 'httpStatus', value: '503' },
      },
    },
    {
      label: 'Inside that same On Error Propagate, a Set Payload or Transform Message builds an error body',
      rule: handlerBody({ oneOf: ['HTTP:CONNECTIVITY', 'ANY'] }, 'on-error-propagate'),
    },
    {
      label: 'Inside that same On Error Propagate, a Logger has Level ERROR or WARN',
      rule: {
        type: 'inside',
        component: 'logger',
        within: 'on-error-propagate',
        withinWhere: { type: { oneOf: ['HTTP:CONNECTIVITY', 'ANY'] } },
        where: { level: { oneOf: ['ERROR', 'WARN'] } },
      },
    },
  ],
  simulation: {
    systems: {
      http: [{ method: 'POST', path: '/core-banking/transfers', latencyMs: 240, respond: { status: 200, body: { transferId: 'T-1001' } } }],
    },
    tests: [
      {
        name: 'A transfer goes through',
        about: 'Core banking accepts the transfer and answers with its ID.',
        trigger: { http: { method: 'POST', path: '/transfers', body: { fromAccount: 'GB-1001', toAccount: 'GB-2002', amount: 250 } } },
        expect: { status: 200, body: { transferId: 'T-1001', status: 'COMPLETED' }, calls: [{ method: 'POST', path: '/core-banking/transfers', count: 1 }] },
      },
      {
        name: 'Core banking is down',
        about: 'The connection to core banking is refused.',
        trigger: { http: { method: 'POST', path: '/transfers', body: { fromAccount: 'GB-1001', toAccount: 'GB-2002', amount: 250 } } },
        overrides: { systems: { http: [{ method: 'POST', path: '/core-banking/transfers', respond: { fault: 'CONNECTIVITY' } }] } },
        expect: { status: 503, bodyLacks: { status: 'COMPLETED' }, logs: [{ level: ['ERROR', 'WARN'] }] },
      },
      {
        name: 'Core banking does not answer in time',
        about: 'Core banking takes 15 seconds, longer than any sensible timeout.',
        trigger: { http: { method: 'POST', path: '/transfers', body: { fromAccount: 'GB-1001', toAccount: 'GB-2002', amount: 250 } } },
        overrides: { systems: { http: [{ method: 'POST', path: '/core-banking/transfers', latencyMs: 15000, respond: { status: 200, body: { transferId: 'T-1001' } } }] } },
        expect: { status: 503, bodyLacks: { status: 'COMPLETED' }, logs: [{ level: ['ERROR', 'WARN'] }] },
      },
    ],
  },
  referenceFlow: design(
    flow(
      'money-transfer',
      source('http-listener', { path: '/transfers', allowedMethods: 'POST' }),
      [
        step('http-request', { method: 'POST', path: '/core-banking/transfers', responseTimeout: 5000 }),
        step('transform', {
          script: '%dw 2.0\noutput application/json\n---\n{\n  transferId: payload.transferId,\n  status: "COMPLETED"\n}',
        }),
      ],
      [
        handler('on-error-propagate', { type: 'HTTP:CONNECTIVITY, HTTP:TIMEOUT' }, [
          step('logger', { level: 'ERROR', message: '#["Transfer failed: " ++ error.description]' }),
          step('set-variable', { variableName: 'httpStatus', value: '503' }),
          step('set-payload', { value: '#[output application/json --- { code: "SERVICE_UNAVAILABLE", message: "The transfer was not confirmed. Please try again later." }]' }),
        ]),
      ],
    ),
  ),
  description: `
A bank's mobile app sends money transfers to \`POST /transfers\`. Your flow passes each one to the core banking system at \`/core-banking/transfers\`, which replies with \`{ "transferId": "T-1001" }\`.

A substitute answer is not acceptable here. If core banking is down, the app must not tell the customer that the money was sent.

**Requirements**
- Expose \`POST /transfers\` with an HTTP Listener.
- Send the transfer to core banking unchanged, and wait at most **5 seconds** for its answer.
- On success, return \`{ "transferId": "T-1001", "status": "COMPLETED" }\`.
- If core banking cannot be reached or does not answer in time, log the error and return HTTP status **503** with a short JSON error body. 503 means "service unavailable, try later".

**What failures look like**
- Core banking refuses the connection: the HTTP Request raises \`HTTP:CONNECTIVITY\`.
- Core banking takes longer than the response timeout (one test waits 15 seconds): the HTTP Request raises \`HTTP:TIMEOUT\`.

**On Error Propagate** is the handler that runs its steps and then lets the error carry on, so the flow ends as failed.

**How the status gets out:** the listener has an Error Response setting that is not shown on the canvas. Assume its status code is \`#[vars.httpStatus default 500]\` and its body is \`#[payload]\`. Your handler only needs to set the variable \`httpStatus\` and the payload.

**Design the flow.**
`,
  answerTemplate: `## Normal path

## Which errors are handled

## What the handler does

## What the caller sees
`,
  keyPoints: [
    'On Error Propagate runs its steps and then ends the flow as failed, so the listener sends its error response.',
    'The handler does not hide the failure. It only controls how the failure looks to the caller.',
    'The listener Error Response reads vars.httpStatus and the payload, which is why the handler sets both.',
    '503 tells the caller the problem is temporary and on the server side.',
    'The Logger records the real error. The caller gets a short message with no internal detail.',
  ],
  solution: `
1. **HTTP Listener**: \`POST /transfers\`. Its Error Response uses \`#[vars.httpStatus default 500]\` for the status and \`#[payload]\` for the body.
2. **HTTP Request**: \`POST /core-banking/transfers\`.
3. **Transform Message**: builds \`{ transferId, status: "COMPLETED" }\`.

**Error handling on the flow:** one **On Error Propagate** with type \`HTTP:CONNECTIVITY, HTTP:TIMEOUT\`.
- **Logger** at ERROR level with \`error.description\`.
- **Set Variable** \`httpStatus\` to \`503\`.
- **Set Payload** with a short JSON error.

When the request fails, Mule skips the Transform and runs the handler. The error then continues, the flow ends as failed, and the listener sends its Error Response with status 503.

**Compare with On Error Continue:** that handler would end the flow as a success, and the normal response would go out. For a payment, a failure that looks like a success is the worst result.
`,
  followUps: [
    {
      q: 'Why does the status come from a variable and not from the handler itself?',
      a: 'The handler has no status setting. The listener builds the response, so the handler leaves a value in vars.httpStatus and the listener reads it.',
    },
    {
      q: 'Why is the default in the listener expression 500?',
      a: 'Errors that no handler dealt with never set the variable. The default gives those a general server error status.',
    },
    {
      q: 'After a timeout, can you be sure the money did not move?',
      a: 'No. A timeout only means no answer arrived in time. Core banking may still have done the work, which is why the message says "not confirmed". A safe retry needs a unique request ID so core banking can spot a repeat.',
    },
  ],
}
