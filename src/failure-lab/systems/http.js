// HTTP failures: what goes wrong when a Mule app calls a partner REST API with the HTTP requester (or exposes one with
// the HTTP listener), and the change to the flow or the configuration that stops it for good.
// The shape of a failure is documented at the top of systems/sftp.js.

const BAYLINE = `<http:request-config name="Bayline_API">
  <http:request-connection protocol="HTTPS"
      host="\${bayline.host}" port="443"/>
</http:request-config>`

export default [
  {
    id: 'http-response-timeout',
    title: 'Slow partner API hits the 10 second default',
    severity: 'P2',
    error: "HTTP:TIMEOUT: HTTP POST on resource 'https://api.bayline.example.com/v2/rates' failed: Timeout exceeded",
    symptom: 'At month end the carrier rate API answers in 12 to 25 seconds. Mule gives up at 10 and the quote screen shows an error.',
    story:
      'shipments-papi asks Bayline Carriers for a freight rate each time a Pelican Wholesale buyer opens the quote screen. Bayline reprices its whole network at month end, and tonight its rate API takes 12 to 25 seconds. Every quote that takes longer than 10 seconds fails with HTTP:TIMEOUT. Bayline says their side answered every call.',
    app: 'shipments-papi',
    flow: {
      name: 'post-quotes-flow',
      steps: [
        ['src', 'HTTP Listener', 'POST /api/quotes'],
        ['map', 'Transform Message', 'quote request to Bayline rate request'],
        ['call', 'HTTP Request', 'POST /v2/rates, no responseTimeout set'],
        ['resp', 'Transform Message', 'Bayline rate to quote response'],
      ],
      handler: ['On Error Propagate', 'ANY: 500 to the caller'],
      after: [
        ['src', 'HTTP Listener', 'POST /api/quotes'],
        ['map', 'Transform Message', 'quote request to Bayline rate request'],
        ['call', 'HTTP Request', 'POST /v2/rates, responseTimeout 45 s from properties'],
        ['resp', 'Transform Message', 'Bayline rate to quote response'],
      ],
    },
    failAt: 'call',
    metrics: [
      { id: 'timeouts', label: 'Quotes failed with HTTP:TIMEOUT', start: 46, broken: 2, patched: 0, fixed: 0 },
      { id: 'answered', label: 'Quotes answered', start: 120, broken: 0.5, patched: 3, fixed: 3 },
    ],
    logs: {
      start: [
        ['ERROR', "post-quotes-flow: HTTP:TIMEOUT HTTP POST on resource 'https://api.bayline.example.com/v2/rates' failed: Timeout exceeded"],
        ['WARN', 'post-quotes-flow: 500 returned to the quote screen after 10002 ms'],
      ],
      broken: [
        ['ERROR', 'post-quotes-flow: HTTP:TIMEOUT on POST /v2/rates after 10000 ms, quote Q-{n} failed'],
        ['INFO', 'post-quotes-flow: quote Q-{n} answered in 8410 ms'],
        ['ERROR', 'post-quotes-flow: HTTP:TIMEOUT on POST /v2/rates after 10000 ms, quote Q-{n} failed'],
      ],
      patched: [['INFO', 'post-quotes-flow: quote Q-{n} answered in 2210 ms']],
      fixed: [['INFO', 'post-quotes-flow: quote Q-{n} answered in {n} ms']],
    },
    evidence: [
      { title: 'Bayline API status page', text: 'Month-end repricing: 01:30 to 03:00\n/v2/rates p50 9.8 s, p95 24.1 s\nAll requests answered, 0 errors' },
      { title: 'Anypoint Monitoring: shipments-papi, POST /api/quotes', text: 'Requests last hour: 166\nFailed: 46 (all HTTP:TIMEOUT)\nSlowest successful call: 9.97 s' },
      { title: 'The request in shipments.xml', text: '<http:request method="POST" config-ref="Bayline_API"\n    path="/v2/rates"/>' },
    ],
    quick: {
      options: [
        { label: 'Tell the buyers to retry quotes after 03:00, when the Bayline repricing ends', ok: true, note: 'Bayline is back to 2 seconds after 03:00 and the quotes go through. Next month end the same calls time out again.', log: [['INFO', 'Bayline: month-end repricing finished, /v2/rates p95 2.4 s']] },
        { label: 'Restart shipments-papi', ok: false, note: 'The timeout is in the request, not in a stuck app. After the restart the first slow answer fails at 10 seconds again.', log: [['INFO', 'Application restarted'], ['ERROR', 'post-quotes-flow: HTTP:TIMEOUT on POST /v2/rates after 10000 ms']] },
        { label: 'Scale shipments-papi to 2 workers', ok: false, note: 'More workers send more calls to the same slow API. Each call still gives up after 10 seconds.', log: [['INFO', 'Scaling shipments-papi to 2 workers'], ['ERROR', 'post-quotes-flow: HTTP:TIMEOUT on POST /v2/rates after 10000 ms']] },
      ],
      relapse: 10,
      back: [['INFO', 'Bayline: month-end repricing started, /v2/rates p95 22.8 s'], ['ERROR', 'post-quotes-flow: HTTP:TIMEOUT on POST /v2/rates after 10000 ms, the 10 second default is still in place']],
    },
    permanent: {
      file: 'src/main/mule/shipments.xml',
      where: 'Anypoint Studio: the HTTP Request to Bayline in post-quotes-flow, Response tab, plus config.yaml',
      lang: 'xml',
      before: `${BAYLINE}

<http:request method="POST" config-ref="Bayline_API"
    path="/v2/rates"/>`,
      options: [
        {
          label: 'Set responseTimeout on the request from a property, 45 seconds',
          ok: true,
          note: 'With no responseTimeout the requester waits 10 seconds. A property (bayline.responseTimeout: "45000" in config.yaml) covers the agreed worst case of 30 seconds with room to spare, and each environment can change it without a code change. The quote screen and any API gateway in front must allow more than 45 seconds too.',
          after: `${BAYLINE}

<!-- config.yaml: bayline.responseTimeout: "45000" -->
<http:request method="POST" config-ref="Bayline_API"
    path="/v2/rates"
    responseTimeout="\${bayline.responseTimeout}"/>`,
        },
        {
          label: 'Wrap the request in until-successful with 3 retries',
          ok: false,
          note: 'Every try still gives up after 10 seconds. The buyer waits 40 seconds for the same error, and Bayline computes the same rate four times on its busiest night.',
          after: `${BAYLINE}

<until-successful maxRetries="3" millisBetweenRetries="1000">
  <http:request method="POST" config-ref="Bayline_API"
      path="/v2/rates"/>
</until-successful>`,
        },
        {
          label: 'Set connectionIdleTimeout to 60000 on the connection',
          ok: false,
          note: 'connectionIdleTimeout is how long an unused connection stays in the pool. It has nothing to do with how long a request waits for an answer.',
          after: `<http:request-config name="Bayline_API">
  <http:request-connection protocol="HTTPS"
      host="\${bayline.host}" port="443"
      connectionIdleTimeout="60000"/>
</http:request-config>

<http:request method="POST" config-ref="Bayline_API"
    path="/v2/rates"/>`,
        },
        {
          label: 'Set responseTimeout="-1" so the request never times out',
          ok: false,
          note: 'A request with no limit holds a thread for as long as Bayline takes. If Bayline hangs, every quote thread waits forever and the whole API stops answering.',
          after: `${BAYLINE}

<http:request method="POST" config-ref="Bayline_API"
    path="/v2/rates" responseTimeout="-1"/>`,
        },
      ],
    },
    retest: [
      ['INFO', 'Bayline: month-end repricing started, /v2/rates p95 22.8 s'],
      ['INFO', 'post-quotes-flow: quote Q-{n} answered in 21950 ms'],
      ['INFO', 'post-quotes-flow: quote Q-{n} answered in 17330 ms, 0 timeouts at month end'],
    ],
    cause: 'The HTTP Request has no responseTimeout, so it uses the 10 second default. The Bayline rate API is slower than that at month end, so Mule gives up on calls that Bayline would have answered.',
    runbook: {
      quick: 'Wait for the partner peak to end and ask the users to retry, or move the work to a quieter hour.',
      permanent: 'Set responseTimeout on the http:request from a property, sized from the partner SLA (worst case plus a margin). Check that every layer in front (the client, the API gateway, the load balancer) waits longer than that.',
      where: ['src/main/mule/shipments.xml: responseTimeout on the http:request to Bayline', 'src/main/resources/config.yaml: bayline.responseTimeout'],
      prevent: ['Write the partner response time SLA in the interface agreement and size the timeout from it', 'Alert on the p95 response time of each partner call, not only on errors'],
    },
  },

  {
    id: 'http-pool-exhausted',
    title: 'Two connections for forty calls a second',
    severity: 'P1',
    error: "HTTP:TIMEOUT: HTTP GET on resource 'https://inventory-sapi.example.com/api/stock' failed: Timeout exceeded",
    symptom: 'At peak, orders-papi times out on inventory-sapi while inventory-sapi sits at 15% CPU and answers in 80 ms.',
    story:
      'orders-papi checks stock in inventory-sapi for every order line on the Northwind Supplies web shop. Today is the spring sale, with about 40 calls a second. orders-papi answers in 10 seconds or fails with HTTP:TIMEOUT, but inventory-sapi says it is idle. The request config was copied from a dev template last sprint.',
    app: 'orders-papi',
    flow: {
      name: 'post-orders-flow',
      steps: [
        ['src', 'HTTP Listener', 'POST /api/orders'],
        ['each', 'For Each', 'every order line'],
        ['call', 'HTTP Request', 'GET inventory-sapi /api/stock, maxConnections 2'],
        ['save', 'Database Insert', 'ORDERS'],
      ],
      handler: ['On Error Propagate', 'ANY: 500 to the web shop'],
      after: [
        ['src', 'HTTP Listener', 'POST /api/orders'],
        ['each', 'For Each', 'every order line'],
        ['call', 'HTTP Request', 'GET inventory-sapi /api/stock, maxConnections 50'],
        ['save', 'Database Insert', 'ORDERS'],
      ],
    },
    failAt: 'call',
    metrics: [
      { id: 'queued', label: 'Requests waiting for a connection', start: 140, broken: 12, patched: -15, fixed: -30 },
      { id: 'timeouts', label: 'Timeouts per minute', start: 18, broken: 1, patched: -2, fixed: -4 },
      { id: 'rate', label: 'Calls to inventory-sapi per second', start: 22, broken: 0, patched: 3, fixed: 6, max: 40 },
    ],
    logs: {
      start: [
        ['ERROR', "post-orders-flow: HTTP:TIMEOUT HTTP GET on resource 'https://inventory-sapi.example.com/api/stock' failed: Timeout exceeded"],
        ['WARN', 'post-orders-flow: order ORD-{n} failed after 10004 ms'],
      ],
      broken: [
        ['DEBUG', 'Inventory_API: 2 of 2 connections busy, request waiting'],
        ['ERROR', 'post-orders-flow: HTTP:TIMEOUT on GET /api/stock, order ORD-{n} failed'],
        ['INFO', 'post-orders-flow: order ORD-{n} saved in 9120 ms'],
      ],
      patched: [['INFO', 'post-orders-flow: order ORD-{n} saved in 2400 ms']],
      fixed: [['INFO', 'post-orders-flow: order ORD-{n} saved in 210 ms']],
    },
    evidence: [
      { title: 'Anypoint Monitoring: inventory-sapi', text: 'CPU 15%\nRequests per second: 22\nAverage response time: 80 ms\nSpike control policy: 60 concurrent requests per client' },
      { title: 'Anypoint Monitoring: orders-papi', text: 'POST /api/orders p95: 9.8 s\nErrors: HTTP:TIMEOUT 18 per minute\nOpen connections to inventory-sapi: 2' },
      { title: 'The config in global.xml', text: '<http:request-config name="Inventory_API">\n  <http:request-connection protocol="HTTPS"\n      host="${inventory.host}" port="443"\n      maxConnections="2" connectionIdleTimeout="30000"/>\n</http:request-config>' },
    ],
    quick: {
      options: [
        { label: 'Scale orders-papi from 1 to 3 replicas', ok: true, note: 'Each replica has its own pool of 2, so there are 6 connections and the queue drains. It costs three times as much, and the next traffic peak fills 6 as well.', log: [['INFO', 'Scaling orders-papi to 3 replicas'], ['INFO', 'Inventory_API: 6 connections open across replicas']] },
        { label: 'Scale inventory-sapi to 4 workers', ok: false, note: 'inventory-sapi is idle. The calls wait inside orders-papi for one of its 2 connections and never reach inventory-sapi.', log: [['INFO', 'Scaling inventory-sapi to 4 workers'], ['DEBUG', 'Inventory_API: 2 of 2 connections busy, request waiting']] },
        { label: 'Restart orders-papi', ok: false, note: 'The queue empties for a minute. The pool is still 2 connections and fills again with the next orders.', log: [['INFO', 'Application restarted'], ['DEBUG', 'Inventory_API: 2 of 2 connections busy, request waiting']] },
      ],
      relapse: 10,
      back: [['INFO', 'Web shop: sale banner sent to all customers, traffic doubled'], ['DEBUG', 'Inventory_API: 6 of 6 connections busy, request waiting'], ['ERROR', 'post-orders-flow: HTTP:TIMEOUT on GET /api/stock']],
    },
    permanent: {
      file: 'src/main/mule/global.xml',
      where: 'Anypoint Studio: the Inventory_API HTTP Request configuration, Connection tab, plus config.yaml',
      lang: 'xml',
      before: `<http:request-config name="Inventory_API">
  <http:request-connection protocol="HTTPS"
      host="\${inventory.host}" port="443"
      maxConnections="2" connectionIdleTimeout="30000"/>
</http:request-config>`,
      options: [
        {
          label: 'Size maxConnections from a property, 50, under the inventory-sapi limit of 60',
          ok: true,
          note: 'At 40 calls a second and 80 ms each, about 4 calls are in flight on average and a few dozen at a burst. A pool of 50 covers that and stays under the spike control limit of 60 on inventory-sapi. A property lets each environment match the API it calls.',
          after: `<!-- config.yaml: inventory.maxConnections: "50" -->
<http:request-config name="Inventory_API">
  <http:request-connection protocol="HTTPS"
      host="\${inventory.host}" port="443"
      maxConnections="\${inventory.maxConnections}"
      connectionIdleTimeout="30000"/>
</http:request-config>`,
        },
        {
          label: 'Set maxConnections="-1" so there is no limit',
          ok: false,
          note: 'With no limit a burst opens hundreds of connections. inventory-sapi allows 60 concurrent requests per client, so the timeouts become 429 errors from its spike control policy.',
          after: `<http:request-config name="Inventory_API">
  <http:request-connection protocol="HTTPS"
      host="\${inventory.host}" port="443"
      maxConnections="-1" connectionIdleTimeout="30000"/>
</http:request-config>`,
        },
        {
          label: 'Set usePersistentConnections="false"',
          ok: false,
          note: 'Every call then opens a new TLS connection and closes it. The pool is still 2 wide, and each call is slower because of the handshake.',
          after: `<http:request-config name="Inventory_API">
  <http:request-connection protocol="HTTPS"
      host="\${inventory.host}" port="443"
      maxConnections="2" usePersistentConnections="false"/>
</http:request-config>`,
        },
        {
          label: 'Raise responseTimeout on the request to 60 seconds',
          ok: false,
          note: 'The calls wait longer in the queue for one of the 2 connections. The web shop gives up after 15 seconds anyway.',
          after: `<http:request-config name="Inventory_API">
  <http:request-connection protocol="HTTPS"
      host="\${inventory.host}" port="443"
      maxConnections="2" connectionIdleTimeout="30000"/>
</http:request-config>

<http:request method="GET" config-ref="Inventory_API"
    path="/api/stock" responseTimeout="60000"/>`,
        },
      ],
    },
    retest: [
      ['INFO', 'Web shop: sale banner sent to all customers, traffic doubled'],
      ['DEBUG', 'Inventory_API: 31 of 50 connections busy'],
      ['INFO', 'post-orders-flow: 80 calls a second to inventory-sapi, p95 240 ms, 0 timeouts'],
    ],
    cause: 'maxConnections="2" came from a dev template. Under load the calls queue inside orders-papi for one of the two connections, and the time spent in the queue counts toward the 10 second response timeout. inventory-sapi never sees most of the traffic.',
    runbook: {
      quick: 'Add replicas to the calling app to get more connections for tonight.',
      permanent: 'Set maxConnections from a property, sized from the call rate times the response time with room for bursts, and below the concurrency limit of the API you call.',
      where: ['src/main/mule/global.xml: maxConnections on the http:request-connection of Inventory_API', 'src/main/resources/config.yaml: inventory.maxConnections per environment'],
      prevent: ['Remove dev values from the project template and review connection settings in code review', 'Load test at twice the expected peak before a sale'],
    },
  },

  {
    id: 'http-429-no-backoff',
    title: 'Retries hammer a rate limited API',
    severity: 'P2',
    error: 'HTTP:TOO_MANY_REQUESTS: 429 Too Many Requests (Retry-After: 30)',
    symptom: 'The carrier allows 10 calls a second. Mule retries every 200 ms in 200 threads and the carrier blocks the client.',
    story:
      'tracking-sync sends parcel tracking events to Bayline Carriers. Every minute a scheduler reads up to 2,000 events from TRACKING_QUEUE and posts them in a Parallel For Each, with until-successful around the call. Bayline allows 10 calls a second per client. Tonight the backlog was large, Bayline answered 429, the retries made it worse, and at 02:10 Bayline blocked the client for an hour.',
    app: 'tracking-sync',
    flow: {
      name: 'push-tracking-flow',
      steps: [
        ['src', 'Scheduler', 'every 60 s'],
        ['read', 'Database Select', 'TRACKING_QUEUE, 2000 rows'],
        ['each', 'Parallel For Each', 'no maxConcurrency'],
        ['call', 'Until Successful + HTTP Request', 'POST /v1/tracking-events, 10 retries every 200 ms'],
      ],
      handler: ['On Error Propagate', 'ANY'],
      after: [
        ['src', 'Scheduler', 'every 60 s'],
        ['read', 'Database Select', 'TRACKING_QUEUE, 2000 rows'],
        ['each', 'Parallel For Each', 'maxConcurrency 4'],
        ['call', 'Until Successful + HTTP Request', 'POST /v1/tracking-events, 5 retries every 20 s'],
      ],
    },
    failAt: 'call',
    metrics: [
      { id: 'waiting', label: 'Events waiting in TRACKING_QUEUE', start: 4200, broken: 150, patched: -120, fixed: -200 },
      { id: 'rejected', label: '429 answers per minute', start: 380, broken: 25, patched: -60, fixed: -100 },
    ],
    logs: {
      start: [
        ['ERROR', 'push-tracking-flow: HTTP:TOO_MANY_REQUESTS 429 Too Many Requests, Retry-After: 30'],
        ['ERROR', 'push-tracking-flow: HTTP:FORBIDDEN 403 client tracking-sync blocked until 03:10 (rate limit abuse)'],
      ],
      broken: [
        ['WARN', 'push-tracking-flow: until-successful retry {n} of 10 after 200 ms'],
        ['ERROR', 'push-tracking-flow: HTTP:TOO_MANY_REQUESTS 429 on event EV-{n}'],
        ['ERROR', 'push-tracking-flow: HTTP:FORBIDDEN 403 client blocked'],
      ],
      patched: [['INFO', 'push-tracking-flow: event EV-{n} accepted (202)']],
      fixed: [['INFO', 'push-tracking-flow: event EV-{n} accepted (202), 8 calls a second']],
    },
    evidence: [
      { title: 'Bayline developer portal: rate limits', text: 'POST /v1/tracking-events\nLimit: 10 requests per second per client id\nOver the limit: 429 with Retry-After in seconds\nRepeated calls during Retry-After: client blocked for 60 minutes' },
      { title: 'Anypoint Monitoring: tracking-sync, last 15 minutes', text: 'Calls to Bayline: 41,200\nAnswered 202: 2,950\nAnswered 429: 37,600\nAnswered 403: 650' },
      { title: 'The loop in tracking-sync.xml', text: '<parallel-foreach collection="#[payload]">\n  <until-successful maxRetries="10" millisBetweenRetries="200">\n    <http:request method="POST" config-ref="Bayline_API"\n        path="/v1/tracking-events"/>\n  </until-successful>\n</parallel-foreach>' },
    ],
    quick: {
      options: [
        { label: 'Stop the scheduler, ask Bayline to lift the block, then start it again', ok: true, note: 'With the block lifted and the scheduler paused for a while, the next runs get through the backlog. The loop still has no limit, so the next large backlog trips the limit again.', log: [['INFO', 'Runtime Manager: scheduler of push-tracking-flow stopped'], ['INFO', 'Bayline: block on client tracking-sync lifted'], ['INFO', 'Runtime Manager: scheduler of push-tracking-flow started']] },
        { label: 'Restart tracking-sync', ok: false, note: 'The client is blocked at Bayline for an hour. A restart sends the same 2,000 calls into the block.', log: [['INFO', 'Application restarted'], ['ERROR', 'push-tracking-flow: HTTP:FORBIDDEN 403 client blocked']] },
        { label: 'Create a second client id at Bayline and switch to it', ok: false, note: 'It works for a few minutes, then the new client is blocked too. Bayline may treat it as abuse and block both.' },
      ],
      relapse: 10,
      back: [['WARN', 'TRACKING_QUEUE: morning peak, 3,800 events waiting'], ['ERROR', 'push-tracking-flow: HTTP:TOO_MANY_REQUESTS 429, until-successful retries every 200 ms in every thread']],
    },
    permanent: {
      file: 'src/main/mule/tracking-sync.xml',
      where: 'Anypoint Studio: the Parallel For Each and the Until Successful in push-tracking-flow, plus config.yaml',
      lang: 'xml',
      before: `<parallel-foreach collection="#[payload]">
  <until-successful maxRetries="10" millisBetweenRetries="200">
    <http:request method="POST" config-ref="Bayline_API"
        path="/v1/tracking-events"/>
  </until-successful>
</parallel-foreach>`,
      options: [
        {
          label: 'Cap the loop at 4 calls in flight and wait 20 seconds between retries',
          ok: true,
          note: 'At about 450 ms a call, 4 in flight is about 8 calls a second, under the limit of 10. A 429 waits 20 seconds, longer than the Retry-After Bayline sends, and a 400 for a bad event is parked in place of being retried. Events left after 5 tries stay in TRACKING_QUEUE for the next run.',
          after: `<!-- config.yaml: bayline.maxInFlight: "4", bayline.retryWaitMs: "20000" -->
<parallel-foreach collection="#[payload]"
    maxConcurrency="\${bayline.maxInFlight}">
  <until-successful maxRetries="5"
      millisBetweenRetries="\${bayline.retryWaitMs}">
    <try>
      <http:request method="POST" config-ref="Bayline_API"
          path="/v1/tracking-events"/>
      <error-handler>
        <on-error-continue type="HTTP:BAD_REQUEST">
          <flow-ref name="park-rejected-event"/>
        </on-error-continue>
      </error-handler>
    </try>
  </until-successful>
</parallel-foreach>`,
        },
        {
          label: 'Raise millisBetweenRetries to 2000 and keep the loop as it is',
          ok: false,
          note: 'All 200 threads wait 2 seconds and then retry together. Each wave is still 200 calls in one moment, 20 times the limit.',
          after: `<parallel-foreach collection="#[payload]">
  <until-successful maxRetries="10" millisBetweenRetries="2000">
    <http:request method="POST" config-ref="Bayline_API"
        path="/v1/tracking-events"/>
  </until-successful>
</parallel-foreach>`,
        },
        {
          label: 'Accept 429 as a success status so the loop stops failing',
          ok: false,
          note: 'The errors stop and the events are deleted from TRACKING_QUEUE as sent. Bayline never got them, so parcels show no tracking.',
          after: `<parallel-foreach collection="#[payload]">
  <until-successful maxRetries="10" millisBetweenRetries="200">
    <http:request method="POST" config-ref="Bayline_API"
        path="/v1/tracking-events">
      <http:response-validator>
        <http:success-status-code-validator values="200..299,429"/>
      </http:response-validator>
    </http:request>
  </until-successful>
</parallel-foreach>`,
        },
      ],
    },
    retest: [
      ['WARN', 'TRACKING_QUEUE: morning peak, 3,800 events waiting'],
      ['WARN', 'push-tracking-flow: HTTP:TOO_MANY_REQUESTS 429 on event EV-{n}, retry in 20000 ms'],
      ['INFO', 'push-tracking-flow: backlog sent at 8 calls a second, 2 answers of 429 in the hour, client not blocked'],
    ],
    cause: 'The Parallel For Each has no maxConcurrency, so it posts as many events at once as it has threads. Every 429 is retried after 200 ms in every thread at the same time, so the retries add load to an API that asked the client to slow down, until Bayline blocks it.',
    runbook: {
      quick: 'Stop the sender, ask the partner to lift the block, and start again once the backlog can go out slowly.',
      permanent: 'Limit the rate on the caller side (maxConcurrency on Parallel For Each sized from the partner limit) and retry a 429 or 503 only after a wait longer than Retry-After. Do not retry a 4xx that will never succeed.',
      where: ['src/main/mule/tracking-sync.xml: maxConcurrency of parallel-foreach and millisBetweenRetries of until-successful', 'src/main/resources/config.yaml: bayline.maxInFlight and bayline.retryWaitMs'],
      prevent: ['Record each partner rate limit in the interface agreement and in config.yaml', 'Alert on the count of 429 answers, not only on failed events'],
    },
  },

  {
    id: 'http-post-duplicates',
    title: 'A retried POST creates the order twice',
    severity: 'P2',
    error: 'No error: HTTP:TIMEOUT was retried, and the supplier created the order on each try',
    symptom: 'Northwind Supplies ships some orders two or three times. The Mule log shows a timeout and then a success.',
    story:
      'orders-papi sends each Pelican Wholesale purchase order to Northwind Supplies with POST /orders, inside until-successful with 3 retries. Northwind is slow at night and sometimes answers after 12 seconds. Mule times out at 10, retries, and Northwind creates a second order for the same purchase order. This week 37 orders were shipped twice.',
    app: 'orders-papi',
    flow: {
      name: 'send-po-flow',
      steps: [
        ['src', 'Anypoint MQ Subscriber', 'purchase-orders queue'],
        ['map', 'Transform Message', 'PO to Northwind order'],
        ['call', 'Until Successful + HTTP Request', 'POST /orders, 3 retries'],
        ['save', 'Database Update', 'PURCHASE_ORDERS status SENT'],
      ],
      handler: ['On Error Propagate', 'ANY: message back to the queue'],
      after: [
        ['src', 'Anypoint MQ Subscriber', 'purchase-orders queue'],
        ['map', 'Transform Message', 'PO to Northwind order'],
        ['call', 'Until Successful + HTTP Request', 'POST /orders, Idempotency-Key = PO number'],
        ['save', 'Database Update', 'PURCHASE_ORDERS status SENT'],
      ],
    },
    failAt: 'call',
    metrics: [
      { id: 'sent', label: 'Purchase orders sent', start: 410, broken: 2, patched: 2, fixed: 2 },
      { id: 'dupes', label: 'Duplicate orders at Northwind', start: 37, broken: 0.5, patched: 0, fixed: 0 },
      { id: 'caught', label: 'Repeats answered from the idempotency key', start: 0, broken: 0, patched: 0, fixed: 0, retest: 1 },
    ],
    logs: {
      start: [
        ['ERROR', 'send-po-flow: HTTP:TIMEOUT POST /orders after 10000 ms, PO-{n}'],
        ['WARN', 'send-po-flow: until-successful retry 1 of 3'],
        ['INFO', 'send-po-flow: PO-{n} accepted, Northwind order NW-88213'],
      ],
      broken: [
        ['INFO', 'send-po-flow: PO-{n} accepted (201)'],
        ['ERROR', 'send-po-flow: HTTP:TIMEOUT POST /orders after 10000 ms, PO-{n}, retrying'],
        ['INFO', 'send-po-flow: PO-{n} accepted (201) on retry, Northwind already created it on the first try'],
      ],
      patched: [['INFO', 'send-po-flow: PO-{n} accepted (201)']],
      fixed: [['INFO', 'send-po-flow: PO-{n} accepted (201), Idempotency-Key PO-{n}']],
    },
    evidence: [
      { title: 'Northwind order report for PO-4471', text: 'NW-88207  PO-4471  created 01:12:04  qty 40\nNW-88213  PO-4471  created 01:12:19  qty 40' },
      { title: 'Northwind API guide: POST /orders', text: 'Send an Idempotency-Key header (max 64 chars).\nA repeat with the same key within 24 hours returns the first response (201)\nand creates nothing new.' },
      { title: 'The call in send-po.xml', text: '<until-successful maxRetries="${northwind.maxRetries}" millisBetweenRetries="5000">\n  <http:request method="POST" config-ref="Northwind_API" path="/orders"/>\n</until-successful>' },
    ],
    quick: {
      options: [
        { label: 'Set northwind.maxRetries to 0 in Runtime Manager and ask Northwind to cancel the 37 duplicates', ok: true, note: 'No retry, no second order. The duplicates are cancelled before they ship. But the first network blip now fails the PO with nobody to resend it, and someone will turn the retries back on.', log: [['INFO', 'Runtime Manager: northwind.maxRetries set to 0, app restarted'], ['INFO', 'Northwind: 37 duplicate orders cancelled']] },
        { label: 'Delete the duplicate rows from PURCHASE_ORDERS', ok: false, note: 'Our table has one row per PO and is right. The duplicates are at Northwind, and they still ship.' },
        { label: 'Restart orders-papi', ok: false, note: 'The next slow answer is retried in the same way and creates another duplicate.', log: [['INFO', 'Application restarted'], ['ERROR', 'send-po-flow: HTTP:TIMEOUT POST /orders after 10000 ms, retrying']] },
      ],
      relapse: 10,
      back: [['WARN', 'northwind.maxRetries set back to 3: a network blip failed 6 POs with no retry'], ['INFO', 'send-po-flow: PO-{n} accepted on retry, Northwind already created it on the first try']],
    },
    permanent: {
      file: 'src/main/mule/send-po.xml',
      where: 'Anypoint Studio: the HTTP Request to Northwind in send-po-flow, Headers tab',
      lang: 'xml',
      before: `<until-successful maxRetries="\${northwind.maxRetries}"
    millisBetweenRetries="5000">
  <http:request method="POST" config-ref="Northwind_API"
      path="/orders"/>
</until-successful>`,
      options: [
        {
          label: 'Send the PO number as Idempotency-Key on every try',
          ok: true,
          note: 'The key is the same on the first call and on each retry, so Northwind creates the order once and answers the repeats with the first 201. The retry stays, so a network blip is still recovered. The key comes from the business data, not from a new random id per try.',
          after: `<until-successful maxRetries="\${northwind.maxRetries}"
    millisBetweenRetries="5000">
  <http:request method="POST" config-ref="Northwind_API"
      path="/orders">
    <http:headers>#[{
      'Idempotency-Key': vars.poNumber
    }]</http:headers>
  </http:request>
</until-successful>`,
        },
        {
          label: 'Remove until-successful so a POST is never retried',
          ok: false,
          note: 'No duplicates, but every timeout and connection reset now fails the PO. The message goes back to the queue and is sent again anyway, so the duplicates come back through redelivery.',
          after: `<http:request method="POST" config-ref="Northwind_API"
    path="/orders"/>`,
        },
        {
          label: 'Wait 30 seconds between retries',
          ok: false,
          note: 'The first try already created the order. A longer wait does not change that the second try creates another one.',
          after: `<until-successful maxRetries="\${northwind.maxRetries}"
    millisBetweenRetries="30000">
  <http:request method="POST" config-ref="Northwind_API"
      path="/orders"/>
</until-successful>`,
        },
        {
          label: 'Send a new random UUID as Idempotency-Key',
          ok: false,
          note: 'The UUID is made again on each try, so every retry carries a new key and Northwind treats it as a new order.',
          after: `<until-successful maxRetries="\${northwind.maxRetries}"
    millisBetweenRetries="5000">
  <http:request method="POST" config-ref="Northwind_API"
      path="/orders">
    <http:headers>#[{ 'Idempotency-Key': uuid() }]</http:headers>
  </http:request>
</until-successful>`,
        },
      ],
    },
    retest: [
      ['ERROR', 'send-po-flow: HTTP:TIMEOUT POST /orders after 10000 ms, PO-{n}, retrying'],
      ['INFO', 'send-po-flow: PO-{n} retry answered 201 with the first order NW-88302, Idempotency-Key matched'],
      ['INFO', 'Northwind order report: one order for each PO, 0 duplicates'],
    ],
    cause: 'A POST that times out may still have been processed by the partner. until-successful retries it as if nothing happened, and the partner has no way to tell a retry from a new order, so it creates a second one.',
    runbook: {
      quick: 'Turn off the retry for tonight and ask the partner to cancel the duplicates before they ship.',
      permanent: 'Make the POST idempotent: send a business key (the PO number) as Idempotency-Key, the same on every try, so the partner answers a repeat with the first result. Keep the retry for connectivity errors.',
      where: ['src/main/mule/send-po.xml: http:headers on the http:request to Northwind', 'The interface agreement: which header the partner reads and how long it keeps the key'],
      prevent: ['Never retry a POST without an idempotency key or a check the partner offers', 'A daily report of orders with the same PO number at the partner'],
    },
  },

  {
    id: 'http-tls-truststore',
    title: 'Partner certificate from a CA the truststore does not hold',
    severity: 'P1',
    error: 'HTTP:CONNECTIVITY: PKIX path building failed: unable to find valid certification path to requested target',
    symptom: 'Every call to the carrier label API fails at the TLS handshake since 01:00. No label prints in the warehouse.',
    story:
      'shipments-papi asks Bayline Carriers for a shipping label for each parcel. At 01:00 Bayline put a new certificate on its partner gateway, signed by its new private CA, Example Trust G3. The truststore in shipments-papi holds only the old CA. Since then every call fails at the handshake and the warehouse cannot print labels.',
    app: 'shipments-papi',
    flow: {
      name: 'post-labels-flow',
      steps: [
        ['src', 'HTTP Listener', 'POST /api/labels'],
        ['map', 'Transform Message', 'parcel to Bayline label request'],
        ['call', 'HTTP Request', 'POST /v2/labels, tls:context with truststore.jks'],
        ['resp', 'Transform Message', 'label PDF to response'],
      ],
      handler: ['On Error Propagate', 'ANY: 500 to the warehouse'],
    },
    failAt: 'call',
    metrics: [
      { id: 'failed', label: 'Label requests failed', start: 212, broken: 4, patched: 0, fixed: 0 },
      { id: 'printed', label: 'Labels printed', start: 0, broken: 0, patched: 4, fixed: 4 },
    ],
    logs: {
      start: [
        ['ERROR', 'post-labels-flow: HTTP:CONNECTIVITY PKIX path building failed: unable to find valid certification path to requested target'],
        ['DEBUG', 'TLS: server certificate CN=partners.bayline.example.com, issuer CN=Example Trust G3'],
      ],
      broken: [
        ['ERROR', 'post-labels-flow: HTTP:CONNECTIVITY PKIX path building failed, parcel P-{n}'],
        ['ERROR', 'post-labels-flow: HTTP:CONNECTIVITY PKIX path building failed, parcel P-{n}'],
      ],
      patched: [['INFO', 'post-labels-flow: label for parcel P-{n} created']],
      fixed: [['INFO', 'post-labels-flow: label for parcel P-{n} created']],
    },
    evidence: [
      { title: 'openssl s_client -connect partners.bayline.example.com:443', text: 'depth=1 CN = Example Trust G3\nverify error:num=20:unable to get local issuer certificate\nsubject=CN = partners.bayline.example.com\nissuer=CN = Example Trust G3\nnotBefore=Nov  3 00:00:00 2026 GMT' },
      { title: 'keytool -list -keystore truststore.jks', text: 'Keystore contains 1 entry\n\nbayline-ca-g2, Mar 10 2024, trustedCertEntry' },
      { title: 'Mail from Bayline, sent 4 weeks ago', text: 'On 3 Nov we move our partner gateway to certificates from Example Trust G3.\nAdd the attached G3 root to your trust store before that date.\nThe G2 certificate is retired on 5 Nov.' },
    ],
    quick: {
      options: [
        { label: 'Ask Bayline to put the old G2 certificate back on the gateway until 5 Nov', ok: true, note: 'The handshake works again with the CA we already trust. On 5 Nov the G2 certificate is retired for good and the calls fail again.', log: [['INFO', 'Bayline: partner gateway back on the G2 certificate until 5 Nov']] },
        { label: 'Restart shipments-papi', ok: false, note: 'The truststore inside the app is the same after the restart. The handshake fails the same way.', log: [['INFO', 'Application restarted'], ['ERROR', 'post-labels-flow: HTTP:CONNECTIVITY PKIX path building failed']] },
        { label: 'Call Bayline on http port 80 for tonight', ok: false, note: 'Bayline closed port 80 long ago, and the labels carry customer names and addresses. They must not go over plain HTTP.' },
      ],
      relapse: 10,
      back: [['INFO', 'Bayline: G2 certificate retired, partner gateway on Example Trust G3'], ['ERROR', 'post-labels-flow: HTTP:CONNECTIVITY PKIX path building failed: unable to find valid certification path to requested target']],
    },
    permanent: {
      file: 'src/main/mule/global.xml',
      where: 'Anypoint Studio: the Bayline_API HTTP Request configuration, TLS tab, and the truststore in src/main/resources',
      lang: 'xml',
      before: `<http:request-config name="Bayline_API">
  <http:request-connection protocol="HTTPS"
      host="\${bayline.host}" port="443">
    <tls:context>
      <tls:trust-store path="truststore.jks" type="jks"
          password="\${secure::truststore.password}"/>
    </tls:context>
  </http:request-connection>
</http:request-config>`,
      options: [
        {
          label: 'Import the G3 root into the truststore next to G2 and redeploy',
          ok: true,
          note: 'With both roots in the truststore the app trusts the old and the new certificate, so it works before, during and after the change at Bayline. The path comes from a property so a later rotation is a file change, and the password stays in secure properties.',
          after: `<!-- keytool -importcert -alias bayline-ca-g3 -file bayline-ca-g3.pem
       -keystore truststore-2026.jks   (keeps bayline-ca-g2 as well) -->
<http:request-config name="Bayline_API">
  <http:request-connection protocol="HTTPS"
      host="\${bayline.host}" port="443">
    <tls:context>
      <tls:trust-store path="\${bayline.truststore.path}" type="jks"
          password="\${secure::truststore.password}"/>
    </tls:context>
  </http:request-connection>
</http:request-config>`,
        },
        {
          label: 'Set insecure="true" on the trust store',
          ok: false,
          note: 'The calls work, because Mule no longer checks the certificate at all. Anyone between Mule and Bayline can pose as Bayline and read the labels. A security review rejects it.',
          after: `<http:request-config name="Bayline_API">
  <http:request-connection protocol="HTTPS"
      host="\${bayline.host}" port="443">
    <tls:context>
      <tls:trust-store insecure="true"/>
    </tls:context>
  </http:request-connection>
</http:request-config>`,
        },
        {
          label: 'Remove the tls:context so the JVM default cacerts is used',
          ok: false,
          note: 'Example Trust G3 is a private CA. It is not in the JVM cacerts, so the handshake fails with the same PKIX error.',
          after: `<http:request-config name="Bayline_API">
  <http:request-connection protocol="HTTPS"
      host="\${bayline.host}" port="443"/>
</http:request-config>`,
        },
        {
          label: 'Add the G3 certificate to a tls:key-store',
          ok: false,
          note: 'The key store holds our own certificate and private key, for mutual TLS. Trust in the server comes from the trust store, so the handshake still fails.',
          after: `<http:request-config name="Bayline_API">
  <http:request-connection protocol="HTTPS"
      host="\${bayline.host}" port="443">
    <tls:context>
      <tls:trust-store path="truststore.jks" type="jks"
          password="\${secure::truststore.password}"/>
      <tls:key-store path="bayline-g3.jks" type="jks"
          password="\${secure::keystore.password}"
          keyPassword="\${secure::keystore.password}"/>
    </tls:context>
  </http:request-connection>
</http:request-config>`,
        },
      ],
    },
    retest: [
      ['INFO', 'Bayline: G2 certificate retired, partner gateway on Example Trust G3'],
      ['DEBUG', 'TLS: server certificate issuer CN=Example Trust G3, trusted by alias bayline-ca-g3'],
      ['INFO', 'post-labels-flow: label for parcel P-{n} created, handshake OK'],
    ],
    cause: 'The partner moved to a certificate from a new private CA. The truststore in the app holds only the old CA, so Java cannot build a trust path to the new certificate and refuses the handshake. The partner had sent the new root weeks before, and nobody added it.',
    runbook: {
      quick: 'Ask the partner to serve the old certificate until the truststore is updated.',
      permanent: 'Import the new root CA into the truststore next to the old one, keep the truststore path in a property and the password in secure properties, and redeploy before the partner switches.',
      where: ['src/main/resources/truststore-2026.jks: the trust store with both roots', 'src/main/mule/global.xml: tls:trust-store of Bayline_API'],
      prevent: ['Track partner certificate and CA dates in a calendar with an alert 30 days ahead', 'Route partner mails about certificates to the integration team, with a ticket for each one'],
    },
  },

  {
    id: 'http-validator-off',
    title: 'A 400 from the partner counted as a success',
    severity: 'P2',
    error: 'No error: the response validator accepts 200..499, so a 400 ends the flow as a success',
    symptom: 'Refunds show SENT in our table, but the payment provider rejected them. Customers call to ask where their money is.',
    story:
      'refunds-papi posts each approved refund to Kestrel Payments with POST /v1/refunds. Last month someone widened the response validator to 200..499 to stop alerts for 409 answers, which Kestrel sends for a refund it already has. Since then a 400, such as a closed card account, also counts as a success. The refund is marked SENT and nobody hears of the rejection. Customer service has 64 open complaints.',
    app: 'refunds-papi',
    flow: {
      name: 'send-refund-flow',
      steps: [
        ['src', 'Anypoint MQ Subscriber', 'approved-refunds queue'],
        ['map', 'Transform Message', 'refund to Kestrel request'],
        ['call', 'HTTP Request', 'POST /v1/refunds, success 200..499'],
        ['save', 'Database Update', 'REFUNDS status SENT'],
      ],
      handler: ['On Error Propagate', 'ANY'],
      after: [
        ['src', 'Anypoint MQ Subscriber', 'approved-refunds queue'],
        ['map', 'Transform Message', 'refund to Kestrel request'],
        ['call', 'HTTP Request', 'POST /v1/refunds, success 200..299 and 409'],
        ['save', 'Database Update', 'REFUNDS status SENT'],
      ],
      handlerAfter: ['On Error Continue', 'HTTP:BAD_REQUEST: status REJECTED, alert'],
    },
    failAt: 'call',
    metrics: [
      { id: 'lost', label: 'Refunds marked SENT but rejected by Kestrel', start: 64, broken: 1, patched: 0, fixed: 0 },
      { id: 'parked', label: 'Rejected refunds parked for review', start: 0, broken: 0, patched: 0, fixed: 0, retest: 1 },
    ],
    logs: {
      start: [
        ['INFO', 'send-refund-flow: refund RF-{n} sent, Kestrel status 400'],
        ['INFO', 'send-refund-flow: REFUNDS RF-{n} set to SENT'],
      ],
      broken: [
        ['INFO', 'send-refund-flow: refund RF-{n} sent, Kestrel status 201'],
        ['INFO', 'send-refund-flow: refund RF-{n} sent, Kestrel status 400, set to SENT'],
        ['INFO', 'send-refund-flow: refund RF-{n} sent, Kestrel status 201'],
      ],
      patched: [['INFO', 'send-refund-flow: refund RF-{n} sent, Kestrel status 201']],
      fixed: [['INFO', 'send-refund-flow: refund RF-{n} sent, Kestrel status 201']],
    },
    evidence: [
      { title: 'Kestrel dashboard: rejected refunds, last 30 days', text: 'Rejected: 64\n  400 ACCOUNT_CLOSED      41\n  400 AMOUNT_ABOVE_CHARGE 23' },
      { title: 'SELECT status, COUNT(*) FROM REFUNDS WHERE created > SYSDATE - 30 GROUP BY status', text: 'STATUS    COUNT(*)\n--------  --------\nSENT          5210\nREJECTED         0' },
      { title: 'A 400 body from Kestrel', text: '{\n  "errors": [ { "code": "ACCOUNT_CLOSED", "detail": "Card account is closed" } ]\n}' },
    ],
    quick: {
      options: [
        { label: 'Take the 64 rejections from the Kestrel dashboard, set those refunds to REJECTED and pay them by bank transfer', ok: true, note: 'The customers get their money and the table is right again. The validator still accepts every 400, so the next rejection is lost the same way.', log: [['INFO', 'REFUNDS: 64 rows set to REJECTED from the Kestrel report'], ['INFO', 'Finance: 64 refunds paid by bank transfer']] },
        { label: 'Send the 64 refunds to Kestrel again', ok: false, note: 'The card accounts are still closed and the amounts still too high. Kestrel answers 400 again and the flow marks them SENT again.', log: [['INFO', 'send-refund-flow: refund RF-{n} sent, Kestrel status 400, set to SENT']] },
        { label: 'Restart refunds-papi', ok: false, note: 'Nothing is stuck. The flow is doing what its validator says.', log: [['INFO', 'Application restarted']] },
      ],
      relapse: 10,
      back: [['INFO', 'send-refund-flow: refund RF-{n} sent, Kestrel status 400, set to SENT'], ['WARN', 'Customer service: new complaint, refund shows sent but never arrived']],
    },
    permanent: {
      file: 'src/main/mule/send-refund.xml',
      where: 'Anypoint Studio: the HTTP Request to Kestrel, Response tab, and the error handler of send-refund-flow',
      lang: 'xml',
      before: `<http:request method="POST" config-ref="Kestrel_API"
    path="/v1/refunds">
  <http:response-validator>
    <http:success-status-code-validator values="200..499"/>
  </http:response-validator>
</http:request>

<error-handler>
  <on-error-propagate type="ANY"/>
</error-handler>`,
      options: [
        {
          label: 'Accept only 200..299 and 409, and park a 400 as REJECTED with an alert',
          ok: true,
          note: 'A 409 means Kestrel already has the refund, which is a success for us, so it stays accepted and the old alert noise does not return. A 400 raises HTTP:BAD_REQUEST, and On Error Continue sets the refund to REJECTED with the reason and alerts customer service, so the queue does not redeliver it. Other errors still propagate and are retried.',
          after: `<http:request method="POST" config-ref="Kestrel_API"
    path="/v1/refunds">
  <http:response-validator>
    <http:success-status-code-validator values="200..299,409"/>
  </http:response-validator>
</http:request>

<error-handler>
  <on-error-continue type="HTTP:BAD_REQUEST">
    <db:update config-ref="Refunds_DB">
      <db:sql>UPDATE REFUNDS SET status = 'REJECTED', reason = :reason
              WHERE refund_id = :id</db:sql>
      <db:input-parameters>#[{
        reason: error.errorMessage.payload.errors[0].code,
        id: vars.refundId }]</db:input-parameters>
    </db:update>
    <flow-ref name="send-refund-rejected-alert"/>
  </on-error-continue>
  <on-error-propagate type="ANY"/>
</error-handler>`,
        },
        {
          label: 'Keep 200..499 and add a Choice that checks payload.error',
          ok: false,
          note: 'Kestrel puts the reason under errors[0].code, not error, so the Choice never matches and the refund is still marked SENT. The check also has to be repeated on every call.',
          after: `<http:request method="POST" config-ref="Kestrel_API"
    path="/v1/refunds">
  <http:response-validator>
    <http:success-status-code-validator values="200..499"/>
  </http:response-validator>
</http:request>
<choice>
  <when expression="#[payload.error != null]">
    <raise-error type="APP:REFUND_REJECTED"/>
  </when>
</choice>

<error-handler>
  <on-error-propagate type="ANY"/>
</error-handler>`,
        },
        {
          label: 'Remove the response validator and catch ANY in On Error Continue',
          ok: false,
          note: 'The 400 now raises an error, and On Error Continue swallows it and every other error too. The flow ends as a success, the message is acknowledged, and the refund is lost without a trace.',
          after: `<http:request method="POST" config-ref="Kestrel_API"
    path="/v1/refunds"/>

<error-handler>
  <on-error-continue type="ANY">
    <logger level="WARN" message="#[error.description]"/>
  </on-error-continue>
</error-handler>`,
        },
        {
          label: 'Set the validator back to 200..299 with no other change',
          ok: false,
          note: 'The 400 is caught, but so is every 409 for a refund Kestrel already has. The alerts that made someone widen the range come back, and the next person widens it again.',
          after: `<http:request method="POST" config-ref="Kestrel_API"
    path="/v1/refunds">
  <http:response-validator>
    <http:success-status-code-validator values="200..299"/>
  </http:response-validator>
</http:request>

<error-handler>
  <on-error-propagate type="ANY"/>
</error-handler>`,
        },
      ],
    },
    retest: [
      ['ERROR', 'send-refund-flow: HTTP:BAD_REQUEST 400 ACCOUNT_CLOSED on refund RF-{n}'],
      ['INFO', 'send-refund-flow: REFUNDS RF-{n} set to REJECTED, alert sent to customer service'],
      ['INFO', 'send-refund-flow: refund RF-{n} answered 409, already at Kestrel, set to SENT'],
    ],
    cause: 'The success status code validator was widened to 200..499 to silence 409 answers. A 4xx then never raises an error, so a rejected refund flows on to the update and is marked SENT. The real rejection is only visible on the partner dashboard.',
    runbook: {
      quick: 'Pull the rejected items from the partner report, correct their status, and settle them another way.',
      permanent: 'Accept only the status codes that mean success for this call (200..299 plus 409 here), and handle each 4xx error type in the error handler: record it, alert, and do not retry a request the partner will reject again.',
      where: ['src/main/mule/send-refund.xml: http:success-status-code-validator of the request to Kestrel', 'src/main/mule/send-refund.xml: the error-handler of send-refund-flow'],
      prevent: ['A daily reconciliation of our SENT refunds against the partner report', 'Review any response validator wider than 2xx in code review'],
    },
  },
]
