// HTTP failures: what goes wrong when a Mule app calls a partner REST API with the HTTP requester (or exposes one with
// the HTTP listener), and the change to the flow or the configuration that stops it for good.
// The shape of a failure is documented at the top of systems/sftp.js.

const BAYLINE = `<http:request-config name="Bayline_API">
  <http:request-connection protocol="HTTPS"
      host="\${bayline.host}" port="443"/>
</http:request-config>`

// The check for one route of the Scatter-Gather in http-scatter-one-route-fails: a Try around the request with a short
// responseTimeout from the property and an empty list on timeout or connection errors.
const routeFix = (ref, path) => (v) => {
  const t = v.replace(/\s+/g, ' ')
  const q = '["\']'
  return (
    /^<try>/.test(t) &&
    /<\/try>$/.test(t) &&
    new RegExp(`config-ref=${q}${ref}${q}`).test(t) &&
    new RegExp(`path=${q}${path}${q}`).test(t) &&
    /responseTimeout\s*=\s*["'](\$\{rates\.responseTimeout\}|\d{4})["']/.test(t) &&
    /<error-handler>/.test(t) &&
    /<on-error-continue\s+type\s*=\s*["']HTTP:TIMEOUT\s*,\s*HTTP:CONNECTIVITY["']\s*>/.test(t) &&
    /<set-payload\s+value\s*=\s*["']#\[\[\]\]["']\s*\/>/.test(t)
  )
}

export default [
  {
    id: 'http-response-timeout',
    title: 'Slow partner API hits the 10 second default',
    severity: 'P2',
    error: "HTTP:TIMEOUT: HTTP POST on resource 'https://api.bayline.example.com/v2/rates' failed: Timeout exceeded",
    symptom: 'At month end the carrier rate API answers in 12 to 25 seconds. Mule gives up at 10 and the quote screen shows an error.',
    story:
      'shipments-papi asks Bayline Carriers for a freight rate each time a Brightmart buyer opens the quote screen. It is month end, and tonight many quotes fail with HTTP:TIMEOUT. Bayline says their side answered every call.',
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
      { title: 'The request in shipments-papi.xml', text: '<http:request method="POST" config-ref="Bayline_API"\n    path="/v2/rates"/>' },
    ],
    guide: {
      plain: {
        happened: 'The quote screen shows an error for many buyers at month end.',
        why: 'The carrier API now needs 12 to 25 seconds to answer. Mule stops waiting after 10 seconds, so it fails calls that the carrier would have answered.',
        goal: 'Find where the wait time is set, then give the request a longer limit that comes from a property.',
      },
      terms: [
        ['HTTP:TIMEOUT', 'The error Mule gives when the other side does not answer in time.'],
        ['responseTimeout', 'A setting on the HTTP request: how many milliseconds Mule waits for the answer. The default is 10 seconds.'],
        ['p95', 'The time that 95 calls out of 100 are faster than. It shows the slow end, not the average.'],
        ['Property', 'A value kept in config.yaml and used in the flow as ${name}, so each environment can set its own.'],
        ['Repricing', 'The carrier recalculates the rates of its whole network. The API is slow while it runs.'],
      ],
      tools: [
        { id: 'status', title: 'Carrier API status page', relevant: true, text: 'Repricing window: 01:30 to 03:00\n/v2/rates answer time: typical 10 s, slowest 24 s\nErrors on the carrier side: 0', says: 'The carrier is slow but answers every call. Its answers take longer than 10 seconds.' },
        { id: 'monitor', title: 'Anypoint Monitoring: the quote endpoint', relevant: true, text: 'Failed in the last hour: 46\nError type of all of them: HTTP:TIMEOUT\nLongest call that worked: 9.97 s', says: 'No call that worked took more than 10 seconds. The limit is at 10 seconds.' },
        { id: 'xml', title: 'The flow file shipments-papi.xml', relevant: true, text: '<http:request method="POST"\n    config-ref="Bayline_API"\n    path="/v2/rates"/>\nNo responseTimeout in the request or in the config', says: 'Nothing sets a wait time, so Mule uses its default of 10 seconds.' },
        { id: 'worker', title: 'Runtime Manager: the worker', relevant: false, text: 'Status: running\nCPU 18%, memory 61%\nRestarts today: 0', says: 'The app is healthy. It is not short of CPU or memory.' },
        { id: 'auth', title: 'Carrier API keys', relevant: false, text: 'Client id: active\nCalls rejected for access: 0', says: 'The keys are fine. No call was refused for access.' },
        { id: 'dns', title: 'Network and certificate check', relevant: false, text: 'DNS lookup: ok\nTLS handshake: 90 ms\nConnection refused: 0', says: 'The connection to the carrier opens fast. The wait comes after it.' },
      ],
      edit: {
        hints: [
          'Open src/main/mule/shipments-papi.xml. Change this: the HTTP Request to Bayline in post-quotes-flow, Response tab, plus config.yaml.',
          'Add the attribute responseTimeout to the request, and take its value from a property so each environment can change it.',
          '1. In <http:request>, replace "/v2/rates"/> with "/v2/rates" responseTimeout="${bayline.responseTimeout}"/>',
        ],
        template: `<http:request-config name="Bayline_API">
  <http:request-connection protocol="HTTPS"
      host="\${bayline.host}" port="443"/>
</http:request-config>

[[note|]]
<flow name="post-quotesFlow">
  <http:request method="POST" config-ref="Bayline_API"
      path=[[rt|"/v2/rates"/>]]
</flow>`,
        pass: { note: '<!-- config.yaml: bayline.responseTimeout: "45000" -->', rt: '"/v2/rates" responseTimeout="${bayline.responseTimeout}"/>' },
        fields: {
          note: { accept: (v) => /^<!--[\s\S]*bayline\.responseTimeout[\s\S]*-->$/.test(v), note: 'The property is not named anywhere, so nobody can see where the wait time is set.' },
          rt: { accept: (v) => /^"\/v2\/rates"\s+responseTimeout\s*=\s*["']\$\{bayline\.responseTimeout\}["']\s*\/>$/.test(v), note: 'The request still has no responseTimeout that comes from the property, so it waits 10 seconds.' },
        },
        wrongLog: [
          ['INFO', 'Deploying the new version of the application...'],
          ['ERROR', 'post-quotes-flow: HTTP:TIMEOUT on POST /v2/rates after 10000 ms, the request still has no responseTimeout from the property'],
        ],
      },
    },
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
      file: 'src/main/mule/shipments-papi.xml',
      where: 'Anypoint Studio: the HTTP Request to Bayline in post-quotes-flow, Response tab, plus config.yaml',
      lang: 'xml',
      before: `${BAYLINE}

<flow name="post-quotesFlow">
  <http:request method="POST" config-ref="Bayline_API"
      path="/v2/rates"/>
</flow>`,
      options: [
        {
          label: 'Set responseTimeout on the request from a property, 45 seconds',
          ok: true,
          note: 'With no responseTimeout the requester waits 10 seconds. A property (bayline.responseTimeout: "45000" in config.yaml) covers the agreed worst case of 30 seconds with room to spare, and each environment can change it without a code change. The quote screen and any API gateway in front must allow more than 45 seconds too.',
          after: `${BAYLINE}

<!-- config.yaml: bayline.responseTimeout: "45000" -->
<flow name="post-quotesFlow">
  <http:request method="POST" config-ref="Bayline_API"
      path="/v2/rates"
      responseTimeout="\${bayline.responseTimeout}"/>
</flow>`,
        },
        {
          label: 'Wrap the request in until-successful with 3 retries',
          ok: false,
          note: 'Every try still gives up after 10 seconds. The buyer waits 40 seconds for the same error, and Bayline computes the same rate four times on its busiest night.',
          after: `${BAYLINE}

<flow name="post-quotesFlow">
  <until-successful maxRetries="3" millisBetweenRetries="1000">
    <http:request method="POST" config-ref="Bayline_API"
        path="/v2/rates"/>
  </until-successful>
</flow>`,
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

<flow name="post-quotesFlow">
  <http:request method="POST" config-ref="Bayline_API"
      path="/v2/rates"/>
</flow>`,
        },
        {
          label: 'Set responseTimeout="-1" so the request never times out',
          ok: false,
          note: 'A request with no limit holds a thread for as long as Bayline takes. If Bayline hangs, every quote thread waits forever and the whole API stops answering.',
          after: `${BAYLINE}

<flow name="post-quotesFlow">
  <http:request method="POST" config-ref="Bayline_API"
      path="/v2/rates" responseTimeout="-1"/>
</flow>`,
        },
      ],
    },
    retest: [
      ['INFO', 'Bayline: month-end repricing started, /v2/rates p95 22.8 s'],
      ['INFO', 'post-quotes-flow: quote Q-{n} answered in 21950 ms'],
      ['INFO', 'post-quotes-flow: quote Q-{n} answered in 17330 ms, 0 timeouts at month end'],
    ],
    cause: 'The HTTP Request has no responseTimeout, so it uses the 10 second default. The Bayline rate API is slower than that at month end, so Mule gives up on calls that Bayline would have answered.',
    second: {
      title: 'Buyers press Quote again and the same call is made many times',
      symptom: 'Quotes succeed now, but at month end Bayline answers 429 and the quote screen gives up after 15 seconds. The same quote is asked again and again.',
      error: 'HTTP:TOO_MANY_REQUESTS: 429 Too Many Requests (Retry-After: 20)',
      log: [
        ['INFO', 'post-quotes-flow: quote request Q-{n} still waiting after 17 s, the quote screen closed after 15 s'],
        ['WARN', 'Bayline_API: 61 calls in flight for 14 different routes and weights'],
        ['DEBUG', 'Bayline_API: p95 23.9 s, 0 timeouts at 45000 ms, listener threads 38 of 200 busy'],
        ['ERROR', 'post-quotes-flow: HTTP:TOO_MANY_REQUESTS 429 on POST /v2/rates, Retry-After 20'],
      ],
      causes: [
        { label: 'Bayline got slower again and the 45 second timeout is now too short.', ok: false },
        { label: 'The responseTimeout property is not read and the call still uses the 10 second default.', ok: false },
        { label: 'The slow answer makes buyers press Quote again, and every press starts a new call to Bayline for the same route and weight.', ok: true },
        { label: 'The HTTP Listener has too few threads for calls that now last 25 seconds.', ok: false },
      ],
      fixWhere: 'src/main/mule/quote-cache.xml: a Cache scope around the HTTP Request in post-quotes-flow, with a key built from origin, destination and weight',
      fix: [
        { label: 'Set responseTimeout back to 10 seconds so abandoned calls end sooner', ok: false, note: 'The quotes time out again at 10 seconds, so the first problem returns for every slow answer. Bayline still gets the same repeated calls.', log: [['ERROR', 'post-quotes-flow: HTTP:TIMEOUT on POST /v2/rates after 10000 ms']] },
        { label: 'Wrap the request in a Cache scope keyed on origin, destination and weight, with a 10 minute TTL', ok: true, note: 'A repeat press for the same route and weight is answered from the cache after the first answer, so Bayline sees one call for each combination. Rates change only at repricing, so 10 minutes is safe.', log: [['INFO', 'post-quotes-flow: cache hit for route ZR-{n}, quote answered in 14 ms']] },
        { label: 'Scale shipments-papi to 4 workers', ok: false, note: 'Four workers send four times as many calls to Bayline, so the 429 answers come faster.', log: [['ERROR', 'post-quotes-flow: HTTP:TOO_MANY_REQUESTS 429 on POST /v2/rates']] },
        { label: 'Set maxConnections to 5 on the Bayline connection', ok: false, note: 'The extra calls wait in a queue inside Mule, so buyers wait longer and press again. The abandoned calls still run when their turn comes.', log: [['WARN', 'Bayline_API: 5 of 5 connections busy, 40 requests waiting']] },
      ],
      deployed: [['INFO', 'post-quotes-flow: Cache scope Rates_Cache active, TTL 10 minutes']],
      lesson: 'The longer timeout let slow calls finish, so buyers waited and pressed the button again. After you raise a timeout, count how many calls the partner gets for each distinct request, and cache what does not change within minutes.',
    },
    runbook: {
      quick: 'Wait for the partner peak to end and ask the users to retry, or move the work to a quieter hour.',
      permanent: 'Set responseTimeout on the http:request from a property, sized from the partner SLA (worst case plus a margin). Check that every layer in front (the client, the API gateway, the load balancer) waits longer than that.',
      where: ['src/main/mule/shipments-papi.xml: responseTimeout on the http:request to Bayline', 'src/main/resources/config.yaml: bayline.responseTimeout'],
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
      'orders-papi checks stock in inventory-sapi for every order line on the Brightmart web shop. Today is the spring sale, with about 40 calls a second. orders-papi fails with HTTP:TIMEOUT, but inventory-sapi says it is idle.',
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
      { title: 'The config in orders-papi.xml', text: '<http:request-config name="Inventory_API">\n  <http:request-connection protocol="HTTPS"\n      host="${inventory.host}" port="443"\n      maxConnections="2" connectionIdleTimeout="30000"/>\n</http:request-config>' },
    ],
    guide: {
      plain: {
        happened: 'Orders time out during the spring sale, but the stock service looks idle.',
        why: 'The app can open only 2 connections to the stock service at one time. About 40 calls a second wait in line for them, and the time in line counts toward the 10 second limit.',
        goal: 'Find where the size of the connection pool is set, then size it from a property and keep it under the limit of the stock service.',
      },
      terms: [
        ['Connection pool', 'A fixed set of open connections that calls share. A call waits when all of them are busy.'],
        ['maxConnections', 'A setting that says how many connections the pool may hold at one time.'],
        ['Spike control', 'A rule on the stock service that allows only a set number of calls at one time from each client. Here it is 60.'],
        ['Replica', 'One more copy of the app. Each copy has its own pool.'],
        ['Property', 'A value kept in config.yaml and used in the file as ${name}, so each environment can set its own.'],
      ],
      tools: [
        { id: 'inv', title: 'Anypoint Monitoring: the stock service', relevant: true, text: 'CPU 15%\nCalls a second: 22\nAverage answer time: 80 ms\nPolicy spike control: 60 at one time per client', says: 'The stock service is fast and idle. It also tells us it accepts 60 calls at one time from this client.' },
        { id: 'orders', title: 'Anypoint Monitoring: the orders app', relevant: true, text: 'Order endpoint p95: 9.8 s\nHTTP:TIMEOUT: 18 a minute\nOpen connections to the stock service: 2', says: 'The orders app is slow, and it holds only 2 connections to the stock service.' },
        { id: 'xml', title: 'The file orders-papi.xml', relevant: true, text: '<http:request-connection protocol="HTTPS"\n    host="${inventory.host}" port="443"\n    maxConnections="2"\n    connectionIdleTimeout="30000"/>', says: 'The pool is set to 2 connections. This is the line that makes the calls wait.' },
        { id: 'worker', title: 'Runtime Manager: the orders worker', relevant: false, text: 'Status: running\nCPU 34%, memory 58%\nRestarts today: 0', says: 'The worker has room in CPU and memory. It is not overloaded.' },
        { id: 'db', title: 'The order database', relevant: false, text: 'Inserts a second: 22\nAverage insert time: 6 ms\nLocks: none', says: 'The database is fast. The wait is before the save step.' },
        { id: 'tls', title: 'Certificate and DNS of the stock service', relevant: false, text: 'Certificate valid until 2027-03-01\nDNS lookup: ok\nTLS handshake: 70 ms', says: 'The connection works fine when it gets opened. This is not a certificate or DNS problem.' },
      ],
      edit: {
        hints: [
          'Open src/main/mule/orders-papi.xml. Change this: the Inventory_API HTTP Request configuration, Connection tab, plus config.yaml.',
          'Take the pool size from a property so each environment can set it, and keep it under the 60 that the stock service allows.',
          '1. In <http:request-connection>, replace 2 with ${inventory.maxConnections}',
        ],
        template: `[[note|]]
<http:request-config name="Inventory_API">
  <http:request-connection protocol="HTTPS"
      host="\${inventory.host}" port="443"
      maxConnections="[[max|2]]" connectionIdleTimeout="[[idle|30000]]"/>
</http:request-config>`,
        pass: { note: '<!-- config.yaml: inventory.maxConnections: "50" -->', max: '${inventory.maxConnections}' },
        fields: {
          note: { accept: (v) => /^<!--[\s\S]*inventory\.maxConnections[\s\S]*-->$/.test(v), note: 'The property is not written anywhere, so nobody can see where the pool size is set.' },
          max: { accept: (v) => /^\$\{inventory\.maxConnections\}$/.test(v), note: 'The pool is still 2 connections, or a fixed number, so the calls still wait in line and each environment cannot choose its own size.' },
          idle: { accept: (v) => /^\d+$/.test(v) && Number(v) >= 1000 && Number(v) <= 600000, note: 'The idle time is already fine. A very short or very long value would close or keep connections for no reason.' },
        },
        wrongLog: [
          ['INFO', 'Deploying the new version of the application...'],
          ['DEBUG', 'Inventory_API: 2 of 2 connections busy, request waiting'],
          ['ERROR', 'post-orders-flow: HTTP:TIMEOUT on GET /api/stock, the pool is still too small'],
        ],
      },
    },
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
      file: 'src/main/mule/orders-papi.xml',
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
    second: {
      title: 'The bigger pool floods the database behind inventory-sapi',
      symptom: 'Orders no longer queue inside orders-papi, but inventory-sapi now answers in 2.4 seconds and returns 503 at the peak of the sale.',
      error: 'HTTP:SERVICE_UNAVAILABLE: HTTP GET on resource \'https://inventory-sapi.example.com/api/stock\' failed: Service Unavailable (503)',
      log: [
        ['DEBUG', 'Inventory_API: 38 of 50 connections busy, reuse 97%, spike control 41 of 60'],
        ['WARN', 'inventory-sapi: Oracle pool 20 of 20 busy, answers take 2.4 s, worker CPU 22%'],
        ['ERROR', 'post-orders-flow: HTTP:SERVICE_UNAVAILABLE 503, order ORD-{n} has 14 lines and made 14 stock calls'],
      ],
      causes: [
        { label: 'Every order line makes its own stock call, so 80 calls a second reach the database of inventory-sapi and its pool of 20 is full.', ok: true },
        { label: 'A pool of 50 is above what inventory-sapi accepts, so it rejects the extra connections.', ok: false },
        { label: 'inventory-sapi is short of CPU and needs more workers.', ok: false },
        { label: 'connectionIdleTimeout of 30 seconds closes pooled connections, so every call pays a new TLS handshake.', ok: false },
      ],
      fixWhere: 'src/main/mule/stock-lookup.xml: replace the For Each with one GET /api/stock call that sends all SKUs of the order',
      fix: [
        { label: 'Set maxConnections back to 20 to protect inventory-sapi', ok: false, note: 'The calls queue inside orders-papi again, which was the first problem. The database sees fewer calls only because the orders wait.', log: [['DEBUG', 'Inventory_API: 20 of 20 connections busy, request waiting']] },
        { label: 'Scale inventory-sapi to 4 workers', ok: false, note: 'CPU is at 22%. Each worker has its own database pool, so four workers send more connections to the same Oracle server and the 503 answers get worse.', log: [['WARN', 'inventory-sapi: Oracle sessions 80 of 80, 120 requests waiting']] },
        { label: 'Retry the 503 with until-successful, 5 tries 20 seconds apart', ok: false, note: 'The orders wait 100 seconds and every retry adds one more call to a database that is already full.', log: [['WARN', 'post-orders-flow: until-successful retry 3 of 5 after 20000 ms']] },
        { label: 'Send all SKUs of the order in one call and read the answer as a list', ok: true, note: 'An order with 14 lines makes 1 call in place of 14, and inventory-sapi accepts up to 100 SKUs a call. The calls drop to about 6 a second and the pool of 20 has room again.', log: [['INFO', 'post-orders-flow: order ORD-{n} with 14 lines checked in 1 call, 95 ms']] },
      ],
      deployed: [['INFO', 'post-orders-flow: stock checked in 1 call for each order, 6 calls a second to inventory-sapi']],
      lesson: 'The wider pool let every order line reach inventory-sapi at full speed, so the pressure moved to the database behind it. After you widen a pool, look at the system behind it and cut the number of calls.',
    },
    runbook: {
      quick: 'Add replicas to the calling app to get more connections for tonight.',
      permanent: 'Set maxConnections from a property, sized from the call rate times the response time with room for bursts, and below the concurrency limit of the API you call.',
      where: ['src/main/mule/orders-papi.xml: maxConnections on the http:request-connection of Inventory_API', 'src/main/resources/config.yaml: inventory.maxConnections per environment'],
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
      'tracking-sync sends parcel tracking events to Bayline Carriers. Every minute a scheduler reads up to 2,000 events from TRACKING_QUEUE and posts them. Bayline allows 10 calls a second per client. Tonight the backlog was large, and at 01:50 Bayline blocked the client for an hour.',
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
        ['ERROR', 'push-tracking-flow: HTTP:FORBIDDEN 403 client tracking-sync blocked until 02:50 (rate limit abuse)'],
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
    guide: {
      plain: {
        happened: 'Parcel tracking events stopped reaching the carrier, and the carrier blocked our client.',
        why: 'The carrier allows 10 calls a second. The app sends as many calls as it has threads and retries every 200 ms, so every refusal brings more calls until the carrier blocks the client for an hour.',
        goal: 'Find the loop that sends the events, limit how many calls run at one time, and make the retries wait.',
      },
      terms: [
        ['429', 'The answer "too many requests". The carrier asks the client to slow down.'],
        ['Retry-After', 'A header in the 429 answer. It says how many seconds to wait before the next call.'],
        ['maxConcurrency', 'A setting of Parallel For Each: how many items run at the same time.'],
        ['Until Successful', 'A scope that repeats its content until it works or the tries run out.'],
        ['Parked', 'Moved to a safe place for a person to check later, so it is not lost and not tried again.'],
      ],
      tools: [
        { id: 'portal', title: 'Carrier developer portal: rate limits', relevant: true, text: 'Tracking endpoint: 10 calls a second per client\nOver the limit: 429 and Retry-After\nCalls during the wait: client blocked for 60 minutes', says: 'The limit is 10 a second, and calls made during the wait lead to a block.' },
        { id: 'monitor', title: 'Anypoint Monitoring: the tracking app', relevant: true, text: 'Calls to the carrier, last 15 minutes: 41,200\nAccepted (202): 2,950\n429: 37,600\n403: 650', says: 'Almost all calls are refused. The app sends far more calls than the carrier accepts.' },
        { id: 'xml', title: 'The flow file tracking-sync.xml', relevant: true, text: '<parallel-foreach collection="#[payload]">\n  <until-successful maxRetries="10"\n      millisBetweenRetries="200">', says: 'There is no limit on parallel calls, and each failed call retries ten times at 200 ms.' },
        { id: 'queue', title: 'The database queue TRACKING_QUEUE', relevant: false, text: 'Rows waiting: 4,200\nSelect of 2,000 rows: 90 ms\nLocks: none', says: 'The queue reads fast. It is only full because nothing leaves it.' },
        { id: 'worker', title: 'Runtime Manager: the worker', relevant: false, text: 'Status: running\nCPU 71%, memory 49%\nRestarts today: 0', says: 'The worker is busy with all the retries but is healthy.' },
        { id: 'keys', title: 'Carrier client credentials', relevant: false, text: 'Client id: active\nSecret: valid until 2027-06-30', says: 'The credentials are valid. The 403 comes from the block, not from a wrong key.' },
      ],
      edit: {
        hints: [
          'Open src/main/mule/tracking-sync.xml. Change this: the Parallel For Each and the Until Successful in push-tracking-flow, plus config.yaml.',
          'Set maxConcurrency on the loop and fewer tries with a long wait on Until Successful. Both values come from properties. A bad event (400) should go to the flow park-rejected-event and not be retried.',
          '1. In <parallel-foreach>, replace > with maxConcurrency="${bayline.maxInFlight}"> 2. In <until-successful>, replace 10 with 5 3. In <until-successful>, replace 200 with ${bayline.retryWaitMs} 4. After the line <until-successful maxRetries="5" millisBetweenRetries="${bayline.retryWaitMs}"> add <try> 5. After the line path="/v1/tracking-events"/> add <error-handler> <on-error-continue type="HTTP:BAD_REQUEST"> <flow-ref name="park-rejected-event"/> </on-error-continue> </error-handler> </try>',
        ],
        template: `[[note|]]
<parallel-foreach collection="#[payload]"[[conc|>]]
  <until-successful maxRetries="[[tries|10]]" millisBetweenRetries="[[wait|200]]">
    [[open|]]
    <http:request method="POST" config-ref="Bayline_API"
        path="/v1/tracking-events"/>
    [[close|]]
  </until-successful>
</parallel-foreach>`,
        pass: {
          note: '<!-- config.yaml: bayline.maxInFlight: "4", bayline.retryWaitMs: "20000" -->',
          conc: ' maxConcurrency="${bayline.maxInFlight}">',
          tries: '5',
          wait: '${bayline.retryWaitMs}',
          open: '<try>',
          close: '<error-handler> <on-error-continue type="HTTP:BAD_REQUEST"> <flow-ref name="park-rejected-event"/> </on-error-continue> </error-handler> </try>',
        },
        fields: {
          note: { accept: (v) => /^<!--(?=[\s\S]*bayline\.maxInFlight)(?=[\s\S]*bayline\.retryWaitMs)[\s\S]*-->$/.test(v), note: 'The two properties are not written anywhere, so nobody can see where the limit and the wait are set.' },
          conc: { accept: (v) => /^maxConcurrency\s*=\s*["'](\$\{bayline\.maxInFlight\}|[1-4])["']\s*>$/.test(v), note: 'The loop still has no limit, or the limit is above what 10 calls a second allows, so the carrier is still flooded.' },
          tries: { accept: (v) => /^[1-5]$/.test(v), note: 'Too many tries keep the pressure on a carrier that asked for a break. Use 5 or fewer.' },
          wait: { accept: (v) => /^\$\{bayline\.retryWaitMs\}$/.test(v) || (/^\d+$/.test(v) && Number(v) >= 20000), note: 'The retry still comes too soon. The wait must be longer than the Retry-After of the carrier.' },
          open: { accept: (v) => /^<try>$/i.test(v), note: 'The call is not inside a Try scope, so a bad event is retried as if it could work later.' },
          close: { accept: (v) => /^<error-handler>\s*<on-error-continue\s+type\s*=\s*["']HTTP:BAD_REQUEST["']\s*>\s*<flow-ref\s+name\s*=\s*["']park-rejected-event["']\s*\/>\s*<\/on-error-continue>\s*<\/error-handler>\s*<\/try>$/.test(v), note: 'A bad event (HTTP:BAD_REQUEST) is still retried 5 times in place of being parked, or the Try is not closed.' },
        },
        wrongLog: [
          ['INFO', 'Deploying the new version of the application...'],
          ['WARN', 'push-tracking-flow: until-successful retry 4 of 10 after 200 ms'],
          ['ERROR', 'push-tracking-flow: HTTP:TOO_MANY_REQUESTS 429 on event EV-{n}, the loop still floods the carrier'],
        ],
      },
    },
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
    second: {
      title: 'One event for each call cannot keep up with the arrivals',
      symptom: 'Bayline no longer blocks the client, but tracking shows up 30 minutes late and TRACKING_QUEUE grows all day.',
      error: 'No error: the sync is slow, TRACKING_QUEUE grows by about 220 events a minute and parcels show tracking 30 minutes late',
      log: [
        ['INFO', 'push-tracking-flow: run read 2000 rows, sent 480 events at 8 calls a second, 0 answers of 429, 0 retries'],
        ['WARN', 'TRACKING_QUEUE: 700 events arrive a minute, 21,000 waiting, oldest 31 minutes'],
        ['WARN', 'Customer service: parcel P-{n} shows no tracking, last event is 31 minutes old'],
      ],
      causes: [
        { label: 'Bayline lowered its limit below 10 calls a second.', ok: false },
        { label: 'The 20 second wait between retries keeps every run open for too long.', ok: false },
        { label: 'The scheduler reads fewer rows than before the change.', ok: false },
        { label: 'Each call carries one event, so at 8 calls a second the flow sends 480 events a minute while 700 arrive.', ok: true },
      ],
      fixWhere: 'src/main/mule/tracking-batches.xml: group the rows by 100 in a Transform Message and post each group to the multi event endpoint of Bayline inside the Parallel For Each',
      fix: [
        { label: 'Group the rows by 100 and post each group in one call to /v1/tracking-events/batch', ok: true, note: 'One call carries 100 events, so 8 calls a second can carry far more than the 700 events a minute that arrive. The limit of calls a second stays respected, and a retry repeats a whole group.', log: [['INFO', 'push-tracking-flow: 2000 events sent in 20 calls, 0 answers of 429']] },
        { label: 'Raise maxConcurrency to 12 to send faster', ok: false, note: 'Twelve calls in flight is above the 10 calls a second limit. The 429 answers and the one hour block of the first problem come back.', log: [['ERROR', 'push-tracking-flow: HTTP:TOO_MANY_REQUESTS 429, client blocked until 03:50']] },
        { label: 'Delete events older than 15 minutes from TRACKING_QUEUE', ok: false, note: 'The queue gets short and the parcels show nothing for those events at all. Customers see no tracking where they saw late tracking.', log: [['WARN', 'TRACKING_QUEUE: 14,200 events deleted, never sent to Bayline']] },
        { label: 'Run the scheduler every 10 seconds in place of every 60', ok: false, note: 'Each run still sends one event for each call at the same 8 calls a second, so the sending rate does not change. Runs now overlap and read the same rows.', log: [['WARN', 'push-tracking-flow: 6 runs overlap, same 2000 rows read']] },
      ],
      deployed: [['INFO', 'push-tracking-flow: queue back to 0 waiting, oldest event 40 s']],
      lesson: 'Limiting the rate made the flow safe but also slow, and the slowness showed only when the arrivals were higher than the new sending rate. After you cap a rate, compare it with the arrival rate and use bigger calls where the partner offers them.',
    },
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
    symptom: 'Brightmart ships some orders two or three times. The Mule log shows a timeout and then a success.',
    story:
      'orders-papi sends each web purchase order to the Brightmart ERP with POST /orders. The ERP is slow at night. This week 37 orders were shipped twice.',
    app: 'orders-papi',
    flow: {
      name: 'send-po-flow',
      steps: [
        ['src', 'Anypoint MQ Subscriber', 'purchase-orders queue'],
        ['map', 'Transform Message', 'PO to ERP order'],
        ['call', 'Until Successful + HTTP Request', 'POST /orders, 3 retries'],
        ['save', 'Database Update', 'PURCHASE_ORDERS status SENT'],
      ],
      handler: ['On Error Propagate', 'ANY: message back to the queue'],
      after: [
        ['src', 'Anypoint MQ Subscriber', 'purchase-orders queue'],
        ['map', 'Transform Message', 'PO to ERP order'],
        ['call', 'Until Successful + HTTP Request', 'POST /orders, Idempotency-Key = PO number'],
        ['save', 'Database Update', 'PURCHASE_ORDERS status SENT'],
      ],
    },
    failAt: 'call',
    metrics: [
      { id: 'sent', label: 'Purchase orders sent', start: 410, broken: 2, patched: 2, fixed: 2 },
      { id: 'dupes', label: 'Duplicate orders in the ERP', start: 37, broken: 0.5, patched: 0, fixed: 0 },
      { id: 'caught', label: 'Repeats answered from the idempotency key', start: 0, broken: 0, patched: 0, fixed: 0, retest: 1 },
    ],
    logs: {
      start: [
        ['ERROR', 'send-po-flow: HTTP:TIMEOUT POST /orders after 10000 ms, PO-{n}'],
        ['WARN', 'send-po-flow: until-successful retry 1 of 3'],
        ['INFO', 'send-po-flow: PO-{n} accepted, ERP order ER-88213'],
      ],
      broken: [
        ['INFO', 'send-po-flow: PO-{n} accepted (201)'],
        ['ERROR', 'send-po-flow: HTTP:TIMEOUT POST /orders after 10000 ms, PO-{n}, retrying'],
        ['INFO', 'send-po-flow: PO-{n} accepted (201) on retry, the ERP already created it on the first try'],
      ],
      patched: [['INFO', 'send-po-flow: PO-{n} accepted (201)']],
      fixed: [['INFO', 'send-po-flow: PO-{n} accepted (201), Idempotency-Key PO-{n}']],
    },
    evidence: [
      { title: 'ERP order report for PO-4471', text: 'ER-88207  PO-4471  created 01:12:04  qty 40\nER-88213  PO-4471  created 01:12:19  qty 40' },
      { title: 'ERP API guide: POST /orders', text: 'Send an Idempotency-Key header (max 64 chars).\nA repeat with the same key within 24 hours returns the first response (201)\nand creates nothing new.' },
      { title: 'The call in orders-papi.xml', text: '<until-successful maxRetries="${erp.maxRetries}" millisBetweenRetries="5000">\n  <http:request method="POST" config-ref="ERP_API" path="/orders"/>\n</until-successful>' },
    ],
    guide: {
      plain: {
        happened: 'Some purchase orders are shipped two or three times.',
        why: 'The ERP is slow at night. Mule stops waiting after 10 seconds and sends the order again, but the ERP had already created the first one. It cannot tell a retry from a new order.',
        goal: 'Find the call that sends the order, then add a header that gives each purchase order one fixed key, so a repeat is recognised.',
      },
      terms: [
        ['Idempotency key', 'A value sent with a request. If the same key arrives again, the receiver returns the first result and creates nothing new.'],
        ['Retry', 'Sending the same call again after it failed or timed out.'],
        ['Duplicate', 'A second copy of something that should exist once, here an order in the ERP.'],
        ['Header', 'An extra named value sent with an HTTP call, apart from the body.'],
        ['PO number', 'The purchase order number. It names one order and is the same on every try.'],
      ],
      tools: [
        { id: 'report', title: 'ERP: orders of PO-4471', relevant: true, text: 'PO-4471 has 2 orders\nfirst created 01:12:04\nsecond created 01:12:19\nsame quantity on both: 40', says: 'The same purchase order exists twice, 15 seconds apart. The second is a retry that created a new order.' },
        { id: 'guide', title: 'ERP API guide: POST /orders', relevant: true, text: 'Header Idempotency-Key, up to 64 characters\nSame key within 24 hours: the first answer comes back\nNo new order is created', says: 'The ERP can protect itself from repeats, but only if the caller sends a key.' },
        { id: 'xml', title: 'The flow file orders-papi.xml', relevant: true, text: '<until-successful maxRetries="${erp.maxRetries}"\n    millisBetweenRetries="5000">\n  <http:request method="POST" path="/orders"/>', says: 'The call retries, and it sends no header that names the order.' },
        { id: 'mq', title: 'Anypoint MQ: the purchase-orders queue', relevant: false, text: 'Messages delivered: 410\nDelivered twice: 0\nIn the dead letter queue: 0', says: 'The queue gave each purchase order once. The repeat comes from the retry in the flow.' },
        { id: 'table', title: 'Table PURCHASE_ORDERS', relevant: false, text: 'PO-4471: 1 row, status SENT\nRows with the same PO number: 1 each', says: 'Our own table has one row for each order. The duplicates are only in the ERP.' },
        { id: 'worker', title: 'Runtime Manager: the worker', relevant: false, text: 'Status: running\nCPU 22%, memory 47%\nRestarts today: 0', says: 'The app is healthy. This is not a crash or a memory problem.' },
      ],
      edit: {
        hints: [
          'Open src/main/mule/orders-papi.xml. Change this: the HTTP Request to the ERP in send-po-flow, Headers tab.',
          'Open the request tag, add a headers element with Idempotency-Key, and close the request. The key must be the same on every try.',
          '1. In <http:request>, replace /> with > 2. After the line path="/orders"> add <http:headers>#[{ \'Idempotency-Key\': vars.poNumber }]</http:headers> 3. After the line <http:headers>#[{ \'Idempotency-Key\': vars.poNumber }]</http:headers> add </http:request>',
        ],
        template: `<until-successful maxRetries="\${erp.maxRetries}"
    millisBetweenRetries="[[ms|5000]]">
  <http:request method="POST" config-ref="ERP_API"
      path="/orders"[[open|/>]]
    [[hdr|]]
  [[close|]]
</until-successful>`,
        pass: { open: '>', hdr: "<http:headers>#[{ 'Idempotency-Key': vars.poNumber }]</http:headers>", close: '</http:request>' },
        fields: {
          ms: { accept: (v) => /^\d+$/.test(v) && Number(v) >= 1000 && Number(v) <= 60000, note: 'The wait between tries is already fine. A very short wait floods the ERP and a very long one holds the order.' },
          open: { accept: (v) => /^>$/.test(v), note: 'The request tag is still closed with /> so it cannot hold a header.' },
          hdr: { accept: (v) => /^<http:headers>\s*#\[\s*\{\s*['"]Idempotency-Key['"]\s*:\s*(vars|payload)\.poNumber\s*\}\s*\]\s*<\/http:headers>$/.test(v), note: 'The key is missing, or it is not the PO number. A new random value on each try makes the ERP treat every retry as a new order.' },
          close: { accept: (v) => /^<\/http:request>$/.test(v), note: 'The request element is not closed after the header.' },
        },
        wrongLog: [
          ['INFO', 'Deploying the new version of the application...'],
          ['ERROR', 'send-po-flow: HTTP:TIMEOUT POST /orders after 10000 ms, PO-{n}, retrying'],
          ['INFO', 'send-po-flow: PO-{n} accepted (201) on retry, the ERP created a second order, no usable key was sent'],
        ],
      },
    },
    quick: {
      options: [
        { label: 'Set erp.maxRetries to 0 in Runtime Manager and ask the ERP team to cancel the 37 duplicates', ok: true, note: 'No retry, no second order. The duplicates are cancelled before they ship. But the first network blip now fails the PO with nobody to resend it, and someone will turn the retries back on.', log: [['INFO', 'Runtime Manager: erp.maxRetries set to 0, app restarted'], ['INFO', 'ERP: 37 duplicate orders cancelled']] },
        { label: 'Delete the duplicate rows from PURCHASE_ORDERS', ok: false, note: 'Our table has one row per PO and is right. The duplicates are in the ERP, and they still ship.' },
        { label: 'Restart orders-papi', ok: false, note: 'The next slow answer is retried in the same way and creates another duplicate.', log: [['INFO', 'Application restarted'], ['ERROR', 'send-po-flow: HTTP:TIMEOUT POST /orders after 10000 ms, retrying']] },
      ],
      relapse: 10,
      back: [['WARN', 'erp.maxRetries set back to 3: a network blip failed 6 POs with no retry'], ['INFO', 'send-po-flow: PO-{n} accepted on retry, the ERP already created it on the first try']],
    },
    permanent: {
      file: 'src/main/mule/orders-papi.xml',
      where: 'Anypoint Studio: the HTTP Request to the ERP in send-po-flow, Headers tab',
      lang: 'xml',
      before: `<until-successful maxRetries="\${erp.maxRetries}"
    millisBetweenRetries="5000">
  <http:request method="POST" config-ref="ERP_API"
      path="/orders"/>
</until-successful>`,
      options: [
        {
          label: 'Send the PO number as Idempotency-Key on every try',
          ok: true,
          note: 'The key is the same on the first call and on each retry, so the ERP creates the order once and answers the repeats with the first 201. The retry stays, so a network blip is still recovered. The key comes from the business data, not from a new random id per try.',
          after: `<until-successful maxRetries="\${erp.maxRetries}"
    millisBetweenRetries="5000">
  <http:request method="POST" config-ref="ERP_API"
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
          after: `<http:request method="POST" config-ref="ERP_API"
    path="/orders"/>`,
        },
        {
          label: 'Wait 30 seconds between retries',
          ok: false,
          note: 'The first try already created the order. A longer wait does not change that the second try creates another one.',
          after: `<until-successful maxRetries="\${erp.maxRetries}"
    millisBetweenRetries="30000">
  <http:request method="POST" config-ref="ERP_API"
      path="/orders"/>
</until-successful>`,
        },
        {
          label: 'Send a new random UUID as Idempotency-Key',
          ok: false,
          note: 'The UUID is made again on each try, so every retry carries a new key and the ERP treats it as a new order.',
          after: `<until-successful maxRetries="\${erp.maxRetries}"
    millisBetweenRetries="5000">
  <http:request method="POST" config-ref="ERP_API"
      path="/orders">
    <http:headers>#[{ 'Idempotency-Key': uuid() }]</http:headers>
  </http:request>
</until-successful>`,
        },
      ],
    },
    retest: [
      ['ERROR', 'send-po-flow: HTTP:TIMEOUT POST /orders after 10000 ms, PO-{n}, retrying'],
      ['INFO', 'send-po-flow: PO-{n} retry answered 201 with the first order ER-88302, Idempotency-Key matched'],
      ['INFO', 'ERP order report: one order for each PO, 0 duplicates'],
    ],
    cause: 'A POST that times out may still have been processed by the partner. until-successful retries it as if nothing happened, and the partner has no way to tell a retry from a new order, so it creates a second one.',
    second: {
      title: 'A revised PO is answered from the first key and the change is lost',
      symptom: 'When a buyer changes the quantity of a PO within a day, the ERP keeps the old quantity and answers 201. Warehouses ship the old amount.',
      error: 'No error: the ERP answered 201 from the first request, the changed quantity of PO-4471 was never applied',
      log: [
        ['INFO', 'send-po-flow: PO-{n} revision 2 sent, quantity 60, Idempotency-Key PO-{n}'],
        ['WARN', 'ERP: Idempotency-Key PO-{n} seen 3 h ago, first response 201 returned, request body ignored'],
        ['ERROR', 'ERP order ER-{n}: quantity 40, the PO says 60, 1 order only'],
      ],
      causes: [
        { label: 'The Transform Message maps the old quantity into the revised PO.', ok: false },
        { label: 'The key is only the PO number, so the ERP treats a revised PO inside 24 hours as a repeat and ignores the new body.', ok: true },
        { label: 'The ERP stopped reading the Idempotency-Key header after its update.', ok: false },
        { label: 'until-successful retried the POST and created a second order.', ok: false },
      ],
      fixWhere: 'src/main/mule/po-key.xml: the Idempotency-Key header of the HTTP Request, built from the PO number and the revision number',
      fix: [
        { label: 'Ask the ERP team to keep keys for 1 hour in place of 24 hours', ok: false, note: 'The ERP team does not change it for one client, and a retry that comes after an hour would create a duplicate again.', log: [['WARN', 'ERP team: key retention is the same for all clients']] },
        { label: 'Send a new random UUID as the key for every revision and every try', ok: false, note: 'A retry of one revision then carries a new key and the ERP creates the order twice, which was the first problem.', log: [['ERROR', 'ERP: 2 orders created for PO-{n}, 2 keys']] },
        { label: 'Build the key from the PO number and the revision number', ok: true, note: 'Every try of one revision sends the same key, so a retry is answered from the first result. A new revision has a new key and the ERP applies the new body.', log: [['INFO', 'send-po-flow: PO-{n} revision 2 accepted, Idempotency-Key PO-{n}-R2, quantity 60']] },
        { label: 'Send revisions without a key', ok: false, note: 'A revision that times out and is retried then creates a second order, and the ERP has no way to tell the two apart.', log: [['WARN', 'ERP: second order for PO-{n} revision 2']] },
      ],
      deployed: [['INFO', 'send-po-flow: Idempotency-Key now PO number plus revision']],
      lesson: 'An idempotency key stops duplicates, but a key that is too coarse also stops real changes. Choose a key that names one intended operation, and test a changed request with the same business id.',
    },
    runbook: {
      quick: 'Turn off the retry for tonight and ask the partner to cancel the duplicates before they ship.',
      permanent: 'Make the POST idempotent: send a business key (the PO number) as Idempotency-Key, the same on every try, so the partner answers a repeat with the first result. Keep the retry for connectivity errors.',
      where: ['src/main/mule/orders-papi.xml: http:headers on the http:request to the ERP', 'The interface agreement: which header the partner reads and how long it keeps the key'],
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
      'shipments-papi asks Bayline Carriers for a shipping label for each parcel. Since 01:00 every call fails at the handshake and the warehouse cannot print labels.',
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
    guide: {
      plain: {
        happened: 'Every call to the carrier label service fails at the secure connection, so the warehouse prints no labels.',
        why: 'The carrier changed its certificate to one from a new authority. The app keeps a list of authorities it trusts, and the new one is not on that list, so Java refuses the connection.',
        goal: 'Find the trust list the app uses, add the new authority next to the old one, and point the app at the new file.',
      },
      terms: [
        ['Certificate', 'A digital document that proves who a server is. A trusted authority signs it.'],
        ['CA', 'Certificate authority: the company that signs certificates. The app trusts only the CAs on its list.'],
        ['Truststore', 'A file that holds the CAs the app trusts. Here it is truststore.jks.'],
        ['PKIX path building failed', 'Java could not link the server certificate to any CA on the trust list.'],
        ['Handshake', 'The first exchange when a secure connection opens. Trust is checked there.'],
      ],
      tools: [
        { id: 'openssl', title: 'Check of the carrier gateway from a terminal', relevant: true, text: 'Certificate for partners.bayline.example.com\nIssued by: Example Trust G3\nValid from: 3 Nov 2026\nVerify result: unable to get local issuer certificate', says: 'The gateway now uses a certificate from a CA called Example Trust G3, and our side cannot link it to a trusted CA.' },
        { id: 'keytool', title: 'Content of the truststore of the app', relevant: true, text: 'Entries: 1\nbayline-ca-g2   trustedCertEntry   added Mar 2024', says: 'The truststore holds only the old G2 CA. The G3 CA is missing.' },
        { id: 'xml', title: 'The file shipments-papi.xml', relevant: true, text: '<tls:trust-store path="truststore.jks" type="jks"\n    password="${secure::truststore.password}"/>', says: 'The app reads the old truststore from a fixed name. This is where the new file must be named.' },
        { id: 'status', title: 'Carrier status page', relevant: false, text: 'Partner gateway: operational\nIncidents today: 0', says: 'The carrier is up. It is not an outage on their side.' },
        { id: 'dns', title: 'DNS and network of the worker', relevant: false, text: 'DNS lookup of partners.bayline.example.com: ok\nTCP connect on 443: 40 ms', says: 'The connection reaches the gateway. It fails only when trust is checked.' },
        { id: 'worker', title: 'Runtime Manager: the worker', relevant: false, text: 'Status: running\nCPU 15%, memory 52%\nRestarts today: 0', says: 'The app is healthy. A restart will not add a CA to the list.' },
      ],
      edit: {
        hints: [
          'Open src/main/mule/shipments-papi.xml. Change this: the Bayline_API HTTP Request configuration, TLS tab, and the truststore in src/main/resources.',
          'Use a new truststore file that holds both CAs, and take its path from a property. Write the keytool step as a comment so the team can repeat it.',
          '1. In <tls:trust-store>, replace truststore.jks with ${bayline.truststore.path}',
        ],
        template: `[[note|]]
<http:request-config name="Bayline_API">
  <http:request-connection protocol="HTTPS"
      host="\${bayline.host}" port="443">
    <tls:context>
      <tls:trust-store path="[[path|truststore.jks]]" type="jks"
          password="\${secure::truststore.password}"/>
    </tls:context>
  </http:request-connection>
</http:request-config>`,
        pass: { note: '<!-- keytool -importcert -alias bayline-ca-g3 -file bayline-ca-g3.pem -keystore truststore-2026.jks (keeps bayline-ca-g2 as well) -->', path: '${bayline.truststore.path}' },
        fields: {
          note: { accept: (v) => /^<!--(?=[\s\S]*importcert)(?=[\s\S]*bayline-ca-g3)(?=[\s\S]*truststore-2026\.jks)[\s\S]*-->$/.test(v), note: 'The step that adds the G3 CA to the new truststore is not written down, so the file may still hold only G2.' },
          path: { accept: (v) => /^\$\{bayline\.truststore\.path\}$/.test(v) || /^truststore-2026\.jks$/.test(v), note: 'The app still reads the old truststore.jks, which holds only the G2 CA.' },
        },
        wrongLog: [
          ['INFO', 'Deploying the new version of the application...'],
          ['DEBUG', 'TLS: server certificate issuer CN=Example Trust G3, no trusted CA found in the truststore'],
          ['ERROR', 'post-labels-flow: HTTP:CONNECTIVITY PKIX path building failed, the app still reads the old truststore'],
        ],
      },
    },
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
      file: 'src/main/mule/shipments-papi.xml',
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
    second: {
      title: 'The new certificate only covers one host name',
      symptom: 'Labels print again, but parcel tracking in the same app fails at the handshake with a name mismatch.',
      error: 'HTTP:CONNECTIVITY: No subject alternative names matching DNS name api.bayline.example.com found',
      log: [
        ['DEBUG', 'TLS: server certificate SAN partners.bayline.example.com, valid until Nov 2027, trusted by alias bayline-ca-g3'],
        ['INFO', 'post-labels-flow: label for parcel P-{n} created'],
        ['ERROR', 'track-parcel-flow: HTTP:CONNECTIVITY No subject alternative names matching DNS name api.bayline.example.com found'],
      ],
      causes: [
        { label: 'The G3 root is missing from truststore-2026.jks.', ok: false },
        { label: 'The new certificate has expired.', ok: false },
        { label: 'The tracking flow calls api.bayline.example.com, and the new certificate only lists partners.bayline.example.com.', ok: true },
        { label: 'The truststore password is wrong for the tracking flow.', ok: false },
      ],
      fixWhere: 'src/main/resources/config.yaml and src/main/mule/shipments-papi.xml: the host of the Bayline_Tracking configuration',
      fix: [
        { label: 'Set insecure="true" on the trust store of the tracking configuration', ok: false, note: 'The name check is skipped, and so is every other check of the certificate. Anyone between Mule and Bayline can pose as Bayline.', log: [['WARN', 'Bayline_Tracking: certificate validation is off']] },
        { label: 'Point the tracking configuration at partners.bayline.example.com through a property', ok: true, note: 'The name in the URL then matches the name in the certificate, and the trust path is already good. The host stays in config.yaml, so a later move at Bayline is a property change.', log: [['INFO', 'track-parcel-flow: handshake OK with partners.bayline.example.com, history of parcel P-{n} shown']] },
        { label: 'Add the leaf certificate of the gateway to the truststore as a trusted entry', ok: false, note: 'Trust is not the problem. The handshake gets to the name check and fails there the same way.', log: [['ERROR', 'track-parcel-flow: HTTP:CONNECTIVITY No subject alternative names matching DNS name api.bayline.example.com found']] },
        { label: 'Add the old G2 certificate to a tls:key-store', ok: false, note: 'The key store holds our own identity for mutual TLS. It plays no part in checking the name of the server.', log: [['ERROR', 'track-parcel-flow: HTTP:CONNECTIVITY No subject alternative names matching DNS name api.bayline.example.com found']] },
      ],
      deployed: [['INFO', 'Bayline_Tracking: host set to partners.bayline.example.com from bayline.tracking.host']],
      lesson: 'The trust error stopped every call before the name was ever checked, so this flow looked fine until the trust was fixed. After a certificate change, test every host name the app calls, not only the one that failed.',
    },
    runbook: {
      quick: 'Ask the partner to serve the old certificate until the truststore is updated.',
      permanent: 'Import the new root CA into the truststore next to the old one, keep the truststore path in a property and the password in secure properties, and redeploy before the partner switches.',
      where: ['src/main/resources/truststore-2026.jks: the trust store with both roots', 'src/main/mule/shipments-papi.xml: tls:trust-store of Bayline_API'],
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
      'refunds-papi posts each approved refund to Kestrel Payments with POST /v1/refunds and marks it SENT. Customers ask where their money is, and customer service has 64 open complaints. The provider says it rejected those refunds.',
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
    guide: {
      plain: {
        happened: 'Customers wait for refunds that the payment provider refused, and our table says SENT.',
        why: 'Someone widened the list of accepted answers to 200..499. A 400 "refused" answer now counts as a success, so the flow saves SENT and nobody sees the refusal.',
        goal: 'Find the setting that decides what counts as a success, narrow it, and handle a refused refund in the error handler.',
      },
      terms: [
        ['Response validator', 'A check on the HTTP answer. It decides which status codes are a success and which raise an error.'],
        ['400 and 409', '400 means the provider refused the request. 409 means the provider already has this refund, which is fine for us.'],
        ['On Error Continue', 'An error handler that deals with the error and then lets the flow end as a success, without sending the error on.'],
        ['REJECTED', 'The status we want to save when the provider refuses a refund, so a person can see it.'],
        ['Reconciliation', 'Comparing our records with the partner records to find differences.'],
      ],
      tools: [
        { id: 'dash', title: 'Payment provider dashboard: refused refunds', relevant: true, text: 'Last 30 days, refused: 64\nACCOUNT_CLOSED: 41\nAMOUNT_ABOVE_CHARGE: 23', says: 'The provider refused 64 refunds and gives a reason for each.' },
        { id: 'db', title: 'Query on the REFUNDS table', relevant: true, text: 'SENT: 5,210 rows\nREJECTED: 0 rows\nREFUND status values used: SENT only', says: 'Our table has no REJECTED at all. The 64 refused refunds sit inside SENT.' },
        { id: 'xml', title: 'The flow file refunds-papi.xml', relevant: true, text: '<http:success-status-code-validator\n    values="200..499"/>\n<error-handler>\n  <on-error-propagate type="ANY"/>', says: 'A 400 is inside the accepted range, so no error is raised. The handler never sees it.' },
        { id: 'mq', title: 'Anypoint MQ: the approved-refunds queue', relevant: false, text: 'Messages acknowledged: all\nIn the dead letter queue: 0\nOldest message: 2 s', says: 'The queue works. Every refund is taken and acknowledged.' },
        { id: 'worker', title: 'Runtime Manager: the worker', relevant: false, text: 'Status: running\nCPU 20%, memory 44%\nRestarts today: 0', says: 'The app is healthy. Nothing is stuck.' },
        { id: 'net', title: 'Network and certificate check', relevant: false, text: 'DNS lookup: ok\nTLS handshake: 85 ms\nConnection errors: 0', says: 'The calls reach the provider and get answers. The connection is not the problem.' },
      ],
      edit: {
        hints: [
          'Open src/main/mule/refunds-papi.xml. Change this: the HTTP Request to Kestrel, Response tab, and the error handler of send-refund-flow.',
          'Then add an On Error Continue for HTTP:BAD_REQUEST that saves REJECTED with the reason and calls the flow send-refund-rejected-alert. Keep On Error Propagate for the other errors.',
          '1. In <http:success-status-code-validator>, replace 200..499 with 200..299,409 2. After the line <error-handler> add <on-error-continue type="HTTP:BAD_REQUEST"> <db:update config-ref="Refunds_DB"> 3. After the line <on-error-continue type="HTTP:BAD_REQUEST"> <db:update config-ref="Refunds_DB"> add <db:sql>UPDATE REFUNDS SET status = \'REJECTED\', reason = :reason WHERE refund_id = :id</db:sql> 4. After the line <db:sql>UPDATE REFUNDS SET status = \'REJECTED\', reason = :reason WHERE refund_id = :id</db:sql> add <db:input-parameters>#[{ reason: error.errorMessage.payload.errors[0].code, id: vars.refundId }]</db:input-parameters> 5. After the line <db:input-parameters>#[{ reason: error.errorMessage.payload.errors[0].code, id: vars.refundId }]</db:input-parameters> add </db:update> <flow-ref name="send-refund-rejected-alert"/> </on-error-continue>',
        ],
        template: `<http:request method="POST" config-ref="Kestrel_API"
    path="/v1/refunds">
  <http:response-validator>
    <http:success-status-code-validator values="[[codes|200..499]]"/>
  </http:response-validator>
</http:request>

<error-handler>
  [[open|]]
    [[sql|]]
    [[params|]]
  [[close|]]
  <on-error-propagate type="ANY"/>
</error-handler>`,
        pass: {
          codes: '200..299,409',
          open: '<on-error-continue type="HTTP:BAD_REQUEST"> <db:update config-ref="Refunds_DB">',
          sql: "<db:sql>UPDATE REFUNDS SET status = 'REJECTED', reason = :reason WHERE refund_id = :id</db:sql>",
          params: '<db:input-parameters>#[{ reason: error.errorMessage.payload.errors[0].code, id: vars.refundId }]</db:input-parameters>',
          close: '</db:update> <flow-ref name="send-refund-rejected-alert"/> </on-error-continue>',
        },
        fields: {
          codes: { accept: (v) => /^(200\s*\.\.\s*299\s*,\s*409|409\s*,\s*200\s*\.\.\s*299)$/.test(v), note: 'The accepted codes still hide a 400, or they drop the 409 that means the provider already has the refund.' },
          open: { accept: (v) => /^<on-error-continue\s+type\s*=\s*["']HTTP:BAD_REQUEST["']\s*>\s*<db:update\s+config-ref\s*=\s*["']Refunds_DB["']\s*>$/.test(v), note: 'There is no handler for HTTP:BAD_REQUEST that opens the update on Refunds_DB, so a refused refund is not recorded.' },
          sql: { accept: (v) => /^<db:sql>\s*UPDATE\s+REFUNDS\s+SET\s+status\s*=\s*'REJECTED'\s*,\s*reason\s*=\s*:reason\s+WHERE\s+refund_id\s*=\s*:id\s*<\/db:sql>$/i.test(v), note: 'The SQL does not set the status to REJECTED with the reason for this refund.' },
          params: { accept: (v) => /^<db:input-parameters>\s*#\[\s*\{\s*reason\s*:\s*error\.errorMessage\.payload\.errors\[0\]\.code\s*,\s*id\s*:\s*vars\.refundId\s*\}\s*\]\s*<\/db:input-parameters>$/.test(v), note: 'The update does not get the reason from the provider answer and the refund id.' },
          close: { accept: (v) => /^<\/db:update>\s*<flow-ref\s+name\s*=\s*["']send-refund-rejected-alert["']\s*\/>\s*<\/on-error-continue>$/.test(v), note: 'The update is not closed, or customer service is not alerted with send-refund-rejected-alert.' },
        },
        wrongLog: [
          ['INFO', 'Deploying the new version of the application...'],
          ['INFO', 'send-refund-flow: refund RF-{n} sent, Kestrel status 400, set to SENT'],
          ['WARN', 'Customer service: new complaint, the refund shows sent but never arrived'],
        ],
      },
    },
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
      file: 'src/main/mule/refunds-papi.xml',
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
    second: {
      title: 'The error handler fails on a rejection that is not JSON',
      symptom: 'Most rejected refunds are now parked as REJECTED, but a few come back again and again from the queue and then land in the dead letter queue.',
      error: 'MULE:EXPRESSION: You called the function \'Value Selector\' with these arguments: 1: String, 2: Name ("errors") in the error handler',
      log: [
        ['ERROR', 'send-refund-flow: HTTP:BAD_REQUEST 400 from the Kestrel gateway, the body is an HTML page, not JSON'],
        ['ERROR', 'send-refund-flow: MULE:EXPRESSION in the error handler, Value Selector on String, errors[0].code'],
        ['WARN', 'approved-refunds: refund RF-{n} not acknowledged, delivery {n}'],
        ['INFO', 'send-refund-flow: refund RF-{n} answered 409, already at Kestrel, set to SENT'],
      ],
      causes: [
        { label: 'The handler reads errors[0].code from every 400, but a 400 from the Kestrel gateway has an HTML body, so the handler itself fails.', ok: true },
        { label: 'Kestrel rejects valid refunds, so the list of accepted codes is wrong.', ok: false },
        { label: 'The subscriber acknowledges the refund too early, so it comes back.', ok: false },
        { label: 'The 409 status is no longer accepted.', ok: false },
      ],
      fixWhere: 'src/main/mule/refund-rejection.xml: the db:input-parameters of the On Error Continue for HTTP:BAD_REQUEST',
      fix: [
        { label: 'Raise maxRedelivery of the subscriber to 20', ok: false, note: 'The handler fails the same way 20 times, and the refund still ends in the dead letter queue. Kestrel gets 20 more rejected calls.', log: [['WARN', 'approved-refunds: refund RF-{n} delivery 20, dead letter queue next']] },
        { label: 'Add an On Error Continue for MULE:EXPRESSION that sets the status to SENT', ok: false, note: 'The refund stops coming back, but it is marked SENT again although Kestrel rejected it. This is the first problem again.', log: [['INFO', 'send-refund-flow: refund RF-{n} set to SENT after a handler error']] },
        { label: 'Put 400 back into the success status codes', ok: false, note: 'The refund is marked SENT again with no alert, which was the first problem.', log: [['INFO', 'send-refund-flow: refund RF-{n} sent, Kestrel status 400, set to SENT']] },
        { label: 'Read the reason with a default, and use the HTTP status when the body has no errors list', ok: true, note: 'The reason falls back to HTTP 400 when the body is not the expected JSON, so the update and the alert still run and the refund is REJECTED, not redelivered.', log: [['INFO', 'send-refund-flow: REFUNDS RF-{n} set to REJECTED, reason HTTP 400, alert sent']] },
      ],
      deployed: [['INFO', 'send-refund-flow: handler reads the reason with a default, 0 redeliveries in the last hour']],
      lesson: 'The handler only ran after the validator was fixed, so nobody had tested it with a body that is not JSON. Test every error handler with the wrong shape of body and with an empty body.',
    },
    runbook: {
      quick: 'Pull the rejected items from the partner report, correct their status, and settle them another way.',
      permanent: 'Accept only the status codes that mean success for this call (200..299 plus 409 here), and handle each 4xx error type in the error handler: record it, alert, and do not retry a request the partner will reject again.',
      where: ['src/main/mule/refunds-papi.xml: http:success-status-code-validator of the request to Kestrel', 'src/main/mule/refunds-papi.xml: the error-handler of send-refund-flow'],
      prevent: ['A daily reconciliation of our SENT refunds against the partner report', 'Review any response validator wider than 2xx in code review'],
    },
  },

  {
    id: 'http-text-plain-json',
    title: 'The partner sends JSON labelled text/plain',
    severity: 'P2',
    error: "MULE:EXPRESSION: You called the function 'Value Selector' with these arguments: 1: String (\"{\"events\":[{\"code\":\"DEL\"...\") 2: Name (\"events\")",
    symptom: 'Tracking lookups fail in the Transform Message since Bayline moved the API to a new gateway. The body is valid JSON, but DataWeave treats it as text.',
    story:
      'shipments-papi shows the tracking history of a parcel to Brightmart customer service. Bayline Carriers moved GET /v2/tracking to a new gateway last night. Since then every lookup fails and the screen stays empty.',
    app: 'shipments-papi',
    flow: {
      name: 'get-tracking-flow',
      steps: [
        ['src', 'HTTP Listener', 'GET /api/tracking/{parcelId}'],
        ['call', 'HTTP Request', 'GET /v2/tracking/{parcelId}'],
        ['map', 'Transform Message', 'payload.events to tracking history'],
        ['resp', 'Set Payload', 'history to the screen'],
      ],
      handler: ['On Error Propagate', 'ANY: 500 to customer service'],
      after: [
        ['src', 'HTTP Listener', 'GET /api/tracking/{parcelId}'],
        ['call', 'HTTP Request', 'GET /v2/tracking/{parcelId}'],
        ['map', 'Transform Message', 'read(payload, "application/json") to tracking history'],
        ['resp', 'Set Payload', 'history to the screen'],
      ],
    },
    failAt: 'map',
    metrics: [
      { id: 'failed', label: 'Tracking lookups failed', start: 38, broken: 3, patched: 0, fixed: 0 },
      { id: 'shown', label: 'Tracking histories shown', start: 0, broken: 0, patched: 4, fixed: 4 },
    ],
    logs: {
      start: [
        ['ERROR', "get-tracking-flow: MULE:EXPRESSION You called the function 'Value Selector' with these arguments: 1: String, 2: Name (\"events\")"],
        ['WARN', 'get-tracking-flow: 500 returned to customer service for parcel P-{n}'],
      ],
      broken: [
        ['DEBUG', 'get-tracking-flow: response from Bayline 200, Content-Type text/plain, payload is a String'],
        ['ERROR', 'get-tracking-flow: MULE:EXPRESSION Value Selector on String, parcel P-{n}'],
        ['ERROR', 'get-tracking-flow: MULE:EXPRESSION Value Selector on String, parcel P-{n}'],
      ],
      patched: [['INFO', 'get-tracking-flow: history of parcel P-{n} shown, 6 events']],
      fixed: [['INFO', 'get-tracking-flow: history of parcel P-{n} shown, 6 events, body read as application/json']],
    },
    evidence: [
      { title: 'curl -i https://api.bayline.example.com/v2/tracking/P-1042', text: 'HTTP/1.1 200 OK\nContent-Type: text/plain; charset=UTF-8\n\n{"events":[{"code":"PICKED","at":"2026-11-02T14:05:00Z"},{"code":"DEL","at":"2026-11-03T09:40:00Z"}]}' },
      { title: 'Anypoint Monitoring: shipments-papi, GET /api/tracking', text: 'Requests last hour: 41\nFailed: 38 (all MULE:EXPRESSION)\nHTTP calls to Bayline answered 200: 41' },
      { title: 'The Transform Message in shipments-papi.xml', text: '%dw 2.0\noutput application/json\n---\n{ history: payload.events map (e) -> {\n    status: e.code, at: e.at } }' },
    ],
    guide: {
      plain: {
        happened: 'The tracking screen stays empty for customer service, and every lookup fails in the Transform Message.',
        why: 'The carrier moved to a new gateway. It sends a JSON body but labels it as plain text. DataWeave trusts the label, so it sees a string of text and cannot pick events from it.',
        goal: 'Find where the script reads the body, and tell DataWeave that the body is JSON, whatever the label says.',
      },
      terms: [
        ['Content-Type', 'A header that says what kind of data the body is. DataWeave uses it to choose how to read the body.'],
        ['Payload', 'The data that travels through the flow. Here it is the body of the carrier answer.'],
        ['read()', 'A DataWeave function that parses text as a format you name, for example application/json.'],
        ['Value Selector', 'The part of the error text about payload.events. It fails when the payload is text and not an object.'],
        ['Gateway', 'The front door of the carrier API. A change there can change headers without changing the body.'],
      ],
      tools: [
        { id: 'curl', title: 'A call to the carrier API from a terminal', relevant: true, text: 'HTTP/1.1 200 OK\nContent-Type: text/plain; charset=UTF-8\nBody: {"events":[{"code":"PICKED"...},{"code":"DEL"...}]}', says: 'The body is valid JSON, but the label says text/plain.' },
        { id: 'monitor', title: 'Anypoint Monitoring: the tracking endpoint', relevant: true, text: 'Requests last hour: 41\nFailed: 38, all MULE:EXPRESSION\nCalls to the carrier answered with 200: 41', says: 'The carrier answers every call. The failure is inside our own Transform Message.' },
        { id: 'xml', title: 'The flow file shipments-papi.xml', relevant: true, text: 'output application/json\n---\n{ history: payload.events map (e) -> {\n    status: e.code, at: e.at } }', says: 'The script reads payload.events directly, so it depends on the label of the answer.' },
        { id: 'status', title: 'Carrier status page', relevant: false, text: 'Tracking API: operational\nError rate: 0%\nGateway release: last night', says: 'The carrier has no outage. It only changed its gateway.' },
        { id: 'worker', title: 'Runtime Manager: the worker', relevant: false, text: 'Status: running\nCPU 12%, memory 40%\nRestarts today: 0', says: 'The app is healthy and fast. It is not a resource problem.' },
        { id: 'tls', title: 'Certificate and network check', relevant: false, text: 'TLS handshake: 80 ms\nDNS lookup: ok\nConnection errors: 0', says: 'The connection works. The answers arrive in full.' },
      ],
      edit: {
        hints: [
          'Open src/main/mule/shipments-papi.xml. Change this: the Transform Message after the HTTP Request in get-tracking-flow.',
          'Add a var in the script header that reads the payload as application/json, and select events from that var.',
          '1. After the line output application/json add var body = read(payload, "application/json") 2. In <ee:set-payload>, replace payload with body',
        ],
        template: `<ee:transform>
  <ee:message>
    <ee:set-payload><![CDATA[%dw 2.0
output [[out|application/json]]
[[var|]]
---
{ history: [[src|payload]].events map (e) -> {
    status: e.code, at: e.at } }]]></ee:set-payload>
  </ee:message>
</ee:transform>`,
        pass: { var: 'var body = read(payload, "application/json")', src: 'body' },
        fields: {
          out: { accept: (v) => /^application\/json$/i.test(v), note: 'The output format is already right. The screen needs JSON.' },
          var: { accept: (v) => /^var\s+body\s*=\s*read\(\s*payload\s*,\s*(["'])application\/json\1\s*\)$/.test(v), note: 'The script does not yet read the payload as application/json, so it is still treated as text.' },
          src: { accept: (v) => /^body$/.test(v), note: 'The events are still selected from payload, which is text, and not from the parsed var body.' },
        },
        wrongLog: [
          ['INFO', 'Deploying the new version of the application...'],
          ['DEBUG', 'get-tracking-flow: response from Bayline 200, Content-Type text/plain, payload is a String'],
          ['ERROR', 'get-tracking-flow: MULE:EXPRESSION Value Selector on String, parcel P-{n}, the body is still not read as JSON'],
        ],
      },
    },
    quick: {
      options: [
        { label: 'Ask Bayline to send Content-Type application/json again on the tracking path of the new gateway', ok: true, note: 'Bayline sets the header on the gateway and DataWeave parses the body again. It is their setting, not ours, and the next gateway change can drop it.', log: [['INFO', 'Bayline: Content-Type application/json set on /v2/tracking at the partner gateway']] },
        { label: 'Restart shipments-papi', ok: false, note: 'The app is not stuck. The next answer still has Content-Type text/plain and fails in the same place.', log: [['INFO', 'Application restarted'], ['ERROR', 'get-tracking-flow: MULE:EXPRESSION Value Selector on String']] },
        { label: 'Tell customer service to ask the warehouse by phone', ok: false, note: 'It gets one parcel answered. The screen stays empty for everyone else.' },
      ],
      relapse: 10,
      back: [['WARN', 'Bayline: gateway release 2026.11.4 reset the response headers of /v2/tracking'], ['ERROR', 'get-tracking-flow: MULE:EXPRESSION Value Selector on String, Content-Type text/plain']],
    },
    permanent: {
      file: 'src/main/mule/shipments-papi.xml',
      where: 'Anypoint Studio: the Transform Message after the HTTP Request in get-tracking-flow',
      lang: 'xml',
      before: `<ee:transform>
  <ee:message>
    <ee:set-payload><![CDATA[%dw 2.0
output application/json
---
{ history: payload.events map (e) -> {
    status: e.code, at: e.at } }]]></ee:set-payload>
  </ee:message>
</ee:transform>`,
      options: [
        {
          label: 'Read the body as JSON in the script: read(payload, "application/json")',
          ok: true,
          note: 'read() parses a String or a stream with the media type you name, whatever the header says. It works with the old and the new gateway and with a repaired header, so the flow no longer depends on how the partner labels the body.',
          after: `<ee:transform>
  <ee:message>
    <ee:set-payload><![CDATA[%dw 2.0
output application/json
var body = read(payload, "application/json")
---
{ history: body.events map (e) -> {
    status: e.code, at: e.at } }]]></ee:set-payload>
  </ee:message>
</ee:transform>`,
        },
        {
          label: 'Send Accept: application/json on the request',
          ok: false,
          note: 'Accept is what we ask for. The gateway already returns JSON and only labels it wrong, so the Content-Type of the answer is still text/plain.',
          after: `<http:request method="GET" config-ref="Bayline_API"
    path="/v2/tracking/{parcelId}">
  <http:headers>#[{ 'Accept': 'application/json' }]</http:headers>
  <http:uri-params>#[{ parcelId: vars.parcelId }]</http:uri-params>
</http:request>`,
        },
        {
          label: 'Keep the script and add output application/json to the header',
          ok: false,
          note: 'The output directive is the format we write, and it is already there. The input is still read as text, so payload.events still fails.',
          after: `<ee:transform>
  <ee:message>
    <ee:set-payload><![CDATA[%dw 2.0
output application/json encoding="UTF-8"
---
{ history: payload.events map (e) -> {
    status: e.code, at: e.at } }]]></ee:set-payload>
  </ee:message>
</ee:transform>`,
        },
        {
          label: 'Cast the payload with payload as Object',
          ok: false,
          note: 'DataWeave cannot cast a String to an Object. The cast fails with a coercion error before the selector runs.',
          after: `<ee:transform>
  <ee:message>
    <ee:set-payload><![CDATA[%dw 2.0
output application/json
---
{ history: (payload as Object).events map (e) -> {
    status: e.code, at: e.at } }]]></ee:set-payload>
  </ee:message>
</ee:transform>`,
        },
      ],
    },
    retest: [
      ['DEBUG', 'get-tracking-flow: response from Bayline 200, Content-Type text/plain, payload is a String'],
      ['INFO', 'get-tracking-flow: history of parcel P-{n} shown, 6 events, body read as application/json'],
      ['INFO', 'get-tracking-flow: 0 failed lookups in the last 15 minutes with the header still wrong'],
    ],
    cause: 'DataWeave chooses how to read a payload from its Content-Type. The partner gateway sends JSON labelled text/plain, so the payload is a String and payload.events has nothing to select from. The script trusted the header instead of saying what the body is.',
    second: {
      title: 'An empty answer breaks the JSON read',
      symptom: 'Tracking shows for parcels with events, but parcels that have not been picked up yet show an error in place of "no events yet".',
      error: 'MULE:EXPRESSION: Unexpected end of input in read(payload, "application/json")',
      log: [
        ['INFO', 'get-tracking-flow: parcel P-{n} answered 200, Content-Type text/plain, 0 bytes'],
        ['ERROR', 'get-tracking-flow: MULE:EXPRESSION Unexpected end of input in read(payload, "application/json")'],
        ['DEBUG', 'get-tracking-flow: parcels with events, 6 of 6 read without error in the last hour'],
        ['WARN', 'Customer service: parcels not yet picked up show an error screen'],
      ],
      causes: [
        { label: 'Bayline moved back to Content-Type application/json, so read() parses the body twice.', ok: false },
        { label: 'An event field has a value that read() cannot parse.', ok: false },
        { label: 'The JSON from the new gateway is not valid for every parcel.', ok: false },
        { label: 'For a parcel with no events the gateway answers 200 with an empty body, and read() on an empty string raises an error.', ok: true },
      ],
      fixWhere: 'src/main/mule/tracking-history.xml: the Transform Message after the HTTP Request in get-tracking-flow',
      fix: [
        { label: 'Use an empty events list when the payload is empty, and read the body only when it has content', ok: true, note: 'isEmpty(payload) is checked before read(), so an empty body gives an empty history and the screen shows "no events yet". A body with content is read as before.', log: [['INFO', 'get-tracking-flow: parcel P-{n} has no events yet, empty history shown']] },
        { label: 'Wrap the Transform Message in a Try that continues on any error with an empty history', ok: false, note: 'The empty body works, but a real parse error of a bad body is hidden in the same way, and customer service sees an empty history in place of a problem.', log: [['WARN', 'get-tracking-flow: error ignored, empty history shown for P-{n}']] },
        { label: 'Send Accept: application/json on the request', ok: false, note: 'The gateway already answers 200 with an empty body. The header changes nothing for a parcel with no events.', log: [['ERROR', 'get-tracking-flow: MULE:EXPRESSION Unexpected end of input']] },
        { label: 'Add a Choice on attributes.statusCode == 204', ok: false, note: 'The gateway answers 200 for an empty history, not 204, so the Choice never matches.', log: [['ERROR', 'get-tracking-flow: MULE:EXPRESSION Unexpected end of input']] },
      ],
      deployed: [['INFO', 'get-tracking-flow: empty body handled, 0 failed lookups in the last hour']],
      lesson: 'The first fix made the script parse the body itself, so a body with nothing in it now reaches the parser. Test a parse step with an empty body, a body with one item and a body with many.',
    },
    runbook: {
      quick: 'Ask the partner to correct the Content-Type of the response on its gateway.',
      permanent: 'Read the body with the media type you know it has: read(payload, "application/json"). Do not depend on the Content-Type header of a partner for a format that the interface agreement fixes.',
      where: ['src/main/mule/shipments-papi.xml: the Transform Message after the http:request', 'The interface agreement: the format of the body of each response'],
      prevent: ['Add a contract test that calls the partner sandbox and parses the body after each gateway release', 'Log the Content-Type of partner responses at DEBUG so a header change shows up fast'],
    },
  },

  {
    id: 'http-stream-buffer-exceeded',
    title: 'A 60 MB rate card overflows the 512 KB stream buffer',
    severity: 'P2',
    error: 'MULE:STREAM_MAXIMUM_SIZE_EXCEEDED: The configured repeatable stream has exceeded its maximum buffer size of 524288 bytes',
    symptom: 'The nightly rate card load fails after a few seconds. The same call worked until the rate card grew past 1 MB in October.',
    story:
      'shipments-papi loads the Bayline rate card every night with GET /v2/rate-cards and writes it to the RATE_CARDS table. The load worked when the card was small. In October Bayline added the regional zones. Now the load fails each night and customers see last week rates.',
    app: 'shipments-papi',
    flow: {
      name: 'load-rate-card-flow',
      steps: [
        ['src', 'Scheduler', 'every night at 02:00'],
        ['call', 'HTTP Request', 'GET /v2/rate-cards, in memory stream max 512 KB'],
        ['map', 'Transform Message', 'rate card to rows'],
        ['save', 'Database Bulk Insert', 'RATE_CARDS'],
      ],
      handler: ['On Error Propagate', 'ANY: failed run, alert'],
      after: [
        ['src', 'Scheduler', 'every night at 02:00'],
        ['call', 'HTTP Request', 'GET /v2/rate-cards, file store stream, 512 KB in memory'],
        ['map', 'Transform Message', 'rate card to rows'],
        ['save', 'Database Bulk Insert', 'RATE_CARDS'],
      ],
    },
    failAt: 'call',
    metrics: [
      { id: 'failedruns', label: 'Failed nightly loads in a row', start: 4, broken: 0.5, patched: 0, fixed: 0 },
      { id: 'rows', label: 'Rate card rows loaded', start: 0, broken: 0, patched: 4000, fixed: 4000, max: 120000 },
    ],
    logs: {
      start: [
        ['ERROR', 'load-rate-card-flow: MULE:STREAM_MAXIMUM_SIZE_EXCEEDED The configured repeatable stream has exceeded its maximum buffer size of 524288 bytes'],
        ['WARN', 'load-rate-card-flow: run failed, RATE_CARDS still holds the card of last week'],
      ],
      broken: [
        ['DEBUG', 'load-rate-card-flow: reading response from Bayline, 524288 bytes buffered'],
        ['ERROR', 'load-rate-card-flow: MULE:STREAM_MAXIMUM_SIZE_EXCEEDED after 524288 bytes, run {n} failed'],
        ['WARN', 'load-rate-card-flow: RATE_CARDS not updated, run {n}'],
      ],
      patched: [['INFO', 'load-rate-card-flow: rate card of 60 MB read, 4000 rows loaded into RATE_CARDS']],
      fixed: [['INFO', 'load-rate-card-flow: rate card of 60 MB read through the file store, 4000 rows loaded']],
    },
    evidence: [
      { title: 'Anypoint Monitoring: shipments-papi, last 7 nights', text: 'load-rate-card-flow runs: 7\nFailed: 4 (MULE:STREAM_MAXIMUM_SIZE_EXCEEDED)\nFirst failure: the night the rate card passed 1 MB' },
      { title: 'curl -sI https://api.bayline.example.com/v2/rate-cards', text: 'HTTP/1.1 200 OK\nContent-Type: application/json\nContent-Length: 62914560' },
      { title: 'The request in shipments-papi.xml', text: '<http:request method="GET" config-ref="Bayline_API" path="/v2/rate-cards">\n  <repeatable-in-memory-stream\n      initialBufferSize="256" bufferSizeIncrement="256"\n      maxBufferSize="512" bufferUnit="KB"/>\n</http:request>' },
    ],
    guide: {
      plain: {
        happened: 'The nightly rate card load fails after a few seconds, so customers see last week rates.',
        why: 'The request keeps the answer in memory, up to 512 KB. The rate card grew to 60 MB, so the buffer fills and Mule stops the call with a stream error.',
        goal: 'Find the stream setting of the request and let the large answer spill to a temporary file, with a small part in memory.',
      },
      terms: [
        ['Repeatable stream', 'A stream that can be read more than once, so several steps can use the same answer.'],
        ['Buffer', 'A place that holds the part of the answer that was read but not used yet.'],
        ['In memory vs file store', 'In memory is fast but limited by the heap. File store keeps the extra part on the disk of the worker.'],
        ['Heap', 'The memory the app can use. A very large buffer can fill it.'],
        ['Content-Length', 'A header that tells how many bytes the answer has.'],
      ],
      tools: [
        { id: 'monitor', title: 'Anypoint Monitoring: the last 7 nights', relevant: true, text: 'Runs of the nightly load: 7\nFailed: 4, all MULE:STREAM_MAXIMUM_SIZE_EXCEEDED\nFirst failure: the night the card passed 1 MB', says: 'The failure started when the card grew. Nothing else changed.' },
        { id: 'curl', title: 'Header check of the rate card call', relevant: true, text: 'HTTP/1.1 200 OK\nContent-Type: application/json\nContent-Length: 62914560', says: 'The answer is about 60 MB. The buffer holds 512 KB.' },
        { id: 'xml', title: 'The flow file shipments-papi.xml', relevant: true, text: '<repeatable-in-memory-stream\n    initialBufferSize="256"\n    bufferSizeIncrement="256"\n    maxBufferSize="512" bufferUnit="KB"/>', says: 'The buffer is capped at 512 KB, sized for the old small card.' },
        { id: 'status', title: 'Carrier status page', relevant: false, text: 'Rate card API: operational\nErrors: 0\nLast change: regional zones added in October', says: 'The carrier works. It sends a bigger card now.' },
        { id: 'worker', title: 'Runtime Manager: the worker', relevant: false, text: 'Status: running\nHeap used: 41%\nRestarts today: 0', says: 'The worker has memory left. The limit is the setting, not the machine.' },
        { id: 'db', title: 'Table RATE_CARDS', relevant: false, text: 'Rows: card of last week\nBulk insert time: not reached\nLocks: none', says: 'The database is fine. The run stops before it writes any row.' },
      ],
      edit: {
        hints: [
          'Open src/main/mule/shipments-papi.xml. Change this: the HTTP Request in load-rate-card-flow, Streaming strategy field, plus config.yaml.',
          'Change the stream to a repeatable file store stream. Set the size of the part kept in memory from a property, and write the property in a comment.',
          '1. In <http:request>, replace repeatable-in-memory-stream with repeatable-file-store-stream 2. In <repeatable-file-store-stream>, replace initialBufferSize="256" bufferSizeIncrement="256" with inMemorySize="${rate.inMemoryKb}" 3. In <repeatable-file-store-stream>, replace maxBufferSize="512" bufferUnit="KB"/> with bufferUnit="KB"/>',
        ],
        template: `[[note|]]
<http:request method="GET" config-ref="Bayline_API"
    path="/v2/rate-cards">
  <[[el|repeatable-in-memory-stream]]
      [[sizes|initialBufferSize="256" bufferSizeIncrement="256"]]
      [[unit|maxBufferSize="512" bufferUnit="KB"/>]]
</http:request>`,
        pass: { note: '<!-- config.yaml: rate.inMemoryKb: "512" -->', el: 'repeatable-file-store-stream', sizes: 'inMemorySize="${rate.inMemoryKb}"', unit: 'bufferUnit="KB"/>' },
        fields: {
          note: { accept: (v) => /^<!--[\s\S]*rate\.inMemoryKb[\s\S]*-->$/.test(v), note: 'The property is not written anywhere, so nobody can see where the memory part is set.' },
          el: { accept: (v) => /^repeatable-file-store-stream$/.test(v), note: 'The stream still lives only in memory, so a 60 MB answer still passes the limit.' },
          sizes: { accept: (v) => /^inMemorySize\s*=\s*["']\$\{rate\.inMemoryKb\}["']$/.test(v), note: 'The size of the memory part is not set from the property rate.inMemoryKb.' },
          unit: { accept: (v) => /^bufferUnit\s*=\s*["']KB["']\s*\/>$/i.test(v), note: 'The old size limit is still there, or the tag is not closed with bufferUnit="KB"/>.' },
        },
        wrongLog: [
          ['INFO', 'Deploying the new version of the application...'],
          ['DEBUG', 'load-rate-card-flow: reading response from Bayline, 524288 bytes buffered'],
          ['ERROR', 'load-rate-card-flow: MULE:STREAM_MAXIMUM_SIZE_EXCEEDED after 524288 bytes, the stream still has no disk part'],
        ],
      },
    },
    quick: {
      options: [
        { label: 'Raise maxBufferSize to 128 MB and the worker to 1 vCore for tonight', ok: true, note: 'The whole card fits in memory and the load works. At 60 MB and growing it takes most of a small worker heap, and it fails again when the card passes the new limit.', log: [['INFO', 'Runtime Manager: rate.maxBufferMb set to 128, worker size 1 vCore'], ['INFO', 'Application restarted']] },
        { label: 'Restart shipments-papi', ok: false, note: 'The buffer limit is in the configuration. The next call stops at 512 KB again.', log: [['INFO', 'Application restarted'], ['ERROR', 'load-rate-card-flow: MULE:STREAM_MAXIMUM_SIZE_EXCEEDED after 524288 bytes']] },
        { label: 'Run the scheduler again every 5 minutes', ok: false, note: 'Each run gets the same 60 MB card and stops at the same 512 KB. It only adds load on Bayline.', log: [['ERROR', 'load-rate-card-flow: MULE:STREAM_MAXIMUM_SIZE_EXCEEDED after 524288 bytes']] },
      ],
      relapse: 10,
      back: [['WARN', 'Bayline: rate card now 140 MB with the new international zones'], ['ERROR', 'load-rate-card-flow: MULE:STREAM_MAXIMUM_SIZE_EXCEEDED, buffer limit 134217728 bytes, worker heap 91% used']],
    },
    permanent: {
      file: 'src/main/mule/shipments-papi.xml',
      where: 'Anypoint Studio: the HTTP Request in load-rate-card-flow, Streaming strategy field, plus config.yaml',
      lang: 'xml',
      before: `<http:request method="GET" config-ref="Bayline_API"
    path="/v2/rate-cards">
  <repeatable-in-memory-stream
      initialBufferSize="256" bufferSizeIncrement="256"
      maxBufferSize="512" bufferUnit="KB"/>
</http:request>`,
      options: [
        {
          label: 'Use a repeatable file store stream with a small in memory part',
          ok: true,
          note: 'The first 512 KB stay in memory and the rest goes to a temporary file on the worker disk, so a 60 MB or a 600 MB card uses the same small heap. The stream stays repeatable, so the Transform Message and the Bulk Insert can read it in turn. Streaming the Transform Message with deferred writes in place of loading it all keeps the heap flat.',
          after: `<!-- config.yaml: rate.inMemoryKb: "512" -->
<http:request method="GET" config-ref="Bayline_API"
    path="/v2/rate-cards">
  <repeatable-file-store-stream
      inMemorySize="\${rate.inMemoryKb}" bufferUnit="KB"/>
</http:request>`,
        },
        {
          label: 'Raise maxBufferSize to 256 MB in memory',
          ok: false,
          note: 'It passes tonight. The card grows every quarter, the buffer sits in the heap of a small worker, and the next large card fails with an out of memory error in place of a clear stream error.',
          after: `<http:request method="GET" config-ref="Bayline_API"
    path="/v2/rate-cards">
  <repeatable-in-memory-stream
      initialBufferSize="1" bufferSizeIncrement="8"
      maxBufferSize="256" bufferUnit="MB"/>
</http:request>`,
        },
        {
          label: 'Use a non repeatable stream',
          ok: false,
          note: 'A non repeatable stream does not buffer, so the size limit goes away. It can be read only once. The logger of the flow and the Transform Message both read it, so the second read gets an empty payload.',
          after: `<http:request method="GET" config-ref="Bayline_API"
    path="/v2/rate-cards">
  <non-repeatable-stream/>
</http:request>`,
        },
        {
          label: 'Set maxBufferSize="-1" so the buffer has no limit',
          ok: false,
          note: 'With no limit the buffer grows in the heap until the worker runs out of memory. The whole app, and every other flow in it, restarts in the middle of the load.',
          after: `<http:request method="GET" config-ref="Bayline_API"
    path="/v2/rate-cards">
  <repeatable-in-memory-stream
      initialBufferSize="256" bufferSizeIncrement="256"
      maxBufferSize="-1" bufferUnit="KB"/>
</http:request>`,
        },
      ],
    },
    retest: [
      ['WARN', 'Bayline: rate card now 140 MB with the new international zones'],
      ['DEBUG', 'load-rate-card-flow: 512 KB in memory, 139.5 MB in a temporary file, heap 38% used'],
      ['INFO', 'load-rate-card-flow: rate card of 140 MB loaded, 9400 rows in RATE_CARDS, 0 failed runs'],
    ],
    cause: 'The HTTP Request keeps the response in a repeatable in memory stream limited to 512 KB, sized for a card that is now 200 times larger. When the response passes the limit, Mule raises a stream error and the run fails before any row is written.',
    second: {
      title: 'The stream stays open too long and the gateway closes it',
      symptom: 'The load no longer stops at 512 KB, but it fails part way through the night with a cut connection when the rate card passes about 100 MB.',
      error: 'HTTP:CONNECTIVITY: Premature end of chunk coded message body: closing chunk expected',
      log: [
        ['WARN', 'load-rate-card-flow: reading the stream while inserting, 31 MB read in 118 s'],
        ['ERROR', 'load-rate-card-flow: HTTP:CONNECTIVITY Premature end of chunk coded message body, 120 s after the request'],
        ['INFO', 'Bayline gateway: response streams are closed 120 s after the request'],
        ['DEBUG', 'load-rate-card-flow: worker disk 4% used, first 31 MB parsed without error'],
      ],
      causes: [
        { label: 'The file store buffer is too small for the card.', ok: false },
        { label: 'The stream is read slowly while the rows are inserted, so the connection stays open past the 120 second limit of the Bayline gateway.', ok: true },
        { label: 'Bayline changed the format of the rate card.', ok: false },
        { label: 'The worker is out of disk space for the temporary file.', ok: false },
      ],
      fixWhere: 'src/main/mule/rate-card-load.xml: a File Write of the response to a temporary file before the Transform Message and the Bulk Insert',
      fix: [
        { label: 'Raise responseTimeout on the request to 300 seconds', ok: false, note: 'responseTimeout is the wait for the first answer. The gateway closes the connection at 120 seconds whatever the client waits.', log: [['ERROR', 'load-rate-card-flow: HTTP:CONNECTIVITY Premature end of chunk coded message body, 120 s after the request']] },
        { label: 'Raise inMemorySize to 64 MB', ok: false, note: 'The stream is still read lazily while the rows are inserted, so the connection stays open for the same time. The heap grows for no gain.', log: [['ERROR', 'load-rate-card-flow: HTTP:CONNECTIVITY Premature end of chunk coded message body']] },
        { label: 'Write the response to a temporary file first, then read the file for the transform and the insert', ok: true, note: 'The File Write reads the whole response at network speed, about 30 seconds for 140 MB, and the connection is closed long before the gateway limit. The inserts then read from disk at their own speed.', log: [['INFO', 'load-rate-card-flow: 140 MB written in 31 s, 9400 rows loaded from the file']] },
        { label: 'Set connectionIdleTimeout to 300000', ok: false, note: 'The connection is not idle, it is in use. The gateway limit counts the total time of the response, not the idle time.', log: [['ERROR', 'load-rate-card-flow: HTTP:CONNECTIVITY Premature end of chunk coded message body']] },
      ],
      deployed: [['INFO', 'load-rate-card-flow: temporary file deleted after the load, 0 failed runs']],
      lesson: 'A lazy stream keeps the partner connection open as long as the slowest step reads from it. After a streaming change, check how long the connection stays open and compare it with the limits of the partner.',
    },
    runbook: {
      quick: 'Raise the buffer limit and the worker size for the night so the load can finish, and plan the change.',
      permanent: 'Use a repeatable file store stream for large responses, with a small in memory part set from a property. Keep the stream repeatable when more than one processor reads the payload.',
      where: ['src/main/mule/shipments-papi.xml: the streaming strategy of the http:request', 'src/main/resources/config.yaml: rate.inMemoryKb'],
      prevent: ['Size every stream setting from the largest response in production, not from a sample', 'Alert on a nightly load that fails twice in a row'],
    },
  },

  {
    id: 'http-correlation-lost',
    title: 'One order, three correlation ids',
    severity: 'P3',
    error: 'No error: the log of each app shows a different correlation id for the same order',
    symptom: 'Support cannot follow a failed order from the web shop through orders-papi to inventory-sapi. Each app logs its own id.',
    story:
      'The Brightmart web shop sends an X-Correlation-ID with each order, and orders-papi calls inventory-sapi for stock. Tonight a stock error cost a customer an order, and support needed an hour to find the matching log lines of the two apps.',
    app: 'orders-papi',
    flow: {
      name: 'post-orders-flow',
      steps: [
        ['src', 'HTTP Listener', 'POST /api/orders, X-Correlation-ID from the shop'],
        ['map', 'Transform Message', 'order to stock request'],
        ['call', 'HTTP Request', 'GET inventory-sapi /api/stock, sendCorrelationId NEVER'],
        ['save', 'Database Insert', 'ORDERS'],
      ],
      handler: ['On Error Propagate', 'ANY: 500 to the web shop'],
      after: [
        ['src', 'HTTP Listener', 'POST /api/orders, X-Correlation-ID from the shop'],
        ['map', 'Transform Message', 'order to stock request'],
        ['call', 'HTTP Request', 'GET inventory-sapi /api/stock, sendCorrelationId AUTO'],
        ['save', 'Database Insert', 'ORDERS'],
      ],
    },
    failAt: 'call',
    metrics: [
      { id: 'untraced', label: 'Failed orders that support could not trace', start: 9, broken: 1, patched: 0, fixed: 0 },
      { id: 'minutes', label: 'Minutes to find the log lines of an order', start: 55, broken: 0, patched: -10, fixed: -50, max: 60 },
    ],
    logs: {
      start: [
        ['ERROR', 'inventory-sapi: [corr=7d1c-b402] get-stock-flow: stock for SKU-2219 below 0, 409 returned'],
        ['ERROR', 'orders-papi: [corr=5e90-a1f3] post-orders-flow: HTTP:CONNECTIVITY, inventory-sapi answered 409 for order ORD-{n}'],
      ],
      broken: [
        ['INFO', 'orders-papi: [corr=5e90-{id}] post-orders-flow: calling inventory-sapi, no X-Correlation-ID sent'],
        ['INFO', 'inventory-sapi: [corr=c2{id}] get-stock-flow: new correlation id for the call'],
        ['WARN', 'orders-papi: [corr=5e90-{id}] order ORD-{n}: cannot match inventory-sapi lines to this order'],
      ],
      patched: [['INFO', 'support: order ORD-{n} found in both apps by the order number, 38 minutes']],
      fixed: [['INFO', 'orders-papi and inventory-sapi: [corr=5e90-{id}] same id on every line of order ORD-{n}']],
    },
    evidence: [
      { title: 'Search for the failed order in the logs', text: 'orders-papi:     corr=5e90-a1f3  ORD-88412  409 from inventory-sapi\ninventory-sapi:  corr=7d1c-b402  SKU-2219 below 0\ninventory-sapi:  corr=c2a9-0e77  SKU-2219 below 0\ninventory-sapi:  corr=11f0-93d5  SKU-2219 below 0\nNo shared id' },
      { title: 'Web shop request headers', text: 'POST /api/orders\nX-Correlation-ID: 5e90-a1f3\nContent-Type: application/json' },
      { title: 'The request in orders-papi.xml', text: '<http:request method="GET" config-ref="Inventory_API"\n    path="/api/stock"\n    sendCorrelationId="NEVER"/>' },
    ],
    guide: {
      plain: {
        happened: 'Support cannot follow a failed order from the web shop through the orders app to the stock app.',
        why: 'Each app logs its own id for the same order. The call to the stock app is set to send no correlation id, so the stock app makes a new one for every call.',
        goal: 'Find the setting on the request that decides whether the id is sent, and make the request pass on the id of the flow.',
      },
      terms: [
        ['Correlation id', 'One id that travels with an order through every app. Searching for it finds all the log lines of that order.'],
        ['X-Correlation-ID', 'The name of the header that carries the correlation id from one app to the next.'],
        ['sendCorrelationId', 'A setting of the HTTP request. NEVER sends no id, AUTO sends the id of the flow.'],
        ['Hop', 'One step from one app to the next, for example orders to stock.'],
        ['Log pattern', 'The format of each log line. It must print the correlation id to make it searchable.'],
      ],
      tools: [
        { id: 'logs', title: 'Log search for the failed order in both apps', relevant: true, text: 'orders-papi: id 5e90-a1f3, order ORD-88412, stock answered 409\nstock app: three different ids (7d1c-b402, c2a9-0e77, 11f0-93d5)\nShared id between the apps: none', says: 'The id of the orders app never appears in the stock app. Each call got a new one.' },
        { id: 'headers', title: 'Headers of the request from the web shop', relevant: true, text: 'POST /api/orders\nX-Correlation-ID: 5e90-a1f3', says: 'The web shop does send an id. The break is after it reaches the orders app.' },
        { id: 'xml', title: 'The flow file orders-papi.xml', relevant: true, text: '<http:request method="GET"\n    config-ref="Inventory_API"\n    path="/api/stock"\n    sendCorrelationId="NEVER"/>', says: 'The request to the stock app is told never to send the id.' },
        { id: 'stock', title: 'Anypoint Monitoring: the stock app', relevant: false, text: 'CPU 15%\nAverage answer time: 80 ms\nErrors: 409 for stock below 0, as designed', says: 'The stock app is healthy. The 409 is a correct answer for a SKU with no stock.' },
        { id: 'worker', title: 'Runtime Manager: the orders worker', relevant: false, text: 'Status: running\nCPU 30%, memory 55%\nRestarts today: 0', says: 'The app is healthy. A restart does not change what the request sends.' },
        { id: 'db', title: 'Table ORDERS', relevant: false, text: 'ORD-88412: not saved (stock error)\nInsert time of other orders: 5 ms', says: 'The database works. The order was not saved because stock was below 0.' },
      ],
      edit: {
        hints: [
          'Open src/main/mule/orders-papi.xml. Change this: the HTTP Request to inventory-sapi in post-orders-flow, Advanced tab.',
          'It is set to NEVER, a leftover from a template. Choose the value that sends the id of the flow.',
          '1. In <http:request>, replace NEVER with AUTO',
        ],
        template: `<http:request method="[[method|GET]]" config-ref="Inventory_API"
    path="[[path|/api/stock]]"
    sendCorrelationId="[[cid|NEVER]]"/>`,
        pass: { cid: 'AUTO' },
        fields: {
          method: { accept: (v) => /^GET$/i.test(v), note: 'The stock lookup is a GET. Another method would not read the stock.' },
          path: { accept: (v) => /^\/api\/stock$/.test(v), note: 'The path to the stock service is already right. Another path would call a different resource.' },
          cid: { accept: (v) => /^AUTO$/i.test(v), note: 'The request still does not send the id of the flow, so the stock app starts a new one for every call.' },
        },
        wrongLog: [
          ['INFO', 'Deploying the new version of the application...'],
          ['INFO', 'orders-papi: [corr=5e90-{id}] post-orders-flow: calling inventory-sapi, no X-Correlation-ID sent'],
          ['INFO', 'inventory-sapi: [corr=c2{id}] get-stock-flow: new correlation id for the call'],
        ],
      },
    },
    quick: {
      options: [
        { label: 'Give support a search by order number and timestamp across the two apps', ok: true, note: 'Support can find a failed order in about 40 minutes instead of an hour. It only works while one order fails at a time, and the next incident needs the same search.', log: [['INFO', 'support: runbook for tracing by order number added to the wiki']] },
        { label: 'Restart orders-papi', ok: false, note: 'The setting is in the request. After the restart the call to inventory-sapi still carries no correlation id.', log: [['INFO', 'Application restarted']] },
        { label: 'Add the order number to the log message of inventory-sapi', ok: false, note: 'inventory-sapi never receives the order number, so it cannot log it. Only a header from the caller can carry it.' },
      ],
      relapse: 10,
      back: [['WARN', 'Web shop: sale traffic, 14 failed orders in an hour'], ['WARN', 'support: 14 failed orders, no shared id across orders-papi and inventory-sapi, tracing by hand does not scale']],
    },
    permanent: {
      file: 'src/main/mule/orders-papi.xml',
      where: 'Anypoint Studio: the HTTP Request to inventory-sapi in post-orders-flow, Advanced tab',
      lang: 'xml',
      before: `<http:request method="GET" config-ref="Inventory_API"
    path="/api/stock"
    sendCorrelationId="NEVER"/>`,
      options: [
        {
          label: 'Set sendCorrelationId="AUTO" so the request sends the id of the flow',
          ok: true,
          note: 'The HTTP Listener takes X-Correlation-ID from the shop as the correlation id of the flow, and AUTO sends it on the call. inventory-sapi reads it in its own listener, so both apps log the same id. The log4j2 pattern must print %X{correlationId} in each app.',
          after: `<http:request method="GET" config-ref="Inventory_API"
    path="/api/stock"
    sendCorrelationId="AUTO"/>`,
        },
        {
          label: 'Set correlationId="#[uuid()]" on the request',
          ok: false,
          note: 'Now the call does send an id, but a new random one for each call. It matches neither the id from the shop nor the id in orders-papi.',
          after: `<http:request method="GET" config-ref="Inventory_API"
    path="/api/stock"
    sendCorrelationId="ALWAYS"
    correlationId="#[uuid()]"/>`,
        },
        {
          label: 'Send the order number in a header called X-Order-Id',
          ok: false,
          note: 'The header reaches inventory-sapi, but only a team that agreed to log it will. The id of the shop, the logs of the other apps and the tracing tools all use X-Correlation-ID.',
          after: `<http:request method="GET" config-ref="Inventory_API"
    path="/api/stock"
    sendCorrelationId="NEVER">
  <http:headers>#[{ 'X-Order-Id': vars.orderNumber }]</http:headers>
</http:request>`,
        },
      ],
    },
    retest: [
      ['INFO', 'orders-papi: [corr=5e90-a1f3] post-orders-flow: calling inventory-sapi, X-Correlation-ID 5e90-a1f3 sent'],
      ['ERROR', 'inventory-sapi: [corr=5e90-a1f3] get-stock-flow: stock for SKU-2219 below 0, 409 returned'],
      ['INFO', 'support: order ORD-{n} traced through both apps with one search, 2 minutes'],
    ],
    cause: 'The HTTP Request was set to sendCorrelationId NEVER, a leftover from a template. The correlation id of the shop stops at orders-papi, and inventory-sapi starts a new id for every call, so no search joins the logs of the two apps.',
    second: {
      title: 'The correlation id stops at the queue',
      symptom: 'orders-papi and inventory-sapi share one id now, but the fulfilment app that reads the order from a queue starts a new id, so the trace still ends half way.',
      error: 'No error: the correlation id ends at the queue between orders-papi and fulfilment-papi',
      log: [
        ['INFO', 'inventory-sapi: [corr=5e90-a1f3] get-stock-flow: stock for SKU-2219 ok'],
        ['INFO', 'orders-papi: [corr=5e90-a1f3] order ORD-{n} published to fulfilment-queue'],
        ['INFO', 'fulfilment-papi: [corr=9b21-{id}] order ORD-{n} received from fulfilment-queue'],
        ['WARN', 'support: order ORD-{n} traced up to the queue, then no shared id'],
      ],
      causes: [
        { label: 'sendCorrelationId AUTO was reverted by the last deployment.', ok: false },
        { label: 'The web shop stopped sending X-Correlation-ID.', ok: false },
        { label: 'The id is not carried in the message that goes through the queue, so the subscriber starts a new one.', ok: true },
        { label: 'The log pattern of fulfilment-papi does not print the correlation id.', ok: false },
      ],
      fixWhere: 'src/main/mule/order-publish.xml: src/main/mule/orders-papi.xml (the Anypoint MQ Publish) and src/main/mule/fulfilment.xml (the Subscriber flow and its HTTP Request)',
      fix: [
        { label: 'Add the order number to the message body and search by it', ok: false, note: 'Support still needs a search by hand in every app, and the other tools that follow the correlation id, such as tracing, still stop at the queue.', log: [['WARN', 'support: search by order number, 25 minutes']] },
        { label: 'Send the correlation id as a property of the Publish, and set it again in the subscriber flow', ok: true, note: 'The property travels with the message. The subscriber reads it and sends it as X-Correlation-ID on its own calls, so every line of the order, on both sides of the queue, shows 5e90-a1f3.', log: [['INFO', 'fulfilment-papi: [corr=5e90-a1f3] order ORD-{n} received from fulfilment-queue']] },
        { label: 'Set a fixed correlationId such as fulfilment in the subscriber', ok: false, note: 'Every order from the queue then shares one id, so a search finds all of them and not the one order.', log: [['INFO', 'fulfilment-papi: [corr=fulfilment] order ORD-{n} received from fulfilment-queue']] },
        { label: 'Restart fulfilment-papi', ok: false, note: 'The message carries no id, so the subscriber starts a new one after the restart as before.', log: [['INFO', 'Application restarted'], ['INFO', 'fulfilment-papi: [corr=c41e-{id}] order ORD-{n} received from fulfilment-queue']] },
      ],
      deployed: [['INFO', 'orders-papi and fulfilment-papi: [corr=5e90-a1f3] same id before and after the queue']],
      lesson: 'AUTO covers a direct HTTP call, but an id does not cross a queue unless the message carries it. After you fix tracing, send one order through every hop, queues included, and search for its id.',
    },
    runbook: {
      quick: 'Trace the failed order by hand with its order number and the time in each app, and write the steps for support.',
      permanent: 'Let the requester send the correlation id of the flow (sendCorrelationId AUTO), read it in every listener, and print it in the log pattern of every app.',
      where: ['src/main/mule/orders-papi.xml: sendCorrelationId on the http:request to inventory-sapi', 'src/main/resources/log4j2.xml: %X{correlationId} in the pattern'],
      prevent: ['Remove NEVER from the project template and check the setting in code review', 'A test that sends one order through all the apps and checks that the id is the same in each log'],
    },
  },

  {
    id: 'http-stale-keepalive',
    title: 'Pooled connection closed by the partner after 60 seconds',
    severity: 'P2',
    error: 'HTTP:CONNECTIVITY: HTTP POST on resource \'https://api.bayline.example.com:443/v2/pickups\' failed: Connection reset by peer',
    symptom: 'At night one pickup request in twelve fails with Connection reset right away, though Bayline is up. Two requests in a row never fail.',
    story:
      'shipments-papi books a carrier pickup with Bayline Carriers for each ready parcel. At night a pickup comes every 1 to 3 minutes. Some of these requests fail with a connection reset, although Bayline is up.',
    app: 'shipments-papi',
    flow: {
      name: 'book-pickup-flow',
      steps: [
        ['src', 'Anypoint MQ Subscriber', 'ready-parcels queue'],
        ['map', 'Transform Message', 'parcel to pickup request'],
        ['call', 'HTTP Request', 'POST /v2/pickups, connectionIdleTimeout 300000'],
        ['save', 'Database Update', 'PARCELS pickup BOOKED'],
      ],
      handler: ['On Error Propagate', 'ANY: message back to the queue'],
      after: [
        ['src', 'Anypoint MQ Subscriber', 'ready-parcels queue'],
        ['map', 'Transform Message', 'parcel to pickup request'],
        ['call', 'HTTP Request', 'POST /v2/pickups, connectionIdleTimeout 30000'],
        ['save', 'Database Update', 'PARCELS pickup BOOKED'],
      ],
    },
    failAt: 'call',
    metrics: [
      { id: 'resets', label: 'Pickups failed with Connection reset', start: 6, broken: 1, patched: 0, fixed: 0 },
      { id: 'booked', label: 'Pickups booked', start: 80, broken: 1, patched: 3, fixed: 3 },
    ],
    logs: {
      start: [
        ['ERROR', "book-pickup-flow: HTTP:CONNECTIVITY HTTP POST on resource 'https://api.bayline.example.com:443/v2/pickups' failed: Connection reset by peer"],
        ['WARN', 'book-pickup-flow: message returned to the queue after 3 ms, parcel P-{n}'],
      ],
      broken: [
        ['INFO', 'book-pickup-flow: pickup for parcel P-{n} booked, connection reused after 12 s'],
        ['DEBUG', 'Bayline_API: connection idle for 71 s, still in the pool'],
        ['ERROR', 'book-pickup-flow: HTTP:CONNECTIVITY Connection reset by peer, parcel P-{n}'],
      ],
      patched: [['INFO', 'book-pickup-flow: pickup for parcel P-{n} booked, ping kept the connection open']],
      fixed: [['INFO', 'book-pickup-flow: pickup for parcel P-{n} booked, new connection after 90 s idle']],
    },
    evidence: [
      { title: 'Bayline partner guide: connections', text: 'Our load balancer closes a connection after 60 seconds without traffic.\nClients should close idle connections before that.\nNew TLS connections: up to 5 per second per client.' },
      { title: 'tcpdump on the worker, one failed call', text: '01:14:08  POST /v2/pickups sent on connection 41\n01:14:08  TCP RST received from 203.0.113.20:443\nConnection 41 last used 01:12:57 (71 s earlier)' },
      { title: 'The config in shipments-papi.xml', text: '<http:request-config name="Bayline_API">\n  <http:request-connection protocol="HTTPS"\n      host="${bayline.host}" port="443"\n      connectionIdleTimeout="300000"/>\n</http:request-config>' },
    ],
    guide: {
      plain: {
        happened: 'At night about one pickup request in twelve fails at once with Connection reset, though the carrier is up.',
        why: 'Mule keeps an unused connection for 5 minutes. The carrier closes it after 60 seconds. After a quiet minute Mule uses a connection that is already dead.',
        goal: 'Find the idle limit of the connection pool and set it lower than the 60 seconds of the carrier, from a property.',
      },
      terms: [
        ['Connection reset', 'The other side closed the connection and refuses the data. It comes back in milliseconds.'],
        ['Idle connection', 'An open connection that no call is using at the moment. The pool keeps it for the next call.'],
        ['connectionIdleTimeout', 'A setting of the pool: how long an unused connection stays open before Mule closes it.'],
        ['Load balancer', 'A device in front of the carrier servers. It closes connections that are quiet for too long.'],
        ['TLS handshake', 'The first exchange of a secure connection. A new connection needs one, which costs time.'],
      ],
      tools: [
        { id: 'guide', title: 'Carrier partner guide: connections', relevant: true, text: 'Idle connections are closed after 60 seconds\nClients should close idle connections sooner\nNew TLS connections: 5 a second per client', says: 'The carrier closes a quiet connection after 60 seconds, and it also limits new connections.' },
        { id: 'tcp', title: 'Network capture on the worker, one failed call', relevant: true, text: 'Request sent on connection 41\nReset received from the carrier\nConnection 41 last used 71 seconds before', says: 'The failed call used a connection that was quiet for more than 60 seconds.' },
        { id: 'xml', title: 'The file shipments-papi.xml', relevant: true, text: '<http:request-connection protocol="HTTPS"\n    host="${bayline.host}" port="443"\n    connectionIdleTimeout="300000"/>', says: 'Mule keeps idle connections for 300,000 ms, which is 5 minutes. That is far above 60 seconds.' },
        { id: 'status', title: 'Carrier status page', relevant: false, text: 'Pickup API: operational\nErrors: 0\nIncidents today: 0', says: 'The carrier is up. It is not an outage.' },
        { id: 'worker', title: 'Runtime Manager: the worker', relevant: false, text: 'Status: running\nCPU 14%, memory 46%\nRestarts today: 0', says: 'The app is healthy. A restart only helps for one minute.' },
        { id: 'cert', title: 'Certificate and DNS check', relevant: false, text: 'Certificate valid until 2027-05-20\nDNS lookup: ok\nTLS handshake on a new connection: 90 ms', says: 'A fresh connection opens and works. The fault is only in reused connections.' },
      ],
      edit: {
        hints: [
          'Open src/main/mule/shipments-papi.xml. Change this: the Bayline_API HTTP Request configuration, Connection tab, plus config.yaml.',
          'Take connectionIdleTimeout from a property and set it to 30 seconds. Write the property in the comment line.',
          '1. In <http:request-connection>, replace 300000 with ${bayline.idleTimeoutMs}',
        ],
        template: `[[note|]]
<http:request-config name="Bayline_API">
  <http:request-connection protocol="HTTPS"
      host="\${bayline.host}" port="[[port|443]]"
      connectionIdleTimeout="[[idle|300000]]"/>
</http:request-config>`,
        pass: { note: '<!-- config.yaml: bayline.idleTimeoutMs: "30000" -->', idle: '${bayline.idleTimeoutMs}' },
        fields: {
          note: { accept: (v) => /^<!--[\s\S]*bayline\.idleTimeoutMs[\s\S]*-->$/.test(v), note: 'The property is not written anywhere, so nobody can see where the idle limit is set.' },
          port: { accept: (v) => /^443$/.test(v), note: 'The port is already right. The carrier listens for HTTPS on 443.' },
          idle: { accept: (v) => /^\$\{bayline\.idleTimeoutMs\}$/.test(v), note: 'The idle limit is still 5 minutes or a fixed number, so Mule can reuse a connection that the carrier has already closed.' },
        },
        wrongLog: [
          ['INFO', 'Deploying the new version of the application...'],
          ['DEBUG', 'Bayline_API: connection 41 reused after 74 s idle'],
          ['ERROR', 'book-pickup-flow: HTTP:CONNECTIVITY Connection reset by peer, the idle limit is still above 60 seconds'],
        ],
      },
    },
    quick: {
      options: [
        { label: 'Add a flow that calls GET /v2/ping every 30 seconds to keep the connection in use', ok: true, note: 'The connection never stays idle for 60 seconds, so the resets stop. It is an extra flow that people forget: it is lost when the app is rebuilt or when the pool opens a second connection.', log: [['INFO', 'Deployed keepalive-flow: GET /v2/ping every 30 s'], ['INFO', 'Bayline_API: connection 41 in use every 30 s']] },
        { label: 'Restart shipments-papi', ok: false, note: 'The pool starts empty, so the next call works. A minute later the new connection is idle for 60 seconds and the next call is reset again.', log: [['INFO', 'Application restarted'], ['ERROR', 'book-pickup-flow: HTTP:CONNECTIVITY Connection reset by peer']] },
        { label: 'Raise responseTimeout on the request to 60 seconds', ok: false, note: 'The reset comes in a few milliseconds, long before any timeout. The response timeout is not involved.', log: [['ERROR', 'book-pickup-flow: HTTP:CONNECTIVITY Connection reset by peer after 3 ms']] },
      ],
      relapse: 10,
      back: [['WARN', 'shipments-papi: keepalive-flow is not in the new build, removed with the old test flows'], ['ERROR', 'book-pickup-flow: HTTP:CONNECTIVITY Connection reset by peer, connection idle for 74 s']],
    },
    permanent: {
      file: 'src/main/mule/shipments-papi.xml',
      where: 'Anypoint Studio: the Bayline_API HTTP Request configuration, Connection tab, plus config.yaml',
      lang: 'xml',
      before: `<http:request-config name="Bayline_API">
  <http:request-connection protocol="HTTPS"
      host="\${bayline.host}" port="443"
      connectionIdleTimeout="300000"/>
</http:request-config>`,
      options: [
        {
          label: 'Set connectionIdleTimeout from a property to 30 seconds, under the 60 seconds of Bayline',
          ok: true,
          note: 'Mule closes a connection that was idle for 30 seconds before Bayline does, so it never reuses a dead one. The next call opens a new connection, which is one handshake after a quiet period. A property keeps the value next to the partner limit in config.yaml.',
          after: `<!-- config.yaml: bayline.idleTimeoutMs: "30000" -->
<http:request-config name="Bayline_API">
  <http:request-connection protocol="HTTPS"
      host="\${bayline.host}" port="443"
      connectionIdleTimeout="\${bayline.idleTimeoutMs}"/>
</http:request-config>`,
        },
        {
          label: 'Wrap the request in until-successful with 3 retries',
          ok: false,
          note: 'The retry on a fresh connection works, but every reset is still logged as an error, and a reset that comes after Bayline booked the pickup books it twice. It hides the cause and adds a risk.',
          after: `<until-successful maxRetries="3" millisBetweenRetries="500">
  <http:request method="POST" config-ref="Bayline_API"
      path="/v2/pickups"/>
</until-successful>`,
        },
        {
          label: 'Set usePersistentConnections="false"',
          ok: false,
          note: 'Each call opens a new connection, so no connection is ever stale. At a night peak that is more than 5 new TLS connections a second, which is the limit of Bayline, and the calls fail with 429.',
          after: `<http:request-config name="Bayline_API">
  <http:request-connection protocol="HTTPS"
      host="\${bayline.host}" port="443"
      usePersistentConnections="false"/>
</http:request-config>`,
        },
        {
          label: 'Raise maxConnections to 50',
          ok: false,
          note: 'The pool size is not the problem. More connections only mean more idle connections that Bayline closes after 60 seconds.',
          after: `<http:request-config name="Bayline_API">
  <http:request-connection protocol="HTTPS"
      host="\${bayline.host}" port="443"
      maxConnections="50" connectionIdleTimeout="300000"/>
</http:request-config>`,
        },
      ],
    },
    retest: [
      ['DEBUG', 'Bayline_API: connection 41 idle for 30 s, closed by Mule'],
      ['INFO', 'book-pickup-flow: pickup for parcel P-{n} booked on a new connection, 410 ms'],
      ['INFO', 'book-pickup-flow: 0 resets in the last hour after quiet periods of up to 3 minutes'],
    ],
    cause: 'The pool keeps an idle connection for 5 minutes, but the Bayline load balancer closes it after 60 seconds. After a quiet minute Mule picks a connection that is already dead, and the first write gets a reset.',
    second: {
      title: 'After a quiet spell a burst opens too many new connections',
      symptom: 'The resets are gone, but when pickups arrive in a burst after a quiet minute, Bayline rejects most of them with 429.',
      error: 'HTTP:TOO_MANY_REQUESTS: 429 Too Many Requests (new connection rate exceeded)',
      log: [
        ['DEBUG', 'Bayline_API: 22 connections idle for 30 s closed by Mule'],
        ['INFO', 'book-pickup-flow: 22 pickups arrived within 2 s, 22 new connections requested'],
        ['ERROR', 'book-pickup-flow: HTTP:TOO_MANY_REQUESTS 429 new connection rate exceeded, 17 pickups failed'],
      ],
      causes: [
        { label: 'After 30 seconds idle the pool is empty, so a burst opens many new TLS connections at once and passes the 5 new connections a second that Bayline allows.', ok: true },
        { label: 'Bayline closes idle connections at 60 seconds again, so the pool holds dead connections.', ok: false },
        { label: 'The responseTimeout is too short for the pickup call.', ok: false },
        { label: 'The new certificate of Bayline fails the handshake.', ok: false },
      ],
      fixWhere: 'src/main/mule/pickup-connection.xml: maxConnections on the Bayline_API connection, plus config.yaml',
      fix: [
        { label: 'Set connectionIdleTimeout back to 55 seconds', ok: false, note: 'The margin to the 60 seconds of Bayline is only 5 seconds. A burst after a quiet minute still finds an empty pool and opens too many connections at once.', log: [['ERROR', 'book-pickup-flow: HTTP:TOO_MANY_REQUESTS 429 new connection rate exceeded']] },
        { label: 'Set usePersistentConnections="false"', ok: false, note: 'Every call opens a new connection, so the burst is 22 new connections at once, and the same at every other time.', log: [['ERROR', 'book-pickup-flow: HTTP:TOO_MANY_REQUESTS 429 new connection rate exceeded, 21 pickups failed']] },
        { label: 'Wrap the request in until-successful with 3 retries', ok: false, note: 'The retry opens a connection again and fails again while the burst is still going, and a pickup that Bayline booked may be booked twice.', log: [['WARN', 'book-pickup-flow: until-successful retry 2 of 3, 429']] },
        { label: 'Set maxConnections from a property to 4, below the limit of 5 new connections a second', ok: true, note: 'At most 4 connections are opened, so Bayline accepts them. The 22 pickups wait for a free connection and each takes about 400 ms, so the burst is done in about 3 seconds.', log: [['INFO', 'book-pickup-flow: 22 pickups booked in 2.9 s on 4 connections']] },
      ],
      deployed: [['INFO', 'Bayline_API: maxConnections 4, 0 answers of 429 in the last hour']],
      lesson: 'A short idle timeout fixed the dead connections, but it also empties the pool, so a burst has to rebuild it at once. When you change a pool setting, run a burst after a quiet period and watch the connection limits of the partner.',
    },
    runbook: {
      quick: 'Send a small request to the partner every 30 seconds so the connection is never idle for a minute.',
      permanent: 'Set connectionIdleTimeout below the idle limit of the partner and of any load balancer on the way, from a property in config.yaml.',
      where: ['src/main/mule/shipments-papi.xml: connectionIdleTimeout on the http:request-connection of Bayline_API', 'src/main/resources/config.yaml: bayline.idleTimeoutMs'],
      prevent: ['Write the partner idle limit in the interface agreement and in config.yaml', 'Alert on HTTP:CONNECTIVITY with Connection reset when the partner shows no outage'],
    },
  },

  {
    id: 'http-token-ttl-too-long',
    title: 'The cached token outlives the real one',
    severity: 'P2',
    error: "HTTP:UNAUTHORIZED: HTTP POST on resource 'https://api.bayline.example.com/v2/labels' failed: unauthorized (401)",
    symptom: 'Every hour, for about 30 minutes, every label request fails with 401. Then it works again without anyone touching it.',
    story:
      'shipments-papi prints a carrier label at Bayline Carriers for each parcel Brightmart packs. It gets an OAuth token from Bayline and keeps it in an Object Store. For part of every hour the label requests fail with 401.',
    app: 'shipments-papi',
    flow: {
      name: 'post-labels-flow',
      steps: [
        ['src', 'HTTP Listener', 'POST /api/labels'],
        ['auth', 'Object Store Retrieve', 'bayline.token, entries kept 60 minutes'],
        ['call', 'HTTP Request', 'POST /v2/labels with the Bearer token'],
        ['resp', 'Transform Message', 'Bayline label to label response'],
      ],
      handler: ['On Error Propagate', 'ANY: 500 to the packing station'],
      after: [
        ['src', 'HTTP Listener', 'POST /api/labels'],
        ['auth', 'Object Store Retrieve', 'bayline.token, entries kept 25 minutes from properties'],
        ['call', 'HTTP Request', 'POST /v2/labels with the Bearer token'],
        ['resp', 'Transform Message', 'Bayline label to label response'],
      ],
    },
    failAt: 'call',
    metrics: [
      { id: 'unauth', label: 'Labels failed with 401', start: 38, broken: 2, patched: 0, fixed: 0 },
      { id: 'printed', label: 'Labels printed', start: 90, broken: 0.5, patched: 3, fixed: 3 },
    ],
    logs: {
      start: [
        ['ERROR', "post-labels-flow: HTTP:UNAUTHORIZED HTTP POST on resource 'https://api.bayline.example.com/v2/labels' failed: unauthorized (401)"],
        ['WARN', 'post-labels-flow: 500 returned to the packing station, parcel P-{n}'],
      ],
      broken: [
        ['DEBUG', 'Token_Store: bayline.token found, stored 41 minutes ago'],
        ['ERROR', 'post-labels-flow: HTTP:UNAUTHORIZED on POST /v2/labels, parcel P-{n} has no label'],
        ['INFO', 'post-labels-flow: label for parcel P-{n} printed in 380 ms'],
      ],
      patched: [['INFO', 'post-labels-flow: label for parcel P-{n} printed with a new token']],
      fixed: [['INFO', 'post-labels-flow: label for parcel P-{n} printed, token age {n} s']],
    },
    evidence: [
      { title: 'Bayline token endpoint response', text: '{ "access_token": "eyJ...", "token_type": "Bearer", "expires_in": 1800 }' },
      { title: 'Anypoint Monitoring: shipments-papi, POST /api/labels', text: 'Requests last hour: 410\n401 errors: 196, all between minute 30 and minute 60 after each token fetch\nErrors in the first 30 minutes: 0' },
      { title: 'The store in shipments-papi.xml', text: '<os:object-store name="Token_Store" persistent="true"\n    entryTtl="60" entryTtlUnit="MINUTES"/>' },
    ],
    guide: {
      plain: {
        happened: 'Every hour, for about 30 minutes, all label requests fail with 401, and then they work again.',
        why: 'The app keeps the access token for 60 minutes, but the carrier accepts it for only 30. In the second half of the hour the app sends a token that is already dead.',
        goal: 'Find where the app sets how long a token is kept, and make it shorter than the life of the token, from a property.',
      },
      terms: [
        ['Access token', 'A short lived key that the carrier gives us. Every call must send it.'],
        ['401', 'The answer "unauthorized". The carrier does not accept the token that we sent.'],
        ['expires_in', 'A field in the token answer. It says how many seconds the token stays valid. Here it is 1800, which is 30 minutes.'],
        ['Object Store', 'A place where the app keeps data between calls. Here it holds the token.'],
        ['TTL', 'Time to live: how long an entry stays in the store before it is deleted.'],
      ],
      tools: [
        { id: 'token', title: 'Answer of the carrier token endpoint', relevant: true, text: 'token_type: Bearer\nexpires_in: 1800', says: 'A token is valid for 1,800 seconds, which is 30 minutes.' },
        { id: 'monitor', title: 'Anypoint Monitoring: the label endpoint', relevant: true, text: 'Requests last hour: 410\n401 errors: 196\nAll 401 come between minute 30 and 60 after a token was fetched', says: 'The errors start exactly when the token is older than 30 minutes.' },
        { id: 'xml', title: 'The file shipments-papi.xml', relevant: true, text: '<os:object-store name="Token_Store"\n    persistent="true"\n    entryTtl="60" entryTtlUnit="MINUTES"/>', says: 'The store keeps the token for 60 minutes, which is twice its life.' },
        { id: 'status', title: 'Carrier status page', relevant: false, text: 'Label API: operational\nToken endpoint: operational\nErrors on the carrier side: 0', says: 'The carrier works. It rejects only the old token.' },
        { id: 'creds', title: 'Client credentials at the carrier', relevant: false, text: 'Client id: active\nSecret: valid until 2027-04-30\nToken requests: accepted', says: 'The credentials are valid. A new token is issued when we ask for one.' },
        { id: 'worker', title: 'Runtime Manager: the worker', relevant: false, text: 'Status: running\nCPU 19%, memory 50%\nRestarts today: 0', says: 'The app is healthy. A restart keeps the old token, because the store is persistent.' },
      ],
      edit: {
        hints: [
          'Open src/main/mule/shipments-papi.xml. Change this: the Token_Store Object Store configuration, plus config.yaml.',
          'Set entryTtl from a property to 25 minutes, so there is a margin under 30. Write the property in the comment line.',
          '1. In <os:object-store>, replace 60 with ${bayline.tokenTtlMinutes}',
        ],
        template: `[[note|]]
<os:object-store name="Token_Store" persistent="true"
    entryTtl="[[ttl|60]]" entryTtlUnit="[[unit|MINUTES]]"/>`,
        pass: { note: '<!-- config.yaml: bayline.tokenTtlMinutes: "25" -->', ttl: '${bayline.tokenTtlMinutes}' },
        fields: {
          note: { accept: (v) => /^<!--[\s\S]*bayline\.tokenTtlMinutes[\s\S]*-->$/.test(v), note: 'The property is not written anywhere, so nobody can see where the token life is set.' },
          ttl: { accept: (v) => /^\$\{bayline\.tokenTtlMinutes\}$/.test(v), note: 'The store still keeps the token longer than the 30 minutes of its life, or the value is not taken from the property.' },
          unit: { accept: (v) => /^MINUTES$/i.test(v), note: 'The unit is already right. A different unit would change how long the token is kept.' },
        },
        wrongLog: [
          ['INFO', 'Deploying the new version of the application...'],
          ['DEBUG', 'Token_Store: bayline.token found, stored 41 minutes ago'],
          ['ERROR', 'post-labels-flow: HTTP:UNAUTHORIZED on POST /v2/labels, the store still keeps the token longer than its life'],
        ],
      },
    },
    quick: {
      options: [
        { label: 'Delete the bayline.token entry from the Object Store so the next call fetches a new token', ok: true, note: 'The next call gets a fresh token and the labels print. The new entry again lives 60 minutes and the token only 30, so it fails again half an hour later.', log: [['INFO', 'Token_Store: bayline.token removed'], ['INFO', 'post-labels-flow: new token fetched, expires_in 1800']] },
        { label: 'Restart shipments-papi', ok: false, note: 'The Object Store is persistent, so the old token is still there after the restart and the 401 comes back on the first call.', log: [['INFO', 'Application restarted'], ['DEBUG', 'Token_Store: bayline.token found, stored 44 minutes ago'], ['ERROR', 'post-labels-flow: HTTP:UNAUTHORIZED on POST /v2/labels']] },
        { label: 'Scale shipments-papi to 2 workers', ok: false, note: 'Both workers read the same expired token from the store. Twice the workers means twice the 401 errors.', log: [['INFO', 'Scaling shipments-papi to 2 workers'], ['ERROR', 'post-labels-flow: HTTP:UNAUTHORIZED on POST /v2/labels']] },
      ],
      relapse: 10,
      back: [['DEBUG', 'Token_Store: bayline.token found, stored 33 minutes ago'], ['ERROR', 'post-labels-flow: HTTP:UNAUTHORIZED on POST /v2/labels, the store still keeps entries for 60 minutes']],
    },
    permanent: {
      file: 'src/main/mule/shipments-papi.xml',
      where: 'Anypoint Studio: the Token_Store Object Store configuration, plus config.yaml',
      lang: 'xml',
      before: `<os:object-store name="Token_Store" persistent="true"
    entryTtl="60" entryTtlUnit="MINUTES"/>`,
      options: [
        {
          label: 'Set entryTtl from a property to 25 minutes, under the 30 minute life of the token',
          ok: true,
          note: 'The entry expires before the token does, so a call never reads a dead token. When the entry is gone the flow asks Bayline for a new one. The 5 minute margin covers clock drift and a slow call. A property keeps the number next to the expires_in of the partner.',
          after: `<!-- config.yaml: bayline.tokenTtlMinutes: "25" -->
<os:object-store name="Token_Store" persistent="true"
    entryTtl="\${bayline.tokenTtlMinutes}" entryTtlUnit="MINUTES"/>`,
        },
        {
          label: 'Wrap the request in until-successful with 3 retries',
          ok: false,
          note: 'Each retry sends the same expired token and gets the same 401. The packer waits for 3 more failures and Bayline logs 4 rejected calls for every label.',
          after: `<until-successful maxRetries="3" millisBetweenRetries="1000">
  <http:request method="POST" config-ref="Bayline_API"
      path="/v2/labels"/>
</until-successful>`,
        },
        {
          label: 'Remove entryTtl so the token is kept until the app restarts',
          ok: false,
          note: 'A token with no expiry is never replaced, so after the first 30 minutes every call fails until someone restarts the app. The store is persistent, so even a restart may keep it.',
          after: `<os:object-store name="Token_Store" persistent="true"/>`,
        },
        {
          label: 'Fetch a new token on every request and drop the store',
          ok: false,
          note: 'Bayline limits the token endpoint to 60 requests an hour per client. At 400 labels an hour the token calls themselves start failing with 429, and every label waits for an extra call.',
          after: `<flow name="post-labels-flow">
  <http:request method="POST" config-ref="Bayline_Auth" path="/oauth/token"/>
  <http:request method="POST" config-ref="Bayline_API" path="/v2/labels"/>
</flow>`,
        },
      ],
    },
    retest: [
      ['INFO', 'Token_Store: bayline.token expired after 25 minutes, new token fetched'],
      ['INFO', 'post-labels-flow: label for parcel P-{n} printed, token age 1210 s'],
      ['INFO', 'post-labels-flow: 0 errors with 401 in the last 2 hours'],
    ],
    cause: 'The Object Store keeps the token for 60 minutes but Bayline accepts it for 30. For the second half of each hour the flow reads a token that is already dead and every request is rejected with 401.',
    second: {
      title: 'Parallel requests fetch several tokens at once',
      symptom: 'The hourly 30 minute failure is gone, but every 25 minutes a few labels fail with 401 in the same second that the token is renewed.',
      error: 'HTTP:UNAUTHORIZED: HTTP POST on resource \'https://api.bayline.example.com/v2/labels\' failed: unauthorized (401)',
      log: [
        ['INFO', 'Token_Store: bayline.token expired, 9 requests found no token'],
        ['WARN', 'Bayline token endpoint: 9 tokens issued in 1 s, only the newest one is valid'],
        ['ERROR', 'post-labels-flow: HTTP:UNAUTHORIZED on POST /v2/labels, parcel P-{n}, token issued 400 ms earlier'],
      ],
      causes: [
        { label: 'entryTtl of 25 minutes is still longer than the token life.', ok: false },
        { label: 'The persistent store returns an old token after a restart.', ok: false },
        { label: 'The clock of the worker is ahead of the clock of Bayline.', ok: false },
        { label: 'When the entry expires, every request that is running finds no token and fetches its own, and Bayline keeps only the newest one valid.', ok: true },
      ],
      fixWhere: 'src/main/mule/token-renew.xml: a Scheduler flow that renews bayline.token every 20 minutes, and post-labels-flow that only reads it',
      fix: [
        { label: 'Renew the token in one Scheduler flow every 20 minutes and let label requests only read it', ok: true, note: 'Only one flow asks Bayline for a token, so there is never more than one new token and no request throws it away. The 20 minute renewal is inside the 30 minute life, with margin.', log: [['INFO', 'token-refresh-flow: bayline.token renewed, expires_in 1800'], ['INFO', 'post-labels-flow: label for parcel P-{n} printed']] },
        { label: 'Lower entryTtl to 10 minutes', ok: false, note: 'The token is fetched more often, and each renewal has the same race between parallel requests, only 2.5 times as often.', log: [['ERROR', 'post-labels-flow: HTTP:UNAUTHORIZED on POST /v2/labels, token issued 300 ms earlier']] },
        { label: 'Wrap the label call in until-successful with 3 retries', ok: false, note: 'The request keeps the token it fetched in its own variable, so each retry sends the same dead token and gets the same 401.', log: [['WARN', 'post-labels-flow: until-successful retry 2 of 3, 401']] },
        { label: 'Set persistent="false" on Token_Store', ok: false, note: 'The store is in memory only now, and the race at expiry is the same. After each restart the first requests also fetch tokens at once.', log: [['WARN', 'Token_Store: 11 tokens issued in 1 s after a restart']] },
      ],
      deployed: [['INFO', 'token-refresh-flow: one token for all requests, renewed every 20 minutes']],
      lesson: 'A shorter life for a cached token moves the work to the moment of expiry, where parallel requests all try to renew it. Renew a shared credential in one place and let the others read it.',
    },
    runbook: {
      quick: 'Remove the token entry from the store so the next call fetches a new one. It repeats within the hour until the TTL is fixed.',
      permanent: 'Set the Object Store entryTtl from a property to less than the expires_in of the token, with a margin for clock drift and slow calls.',
      where: ['src/main/mule/shipments-papi.xml: entryTtl on the Token_Store object-store', 'src/main/resources/config.yaml: bayline.tokenTtlMinutes'],
      prevent: ['Read expires_in from the token response and keep it next to the TTL in the interface notes', 'Alert on a 401 rate above 1% for a partner call'],
    },
  },

  {
    id: 'http-payload-logged',
    title: 'Card numbers and emails in the request log',
    severity: 'P1',
    error: 'SECURITY: log scan found card numbers and email addresses in 1812 lines of orders-papi.log',
    symptom: 'A nightly scan of the log platform flags orders-papi: full card numbers, names and emails are readable by everyone with access to the logs.',
    story:
      'orders-papi sends each Brightmart web order to the payment partner. The logs are copied to a platform that 40 people can search. A nightly scan found card numbers and email addresses in them.',
    app: 'orders-papi',
    flow: {
      name: 'post-payments-flow',
      steps: [
        ['src', 'HTTP Listener', 'POST /api/payments'],
        ['map', 'Transform Message', 'order to payment request'],
        ['log', 'Logger', 'INFO message: #[payload]'],
        ['call', 'HTTP Request', 'POST /v1/charges'],
      ],
      handler: ['On Error Propagate', 'ANY: 500 to the web shop'],
      after: [
        ['src', 'HTTP Listener', 'POST /api/payments'],
        ['map', 'Transform Message', 'order to payment request'],
        ['log', 'Logger', 'INFO message: order id and item count only'],
        ['call', 'HTTP Request', 'POST /v1/charges'],
      ],
    },
    failAt: 'log',
    metrics: [
      { id: 'exposed', label: 'Log lines with card data', start: 1812, broken: 90, patched: -400, fixed: -1812 },
      { id: 'charged', label: 'Payments sent', start: 60, broken: 1, patched: 1, fixed: 1 },
    ],
    logs: {
      start: [
        ['ERROR', 'log-scan: pattern PAN found in orders-papi.log, 1812 lines in the last 24 hours'],
        ['WARN', 'log-scan: pattern EMAIL found in orders-papi.log, 1812 lines'],
      ],
      broken: [
        ['INFO', 'post-payments-flow: {"cardNumber":"4111111111111111","holder":"A. Customer","email":"a.customer@example.com","amount":59.90}'],
        ['INFO', 'post-payments-flow: payment for order ORD-{n} sent in 310 ms'],
        ['WARN', 'log-scan: pattern PAN found again in orders-papi.log'],
      ],
      patched: [['INFO', 'post-payments-flow: payment for order ORD-{n} sent, category set to WARN']],
      fixed: [['INFO', 'post-payments-flow: payment for order ORD-{n} sent, 3 items']],
    },
    evidence: [
      { title: 'Log scan report', text: 'Rule: PCI card number (Luhn) and email address\nApp: orders-papi, file orders-papi.log\nMatches in the last 24 hours: 1812 lines\nSource: Logger in post-payments-flow, line 41' },
      { title: 'Log platform access list', text: 'Users who can search orders-papi logs: 40\nRetention: 90 days\nCopies in the long term archive: yes' },
      { title: 'The Logger in orders-papi.xml', text: '<logger level="INFO"\n    message="#[payload]"\n    category="com.brightmart.orders.payments"/>' },
    ],
    guide: {
      plain: {
        happened: 'A nightly scan found card numbers, names and emails in the log of the orders app.',
        why: 'A Logger writes the whole request body to the log at INFO. The log is copied to a platform where 40 people can search, so anyone with access can read the card data.',
        goal: 'Find the Logger that prints the body, and change its message so it names the order and the item count, never the data.',
      },
      terms: [
        ['Logger', 'A Mule component that writes a message to the application log.'],
        ['Payload', 'The data that travels through the flow. Here it is the whole payment request with the card data.'],
        ['Log platform', 'A tool that collects the logs of all apps so people can search them.'],
        ['PCI', 'A set of rules for handling card data. Card numbers must not be stored in logs.'],
        ['Log category', 'A name on a Logger that lets you set its level apart from the rest of the app.'],
      ],
      tools: [
        { id: 'scan', title: 'Report of the nightly log scan', relevant: true, text: 'Rules: card number pattern, email address\nFile: orders-papi.log\nLines found in 24 hours: 1,812\nWritten by: a Logger in post-payments-flow', says: 'The scan points at one Logger in this flow as the source.' },
        { id: 'access', title: 'Log platform: who can read the log', relevant: true, text: 'Users who can search this app: 40\nKept for: 90 days\nCopy in the long term archive: yes', says: 'Many people can read the lines, and the lines stay for a long time and in an archive.' },
        { id: 'xml', title: 'The file orders-papi.xml', relevant: true, text: '<logger level="INFO"\n    message="#[payload]"\n    category="com.brightmart.orders.payments"/>', says: 'The Logger prints the whole payload, which is the full payment request.' },
        { id: 'partner', title: 'Payment partner dashboard', relevant: false, text: 'Charges accepted today: 3,410\nErrors: 0\nAverage answer time: 190 ms', says: 'The payments work. The problem is what we write to our own log.' },
        { id: 'worker', title: 'Runtime Manager: the worker', relevant: false, text: 'Status: running\nCPU 26%, memory 52%\nRestarts today: 0', says: 'The app is healthy. This is a data problem, not a performance problem.' },
        { id: 'forwarder', title: 'Log forwarder to the platform', relevant: false, text: 'Status: running\nLines sent last hour: 41,200\nDropped lines: 0', says: 'The forwarder works as planned. It only copies what the app writes.' },
      ],
      edit: {
        hints: [
          'Open src/main/mule/orders-papi.xml. Change this: the Logger before the HTTP Request in post-payments-flow.',
          'Write a short message from safe values only: the order id and the number of items.',
          '1. In <logger>, replace payload with \'Payment for order \' ++ vars.orderId ++ \' sent, \' ++ sizeOf(payload.items) as String ++ \' items\'',
        ],
        template: `<logger level="INFO"
    message="#[[[exp|payload]]]"
    category="[[cat|com.brightmart.orders.payments]]"/>
<http:request method="POST" config-ref="Payment_API"
    path="/v1/charges"/>`,
        pass: { exp: "'Payment for order ' ++ vars.orderId ++ ' sent, ' ++ sizeOf(payload.items) as String ++ ' items'" },
        fields: {
          exp: { accept: (v) => /vars\.orderId/.test(v) && !/(^|[^.\w])payload(?!\.items)\b/.test(v) && !/\bwrite\s*\(/.test(v), note: 'The message still holds the whole payload, or it does not name the order, so card data can still reach the log.' },
          cat: { accept: (v) => /^com\.brightmart\.orders\.payments$/.test(v), note: 'The category is already right. Another name would move the Logger out of its own log settings.' },
        },
        wrongLog: [
          ['INFO', 'Deploying the new version of the application...'],
          ['INFO', 'post-payments-flow: {"cardNumber":"4111111111111111","holder":"A. Customer"}'],
          ['ERROR', 'log-scan: pattern PAN found in orders-papi.log, the Logger still writes the payload'],
        ],
      },
    },
    quick: {
      options: [
        { label: 'Set the log category com.brightmart.orders.payments to WARN in the app log settings', ok: true, note: 'The Logger writes at INFO, so nothing more is written and the leak stops at once. The Logger is still in the flow, and the next deployment resets the log settings to the build default of INFO. The 1812 lines already written stay in the platform until they are purged.', log: [['INFO', 'Log settings: com.brightmart.orders.payments set to WARN'], ['INFO', 'post-payments-flow: payment for order ORD-{n} sent']] },
        { label: 'Restart orders-papi', ok: false, note: 'The Logger is part of the flow, so the first order after the restart writes the card number again.', log: [['INFO', 'Application restarted'], ['INFO', 'post-payments-flow: {"cardNumber":"4111111111111111","holder":"A. Customer"}']] },
        { label: 'Delete orders-papi.log from the worker', ok: false, note: 'The log forwarder already sent the lines to the platform and to the archive. New orders write the card number into a new file.', log: [['INFO', 'orders-papi.log removed'], ['INFO', 'post-payments-flow: {"cardNumber":"4111111111111111","holder":"A. Customer"}']] },
      ],
      relapse: 10,
      back: [['INFO', 'orders-papi: new version deployed, log settings reset to the build default'], ['INFO', 'post-payments-flow: {"cardNumber":"4111111111111111","holder":"A. Customer"}']],
    },
    permanent: {
      file: 'src/main/mule/orders-papi.xml',
      where: 'Anypoint Studio: the Logger before the HTTP Request in post-payments-flow',
      lang: 'xml',
      before: `<logger level="INFO"
    message="#[payload]"
    category="com.brightmart.orders.payments"/>
<http:request method="POST" config-ref="Payment_API"
    path="/v1/charges"/>`,
      options: [
        {
          label: 'Log only the order id and the item count, never the body',
          ok: true,
          note: 'The log still says which order was sent and how big it was, which is what support needs. The card data is not in the message, so no log level, appender or forwarder can leak it. Anything sensitive in the body stays out of every log.',
          after: `<logger level="INFO"
    message="#['Payment for order ' ++ vars.orderId ++ ' sent, ' ++ sizeOf(payload.items) as String ++ ' items']"
    category="com.brightmart.orders.payments"/>
<http:request method="POST" config-ref="Payment_API"
    path="/v1/charges"/>`,
        },
        {
          label: 'Change the Logger to level DEBUG',
          ok: false,
          note: 'The production log level is INFO, so nothing is written today. The first time someone sets DEBUG to look at a problem the card numbers are in the logs again.',
          after: `<logger level="DEBUG"
    message="#[payload]"
    category="com.brightmart.orders.payments"/>
<http:request method="POST" config-ref="Payment_API"
    path="/v1/charges"/>`,
        },
        {
          label: 'Mask the card number in the message with a regular expression',
          ok: false,
          note: 'The holder name, the email and the address are still in the body. A pattern for one field leaves every other field, and any field added later, readable.',
          after: `<logger level="INFO"
    message="#[write(payload, 'application/json') replace /\\d{12}(\\d{4})/ with ('************' ++ \\$1)]"
    category="com.brightmart.orders.payments"/>
<http:request method="POST" config-ref="Payment_API"
    path="/v1/charges"/>`,
        },
        {
          label: 'Set the category com.brightmart.orders to WARN in log4j2.xml',
          ok: false,
          note: 'The leak stops, but so does every useful INFO line of the whole app, including the ones support reads to follow an order. The Logger stays in the flow and still has the card data in its message.',
          after: `<Logger name="com.brightmart.orders" level="WARN"/>`,
        },
      ],
    },
    retest: [
      ['INFO', 'post-payments-flow: payment for order ORD-{n} sent, 3 items'],
      ['INFO', 'log-scan: pattern PAN found 0 times in orders-papi.log since the deployment'],
      ['INFO', 'log-scan: orders-papi passed, 0 lines with card numbers or emails'],
    ],
    cause: 'A Logger with message #[payload] writes the whole payment request, with card number, name and email, into the application log at INFO. The log is copied to a platform that many people can search.',
    second: {
      title: 'The error handler logs the card number from the partner answer',
      symptom: 'The Logger is clean now, but the nightly scan still finds card numbers in the log, this time in ERROR lines when a payment is declined.',
      error: 'SECURITY: log scan found card numbers in 14 ERROR lines of orders-papi.log since the deployment',
      log: [
        ['ERROR', 'log-scan: pattern PAN found in orders-papi.log, 14 lines since the deployment, all at ERROR'],
        ['ERROR', 'post-payments-flow: HTTP:BAD_REQUEST 400 {"code":"card_declined","message":"Card 4111111111111111 was declined"}'],
        ['INFO', 'post-payments-flow: payment for order ORD-{n} sent, 3 items, log level INFO, no wire logging'],
      ],
      causes: [
        { label: 'The old Logger with #[payload] is still deployed.', ok: false },
        { label: 'The error handler logs the whole 400 body of the payment partner, and the partner repeats the card number in its message.', ok: true },
        { label: 'The log forwarder copied old lines again.', ok: false },
        { label: 'Wire logging of the HTTP connector writes every request at DEBUG.', ok: false },
      ],
      fixWhere: 'src/main/mule/decline-logger.xml: the Logger in the On Error Continue of post-payments-flow',
      fix: [
        { label: 'Mask the card number in the error text with a regular expression', ok: false, note: 'The holder name and other fields of the partner message are still logged. A pattern covers one field and misses the rest and anything the partner adds later.', log: [['ERROR', 'post-payments-flow: HTTP:BAD_REQUEST 400 {"code":"card_declined","holder":"A. Customer"}']] },
        { label: 'Remove the Logger from the error handler', ok: false, note: 'The leak stops, but a declined payment leaves no line at all, so support cannot see why an order failed.', log: [['WARN', 'post-payments-flow: payment for order ORD-{n} failed, no log line']] },
        { label: 'Log the order id, the HTTP status and the partner code, never the body', ok: true, note: 'Support sees the order, 400 and card_declined, which is what they need. The body, with its card number and message, never reaches a log.', log: [['ERROR', 'post-payments-flow: payment for order ORD-{n} failed, 400 card_declined']] },
        { label: 'Set the Logger of the error handler to DEBUG', ok: false, note: 'Nothing is written at INFO today, but the first DEBUG session on this app writes the card numbers again.', log: [['DEBUG', 'post-payments-flow: 400 {"message":"Card 4111111111111111 was declined"}']] },
      ],
      deployed: [['INFO', 'log-scan: pattern PAN found 0 times in ERROR lines of orders-papi since the deployment']],
      lesson: 'The first fix closed one door for the data, and the error path was another. After you remove sensitive data from the normal log, look for it in error handlers and partner messages too.',
    },
    runbook: {
      quick: 'Raise the log category of the Logger above INFO so it stops writing, then purge the lines that were already written from the log platform.',
      permanent: 'Log identifiers and counts, not the payload. Remove every Logger that prints a whole body of a sensitive flow.',
      where: ['src/main/mule/orders-papi.xml: the Logger in post-payments-flow', 'src/main/resources/log4j2.xml: the category of the flow'],
      prevent: ['Code review rule: no Logger prints #[payload] in a flow that carries personal or payment data', 'Keep the nightly log scan, and fail the release when it finds a card number'],
    },
  },

  {
    id: 'http-content-length-copied',
    title: 'The old Content-Length sent with a new body',
    severity: 'P2',
    error: "HTTP:BAD_REQUEST: HTTP POST on resource 'https://api.bayline.example.com/v2/shipments' failed: bad request (400)",
    symptom: 'Every shipment sent to Bayline comes back 400 with "Unexpected end of JSON input". The same JSON posted by hand with curl is accepted.',
    story:
      'shipments-papi receives a shipment as XML from a Brightmart store system, turns it into JSON and posts it to Bayline Carriers. Bayline answers 400 to every shipment, but accepts the same JSON when it is sent by hand.',
    app: 'shipments-papi',
    flow: {
      name: 'post-shipments-flow',
      steps: [
        ['src', 'HTTP Listener', 'POST /api/shipments, XML'],
        ['map', 'Transform Message', 'shipment XML to Bayline JSON'],
        ['call', 'HTTP Request', 'POST /v2/shipments, headers copied from attributes.headers'],
        ['resp', 'Transform Message', 'Bayline answer to shipment response'],
      ],
      handler: ['On Error Propagate', 'ANY: 500 to the store system'],
      after: [
        ['src', 'HTTP Listener', 'POST /api/shipments, XML'],
        ['map', 'Transform Message', 'shipment XML to Bayline JSON'],
        ['call', 'HTTP Request', 'POST /v2/shipments, headers built for this call'],
        ['resp', 'Transform Message', 'Bayline answer to shipment response'],
      ],
    },
    failAt: 'call',
    metrics: [
      { id: 'rejected', label: 'Shipments rejected with 400', start: 22, broken: 2, patched: 0, fixed: 0 },
      { id: 'accepted', label: 'Shipments accepted by Bayline', start: 70, broken: 0, patched: 3, fixed: 3 },
    ],
    logs: {
      start: [
        ['ERROR', "post-shipments-flow: HTTP:BAD_REQUEST HTTP POST on resource 'https://api.bayline.example.com/v2/shipments' failed: bad request (400)"],
        ['WARN', 'post-shipments-flow: 500 returned to the store system, shipment S-{n}'],
      ],
      broken: [
        ['DEBUG', 'Bayline_API: request headers Content-Length 2214, Content-Type application/xml, body 1087 bytes'],
        ['ERROR', 'post-shipments-flow: HTTP:BAD_REQUEST Unexpected end of JSON input, shipment S-{n}'],
        ['ERROR', 'post-shipments-flow: HTTP:BAD_REQUEST on POST /v2/shipments, shipment S-{n}'],
      ],
      patched: [['INFO', 'post-shipments-flow: shipment S-{n} accepted by Bayline']],
      fixed: [['INFO', 'post-shipments-flow: shipment S-{n} accepted, headers built for the call']],
    },
    evidence: [
      { title: 'Bayline answer to the failed call', text: 'HTTP 400\n{ "error": "bad_request", "message": "Unexpected end of JSON input: expected 2214 bytes, got 1087" }' },
      { title: 'Request headers on the wire', text: 'POST /v2/shipments\nContent-Type: application/xml\nContent-Length: 2214\nHost: shipments-papi.example.com\nX-Correlation-Id: 7c1e0b4a\nBody: 1087 bytes of JSON' },
      { title: 'The request in shipments-papi.xml', text: '<http:request method="POST" config-ref="Bayline_API"\n    path="/v2/shipments">\n  <http:headers>#[attributes.headers]</http:headers>\n</http:request>' },
    ],
    guide: {
      plain: {
        happened: 'The carrier refuses every shipment with a 400 error, but the same JSON sent by hand is accepted.',
        why: 'The request copies all headers of the incoming XML call, including Content-Length 2214. The new JSON body is only 1087 bytes, so the carrier waits for bytes that never come.',
        goal: 'Find where the headers are copied, and build only the headers this call needs.',
      },
      terms: [
        ['Content-Length', 'A header that says how many bytes the body has. It must match the body that is sent.'],
        ['Header', 'An extra named value sent with an HTTP call, apart from the body.'],
        ['attributes.headers', 'All the headers of the call that came into the flow. Copying them copies old values too.'],
        ['Correlation id', 'An id that travels with a request so logs of several apps can be matched.'],
        ['CDATA', 'A way to write text in XML so characters like < and ] are not read as XML.'],
      ],
      tools: [
        { id: 'answer', title: 'Answer of the carrier to the failed call', relevant: true, text: 'HTTP 400 bad_request\nUnexpected end of JSON input\nexpected 2214 bytes, got 1087', says: 'The carrier expected 2214 bytes and received 1087. The length header and the body do not match.' },
        { id: 'wire', title: 'Headers of the request as sent', relevant: true, text: 'Content-Type: application/xml\nContent-Length: 2214\nHost: shipments-papi.example.com\nX-Correlation-Id: 7c1e0b4a\nBody: 1087 bytes of JSON', says: 'Old headers of the XML call travel with the new JSON body.' },
        { id: 'xml', title: 'The file shipments-papi.xml', relevant: true, text: '<http:request method="POST" path="/v2/shipments">\n  <http:headers>#[attributes.headers]\n  </http:headers>', says: 'The request copies every header of the incoming call, and that is the cause.' },
        { id: 'status', title: 'Carrier status page', relevant: false, text: 'Shipment API: operational\nErrors on the carrier side: 0', says: 'The carrier works. It rejects a request that is wrong.' },
        { id: 'worker', title: 'Runtime Manager: the worker', relevant: false, text: 'Status: running\nCPU 21%, memory 48%\nRestarts today: 0', says: 'The app is healthy. A restart does not change the headers.' },
        { id: 'sender', title: 'The store system that sends the XML', relevant: false, text: 'Sent today: 92 shipments\nAnswers from our app: 500 for the failed ones\nXML check: valid', says: 'The XML that comes in is valid. The trouble starts after the transform.' },
      ],
      edit: {
        hints: [
          'Open src/main/mule/shipments-papi.xml. Change this: the HTTP Request to Bayline in post-shipments-flow, Headers tab.',
          'Build the header map yourself: the JSON Content-Type and the correlation id. The connector sets the right length for you.',
          '1. After the line <http:headers> add <![CDATA[ 2. In <http:headers>, replace attributes.headers with { \'Content-Type\': \'application/json\', \'X-Correlation-Id\': correlationId } 3. After the line <http:headers><![CDATA[#[{ \'Content-Type\': \'application/json\', \'X-Correlation-Id\': correlationId }] add ]]>',
        ],
        template: `<http:request method="POST" config-ref="Bayline_API"
    path="/v2/shipments">
  <http:headers>[[pre|]]#[[[exp|attributes.headers]]][[post|]]</http:headers>
</http:request>`,
        pass: { pre: '<![CDATA[', exp: "{ 'Content-Type': 'application/json', 'X-Correlation-Id': correlationId }", post: ']]>' },
        fields: {
          pre: { accept: (v) => /^<!\[CDATA\[$/.test(v), note: 'The expression is not wrapped in CDATA, so the brackets and quotes of the map can break the XML.' },
          exp: { accept: (v) => /^\{(?=[\s\S]*['"]Content-Type['"]\s*:\s*['"]application\/json['"])(?=[\s\S]*['"]X-Correlation-Id['"]\s*:\s*correlationId)(?![\s\S]*(attributes|content-length|host|transfer-encoding))[\s\S]*\}$/i.test(v), note: 'The headers still come from the incoming call, or the map misses the JSON Content-Type or the correlation id.' },
          post: { accept: (v) => /^\]\]>$/.test(v), note: 'The CDATA block is not closed with ]]>.' },
        },
        wrongLog: [
          ['INFO', 'Deploying the new version of the application...'],
          ['DEBUG', 'Bayline_API: request headers Content-Length 2214, Content-Type application/xml, body 1087 bytes'],
          ['ERROR', 'post-shipments-flow: HTTP:BAD_REQUEST Unexpected end of JSON input, the old headers are still sent'],
        ],
      },
    },
    quick: {
      options: [
        { label: 'Remove the content-length key from the copied headers map', ok: true, note: 'The request then sends the right length for the JSON and Bayline accepts it. It still copies the Host header, the XML Content-Type and any Transfer-Encoding, so it breaks again when a sender uses chunked requests.', log: [['INFO', 'Deployed a header filter in post-shipments-flow'], ['INFO', 'post-shipments-flow: shipment S-{n} accepted by Bayline']] },
        { label: 'Raise responseTimeout on the request to 60 seconds', ok: false, note: 'Bayline answers at once with a 400. It is not waiting on a slow answer, it is rejecting a body that does not match its length.', log: [['ERROR', 'post-shipments-flow: HTTP:BAD_REQUEST Unexpected end of JSON input, after 40 ms']] },
        { label: 'Ask Bayline to turn off the length check on their gateway', ok: false, note: 'It is a protection on their side and not something they change for one client. The request is still wrong.', log: [['WARN', 'Bayline support: the length check cannot be turned off for a single client']] },
      ],
      relapse: 10,
      back: [['INFO', 'Store system: moved to chunked requests with Transfer-Encoding: chunked'], ['ERROR', 'post-shipments-flow: HTTP:BAD_REQUEST Transfer-Encoding and Content-Length are not allowed together, copied from the incoming call']],
    },
    permanent: {
      file: 'src/main/mule/shipments-papi.xml',
      where: 'Anypoint Studio: the HTTP Request to Bayline in post-shipments-flow, Headers tab',
      lang: 'xml',
      before: `<http:request method="POST" config-ref="Bayline_API"
    path="/v2/shipments">
  <http:headers>#[attributes.headers]</http:headers>
</http:request>`,
      options: [
        {
          label: 'Build the headers for this call and copy only the correlation id',
          ok: true,
          note: 'The request has the headers it needs: the JSON Content-Type and the correlation id. The HTTP connector adds the right Content-Length for the new body. No header of the incoming call, such as Host, Content-Length or Transfer-Encoding, can be sent by mistake.',
          after: `<http:request method="POST" config-ref="Bayline_API"
    path="/v2/shipments">
  <http:headers><![CDATA[#[{
    'Content-Type': 'application/json',
    'X-Correlation-Id': correlationId
  }]]]></http:headers>
</http:request>`,
        },
        {
          label: 'Remove content-length and transfer-encoding from the copied headers',
          ok: false,
          note: 'The two length headers go, but the Content-Type still says application/xml for a JSON body, and Host and every future header of the sender are still copied. A list of headers to remove is always one header behind.',
          after: `<http:request method="POST" config-ref="Bayline_API"
    path="/v2/shipments">
  <http:headers><![CDATA[#[attributes.headers - 'content-length' - 'transfer-encoding']]]></http:headers>
</http:request>`,
        },
        {
          label: 'Set requestStreamingMode="ALWAYS" on the request',
          ok: false,
          note: 'The request is sent chunked, but the copied Content-Length header is still on it. A request with both Content-Length and Transfer-Encoding is not valid and Bayline rejects it with the same 400.',
          after: `<http:request method="POST" config-ref="Bayline_API"
    path="/v2/shipments"
    requestStreamingMode="ALWAYS">
  <http:headers>#[attributes.headers]</http:headers>
</http:request>`,
        },
        {
          label: 'Set Content-Length by hand to the size of the JSON',
          ok: false,
          note: 'The number is right only until a field changes length in the mapping. The size is computed by the connector for every request, and a hand written value drifts the first time the body changes.',
          after: `<http:request method="POST" config-ref="Bayline_API"
    path="/v2/shipments">
  <http:headers><![CDATA[#[attributes.headers ++ { 'Content-Length': '1087' }]]]></http:headers>
</http:request>`,
        },
      ],
    },
    retest: [
      ['DEBUG', 'Bayline_API: request headers Content-Type application/json, Content-Length 1087, X-Correlation-Id 7c1e0b4a'],
      ['INFO', 'post-shipments-flow: shipment S-{n} accepted by Bayline in 240 ms'],
      ['INFO', 'post-shipments-flow: 0 bad requests in the last hour, XML and chunked senders'],
    ],
    cause: 'The request copies every header of the incoming call, including Content-Length of the XML. The body was changed to JSON of a different size, so the header and the body disagree and Bayline refuses the request.',
    second: {
      title: 'The built headers dropped X-Region, which Bayline used to pick a depot',
      symptom: 'Shipments are accepted now, but 18% are assigned to the Central depot in place of the store region.',
      error: 'No error: Bayline accepts every shipment, but many are assigned to the Central depot in place of the region of the store',
      log: [
        ['DEBUG', 'Bayline_API: request headers Content-Type application/json, Content-Length 1087, X-Correlation-Id 7c1e0b4a, no X-Region'],
        ['INFO', 'post-shipments-flow: shipment S-{n} accepted, Bayline depot CENTRAL'],
        ['WARN', 'Bayline: shipment S-{n} has no X-Region, default depot CENTRAL used, store region NORTH in the XML'],
      ],
      causes: [
        { label: 'The Content-Length of the request is wrong again.', ok: false },
        { label: 'Bayline changed its depot rules.', ok: false },
        { label: 'The old copy of all headers also carried X-Region from the store system, which Bayline reads to pick the depot, and the new header list leaves it out.', ok: true },
        { label: 'The Transform Message maps the store region wrongly.', ok: false },
      ],
      fixWhere: 'src/main/mule/bayline-headers.xml: the http:headers of the request to Bayline, with X-Region taken from the region in the shipment',
      fix: [
        { label: 'Go back to copying attributes.headers', ok: false, note: 'The depot is right again, but so is the old 400 with the wrong Content-Length, and every other header of the store system is sent to Bayline too.', log: [['ERROR', 'post-shipments-flow: HTTP:BAD_REQUEST Unexpected end of JSON input']] },
        { label: 'Set X-Region to the fixed value CENTRAL', ok: false, note: 'Every shipment goes to one depot, which is what the problem is now, for all stores.', log: [['WARN', 'Bayline: all shipments assigned to depot CENTRAL']] },
        { label: 'Send the region only as a field in the JSON body', ok: false, note: 'Bayline reads the region from the X-Region header, not from the body, so the depot is still the default.', log: [['WARN', 'Bayline: shipment S-{n} has no X-Region, default depot CENTRAL used']] },
        { label: 'Add X-Region to the built headers from the region of the shipment', ok: true, note: 'The headers stay built on purpose, with the JSON Content-Type, the correlation id and the region of this shipment. The length is still set by the connector, and each shipment gets its own depot.', log: [['INFO', 'post-shipments-flow: shipment S-{n} accepted, Bayline depot NORTH']] },
      ],
      deployed: [['INFO', 'Bayline_API: request headers now include X-Region, depot follows the store region']],
      lesson: 'The copy of all headers was wrong, but one of the copied headers was also used by Bayline. Before you remove a copy, list what the partner reads from the request, and compare results before and after the change.',
    },
    runbook: {
      quick: 'Remove Content-Length from the copied headers so the connector sets it again. Chunked senders still break it.',
      permanent: 'Build the headers of each outgoing call on purpose. Pass on only the ones the partner needs, such as the correlation id, and never copy attributes.headers after the body has been changed.',
      where: ['src/main/mule/shipments-papi.xml: http:headers on the request to Bayline'],
      prevent: ['Review rule: no http:headers set to #[attributes.headers] on a call that follows a Transform Message', 'Log the request headers of a failed call at DEBUG in the test environment']
    },
  },

  {
    id: 'http-scatter-one-route-fails',
    title: 'One slow carrier empties the whole shipping quote',
    severity: 'P1',
    error: 'MULE:COMPOSITE_ROUTING: Exception(s) were found for route(s): 1: HTTP:TIMEOUT: HTTP GET on resource \'https://api.bayline.example.com/v2/rates\' failed: Timeout exceeded',
    symptom: 'The checkout shows no shipping options at all whenever one of the three carriers is slow, though the other two answered in 300 ms.',
    story:
      'shipments-papi shows Brightmart checkout the rates of three carriers at once: Bayline Carriers and two others. Yesterday afternoon the Bayline rate API was slow, and customers saw an error instead of any price.',
    app: 'shipments-papi',
    flow: {
      name: 'get-rates-flow',
      steps: [
        ['src', 'HTTP Listener', 'GET /api/rates'],
        ['call', 'Scatter-Gather', '3 routes, one HTTP Request per carrier'],
        ['pick', 'Transform Message', 'cheapest rate per service level'],
      ],
      handler: ['On Error Propagate', 'ANY: 500 to the checkout'],
      after: [
        ['src', 'HTTP Listener', 'GET /api/rates'],
        ['call', 'Scatter-Gather', '3 routes, each in a Try with a 3 s timeout and an empty answer on error'],
        ['pick', 'Transform Message', 'cheapest rate per service level from the carriers that answered'],
      ],
    },
    failAt: 'call',
    metrics: [
      { id: 'noquote', label: 'Checkouts with no shipping options', start: 31, broken: 3, patched: 0, fixed: 0 },
      { id: 'quoted', label: 'Checkouts with a shipping price', start: 100, broken: 0, patched: 4, fixed: 4 },
    ],
    logs: {
      start: [
        ['ERROR', "get-rates-flow: MULE:COMPOSITE_ROUTING Exception(s) were found for route(s): 1: HTTP:TIMEOUT HTTP GET on resource 'https://api.bayline.example.com/v2/rates' failed: Timeout exceeded"],
        ['WARN', 'get-rates-flow: 500 returned to the checkout after 10011 ms'],
      ],
      broken: [
        ['INFO', 'get-rates-flow: route 0 answered in 280 ms, route 2 answered in 340 ms'],
        ['ERROR', 'get-rates-flow: route 1 HTTP:TIMEOUT after 10000 ms, the answers of routes 0 and 2 are dropped'],
        ['ERROR', 'get-rates-flow: MULE:COMPOSITE_ROUTING for checkout C-{n}'],
      ],
      patched: [['INFO', 'get-rates-flow: checkout C-{n} shows the flat rate of 4.90']],
      fixed: [['INFO', 'get-rates-flow: checkout C-{n} priced from 2 of 3 carriers in 3004 ms']],
    },
    evidence: [
      { title: 'Anypoint Monitoring: shipments-papi, GET /api/rates', text: 'Requests last hour: 540\nFailed: 148, all MULE:COMPOSITE_ROUTING with route 1\nRoutes 0 and 2: p95 410 ms, 0 errors' },
      { title: 'Bayline API status page', text: 'Rate service degraded since 14:05\n/v2/rates p50 11.2 s, p95 28.0 s' },
      { title: 'The routes in shipments-papi.xml', text: '<scatter-gather>\n  <route><http:request config-ref="Bayline_API" path="/v2/rates"/></route>\n  <route><http:request config-ref="CarrierB_API" path="/rates"/></route>\n  <route><http:request config-ref="CarrierC_API" path="/rates"/></route>\n</scatter-gather>' },
    ],
    guide: {
      plain: {
        happened: 'The checkout shows no shipping options for many customers while one carrier is slow.',
        why: 'The three carrier calls run side by side in a Scatter-Gather. If one call fails, the whole gather fails, and the good answers of the other two carriers are thrown away.',
        goal: 'Find the three routes, and make each one fail on its own with a short wait and an empty list, so the good prices still reach the checkout.',
      },
      terms: [
        ['Scatter-Gather', 'A Mule router that sends the same work to several routes at the same time and collects all the answers.'],
        ['Route', 'One of the parallel paths inside a Scatter-Gather. Here each route calls one carrier.'],
        ['Try', 'A scope that catches errors of the steps inside it, so the error does not reach the rest of the flow.'],
        ['On Error Continue', 'An error handler that deals with the error and lets the flow go on as if it had worked.'],
        ['Degraded', 'Working, but much slower or worse than normal.'],
      ],
      tools: [
        { id: 'monitor', title: 'Anypoint Monitoring: the rates endpoint', relevant: true, text: 'Requests last hour: 540\nFailed: 148, all MULE:COMPOSITE_ROUTING, route 1\nRoutes 0 and 2: 410 ms at p95, 0 errors', says: 'Only one route fails. The other two answer fast, and still the whole request fails.' },
        { id: 'status', title: 'Status page of the slow carrier', relevant: true, text: 'Rate service: degraded since 14:05\nTypical answer: 11 s\nSlowest: 28 s', says: 'The slow carrier takes longer than the 10 second wait, so its route fails.' },
        { id: 'xml', title: 'The flow file shipments-papi.xml', relevant: true, text: '<scatter-gather>\n  <route><http:request ... "/v2/rates"/></route>\n  <route><http:request ... "/rates"/></route>\n  <route><http:request ... "/rates"/></route>', says: 'The routes have no Try and no own wait, so one error stops the whole gather.' },
        { id: 'others', title: 'Dashboards of the two other carriers', relevant: false, text: 'Carrier B: operational, answers in about 300 ms\nCarrier C: operational, answers in about 340 ms', says: 'The other carriers are fine. Their prices are lost only because of the failed route.' },
        { id: 'worker', title: 'Runtime Manager: the worker', relevant: false, text: 'Status: running\nCPU 28%, memory 51%\nRestarts today: 0', says: 'The app is healthy. More workers would only send more calls to the slow carrier.' },
        { id: 'checkout', title: 'The checkout web page', relevant: false, text: 'Page load: 1.2 s\nErrors in the browser: 0\nShipping options: empty when the API answers 500', says: 'The page shows what the API gives. It is empty because the API fails.' },
      ],
      edit: {
        hints: [
          'Open src/main/mule/shipments-papi.xml. Change this: each route of the Scatter-Gather in get-rates-flow, and the Transform Message after it.',
          'In each route: a Try, the request with responseTimeout="${rates.responseTimeout}", and an error handler with On Error Continue for HTTP:TIMEOUT and HTTP:CONNECTIVITY that sets the payload to an empty list. Write the property in the comment line.',
          '1. Replace <http:request config-ref="Bayline_API" path="/v2/rates"/> with <try> <http:request config-ref="Bayline_API" path="/v2/rates" responseTimeout="${rates.responseTimeout}"/> <error-handler> <on-error-continue type="HTTP:TIMEOUT, HTTP:CONNECTIVITY"> <set-payload value="#[[]]"/> </on-error-continue> </error-handler> </try> 2. Replace <http:request config-ref="CarrierB_API" path="/rates"/> with <try> <http:request config-ref="CarrierB_API" path="/rates" responseTimeout="${rates.responseTimeout}"/> <error-handler> <on-error-continue type="HTTP:TIMEOUT, HTTP:CONNECTIVITY"> <set-payload value="#[[]]"/> </on-error-continue> </error-handler> </try> 3. Replace <http:request config-ref="CarrierC_API" path="/rates"/> with <try> <http:request config-ref="CarrierC_API" path="/rates" responseTimeout="${rates.responseTimeout}"/> <error-handler> <on-error-continue type="HTTP:TIMEOUT, HTTP:CONNECTIVITY"> <set-payload value="#[[]]"/> </on-error-continue> </error-handler> </try>',
        ],
        template: `[[note|]]
<scatter-gather>
  <route>[[r1|<http:request config-ref="Bayline_API" path="/v2/rates"/>]]</route>
  <route>[[r2|<http:request config-ref="CarrierB_API" path="/rates"/>]]</route>
  <route>[[r3|<http:request config-ref="CarrierC_API" path="/rates"/>]]</route>
</scatter-gather>`,
        pass: {
          note: '<!-- config.yaml: rates.responseTimeout: "3000" -->',
          r1: ' <try> <http:request config-ref="Bayline_API" path="/v2/rates" responseTimeout="${rates.responseTimeout}"/> <error-handler> <on-error-continue type="HTTP:TIMEOUT, HTTP:CONNECTIVITY"> <set-payload value="#[[]]"/> </on-error-continue> </error-handler> </try> ',
          r2: ' <try> <http:request config-ref="CarrierB_API" path="/rates" responseTimeout="${rates.responseTimeout}"/> <error-handler> <on-error-continue type="HTTP:TIMEOUT, HTTP:CONNECTIVITY"> <set-payload value="#[[]]"/> </on-error-continue> </error-handler> </try> ',
          r3: ' <try> <http:request config-ref="CarrierC_API" path="/rates" responseTimeout="${rates.responseTimeout}"/> <error-handler> <on-error-continue type="HTTP:TIMEOUT, HTTP:CONNECTIVITY"> <set-payload value="#[[]]"/> </on-error-continue> </error-handler> </try> ',
        },
        fields: {
          note: { accept: (v) => /^<!--[\s\S]*rates\.responseTimeout[\s\S]*-->$/.test(v), note: 'The property is not written anywhere, so nobody can see where the short wait is set.' },
          r1: { accept: routeFix('Bayline_API', '/v2/rates'), note: 'The Bayline route can still fail the whole gather. It needs a Try, a short responseTimeout from the property, and an On Error Continue that returns an empty list.' },
          r2: { accept: routeFix('CarrierB_API', '/rates'), note: 'The route of carrier B can still fail the whole gather. It needs the same Try, timeout and empty list.' },
          r3: { accept: routeFix('CarrierC_API', '/rates'), note: 'The route of carrier C can still fail the whole gather. It needs the same Try, timeout and empty list.' },
        },
        wrongLog: [
          ['INFO', 'Deploying the new version of the application...'],
          ['INFO', 'get-rates-flow: route 0 answered in 280 ms, route 2 answered in 340 ms'],
          ['ERROR', 'get-rates-flow: route 1 HTTP:TIMEOUT after 10000 ms, a route without its own Try still fails the whole gather'],
        ],
      },
    },
    quick: {
      options: [
        { label: 'Switch the checkout to a flat shipping rate of 4.90 with a property while Bayline is degraded', ok: true, note: 'The checkout works and customers can pay. The flat rate costs Brightmart money on heavy parcels, and the property is forgotten after the next Bayline slow period. The flow is still all or nothing.', log: [['INFO', 'Property rates.flat.enabled set to true'], ['INFO', 'get-rates-flow: checkout C-{n} shows the flat rate of 4.90']] },
        { label: 'Restart shipments-papi', ok: false, note: 'The slow answer is on the Bayline side. After the restart the first request to Bayline waits 10 seconds again and the whole quote fails.', log: [['INFO', 'Application restarted'], ['ERROR', 'get-rates-flow: MULE:COMPOSITE_ROUTING route 1 HTTP:TIMEOUT']] },
        { label: 'Scale shipments-papi to 3 workers', ok: false, note: 'More workers send more requests to the slow API. Each quote still fails when route 1 fails.', log: [['INFO', 'Scaling shipments-papi to 3 workers'], ['ERROR', 'get-rates-flow: MULE:COMPOSITE_ROUTING route 1 HTTP:TIMEOUT']] },
      ],
      relapse: 10,
      back: [['INFO', 'Ops: rates.flat.enabled reset to false after the incident review'], ['ERROR', 'get-rates-flow: MULE:COMPOSITE_ROUTING route 1 HTTP:TIMEOUT, the Scatter-Gather still fails with one slow route']],
    },
    permanent: {
      file: 'src/main/mule/shipments-papi.xml',
      where: 'Anypoint Studio: each route of the Scatter-Gather in get-rates-flow, and the Transform Message after it',
      lang: 'xml',
      before: `<scatter-gather>
  <route><http:request config-ref="Bayline_API" path="/v2/rates"/></route>
  <route><http:request config-ref="CarrierB_API" path="/rates"/></route>
  <route><http:request config-ref="CarrierC_API" path="/rates"/></route>
</scatter-gather>`,
      options: [
        {
          label: 'Wrap each route in a Try that continues on error, with a short responseTimeout from a property',
          ok: true,
          note: 'A route that fails or is slow returns an empty list after 3 seconds. The Scatter-Gather gets an answer from every route, so the two good prices are kept and the checkout shows them. The Transform Message picks the cheapest from the lists that are not empty.',
          after: `<!-- config.yaml: rates.responseTimeout: "3000" -->
<scatter-gather>
  <route>
    <try>
      <http:request config-ref="Bayline_API" path="/v2/rates"
          responseTimeout="\${rates.responseTimeout}"/>
      <error-handler>
        <on-error-continue type="HTTP:TIMEOUT, HTTP:CONNECTIVITY">
          <set-payload value="#[[]]"/>
        </on-error-continue>
      </error-handler>
    </try>
  </route>
  <route>
    <try>
      <http:request config-ref="CarrierB_API" path="/rates"
          responseTimeout="\${rates.responseTimeout}"/>
      <error-handler>
        <on-error-continue type="HTTP:TIMEOUT, HTTP:CONNECTIVITY">
          <set-payload value="#[[]]"/>
        </on-error-continue>
      </error-handler>
    </try>
  </route>
  <route>
    <try>
      <http:request config-ref="CarrierC_API" path="/rates"
          responseTimeout="\${rates.responseTimeout}"/>
      <error-handler>
        <on-error-continue type="HTTP:TIMEOUT, HTTP:CONNECTIVITY">
          <set-payload value="#[[]]"/>
        </on-error-continue>
      </error-handler>
    </try>
  </route>
</scatter-gather>`,
        },
        {
          label: 'Raise the responseTimeout of the three requests to 45 seconds',
          ok: false,
          note: 'The customer now waits up to 45 seconds at checkout for a carrier that is slow, and still gets no price if that carrier finally fails. The cause, one failing route failing the whole gather, is still there.',
          after: `<scatter-gather>
  <route><http:request config-ref="Bayline_API" path="/v2/rates" responseTimeout="45000"/></route>
  <route><http:request config-ref="CarrierB_API" path="/rates" responseTimeout="45000"/></route>
  <route><http:request config-ref="CarrierC_API" path="/rates" responseTimeout="45000"/></route>
</scatter-gather>`,
        },
        {
          label: 'Add an On Error Continue to the flow that returns an empty list',
          ok: false,
          note: 'When the Scatter-Gather fails, the answers of the two good routes are already lost. The flow-level handler can only return an empty list, so the checkout shows no price in the same cases as before, only with a 200.',
          after: `<scatter-gather>
  <route><http:request config-ref="Bayline_API" path="/v2/rates"/></route>
  <route><http:request config-ref="CarrierB_API" path="/rates"/></route>
  <route><http:request config-ref="CarrierC_API" path="/rates"/></route>
</scatter-gather>
<error-handler>
  <on-error-continue type="ANY">
    <set-payload value="#[[]]"/>
  </on-error-continue>
</error-handler>`,
        },
        {
          label: 'Wrap the Scatter-Gather in until-successful with 3 retries',
          ok: false,
          note: 'Every retry asks the slow carrier again and fails again. The customer waits 40 seconds for the same error, and the two healthy carriers are called four times for each quote.',
          after: `<until-successful maxRetries="3" millisBetweenRetries="1000">
  <scatter-gather>
    <route><http:request config-ref="Bayline_API" path="/v2/rates"/></route>
    <route><http:request config-ref="CarrierB_API" path="/rates"/></route>
    <route><http:request config-ref="CarrierC_API" path="/rates"/></route>
  </scatter-gather>
</until-successful>`,
        },
      ],
    },
    retest: [
      ['WARN', 'get-rates-flow: route 1 HTTP:TIMEOUT after 3000 ms, empty list used'],
      ['INFO', 'get-rates-flow: checkout C-{n} priced from 2 of 3 carriers in 3004 ms'],
      ['INFO', 'get-rates-flow: 0 checkouts without a shipping option while Bayline is degraded'],
    ],
    cause: 'A Scatter-Gather fails as a whole when any route fails. One slow carrier times out, the error stops the gather, and the good answers of the other two carriers are dropped.',
    second: {
      title: 'A failed carrier is hidden, so nobody sees the outage',
      symptom: 'Checkout always shows prices now, but Bayline carries 3% of parcels today in place of 41% last week, and nobody was told.',
      error: 'No error: routes that time out return an empty list and no alert fires',
      log: [
        ['INFO', 'get-rates-flow: checkout C-{n} priced from 2 of 3 carriers, route 1 empty after 3000 ms'],
        ['DEBUG', 'get-rates-flow: Bayline cheapest in 38 of 40 checkouts where it answered, B and C answered in under 450 ms'],
        ['WARN', 'Finance: Bayline carried 3% of parcels today, 41% last week, the contract needs 30%'],
        ['INFO', 'Anypoint Monitoring: get-rates-flow 0 errors, no alerts fired'],
      ],
      causes: [
        { label: 'A failed route is replaced by an empty list with no counter and no alert, so a carrier that is down for hours is not seen.', ok: true },
        { label: 'Bayline prices went up, so it loses the comparison.', ok: false },
        { label: 'The Scatter-Gather drops the route of one of the other carriers.', ok: false },
        { label: 'The 3 second timeout cuts off carriers B and C as well.', ok: false },
      ],
      fixWhere: 'src/main/mule/route-failures.xml: the On Error Continue of each route in get-rates-flow, plus an alert on the count in Anypoint Monitoring',
      fix: [
        { label: 'Raise rates.responseTimeout to 12 seconds', ok: false, note: 'The customer waits 12 seconds at checkout for a carrier that is slow, and nobody is told when it fails then either.', log: [['WARN', 'get-rates-flow: checkout C-{n} priced after 12004 ms']] },
        { label: 'Log each failed route at WARN, count it, and alert when 2 or more routes in 10 fail for 5 minutes', ok: true, note: 'The checkout still shows prices, and the team hears of a degraded carrier within minutes, with the carrier name and the error type in the line.', log: [['WARN', 'get-rates-flow: route Bayline_API empty, HTTP:TIMEOUT, 41 of 100 in 5 minutes, alert sent']] },
        { label: 'Make the flow fail when any route is empty', ok: false, note: 'This is the first problem again, where one slow carrier empties the whole checkout.', log: [['ERROR', 'get-rates-flow: MULE:COMPOSITE_ROUTING route 1 HTTP:TIMEOUT']] },
        { label: 'Send Finance report by mail every morning', ok: false, note: 'Someone sees the loss a day late, after 600 parcels went to other carriers, and the cause is still unknown.', log: [['INFO', 'Finance: morning report sent']] },
      ],
      deployed: [['WARN', 'get-rates-flow: route Bayline_API empty, alert sent to the on call channel']],
      lesson: 'Making each route optional fixed the failures and also hid them. When you let a flow carry on without a part of its work, count what was left out and alert on it.',
    },
    runbook: {
      quick: 'Show a flat shipping rate in the checkout by property while the carrier is degraded, then switch it off.',
      permanent: 'Treat each route of a Scatter-Gather as optional when the answers are alternatives. Put a Try with On Error Continue and a short responseTimeout in every route, and choose from the answers that came back.',
      where: ['src/main/mule/shipments-papi.xml: the routes of the Scatter-Gather in get-rates-flow', 'src/main/resources/config.yaml: rates.responseTimeout'],
      prevent: ['Decide for each Scatter-Gather whether every route is required or only one of them is needed', 'Alert on the share of quotes priced from fewer than all carriers']
    },
  },
]
