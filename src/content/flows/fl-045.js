import { design, flow, handler, route, router, scope, source, step, subFlow } from '../../flow/dsl.js'
import { handlerStatus } from '../../flow/rules.js'

export default {
  id: 'fl-045',
  category: 'flows',
  title: 'Inventory Holds with Retries, Release on Failure and Expiry Sweeper',
  level: 'ADVANCED',
  tags: ['inventory', 'until-successful', 'compensation', 'scheduler', 'reservation'],
  estMinutes: 45,
  flowChecks: [
    {
      label: 'The hold is recorded (with an expiry) before the warehouse is called',
      rule: { type: 'before', first: ['db-insert', 'os-store'], then: ['until-successful', 'foreach', 'http-request'] },
    },
    {
      label: 'Each reservation call to the flaky WMS is retried with Until Successful',
      rule: { type: 'inside', component: 'http-request', where: { method: 'POST', path: 'reservations' }, within: 'until-successful' },
    },
    {
      label: 'Once every line is reserved, the hold is marked HELD',
      rule: { type: 'before', first: 'http-request', firstWhere: { method: 'POST' }, then: 'db-update', thenWhere: { sql: 'HELD' }, outside: true },
    },
    {
      label: 'Out-of-stock is turned into a business error outside the retry scope, so it is never retried',
      rule: {
        type: 'all',
        rules: [
          { type: 'inside', component: 'raise-error', within: 'choice' },
          { type: 'absent', component: 'raise-error', within: 'until-successful' },
        ],
      },
    },
    {
      label: 'On failure, lines already reserved are released (compensation from the error handler)',
      rule: {
        type: 'inside',
        component: 'http-request',
        where: { method: 'DELETE' },
        within: ['on-error-propagate', 'on-error-continue'],
        withinWhere: { type: { oneOf: ['APP:', 'RETRY_EXHAUSTED', 'ANY'] } },
      },
    },
    {
      label: 'A rejected hold is answered with 409',
      rule: handlerStatus({ oneOf: ['APP:', 'ANY'] }, '409'),
    },
    {
      label: 'A release that keeps failing is parked on a queue for later retry',
      rule: { type: 'inside', component: ['mq-publish', 'vm-publish', 'jms-publish'], within: ['on-error-continue', 'on-error-propagate'] },
    },
    { label: 'A Scheduler sweeper releases holds that expired without checkout', rule: { type: 'source', component: 'scheduler' } },
    {
      label: 'The sweeper runs often enough to free expired stock within 2 minutes',
      rule: {
        type: 'any',
        rules: [
          { type: 'source', component: 'scheduler', where: { strategy: 'fixed-frequency', timeUnit: 'MINUTES', frequency: { gte: 1, lte: 2 } } },
          { type: 'source', component: 'scheduler', where: { strategy: 'fixed-frequency', timeUnit: 'SECONDS', frequency: { gte: 1, lte: 120 } } },
          { type: 'source', component: 'scheduler', where: { strategy: 'cron' } },
        ],
      },
    },
    {
      label: 'A commit endpoint converts the hold only if it has not expired (a second HTTP Listener, and a Database Update that sets COMMITTED and tests expires_at)',
      rule: {
        type: 'all',
        rules: [
          { type: 'exists', component: 'http-listener', min: 2 },
          { type: 'before', first: 'http-listener', then: 'db-update', thenWhere: { sql: { all: ['COMMITTED', 'expires_at'] } } },
        ],
      },
    },
  ],
  simulation: {
    systems: {
      http: [
        { method: 'POST', path: '/wms/api/reservations', latencyMs: 180, respond: (req) => ({ status: 201, body: { reservationId: `RSV-${req.body?.sku ?? 'X'}` } }) },
        { method: 'DELETE', path: '/wms/api/reservations/{reservationId}', latencyMs: 120, respond: { status: 204, body: null } },
        { method: 'POST', path: '/wms/api/reservations/commit', latencyMs: 200, respond: { status: 200, body: { committed: true } } },
      ],
      db: {
        tables: {
          inventory_hold: {
            key: 'hold_id',
            columns: ['hold_id', 'cart_id', 'status', 'expires_at', 'wms_refs', 'committed_at'],
            rows: [
              { hold_id: 'H-3101', cart_id: 'CART-551', status: 'HELD', expires_at: '2026-11-13T10:09:00Z', wms_refs: ['RSV-BOOT-42', 'RSV-SOCK-3P'] },
              { hold_id: 'H-3102', cart_id: 'CART-552', status: 'HELD', expires_at: '2026-11-13T09:51:00Z', wms_refs: ['RSV-JACKET-M', 'RSV-HAT-W'] },
            ],
          },
        },
      },
    },
    tests: [
      {
        name: 'Every line is reserved',
        about: 'Both cart lines are reserved and the hold becomes HELD.',
        trigger: { http: { method: 'POST', path: '/inventory/v1/holds', body: { cartId: 'CART-600', lines: [{ sku: 'TENT-2P', quantity: 1 }, { sku: 'LAMP-LED', quantity: 2 }] } } },
        expect: {
          status: 201,
          calls: [{ method: 'POST', path: '/wms/api/reservations', count: 2 }, { method: 'DELETE', path: '/wms/api/reservations/{reservationId}', count: 0 }],
          db: { inventory_hold: { has: { cart_id: 'CART-600', status: 'HELD' } } },
        },
      },
      {
        name: 'The WMS fails once',
        about: 'A single 503 is retried, so the hold still goes through.',
        trigger: { http: { method: 'POST', path: '/inventory/v1/holds', body: { cartId: 'CART-601', lines: [{ sku: 'TENT-2P', quantity: 1 }, { sku: 'LAMP-LED', quantity: 2 }] } } },
        overrides: { systems: { http: [{ method: 'POST', path: '/wms/api/reservations', responses: [{ status: 503, body: { message: 'busy' } }, { status: 201, body: { reservationId: 'RSV-TENT-2P' } }, { status: 201, body: { reservationId: 'RSV-LAMP-LED' } }] }] } },
        expect: { status: 201, db: { inventory_hold: { has: { cart_id: 'CART-601', status: 'HELD' } } } },
      },
      {
        name: 'The second line is out of stock',
        about: 'The WMS answers 409 for the lamp. That is not retried: the tent is released again and the shop gets 409.',
        trigger: { http: { method: 'POST', path: '/inventory/v1/holds', body: { cartId: 'CART-602', lines: [{ sku: 'TENT-2P', quantity: 1 }, { sku: 'LAMP-LED', quantity: 40 }] } } },
        overrides: { systems: { http: [{ method: 'POST', path: '/wms/api/reservations', responses: [{ status: 201, body: { reservationId: 'RSV-TENT-2P' } }, { status: 409, body: { message: 'Insufficient stock for LAMP-LED' } }] }] } },
        // Two calls only: a 409 is a business answer and is never retried.
        expect: {
          status: 409,
          calls: [{ method: 'POST', path: '/wms/api/reservations', count: 2 }, { method: 'DELETE', path: '/wms/api/reservations/RSV-TENT-2P', count: 1 }],
          db: { inventory_hold: { has: { cart_id: 'CART-602' }, lacks: { cart_id: 'CART-602', status: 'HELD' } } },
        },
      },
      {
        name: 'The WMS stays down',
        about: 'The second line cannot be reserved after the retries, so the first one is released and the shop gets 409.',
        trigger: { http: { method: 'POST', path: '/inventory/v1/holds', body: { cartId: 'CART-603', lines: [{ sku: 'TENT-2P', quantity: 1 }, { sku: 'LAMP-LED', quantity: 2 }] } } },
        overrides: { systems: { http: [{ method: 'POST', path: '/wms/api/reservations', responses: [{ status: 201, body: { reservationId: 'RSV-TENT-2P' } }, { status: 503, body: { message: 'WMS unavailable' } }] }] } },
        expect: {
          status: 409,
          calls: [{ method: 'DELETE', path: '/wms/api/reservations/RSV-TENT-2P', count: 1 }],
          db: { inventory_hold: { lacks: { cart_id: 'CART-603', status: 'HELD' } } },
        },
      },
      {
        name: 'Checkout commits a live hold',
        about: 'The hold has not expired, so it becomes COMMITTED and the WMS is told.',
        trigger: { http: { method: 'POST', path: '/inventory/v1/holds/H-3101/commit' } },
        expect: {
          noError: true,
          calls: [{ method: 'POST', path: '/wms/api/reservations/commit', count: 1 }],
          db: { inventory_hold: { has: { hold_id: 'H-3101', status: 'COMMITTED' } } },
        },
      },
      {
        name: 'Checkout comes after the expiry',
        about: 'The hold expired nine minutes ago, so it must not be committed.',
        trigger: { http: { method: 'POST', path: '/inventory/v1/holds/H-3102/commit' } },
        expect: {
          bodyLacks: '~No listener for endpoint',
          calls: [{ method: 'POST', path: '/wms/api/reservations/commit', count: 0 }],
          db: { inventory_hold: { lacks: { hold_id: 'H-3102', status: 'COMMITTED' } } },
        },
      },
      {
        name: 'The sweeper frees an expired hold',
        about: 'Both reservations of the expired hold are released, and the live hold is left alone.',
        trigger: { schedule: {} },
        expect: {
          calls: [
            { method: 'DELETE', path: '/wms/api/reservations/RSV-JACKET-M', count: 1 },
            { method: 'DELETE', path: '/wms/api/reservations/RSV-HAT-W', count: 1 },
            { method: 'DELETE', path: '/wms/api/reservations/RSV-BOOT-42', count: 0 },
          ],
          db: { inventory_hold: { has: [{ hold_id: 'H-3102', status: 'EXPIRED' }, { hold_id: 'H-3101', status: 'HELD' }] } },
        },
      },
    ],
  },
  referenceFlow: design(
    flow(
      'create-hold',
      source('http-listener', { path: '/inventory/v1/holds', allowedMethods: 'POST' }),
      [
        step('set-variable', { variableName: 'holdId', value: '#[uuid()]' }),
        step('set-variable', { variableName: 'reserved', value: '#[[]]' }),
        step('set-variable', { variableName: 'cart', value: '#[payload]' }),
        step('db-insert', {
          sql: "INSERT INTO inventory_hold (hold_id, cart_id, status, expires_at) VALUES (:holdId, :cartId, 'PENDING', CURRENT_TIMESTAMP + INTERVAL '15' MINUTE)",
        }),
        scope('foreach', { collection: '#[vars.cart.lines]', batchSize: 1 }, [
          scope('until-successful', { maxRetries: 3, millisBetweenRetries: 2000 }, [
            // 409 (out of stock) is let through as a normal answer, so Until Successful does not retry it.
            step('http-request', { method: 'POST', path: '/wms/api/reservations', responseTimeout: 3000, successStatusCodes: '200..299,409' }),
          ]),
          router(
            'choice',
            {},
            [
              route({ expression: '#[attributes.statusCode == 409]' }, [
                step('raise-error', { type: 'APP:OUT_OF_STOCK', description: 'Insufficient stock for a cart line' }),
              ]),
            ],
            { otherwise: [step('set-variable', { variableName: 'reserved', value: '#[vars.reserved << payload.reservationId]' })] },
          ),
        ]),
        step('db-update', {
          sql: "UPDATE inventory_hold SET status = 'HELD', wms_refs = :reserved WHERE hold_id = :holdId",
        }),
        step('set-variable', { variableName: 'httpStatus', value: '201' }),
        step('set-payload', { value: '#[output application/json --- { holdId: vars.holdId, status: "HELD" }]' }),
      ],
      [
        handler('on-error-propagate', { type: 'APP:OUT_OF_STOCK, MULE:RETRY_EXHAUSTED' }, [
          step('flow-ref', { name: 'release-reservations' }),
          step('db-update', { sql: "UPDATE inventory_hold SET status = 'RELEASED' WHERE hold_id = :holdId" }),
          step('set-variable', { variableName: 'httpStatus', value: '409' }),
          step('set-payload', { value: '#[output application/json --- { holdId: vars.holdId, status: "REJECTED", reason: error.description }]' }),
        ]),
      ],
    ),
    subFlow('release-reservations', [
      scope('foreach', { collection: '#[vars.reserved]', batchSize: 1 }, [
        step('set-variable', { variableName: 'reservationId', value: '#[payload]' }),
        scope('try', { transactionalAction: 'INDIFFERENT' }, [
          scope('until-successful', { maxRetries: 3, millisBetweenRetries: 2000 }, [
            step('http-request', { method: 'DELETE', path: '/wms/api/reservations/{reservationId}', responseTimeout: 3000 }),
          ]),
        ], {
          errorHandlers: [
            handler('on-error-continue', { type: 'ANY' }, [
              step('set-payload', { value: '#[output application/json --- { holdId: vars.holdId, reservationId: payload }]' }),
              step('mq-publish', { destination: 'wms-release-retry' }),
            ]),
          ],
        }),
      ]),
    ]),
    flow('expired-hold-sweeper', source('scheduler', { strategy: 'fixed-frequency', frequency: 1, timeUnit: 'MINUTES' }), [
      step('db-select', {
        sql: "SELECT hold_id, wms_refs FROM inventory_hold WHERE status IN ('PENDING', 'HELD') AND expires_at < CURRENT_TIMESTAMP FOR UPDATE SKIP LOCKED",
      }),
      scope('foreach', { collection: '#[payload]', batchSize: 1 }, [
        step('set-variable', { variableName: 'holdId', value: '#[payload.hold_id]' }),
        step('set-variable', { variableName: 'reserved', value: '#[payload.wms_refs default []]' }),
        step('flow-ref', { name: 'release-reservations' }),
        step('db-update', { sql: "UPDATE inventory_hold SET status = 'EXPIRED' WHERE hold_id = :holdId AND status <> 'COMMITTED'" }),
      ]),
    ]),
    flow(
      'commit-hold',
      source('http-listener', { path: '/inventory/v1/holds/{holdId}/commit', allowedMethods: 'POST' }),
      [
        step('set-variable', { variableName: 'holdId', value: '#[attributes.uriParams.holdId]' }),
        step('db-update', {
          sql: "UPDATE inventory_hold SET status = 'COMMITTED' WHERE hold_id = :holdId AND status = 'HELD' AND expires_at > CURRENT_TIMESTAMP",
        }),
        router(
          'choice',
          {},
          [
            route({ expression: '#[payload.affectedRows == 0]' }, [
              step('set-variable', { variableName: 'httpStatus', value: '410' }),
              step('set-payload', { value: '#[output application/json --- { message: "Hold expired or unknown" }]' }),
            ]),
          ],
          {
            otherwise: [
              step('http-request', { method: 'POST', path: '/wms/api/reservations/commit', responseTimeout: 3000 }),
              step('set-payload', { value: '#[output application/json --- { holdId: vars.holdId, status: "COMMITTED" }]' }),
            ],
          },
        ),
      ],
    ),
  ),
  description: `
An online shop reserves stock when a customer enters checkout, so items are not sold twice during payment.

- The cart has 1 to 20 lines; the **Warehouse Management System (WMS)** reserves **one line per call** (\`POST /wms/api/reservations\` → \`reservationId\`, \`409\` if insufficient stock, \`DELETE /wms/api/reservations/{reservationId}\` to release, \`POST /wms/api/reservations/commit\` to confirm at checkout).
- The WMS is flaky: ~2% of calls fail with 503 or time out.
- A hold must be **all or nothing**: if any line cannot be reserved, lines already reserved must be released and the shop gets 409.
- A hold **expires after 15 minutes** if checkout is not completed (abandoned carts, browser closed, Mule restart mid-request). Expired stock must go back on sale within 2 minutes.
- Checkout completion calls a **commit** endpoint; a hold that has already expired must not be committed.
- Peak: 50 holds/s during sales events.

**Facts**
- The shop calls \`POST /inventory/v1/holds\` with \`{ cartId, lines: [{ sku, quantity }] }\` and gets **201** with the \`holdId\`, or **409**. Checkout calls \`POST /inventory/v1/holds/{holdId}/commit\`. A hold that has expired is answered with **410**.
- Holds are kept in the table \`inventory_hold\` with columns \`hold_id\`, \`cart_id\`, \`status\`, \`expires_at\` and \`wms_refs\` (the list of WMS reservation ids of the hold).
- A release that still fails after retries is parked on the Anypoint MQ queue \`wms-release-retry\` for a separate worker.
- A hold's \`status\` is \`PENDING\`, \`HELD\`, \`COMMITTED\`, \`RELEASED\` or \`EXPIRED\`.

**What each system sends back**
- A reservation answers **201** with \`{ "reservationId": "RSV-TENT-2P" }\`. A release answers **204** with no body. A commit answers **200** with \`{ "committed": true }\`.
- The sweeper's select returns a list of rows keyed by the column names as written here: \`[ { "hold_id": "H-3102", "wms_refs": ["RSV-JACKET-M", "RSV-HAT-W"] } ]\`.
- A Database Update answers \`{ "affectedRows": 0 }\` when its \`WHERE\` matched nothing, for example a commit of an expired hold.

**What failures look like**
- Out of stock: the WMS answers **409** with \`{ "message": "Insufficient stock for LAMP-LED" }\`. This is a business answer and must not be retried. Add 409 to the HTTP Request's success status codes, check \`attributes.statusCode\`, and raise your own \`APP:\` error. Release the lines already reserved and answer **409**.
- The WMS is busy: it answers **503** (\`HTTP:SERVICE_UNAVAILABLE\`) or does not answer in time (\`HTTP:TIMEOUT\`). Retry it. When every retry fails, Until Successful raises \`MULE:RETRY_EXHAUSTED\`: release the reserved lines and answer **409**.
- A release that still fails after its retries: publish \`{ holdId, reservationId }\` to \`wms-release-retry\`.

**Design the flow(s):** hold creation, retries, out-of-stock handling, compensation, expiry and commit.
`,
  answerTemplate: `## Hold record and lifecycle

## Reserving lines

## Retries vs business errors

## Releasing on failure

## Expiry sweeper

## Commit
`,
  keyPoints: [
    'Persist the hold (PENDING, expires_at) before calling the WMS so a crash mid-request still leaves something the sweeper can clean up.',
    'Until Successful retries only transient failures; a 409 is treated as a successful HTTP response and turned into APP:OUT_OF_STOCK with Raise Error, so it is not retried.',
    'The error handler calls a release sub-flow that deletes every reservation already made (compensation) and marks the hold RELEASED.',
    'Releases are retried too; one that still fails is published to a retry queue rather than leaking stock.',
    'A Scheduler sweeper releases holds past expires_at; commit uses a conditional UPDATE (status = HELD and not expired) so commit and sweeper cannot both win.',
  ],
  solution: `
**Hold lifecycle:** \`PENDING → HELD → COMMITTED\`, or \`→ RELEASED / EXPIRED\`. The row (with \`expires_at = now + 15 min\`) is inserted **first**.

**create-hold**: \`POST /inventory/v1/holds\`
1. Insert hold row (PENDING).
2. **For Each** line: **Until Successful** (3 × 2 s) around \`POST /reservations\`. Configure the HTTP Request so 409 is not an error (success codes 200..299,409): Until Successful must not burn retries on a business rejection.
3. **Choice**: 409 → **Raise Error** \`APP:OUT_OF_STOCK\`; else append \`reservationId\` to \`vars.reserved\`.
4. Update the hold to HELD with the WMS references → 201.
5. **On Error Propagate** (\`APP:OUT_OF_STOCK, MULE:RETRY_EXHAUSTED\`): flow-ref \`release-reservations\` → mark RELEASED → 409.

**release-reservations** (sub-flow): For Each reserved id → Try → Until Successful \`DELETE /reservations/{id}\`; **On Error Continue** publishes \`{ holdId, reservationId }\` to \`wms-release-retry\` (worker with DLQ) so a failed release is never forgotten.

**expired-hold-sweeper**: Scheduler every minute (primary node) → select expired PENDING/HELD holds (\`FOR UPDATE SKIP LOCKED\` if several replicas run it) → release → EXPIRED.

**commit-hold**: conditional \`UPDATE ... WHERE status = 'HELD' AND expires_at > now\`. 0 rows → **410 Gone** (the shop must re-reserve); 1 row → confirm with the WMS. Because both commit and sweeper use conditional updates, exactly one of them wins a race.
`,
  followUps: [
    {
      q: 'Why not rely on the WMS to expire reservations itself?',
      a: 'If the WMS supports a TTL on reservations, use it. It is the safest. Many legacy WMSs do not, and even then you still need the local hold state to reject late commits and report status.',
    },
    {
      q: 'What exactly does Until Successful retry, and what error do you get at the end?',
      a: 'It re-runs its whole scope on any error until it succeeds or maxRetries is reached, then raises MULE:RETRY_EXHAUSTED rather than the last error type. That is why business errors must not be raised inside it.',
    },
    {
      q: 'How would you reserve 20 lines faster?',
      a: 'Use Parallel For Each with a bounded concurrency (the WMS calls are independent), collecting reservation IDs from the results; compensation then releases whatever succeeded. Or ask for a WMS multi-line endpoint.',
    },
  ],
}
