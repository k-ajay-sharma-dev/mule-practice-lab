import { design, flow, handler, route, router, scope, source, step } from '../../flow/dsl.js'

export default {
  id: 'fl-068',
  category: 'flows',
  title: 'Cold-Chain Temperature Excursions: Oracle Record, TMS Alert with Retries',
  level: 'ADVANCED',
  tags: ['myproject', 'supply-chain', 'cold-chain', 'iot', 'tms', 'activemq', 'jms', 'oracle', 'until-successful'],
  estMinutes: 40,
  flowChecks: [
    {
      label: 'Telemetry readings are consumed from the cold-chain ActiveMQ queue',
      rule: { type: 'source', component: 'jms-listener', where: { destination: 'COLDCHAIN' } },
    },
    {
      label: 'Allowed temperature ranges come from Oracle through a Cache scope',
      rule: { type: 'inside', component: 'db-select', within: 'cache' },
    },
    { label: 'Only out-of-range readings raise an alert (Choice)', rule: { type: 'inside', component: 'until-successful', within: 'choice' } },
    {
      label: 'The excursion is recorded in Oracle (deduplicated per load) before calling the TMS',
      rule: { type: 'before', first: ['db-stored-procedure', 'db-insert', 'db-update'], then: 'until-successful' },
    },
    {
      label: 'One alert per excursion: the alert is sent only when recording the reading says so',
      rule: {
        type: 'any',
        rules: [
          { type: 'before', first: ['db-stored-procedure', 'db-insert', 'db-update'], then: 'choice' },
          { type: 'exists', component: 'idempotent' },
        ],
      },
    },
    { label: 'The TMS alert call is retried with Until Successful', rule: { type: 'inside', component: 'http-request', within: 'until-successful' } },
    {
      label: 'Retries cover a short TMS outage and still leave time to tell QA within 2 minutes (Max retries 2 to 6, 5 to 20 seconds apart)',
      rule: { type: 'exists', component: 'until-successful', where: { maxRetries: { gte: 2, lte: 6 }, millisBetweenRetries: { gte: 5000, lte: 20000 } } },
    },
    {
      label: 'Exhausted retries (MULE:RETRY_EXHAUSTED) are handled in a Try around the retry scope',
      rule: { type: 'inside', component: 'on-error-continue', within: 'try', where: { type: 'RETRY_EXHAUSTED' } },
    },
    {
      label: 'When the TMS stays down the alert is escalated to QA, not lost',
      rule: {
        type: 'inside',
        component: ['jms-publish', 'email-send'],
        within: 'on-error-continue',
        withinWhere: { type: { oneOf: ['RETRY_EXHAUSTED', 'ANY'] } },
      },
    },
    {
      label: 'Once the TMS has the alert, the excursion\'s TMS_ALERT_STATUS is set to SENT',
      rule: { type: 'before', first: 'http-request', then: 'db-update', thenWhere: { sql: 'TMS_ALERT_STATUS' }, outside: true },
    },
    {
      label: 'An in-range reading closes the open excursion (SQL or procedure name with CLOSE, inside a Choice)',
      rule: { type: 'inside', component: ['db-update', 'db-stored-procedure'], where: { sql: 'CLOSE' }, within: 'choice' },
    },
  ],
  simulation: {
    systems: {
      http: [{ method: 'POST', path: '/tms/v1/loads/alerts', respond: { status: 201, body: { alertId: 'TMS-AL-55021', status: 'OPEN' } } }],
      db: {
        tables: {
          PRODUCT_CLASS: {
            key: 'CLASS_CODE',
            rows: [
              { CLASS_CODE: 'VACCINE', MIN_TEMP_C: 2, MAX_TEMP_C: 8, MAX_EXCURSION_MIN: 30 },
              { CLASS_CODE: 'FROZEN', MIN_TEMP_C: -25, MAX_TEMP_C: -18, MAX_EXCURSION_MIN: 60 },
            ],
          },
          SHIPMENT_LOAD: {
            key: 'LOAD_ID',
            rows: [
              { LOAD_ID: 'LD-30417', TMS_LOAD_REF: 'TMS-889201', PRODUCT_CLASS: 'VACCINE', TRAILER_ID: 'TR-0612' },
              { LOAD_ID: 'LD-30422', TMS_LOAD_REF: 'TMS-889240', PRODUCT_CLASS: 'FROZEN', TRAILER_ID: 'TR-0377' },
            ],
          },
          EXCURSION: {
            key: 'EXCURSION_ID',
            rows: [
              { EXCURSION_ID: 9001, LOAD_ID: 'LD-30422', DEVICE_ID: 'DEV-0377-A', STATUS: 'OPEN', OPENED_AT: '2026-11-13T09:41:00Z', LAST_TEMP_C: -14.5, TMS_ALERT_STATUS: 'SENT', TMS_ALERT_AT: '2026-11-13T09:41:20Z', CLOSED_AT: null },
            ],
          },
        },
        // Opens an excursion for the load, or extends the open one. alertNeeded is Y only when it was opened now.
        procedures: {
          'COLDCHAIN_PKG.RECORD_EXCURSION': (args, db) => {
            const rows = db.tables.EXCURSION.rows
            const open = rows.find((r) => r.LOAD_ID === args.loadId && r.STATUS === 'OPEN')
            if (open) {
              open.LAST_TEMP_C = args.tempC
              return { excursionId: open.EXCURSION_ID, alertNeeded: 'N' }
            }
            const id = Math.max(9000, ...rows.map((r) => r.EXCURSION_ID)) + 1
            rows.push({ EXCURSION_ID: id, LOAD_ID: args.loadId, DEVICE_ID: args.deviceId, STATUS: 'OPEN', OPENED_AT: args.readAt, LAST_TEMP_C: args.tempC, TMS_ALERT_STATUS: 'PENDING', TMS_ALERT_AT: null, CLOSED_AT: null })
            return { excursionId: id, alertNeeded: 'Y' }
          },
        },
      },
    },
    tests: [
      {
        name: 'A vaccine load gets too warm',
        about: 'A reading of 11.4 °C on a 2 to 8 °C load opens an excursion, the TMS gets one alert, and the excursion is marked SENT.',
        trigger: { message: { kind: 'jms', destination: 'COLDCHAIN.TELEMETRY', payload: { loadId: 'LD-30417', deviceId: 'DEV-0612-A', tempC: 11.4, lat: 52.37, lon: 4.9, readAt: '2026-11-13T09:59:00Z' } } },
        expect: {
          ack: 'acked',
          calls: [{ method: 'POST', path: '/tms/v1/loads/alerts', count: 1 }],
          db: { EXCURSION: { has: { LOAD_ID: 'LD-30417', STATUS: 'OPEN', TMS_ALERT_STATUS: 'SENT' } } },
        },
      },
      {
        name: 'The excursion goes on',
        about: 'The frozen load is still too warm a minute later. The open excursion was already alerted, so the TMS is not called again.',
        trigger: { message: { kind: 'jms', destination: 'COLDCHAIN.TELEMETRY', payload: { loadId: 'LD-30422', deviceId: 'DEV-0377-A', tempC: -13.9, lat: 51.92, lon: 4.48, readAt: '2026-11-13T09:59:00Z' } } },
        expect: { ack: 'acked', calls: [{ path: '/tms/v1/loads/alerts', count: 0 }], db: { EXCURSION: { count: 1 } } },
      },
      {
        name: 'The TMS answers on a retry',
        about: 'The first alert call gets a 503. The retry gets through, so the alert is marked SENT.',
        trigger: { message: { kind: 'jms', destination: 'COLDCHAIN.TELEMETRY', payload: { loadId: 'LD-30417', deviceId: 'DEV-0612-A', tempC: 9.2, lat: 52.37, lon: 4.9, readAt: '2026-11-13T09:59:00Z' } } },
        overrides: {
          systems: { http: [{ method: 'POST', path: '/tms/v1/loads/alerts', responses: [{ status: 503, body: { message: 'Service Unavailable' } }, { status: 201, body: { alertId: 'TMS-AL-55022', status: 'OPEN' } }] }] },
        },
        expect: {
          ack: 'acked',
          calls: [{ method: 'POST', path: '/tms/v1/loads/alerts', count: 2 }],
          db: { EXCURSION: { has: { LOAD_ID: 'LD-30417', TMS_ALERT_STATUS: 'SENT' } } },
        },
      },
      {
        name: 'The TMS stays down',
        about: 'Every alert call times out. The flow stops retrying in time to tell QA within 2 minutes, and the reading is not redelivered.',
        trigger: { message: { kind: 'jms', destination: 'COLDCHAIN.TELEMETRY', payload: { loadId: 'LD-30417', deviceId: 'DEV-0612-A', tempC: 12.8, lat: 52.37, lon: 4.9, readAt: '2026-11-13T09:59:00Z' } } },
        overrides: { systems: { http: [{ method: 'POST', path: '/tms/v1/loads/alerts', latencyMs: 60000, respond: { status: 201, body: {} } }] } },
        expect: {
          ack: 'acked',
          calls: [{ method: 'POST', path: '/tms/v1/loads/alerts', min: 3 }],
          db: { EXCURSION: { lacks: { LOAD_ID: 'LD-30417', TMS_ALERT_STATUS: 'SENT' } } },
          maxMs: 120000,
        },
      },
      {
        name: 'The load is cold again',
        about: 'An in-range reading of -21 °C closes the open excursion of the frozen load.',
        trigger: { message: { kind: 'jms', destination: 'COLDCHAIN.TELEMETRY', payload: { loadId: 'LD-30422', deviceId: 'DEV-0377-A', tempC: -21, lat: 51.92, lon: 4.48, readAt: '2026-11-13T09:59:00Z' } } },
        expect: { ack: 'acked', calls: [{ path: '/tms/v1/loads/alerts', count: 0 }], db: { EXCURSION: { has: { EXCURSION_ID: 9001, STATUS: 'CLOSED' } } } },
      },
    ],
  },
  optionalSteps: [
    {
      type: 'on-error-propagate',
      why: 'Mule propagates a database error by default, so the reading is redelivered without this handler. It only adds a log line.',
    },
  ],
  referenceFlow: design(
    flow(
      'coldchain-telemetry',
      // Artemis anycast queue fed by the IoT gateway; several consumers, ackMode AUTO.
      source('jms-listener', { destination: 'COLDCHAIN.TELEMETRY', ackMode: 'AUTO', transactionalAction: 'NONE' }),
      [
        step('set-variable', { variableName: 'reading', value: '#[payload]' }),
        scope('cache', { cachingStrategy: 'temp-range-cache' }, [
          // Cache key = loadId; entries expire after 30 min.
          step('db-select', {
            database: 'Oracle',
            sql: 'SELECT l.LOAD_ID, l.TMS_LOAD_REF, pc.MIN_TEMP_C, pc.MAX_TEMP_C, pc.MAX_EXCURSION_MIN\nFROM SHIPMENT_LOAD l\nJOIN PRODUCT_CLASS pc ON pc.CLASS_CODE = l.PRODUCT_CLASS\nWHERE l.LOAD_ID = :loadId',
          }),
        ]),
        step('set-variable', { variableName: 'range', value: '#[payload[0]]' }),
        // The reading again, so the database steps below take :loadId, :tempC and :readAt from it.
        step('set-payload', { value: '#[vars.reading]' }),
        router(
          'choice',
          {},
          [
            route(
              {
                expression:
                  '#[vars.range != null and (vars.reading.tempC < vars.range.MIN_TEMP_C or vars.reading.tempC > vars.range.MAX_TEMP_C)]',
              },
              [
                // Opens an excursion or extends the open one; OUT p_alert_needed = 'Y' only when first opened
                // or when it has lasted longer than MAX_EXCURSION_MIN.
                step('db-stored-procedure', {
                  database: 'Oracle',
                  sql: '{ call COLDCHAIN_PKG.RECORD_EXCURSION(:loadId, :deviceId, :tempC, :readAt, :excursionId, :alertNeeded) }',
                }),
                router(
                  'choice',
                  {},
                  [
                    route({ expression: '#[payload.alertNeeded == "Y"]' }, [
                      step('set-variable', { variableName: 'excursionId', value: '#[payload.excursionId]' }),
                      step('transform', {
                        script:
                          '%dw 2.0\noutput application/json\n---\n{\n  loadReference: vars.range.TMS_LOAD_REF,\n  alertType: "TEMPERATURE_EXCURSION",\n  excursionId: vars.excursionId,\n  deviceId: vars.reading.deviceId,\n  temperatureC: vars.reading.tempC,\n  allowedRange: { min: vars.range.MIN_TEMP_C, max: vars.range.MAX_TEMP_C },\n  observedAt: vars.reading.readAt,\n  location: { lat: vars.reading.lat, lon: vars.reading.lon }\n}',
                      }),
                      scope(
                        'try',
                        { transactionalAction: 'INDIFFERENT' },
                        [
                          scope('until-successful', { maxRetries: 4, millisBetweenRetries: 15000 }, [
                            step('http-request', { method: 'POST', path: '/tms/v1/loads/alerts', responseTimeout: 5000 }),
                          ]),
                          step('db-update', {
                            database: 'Oracle',
                            sql: "UPDATE EXCURSION SET TMS_ALERT_STATUS = 'SENT', TMS_ALERT_AT = SYSTIMESTAMP WHERE EXCURSION_ID = :excursionId",
                          }),
                        ],
                        {
                          errorHandlers: [
                            handler('on-error-continue', { type: 'MULE:RETRY_EXHAUSTED' }, [
                              step('jms-publish', { destination: 'COLDCHAIN.ALERTS.ESCALATION' }),
                              step('email-send', { toAddresses: 'qa-coldchain@example.com', subject: 'TMS unreachable - temperature excursion' }),
                            ]),
                          ],
                        },
                      ),
                    ]),
                  ],
                  { otherwise: [step('logger', { level: 'DEBUG', message: '#["Excursion " ++ (payload.excursionId default "") ++ " already alerted"]' })] },
                ),
              ],
            ),
            route({ expression: '#[vars.range == null]' }, [
              step('logger', { level: 'WARN', message: '#["Reading for unknown load " ++ (vars.reading.loadId default "?")]' }),
            ]),
          ],
          {
            otherwise: [
              // In range: close any open excursion for the load.
              step('db-update', {
                database: 'Oracle',
                sql: "UPDATE EXCURSION SET STATUS = 'CLOSED', CLOSED_AT = :readAt WHERE LOAD_ID = :loadId AND STATUS = 'OPEN'",
              }),
            ],
          },
        ),
      ],
      [
        handler('on-error-propagate', { type: 'DB:CONNECTIVITY' }, [
          step('logger', { level: 'ERROR', message: '#["Oracle unavailable, reading will be redelivered: " ++ error.description]' }),
        ]),
      ],
    ),
  ),
  description: `
A pharma and fresh-food distributor runs **1,200 refrigerated trailers**. Each trailer's IoT gateway sends a reading every 60 s (load ID, device ID, temperature, GPS, timestamp) to the **ActiveMQ Artemis** queue \`COLDCHAIN.TELEMETRY\`, about **20 readings/s**, more when trailers reconnect and flush buffered readings.

- Allowed ranges depend on the **product class** of the load (e.g. 2 to 8 °C for vaccines, −25 to −18 °C for frozen), stored in **Oracle** (\`SHIPMENT_LOAD\`, \`PRODUCT_CLASS\`).
- An out-of-range reading opens an **excursion** in Oracle; further out-of-range readings extend it; an in-range reading closes it.
- The \`EXCURSION\` table has a \`STATUS\` (OPEN or CLOSED) and a \`TMS_ALERT_STATUS\`, which is set to SENT once the TMS has the alert.
- The **TMS** (transport management system) must get **one alert per excursion** (plus a reminder if it lasts longer than the class limit), so dispatch can call the driver. The TMS API is flaky: timeouts and 503s several times a day, for up to a minute.
- If the TMS cannot be reached, **QA must still be told** within 2 minutes.

**Facts**
- A reading is \`{ loadId, deviceId, tempC, lat, lon, readAt }\`.
- \`SHIPMENT_LOAD\` has \`LOAD_ID\`, \`TMS_LOAD_REF\`, \`PRODUCT_CLASS\` and \`TRAILER_ID\`. \`PRODUCT_CLASS\` has \`CLASS_CODE\`, \`MIN_TEMP_C\`, \`MAX_TEMP_C\` and \`MAX_EXCURSION_MIN\`.
- \`EXCURSION\` has \`EXCURSION_ID\`, \`LOAD_ID\`, \`DEVICE_ID\`, \`STATUS\`, \`OPENED_AT\`, \`LAST_TEMP_C\`, \`TMS_ALERT_STATUS\`, \`TMS_ALERT_AT\` and \`CLOSED_AT\`.
- The DBA team provides \`COLDCHAIN_PKG.RECORD_EXCURSION(loadId, deviceId, tempC, readAt, excursionId OUT, alertNeeded OUT)\`. It opens an excursion or extends the open one, and returns \`alertNeeded\` \`Y\` only when an alert is due.
- The TMS alert API is \`POST /tms/v1/loads/alerts\` with \`loadReference\` (the load's \`TMS_LOAD_REF\`), the excursion, the reading and the allowed range. A healthy TMS answers within a second; treat a call that takes more than 5 seconds as failed.
- QA is told on the queue \`COLDCHAIN.ALERTS.ESCALATION\` and by email to \`qa-coldchain@example.com\`.

**Design the flow(s).**

**What each system sends back**
- The range lookup (Database Select joining the two tables) returns a list of rows with upper case column names, for example \`[{ "LOAD_ID": "LD-30417", "TMS_LOAD_REF": "TMS-889201", "MIN_TEMP_C": 2, "MAX_TEMP_C": 8, "MAX_EXCURSION_MIN": 30 }]\`. An unknown load gives an empty list.
- \`RECORD_EXCURSION\` returns its output parameters in \`payload\`: \`{ "excursionId": 9002, "alertNeeded": "Y" }\`.
- The TMS answers **201** with \`{ "alertId": "TMS-AL-55021", "status": "OPEN" }\`.

**What failures look like**
- The TMS answers **503**: the HTTP Request raises \`HTTP:SERVICE_UNAVAILABLE\`. Retry; a later try that gets 201 marks the alert \`SENT\`.
- The TMS does not answer within 5 seconds: \`HTTP:TIMEOUT\`. When every retry fails, Until Successful raises \`MULE:RETRY_EXHAUSTED\`. Tell QA on the queue and by email, leave the alert not \`SENT\`, and finish without error so the reading is not redelivered. All retries together must end well inside 2 minutes.
`,
  answerTemplate: `## Consuming telemetry

## Range lookup

## Excursion detection and de-duplication

## Alerting the TMS with retries

## When the TMS is down
`,
  keyPoints: [
    'JMS listener on the telemetry queue; readings are small and frequent, so per-reading work must be cheap.',
    'Cache scope around the Oracle range lookup (keyed by load) avoids a database query for every reading.',
    'Choice: out of range → record the excursion; unknown load → log; in range → close any open excursion.',
    'A stored procedure records/extends the excursion and returns whether an alert is needed, so one excursion produces one TMS alert, not one per reading.',
    'Until Successful (e.g. 4 retries, 15 s apart) covers short TMS outages; a Try around it catches MULE:RETRY_EXHAUSTED.',
    'On exhaustion, escalate via a JMS escalation queue and email so QA is told even though the TMS is down.',
  ],
  solution: `
1. **JMS On New Message** \`COLDCHAIN.TELEMETRY\` (AUTO ack, several consumers), with **Inbound Content-Type** \`application/json\` if the IoT gateway does not state the message type (the config default is \`*/*\`).
2. **Cache** scope (key: \`loadId\`, TTL 30 min) → **Database Select** load + product-class range. Keep the range in a variable and set the payload back to the reading, so the database steps that follow take the load, device, temperature and time from it.
3. **Choice**
   - **Out of range** → **Stored Procedure** \`COLDCHAIN_PKG.RECORD_EXCURSION\` (IN: load, device, temp, time; OUT: excursionId, alertNeeded). Doing open-or-extend in PL/SQL with a unique "one open excursion per load" constraint makes it safe with several concurrent consumers and with duplicate readings.
     - **Choice** \`alertNeeded == "Y"\` → Transform alert JSON → **Try** { **Until Successful** (4 × 15 s) → **HTTP Request** POST TMS alert → **Database Update** \`TMS_ALERT_STATUS = 'SENT'\` }.
     - Try's **On Error Continue** \`MULE:RETRY_EXHAUSTED\` → **JMS Publish** to \`COLDCHAIN.ALERTS.ESCALATION\` (a retry flow keeps trying the TMS later) and **Email** QA.
   - **Unknown load** → log (or park).
   - **Otherwise** (in range) → close the open excursion.
4. \`DB:CONNECTIVITY\` → propagate so the reading is redelivered by the broker.

**Why not retry by redelivering the reading?** The excursion is already recorded; redelivery would re-run the whole flow and block the consumer. Retrying only the HTTP call is cheaper, and the escalation queue keeps the alert durable.

**Timing:** 4 waits × 15 s + 5 attempts × 5 s timeout ≈ 85 s worst case, inside the 2-minute QA requirement. Until Successful blocks that consumer thread while waiting, so allow enough consumers for bursts.
`,
  followUps: [
    {
      q: 'Readings can arrive out of order when a trailer flushes its buffer. What breaks?',
      a: 'An old in-range reading could close an excursion opened by a newer one. The procedure should compare the reading timestamp with the excursion’s last reading and ignore older ones.',
    },
    {
      q: 'Why use a Try around Until Successful rather than an error handler on the flow?',
      a: 'The flow-level handler would end the whole flow; the Try scopes the fallback to the TMS call only and lets the flow complete normally, so the message is acknowledged.',
    },
    {
      q: 'How would you avoid flooding Oracle with 20 inserts/s for in-range readings?',
      a: 'No reading is inserted: in-range readings only run an indexed close UPDATE that usually matches nothing (or skip it by caching which loads have an open excursion). Raw readings go to a time-series store or data lake via a separate consumer, not the transactional database.',
    },
  ],
}
