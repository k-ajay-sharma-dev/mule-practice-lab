import { design, flow, handler, route, router, source, step } from '../../flow/dsl.js'
import { HANDLERS } from '../../flow/rules.js'

export default {
  id: 'fl-021',
  category: 'flows',
  title: 'Throttling Outbound Calls to a Partner Rate Limit',
  level: 'ADVANCED',
  tags: ['myproject', 'throttling', 'rate-limit', '429', 'anypoint-mq', 'backpressure'],
  estMinutes: 30,
  flowChecks: [
    { label: 'The burst is buffered in a queue consumed by an MQ Subscriber', rule: { type: 'source', component: 'mq-subscriber' } },
    {
      label: 'The subscriber uses manual acknowledgement',
      rule: { type: 'exists', component: 'mq-subscriber', where: { acknowledgementMode: 'MANUAL' } },
    },
    {
      label: 'The last-sent version per SKU is checked before calling the partner',
      rule: { type: 'before', first: ['os-retrieve', 'idempotent', 'db-select'], then: 'http-request' },
    },
    {
      label: 'The message is acknowledged only after the partner call',
      rule: {
        type: 'all',
        rules: [
          { type: 'before', first: 'http-request', then: 'mq-ack', outside: true },
          { type: 'before', first: 'http-request', then: 'mq-ack', every: true, samePath: true },
        ],
      },
    },
    {
      label: 'The new version per SKU is stored only after the partner accepted it',
      rule: { type: 'before', first: 'http-request', then: ['os-store', 'db-update', 'db-insert'], outside: true },
    },
    {
      label: '429 Too Many Requests has its own error handler',
      rule: { type: 'handler', component: ['on-error-continue', 'on-error-propagate'], errorType: 'HTTP:TOO_MANY_REQUESTS' },
    },
    {
      label: 'On 429 the message goes back to the queue (Nack)',
      rule: { type: 'inside', component: 'mq-nack', within: HANDLERS, withinWhere: { type: 'TOO_MANY_REQUESTS' } },
    },
    {
      label: 'The partner call is not retried in place (no Until Successful around it)',
      rule: {
        type: 'all',
        rules: [
          { type: 'exists', component: 'http-request' },
          { type: 'absent', component: 'http-request', within: 'until-successful' },
        ],
      },
    },
    {
      label: 'A 429 records a shared "pause until" so every replica backs off',
      rule: { type: 'inside', component: 'os-store', within: HANDLERS, withinWhere: { type: 'TOO_MANY_REQUESTS' } },
    },
    {
      label: 'Each message reads the shared "pause until" and the last-sent version before the partner call (two reads before the call)',
      rule: {
        type: 'any',
        rules: [
          { type: 'exists', component: 'os-retrieve', min: 2 },
          {
            type: 'all',
            rules: [
              { type: 'exists', component: 'os-retrieve' },
              { type: 'exists', component: 'db-select' },
            ],
          },
        ],
      },
    },
    {
      label: 'While the pause is active the message goes back to the queue without calling the partner',
      rule: { type: 'inside', component: 'mq-nack', within: 'choice' },
    },
    {
      label: 'A stale update is skipped and still acknowledged, so it leaves the queue (a second Anypoint MQ Ack)',
      rule: { type: 'exists', component: 'mq-ack', min: 2 },
    },
  ],
  simulation: {
    systems: {
      http: [{ method: 'PUT', path: '/prices/{sku}', latencyMs: 200, respond: { status: 200, body: { accepted: true } } }],
    },
    tests: [
      {
        name: 'A price update goes through',
        about: 'The partner accepts the price, then the message is acknowledged.',
        trigger: { message: { kind: 'mq', destination: 'price-updates', payload: { sku: 'SKU-8812', price: 19.99, effectiveAt: '2026-11-13T09:55:00Z' } } },
        expect: { calls: [{ method: 'PUT', path: '/prices/SKU-8812', has: { price: 19.99 }, count: 1 }], ack: 'acked' },
      },
      {
        name: 'An older price arrives late',
        about: 'The 09:58 price was sent first. The 09:50 price for the same SKU comes after it, must not overwrite it, and still leaves the queue.',
        triggers: [
          { message: { kind: 'mq', destination: 'price-updates', payload: { sku: 'SKU-8812', price: 18.49, effectiveAt: '2026-11-13T09:58:00Z' } } },
          { message: { kind: 'mq', destination: 'price-updates', payload: { sku: 'SKU-8812', price: 21.0, effectiveAt: '2026-11-13T09:50:00Z' } }, afterMs: 1000 },
        ],
        expect: { calls: [{ method: 'PUT', path: '/prices/SKU-8812', has: { price: 18.49 }, count: 1 }], ack: ['acked', 'acked'] },
      },
      {
        name: 'The partner answers 429',
        about: 'The partner asks for 30 seconds. An update 10 seconds later goes back to the queue without a call; one after the 30 seconds is sent.',
        triggers: [
          { message: { kind: 'mq', destination: 'price-updates', payload: { sku: 'SKU-8812', price: 19.99, effectiveAt: '2026-11-13T09:55:00Z' } } },
          { message: { kind: 'mq', destination: 'price-updates', payload: { sku: 'SKU-4410', price: 5.25, effectiveAt: '2026-11-13T09:55:01Z' } }, afterMs: 10000 },
          { message: { kind: 'mq', destination: 'price-updates', payload: { sku: 'SKU-5120', price: 7.8, effectiveAt: '2026-11-13T09:55:02Z' } }, afterMs: 25000 },
        ],
        overrides: {
          systems: {
            http: [
              { method: 'PUT', path: '/prices/{sku}', responses: [{ status: 429, headers: { 'retry-after': '30' }, body: { message: 'Rate limit exceeded' } }, { status: 200, body: { accepted: true } }] },
            ],
          },
        },
        expect: {
          calls: [
            { method: 'PUT', path: '/prices/{sku}', count: 2 },
            { method: 'PUT', path: '/prices/SKU-4410', count: 0 },
            { method: 'PUT', path: '/prices/SKU-5120', count: 1 },
          ],
          ack: ['returned', 'returned', 'acked'],
        },
      },
      {
        name: 'The partner is down once',
        about: 'The first try fails, so the message is not acknowledged and comes back. The redelivery is sent, not skipped as already done.',
        triggers: [
          { message: { kind: 'mq', destination: 'price-updates', payload: { sku: 'SKU-8812', price: 19.99, effectiveAt: '2026-11-13T09:55:00Z' } } },
          { message: { kind: 'mq', destination: 'price-updates', payload: { sku: 'SKU-8812', price: 19.99, effectiveAt: '2026-11-13T09:55:00Z' }, deliveryCount: 2 }, afterMs: 5000 },
        ],
        overrides: { systems: { http: [{ method: 'PUT', path: '/prices/{sku}', responses: [{ fault: 'CONNECTIVITY' }, { status: 200, body: { accepted: true } }] }] } },
        // A Nack or no acknowledgement at all both bring the message back, so the outcome of the first try is not checked.
        expect: { calls: [{ method: 'PUT', path: '/prices/SKU-8812', count: 2 }] },
      },
    ],
  },
  optionalSteps: [
    {
      type: 'on-error-continue',
      flow: 'partner-price-push',
      why: 'Without a catch-all handler other errors leave the message unacknowledged, so the broker redelivers it after the acknowledgement timeout. The Nack only brings it back sooner.',
    },
    {
      type: 'mq-nack',
      flow: 'partner-price-push',
      why: 'This copy sits in the optional catch-all handler. The 429 handler and the pause check have their own Nack.',
    },
  ],
  referenceFlow: design(
    flow(
      'partner-price-push',
      source('mq-subscriber', { destination: 'price-updates', acknowledgementMode: 'MANUAL' }),
      [
        step('set-variable', { variableName: 'ackToken', value: '#[attributes.ackToken]' }),
        step('set-variable', { variableName: 'update', value: '#[payload]' }),
        step('os-retrieve', {
          key: 'partner-pause-until',
          defaultValue: '#[|1970-01-01T00:00:00Z|]',
          objectStore: 'partner-throttle',
        }),
        router(
          'choice',
          {},
          [
            route({ expression: '#[(payload as DateTime) > now()]' }, [
              step('logger', { level: 'DEBUG', message: '#["Partner back-off active, returning message"]' }),
              step('mq-nack', { ackToken: '#[vars.ackToken]' }),
            ]),
          ],
          {
            otherwise: [
              step('os-retrieve', {
                key: '#["last-sent-" ++ vars.update.sku]',
                defaultValue: '#[|1970-01-01T00:00:00Z|]',
                objectStore: 'sku-versions',
              }),
              router(
                'choice',
                {},
                [
                  route({ expression: '#[(vars.update.effectiveAt as DateTime) <= (payload as DateTime)]' }, [
                    step('logger', { level: 'INFO', message: '#["Stale price for " ++ vars.update.sku ++ " skipped"]' }),
                    step('mq-ack', { ackToken: '#[vars.ackToken]' }),
                  ]),
                ],
                {
                  otherwise: [
                    // The Retrieve above replaced the payload with the last-sent version, so build the partner body from the update.
                    step('set-payload', { value: '#[output application/json --- { price: vars.update.price, effectiveAt: vars.update.effectiveAt }]' }),
                    step('http-request', { method: 'PUT', path: '#["/prices/" ++ vars.update.sku]', responseTimeout: 5000 }),
                    step('os-store', {
                      key: '#["last-sent-" ++ vars.update.sku]',
                      value: '#[vars.update.effectiveAt]',
                      objectStore: 'sku-versions',
                    }),
                    step('mq-ack', { ackToken: '#[vars.ackToken]' }),
                  ],
                },
              ),
            ],
          },
        ),
      ],
      [
        handler('on-error-continue', { type: 'HTTP:TOO_MANY_REQUESTS' }, [
          step('os-store', {
            key: 'partner-pause-until',
            value: '#[(now() + (("PT" ++ (error.errorMessage.attributes.headers."retry-after" default "1") ++ "S") as Period)) as String]',
            objectStore: 'partner-throttle',
          }),
          step('mq-nack', { ackToken: '#[vars.ackToken]' }),
        ]),
        handler('on-error-continue', { type: 'ANY' }, [
          step('logger', { level: 'ERROR', message: '#[error.description]' }),
          step('mq-nack', { ackToken: '#[vars.ackToken]' }),
        ]),
      ],
    ),
  ),
  description: `
Your company pushes **product price updates** to a marketplace partner API.

**Partner contract**
- **Max 20 requests/second** and **max 5 concurrent connections** per client ID.
- Violations return **429 Too Many Requests** with a \`Retry-After\` header.
- Repeated abuse suspends the account.
- One price is sent with \`PUT /prices/{sku}\` and the body \`{ price, effectiveAt }\`.
- After a 429, no replica may call the partner again until the \`Retry-After\` time (in seconds) has passed.

**Load**
- Usually 2 to 5 updates/s.
- The pricing engine sometimes publishes **150,000 updates in 10 minutes**.
- The integration app runs on **3 replicas**.
- No update may be lost, even if a replica crashes while sending it.
- Each update is \`{ sku, price, effectiveAt }\`. Buffer them in an Anypoint MQ queue named \`price-updates\`, consumed with MANUAL acknowledgement.

**Ordering rule**

Updates for the same SKU must not be applied out of order (an older price must not overwrite a newer one). An update older than the last one sent for its SKU is dropped from the queue without a call.

**What each system sends back**
- The Anypoint MQ Subscriber gives the update as the payload, for example \`{ "sku": "SKU-8812", "price": 19.99, "effectiveAt": "2026-11-13T09:55:00Z" }\`. The token to Ack or Nack is \`attributes.ackToken\`.
- Object Store Retrieve replaces the payload with the stored value. For a key that does not exist yet it raises \`OS:KEY_NOT_FOUND\`, unless you set a default value. Keep the update in a variable first.
- The partner answers \`PUT /prices/SKU-8812\` with 200 and \`{ "accepted": true }\`.

**What failures look like**
- A 429 makes the HTTP Request raise \`HTTP:TOO_MANY_REQUESTS\`. The answer carries the header \`retry-after: 30\` (seconds), which the error handler reads as \`error.errorMessage.attributes.headers."retry-after"\`.
- The partner cannot be reached: the HTTP Request raises \`HTTP:CONNECTIVITY\`. The message must come back and be sent on the redelivery, not skipped as already done.

**Design the flow(s):**
- Buffering
- Enforcing the rate and concurrency limit across replicas
- Handling 429
- Preserving per-SKU correctness
`,
  answerTemplate: `## Buffering the burst

## Enforcing 20 req/s and 5 connections

## Coordinating 3 replicas

## Handling 429 and Retry-After

## Per-SKU correctness

## Monitoring
`,
  keyPoints: [
    'Bursts are absorbed by a queue (Anypoint MQ) between the pricing engine and the partner caller; the inbound side never calls the partner directly.',
    'Concurrency is limited (subscriber concurrency / flow maxConcurrency and HTTP Request maxConnections) so total across replicas is ≤ 5.',
    'Rate is paced to stay below 20/s overall (budget split per replica, or batching updates where the partner supports bulk).',
    'A 429 response is not counted as a failure: the message is retried after Retry-After (Nack/redelivery or delayed requeue), and consumption slows.',
    'Out-of-order updates are prevented with a version/timestamp per SKU (skip stale updates) or by coalescing to the latest price per SKU.',
    'Object Store Retrieve replaces the payload with the stored value, so the update is kept in a variable and the partner body is built from it before the PUT.',
  ],
  solution: `
1. **Buffer:** pricing engine → **Anypoint MQ** queue \`price-updates\` (via a small ingest API or direct publish). 150k messages wait in the queue instead of hitting the partner.
2. **Concurrency:** consumer app with **Anypoint MQ Subscriber**, concurrency/flow \`maxConcurrency\` and HTTP Request config \`maxConnections\` such that replicas × concurrency ≤ 5 (e.g. 1 + 2 + 2, or run the partner-caller as a single replica with concurrency 5).
3. **Rate:** with 5 in-flight calls at ~200 ms each you get ~25/s, above the limit. Pace it: e.g. a **Scheduler** every 1 s that consumes up to N messages (\`Consume\` operation) per replica where N × replicas ≤ 18 (headroom), or add a fixed minimum time per call. For stronger guarantees use a shared token bucket (counter in a shared store/Redis) checked before each call.
4. **Coalesce:** many updates for the same SKU in a burst can be collapsed: DataWeave \`groupBy\` SKU over a consumed batch, keeping the newest by \`effectiveAt\`; fewer calls and no stale overwrite. If the partner supports bulk price updates, send 100 SKUs per call.
5. **429 handling:** HTTP Request \`responseValidator\` treats 429 as an error; On Error Continue for \`HTTP:TOO_MANY_REQUESTS\` reads \`Retry-After\` and Nacks the message (or republishes with a delay). It also sets a shared "pause until" timestamp so all workers back off instead of hammering the partner.
6. **Per-SKU correctness:** include \`effectiveAt\`/version in each message; keep the last-sent version per SKU in an Object Store and skip older ones. FIFO queues are an alternative if throughput allows.
7. **Monitoring:** alert on queue depth/age (SLA for price propagation), 429 count, DLQ size.
`,
  followUps: [
    { q: 'Can the API Manager Rate Limiting policy solve this?', a: 'No. API Manager policies protect your own APIs from inbound traffic. Outbound limits to a partner must be enforced by your integration design.' },
    { q: 'What if you scale to 6 replicas?', a: 'Per-replica budgets must be recalculated or replaced by a shared rate limiter; otherwise each replica\'s local limit multiplies and you exceed the partner contract.' },
    { q: 'Why not retry 429 immediately with Until Successful?', a: 'Immediate retries ignore Retry-After, keep threads busy and look like abuse to the partner; backing off and slowing the whole consumer is the correct reaction.' },
  ],
}
