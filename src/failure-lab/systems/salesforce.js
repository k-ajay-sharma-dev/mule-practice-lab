// Salesforce failures: what goes wrong in a Mule flow that writes to or reads from Salesforce with the Mule 4
// Salesforce connector, and the change to the flow or the configuration that stops it for good.
// The data shape is documented at the top of systems/sftp.js.

const BASIC = `<salesforce:sfdc-config name="Salesforce_Config">
  <salesforce:basic-connection username="\${sfdc.user}"
      password="\${secure::sfdc.password}"
      securityToken="\${secure::sfdc.token}"
      url="\${sfdc.loginUrl}"/>
</salesforce:sfdc-config>`

export default [
  {
    id: 'salesforce-request-limit',
    title: 'One call per record burns the daily API limit',
    severity: 'P1',
    error: 'SALESFORCE:LIMIT_EXCEEDED: REQUEST_LIMIT_EXCEEDED: TotalRequests Limit exceeded',
    symptom: 'A price list change touched 60,000 accounts. The sync sent one call per account and the whole org ran out of API calls.',
    story:
      'accounts-sfdc-sync sends every changed customer account from the Brightmart ERP to Salesforce. It loops over the changed accounts and upserts them one at a time. Tonight a new price list touched 60,000 accounts. At 01:40 the org reached its 24 hour limit of 100,000 API requests. Since then every call fails, and the web store integration that shares the org fails too.',
    app: 'accounts-sfdc-sync',
    flow: {
      name: 'accounts-syncFlow',
      steps: [
        ['src', 'Scheduler', 'every 15 min'],
        ['read', 'Database Select', 'changed accounts in ERP'],
        ['each', 'For Each', 'one account at a time'],
        ['sfdc', 'Salesforce Upsert', 'Account, 1 record a call'],
      ],
      handler: ['On Error Propagate', 'ANY'],
      after: [
        ['src', 'Scheduler', 'every 15 min'],
        ['read', 'Database Select', 'changed accounts in ERP'],
        ['csv', 'Transform Message', 'accounts to CSV'],
        ['sfdc', 'Salesforce Create job bulk api v2', 'upsert on ERP_Account_Id__c'],
      ],
    },
    failAt: 'sfdc',
    metrics: [
      { id: 'waiting', label: 'Accounts waiting to sync', start: 41200, broken: 0, patched: -300, fixed: -4000 },
      { id: 'refused', label: 'Calls refused by Salesforce', start: 860, broken: 40, patched: 0, fixed: 0 },
      { id: 'calls', label: 'API calls used by this sync tonight (thousands)', start: 18.8, broken: 0.04, patched: 0.3, fixed: 0.01 },
    ],
    logs: {
      start: [
        ['INFO', 'accounts-syncFlow: 60000 changed accounts found in ERP'],
        ['WARN', 'Salesforce_Config: API usage 98000 of 100000 in the last 24 hours'],
        ['ERROR', 'accounts-syncFlow: SALESFORCE:LIMIT_EXCEEDED REQUEST_LIMIT_EXCEEDED: TotalRequests Limit exceeded'],
      ],
      broken: [
        ['ERROR', 'accounts-syncFlow: REQUEST_LIMIT_EXCEEDED on account PW-{n}'],
        ['ERROR', 'webstore-orders-api: REQUEST_LIMIT_EXCEEDED on order lookup {id}'],
      ],
      patched: [['INFO', 'accounts-syncFlow: account PW-{n} upserted (1 API call)']],
      fixed: [['INFO', 'accounts-syncFlow: bulk job {id} JobComplete, 10000 accounts processed, 0 failed']],
    },
    evidence: [
      { title: 'Salesforce Setup: Company Information', text: 'API Requests, Last 24 Hours: 100,412 (max 100,000)\nTop client: accounts-sfdc-sync, 81,300 requests' },
      { title: 'The loop in accounts-sync.xml', text: '<foreach collection="#[payload]">\n  <salesforce:upsert config-ref="Salesforce_Config"\n      objectType="Account" externalIdFieldName="ERP_Account_Id__c">\n    <salesforce:records>#[[payload]]</salesforce:records>\n  </salesforce:upsert>\n</foreach>' },
      { title: 'The connection in global.xml', text: BASIC },
    ],
    quick: {
      options: [
        { label: 'Ask Salesforce support for a temporary API limit increase for the next 48 hours', ok: true, note: 'The calls go through again and the web store recovers. The flow still spends one call per account, and the increase ends in two days.', log: [['INFO', 'Salesforce support: temporary limit 200000 requests per 24 hours, ends in 48 hours'], ['INFO', 'accounts-syncFlow: calls accepted again']] },
        { label: 'Restart accounts-sfdc-sync', ok: false, note: 'The limit belongs to the org and counts the last 24 hours. A restart sends the next call into the same wall.', log: [['INFO', 'Application restarted'], ['ERROR', 'accounts-syncFlow: REQUEST_LIMIT_EXCEEDED on account PW-{n}']] },
        { label: 'Scale the app to 2 workers to finish the backlog faster', ok: false, note: 'More workers send more calls. Every one is refused, and they use up the calls the web store needs.', log: [['INFO', 'Scaling accounts-sfdc-sync to 2 workers'], ['ERROR', 'accounts-syncFlow: REQUEST_LIMIT_EXCEEDED on account PW-{n}']] },
      ],
      relapse: 9,
      back: [['WARN', 'Salesforce: temporary API limit increase ended'], ['ERROR', 'accounts-syncFlow: REQUEST_LIMIT_EXCEEDED: TotalRequests Limit exceeded']],
    },
    permanent: {
      file: 'src/main/mule/accounts-sync.xml',
      where: 'Anypoint Studio: the loop and the Salesforce operation of accounts-syncFlow',
      lang: 'xml',
      before: `<foreach collection="#[payload]">
  <salesforce:upsert config-ref="Salesforce_Config"
      objectType="Account" externalIdFieldName="ERP_Account_Id__c">
    <salesforce:records>#[[payload]]</salesforce:records>
  </salesforce:upsert>
</foreach>`,
      options: [
        {
          label: 'Send the changes as one Bulk API v2 upsert job',
          ok: true,
          note: 'A Bulk API v2 job takes the whole CSV in a few calls, and Salesforce processes it in the background. 60,000 accounts cost a handful of API calls in place of 60,000. A second flow reads the job result and parks failed rows.',
          after: `<ee:transform doc:name="Accounts to CSV">
  <ee:message>
    <ee:set-payload><![CDATA[%dw 2.0
output application/csv
---
payload map {
  ERP_Account_Id__c: $.accountNo,
  Name: $.name,
  Price_List__c: $.priceList
}]]></ee:set-payload>
  </ee:message>
</ee:transform>
<salesforce:create-job-bulk-api-v2 config-ref="Salesforce_Config"
    objectType="Account" operation="upsert"
    externalIdFieldName="ERP_Account_Id__c"
    lineEnding="LF" columnDelimiter="COMMA"/>
<logger level="INFO" message="#['bulk job ' ++ payload.id ++ ' created']"/>`,
        },
        {
          label: 'Wrap the upsert in until-successful with 5 retries',
          ok: false,
          note: 'A refused call is refused again until the 24 hour window moves. Each retry is one more request against the same limit.',
          after: `<foreach collection="#[payload]">
  <until-successful maxRetries="5" millisBetweenRetries="10000">
    <salesforce:upsert config-ref="Salesforce_Config"
        objectType="Account" externalIdFieldName="ERP_Account_Id__c">
      <salesforce:records>#[[payload]]</salesforce:records>
    </salesforce:upsert>
  </until-successful>
</foreach>`,
        },
        {
          label: 'Slow the loop down with a pause between calls',
          ok: false,
          note: 'The limit counts calls in 24 hours, not calls per second. A slower loop still spends 60,000 calls, and the backlog takes all night.',
          after: `<foreach collection="#[payload]">
  <salesforce:upsert config-ref="Salesforce_Config"
      objectType="Account" externalIdFieldName="ERP_Account_Id__c">
    <salesforce:records>#[[payload]]</salesforce:records>
  </salesforce:upsert>
  <java:invoke-static class="java.lang.Thread" method="sleep(long)">
    <java:args>#[{ arg0: 500 }]</java:args>
  </java:invoke-static>
</foreach>`,
        },
      ],
    },
    retest: [
      ['INFO', 'accounts-syncFlow: 72000 changed accounts found in ERP (new price list)'],
      ['INFO', 'accounts-syncFlow: bulk job {id} created, CSV uploaded, state UploadComplete'],
      ['INFO', 'accounts-syncFlow: bulk job JobComplete, 72000 processed, 14 failed rows parked, 9 API calls used'],
    ],
    second: {
      title: 'Two bulk jobs carry the same accounts and the older one finishes last',
      symptom: 'The bulk upsert works, but price list values on some accounts flip back to old values about an hour after the sync. Salesforce shows no error.',
      error: 'No error: both bulk jobs end as JobComplete, and the older job finishes last',
      log: [
        ['INFO', 'accounts-syncFlow: bulk job {id} created, 72000 accounts, state InProgress'],
        ['INFO', 'accounts-syncFlow: 15 minutes later, bulk job {id} created, the same 72000 accounts, watermark still 01:30'],
        ['WARN', 'Salesforce: bulk job {id} JobComplete at 02:31, 18 minutes after the newer job {id}'],
      ],
      causes: [
        { label: 'The org reaches the daily API limit again with the bulk calls.', ok: false },
        { label: 'The CSV mapping sends the old price list value for some accounts.', ok: false },
        { label: 'Salesforce refuses the upsert on ERP_Account_Id__c in bulk jobs.', ok: false },
        { label: 'The scheduler starts a new job every 15 minutes while the first job still runs, and the watermark moves only when a job ends, so two jobs carry the same rows and the older one can finish last.', ok: true },
      ],
      fixWhere: 'src/main/mule/accounts-sync.xml: before the Salesforce create job operation of accounts-syncFlow, with an Object Store for the open job id',
      fix: [
        {
          label: 'Keep the open job id in an Object Store and skip the run while salesforce:get-job-info-bulk-api-v2 does not say JobComplete',
          ok: true,
          note: 'The next run finds the open job, sees it is not complete and leaves the watermark alone. Only one job per set of rows exists, so no older job can overwrite newer values.',
          log: [['INFO', 'accounts-syncFlow: job {id} still InProgress, run skipped, watermark kept']],
        },
        {
          label: 'Run the scheduler every 60 minutes in place of every 15',
          ok: false,
          note: 'A 72,000 account job can run 90 minutes, so a busy night still overlaps. The sync also becomes slower on quiet nights.',
          log: [['INFO', 'accounts-syncFlow: scheduler set to every 60 minutes'], ['WARN', 'accounts-syncFlow: bulk job {id} created while job {id} is still InProgress']],
        },
        {
          label: 'Wrap the create job operation in until-successful with 3 retries',
          ok: false,
          note: 'The create job call works every time. A retry has nothing to retry, and nothing stops the next run from opening a second job.',
          log: [['INFO', 'accounts-syncFlow: until-successful added, no error to retry'], ['WARN', 'accounts-syncFlow: second bulk job {id} created for the same rows']],
        },
        {
          label: 'Restart the app when two jobs are open',
          ok: false,
          note: 'The jobs live in Salesforce. A restart stops no job, and the next run opens one more.',
          log: [['INFO', 'Application restarted'], ['WARN', 'accounts-syncFlow: bulk job {id} created, 2 older jobs still InProgress']],
        },
      ],
      deployed: [['INFO', 'accounts-syncFlow: bulk job {id} JobComplete, watermark moved to 02:30, next job opened']],
      lesson: 'Bulk jobs run in Salesforce after the flow has ended, so the flow looks finished while the work goes on. The first fix made the sync fast enough to reach this. Next time, ask what happens when the next run starts before the last job is complete.',
    },
    cause: 'The flow sends one Salesforce call per account. A normal night has a few hundred changes, so nobody saw it. A mass change turned into 60,000 calls, and the API limit is shared by every integration of the org, so the web store failed with it.',
    runbook: {
      quick: 'Ask Salesforce support for a temporary limit increase, or stop the sync until the 24 hour window frees calls, so the other integrations work.',
      permanent: 'Send large volumes with salesforce:create-job-bulk-api-v2 (upsert on the external id). For small volumes, send lists of up to 200 records in one upsert call (For Each with batchSize 200).',
      where: ['src/main/mule/accounts-sync.xml: the foreach and salesforce:upsert of accounts-syncFlow', 'A job status flow that reads the bulk job result and parks failed rows'],
      prevent: ['Alert when API usage passes 70% of the daily limit (Salesforce API usage notification)', 'Pick bulk or batched calls by the size of the change, never one call per record'],
    },
  },

  {
    id: 'salesforce-lock-row',
    title: 'Parallel loads lock the same parent account',
    severity: 'P2',
    error: 'UNABLE_TO_LOCK_ROW: unable to obtain exclusive access to this record',
    symptom: 'The nightly contact load fails on 1 contact in 6. Most failures belong to the few accounts with thousands of contacts.',
    story:
      'contacts-sfdc-load loads about 30,000 contacts a night for Brightmart. It cuts the list into chunks of 200 and creates them in a Parallel For Each with 8 threads. Bayline Carriers has 3,000 contacts, so its contacts land in many chunks at once. Every contact insert locks the parent account, and the parallel chunks wait on each other until Salesforce gives up.',
    app: 'contacts-sfdc-load',
    flow: {
      name: 'contacts-loadFlow',
      steps: [
        ['src', 'Scheduler', 'every night 01:00'],
        ['read', 'Database Select', 'new and changed contacts'],
        ['chunk', 'Transform Message', 'chunks of 200, by contact id'],
        ['par', 'Parallel For Each', 'maxConcurrency 8'],
        ['sfdc', 'Salesforce Create', 'Contact, 200 a call'],
      ],
      handler: ['On Error Continue', 'ANY: logs the chunk'],
      after: [
        ['src', 'Scheduler', 'every night 01:00'],
        ['read', 'Database Select', 'new and changed contacts'],
        ['group', 'Transform Message', 'group by AccountId'],
        ['par', 'Parallel For Each', 'one account per thread'],
        ['sfdc', 'Salesforce Create', 'Contact, 200 a call, in order'],
      ],
    },
    failAt: 'sfdc',
    metrics: [
      { id: 'failed', label: 'Contacts failed with UNABLE_TO_LOCK_ROW', start: 4800, broken: 200, patched: -400, fixed: -600 },
      { id: 'loaded', label: 'Contacts loaded tonight', start: 25200, broken: 0, patched: 400, fixed: 600, max: 30000 },
    ],
    logs: {
      start: [
        ['INFO', 'contacts-loadFlow: 30000 contacts read, 150 chunks of 200'],
        ['ERROR', 'contacts-loadFlow: chunk 37, 200 failed: UNABLE_TO_LOCK_ROW unable to obtain exclusive access to this record (Account 001Bayline)'],
      ],
      broken: [
        ['ERROR', 'contacts-loadFlow: chunk {n}, UNABLE_TO_LOCK_ROW on parent Account of Bayline Carriers'],
        ['INFO', 'contacts-loadFlow: chunk {n}, 200 contacts created'],
      ],
      patched: [['INFO', 'contacts-loadFlow (reload): chunk {n} of failed contacts, 200 created']],
      fixed: [['INFO', 'contacts-loadFlow: account group {id}, contacts created in order']],
    },
    evidence: [
      { title: 'SELECT AccountId, COUNT(Id) FROM Contact load file, top 3', text: 'Bayline Carriers   3,014\nBrightmart  1,220\nBrightmart Depot      640\nall others            <40 each' },
      { title: 'Salesforce: failed rows by parent', text: 'UNABLE_TO_LOCK_ROW  4,800 rows\n  Bayline Carriers   3,010\n  Brightmart  1,190\n  other              600' },
      { title: 'The chunking in contacts-load.xml', text: '%dw 2.0\noutput application/java\nimport divideBy from dw::core::Arrays\n---\n(payload orderBy $.contactId) divideBy 200' },
    ],
    quick: {
      options: [
        { label: 'Reload only the failed contacts with the parallel loop set to 1 thread', ok: true, note: 'One chunk at a time never fights for a lock, so the 4,800 failed contacts load. It is slow, and tomorrow night the load runs with 8 threads again.', log: [['INFO', 'contacts-loadFlow: reload of 4800 failed contacts started, maxConcurrency 1']] },
        { label: 'Rerun the whole load now', ok: false, note: 'The same chunks run in parallel again and collide on the same accounts. The contacts that loaded are now sent twice.', log: [['ERROR', 'contacts-loadFlow: chunk {n}, UNABLE_TO_LOCK_ROW on parent Account of Bayline Carriers']] },
        { label: 'Ask the Salesforce admin to raise the lock timeout', ok: false, note: 'The 10 second lock wait is fixed by the platform. An admin cannot change it.' },
      ],
      relapse: 8,
      back: [['INFO', 'contacts-loadFlow: next night, 8 threads, 150 chunks'], ['ERROR', 'contacts-loadFlow: UNABLE_TO_LOCK_ROW on parent Account of Bayline Carriers, 3000 contacts failed']],
    },
    permanent: {
      file: 'src/main/mule/contacts-load.xml',
      where: 'Anypoint Studio: the chunking transform and the Parallel For Each of contacts-loadFlow',
      lang: 'xml',
      before: `<ee:transform doc:name="Chunks of 200">
  <ee:message>
    <ee:set-payload><![CDATA[%dw 2.0
output application/java
import divideBy from dw::core::Arrays
---
(payload orderBy $.contactId) divideBy 200]]></ee:set-payload>
  </ee:message>
</ee:transform>
<parallel-foreach collection="#[payload]" maxConcurrency="8">
  <salesforce:create config-ref="Salesforce_Config" type="Contact">
    <salesforce:records>#[payload]</salesforce:records>
  </salesforce:create>
</parallel-foreach>`,
      options: [
        {
          label: 'Group the contacts by parent account and give each account to one thread',
          ok: true,
          note: 'groupBy AccountId puts all contacts of one account in one group. Each thread works through its account in order, 200 a call, so no two threads lock the same parent. Small accounts still run in parallel.',
          after: `<ee:transform doc:name="Group by parent account">
  <ee:message>
    <ee:set-payload><![CDATA[%dw 2.0
output application/java
---
valuesOf(payload groupBy $.AccountId)
  orderBy -(sizeOf($))]]></ee:set-payload>
  </ee:message>
</ee:transform>
<parallel-foreach collection="#[payload]" maxConcurrency="8">
  <!-- one account per thread, its chunks run one after the other -->
  <foreach collection="#[payload]" batchSize="200">
    <salesforce:create config-ref="Salesforce_Config" type="Contact">
      <salesforce:records>#[payload]</salesforce:records>
    </salesforce:create>
  </foreach>
</parallel-foreach>`,
        },
        {
          label: 'Wrap the create in until-successful with 3 retries',
          ok: false,
          note: 'The retry runs while the other threads still hold the same parent, so it waits and fails again. The load takes longer and still fails the big accounts.',
          after: `<parallel-foreach collection="#[payload]" maxConcurrency="8">
  <until-successful maxRetries="3" millisBetweenRetries="5000">
    <salesforce:create config-ref="Salesforce_Config" type="Contact">
      <salesforce:records>#[payload]</salesforce:records>
    </salesforce:create>
  </until-successful>
</parallel-foreach>`,
        },
        {
          label: 'Send the contacts as one Bulk API v2 job',
          ok: false,
          note: 'Bulk API v2 cuts the job into its own batches and runs them in parallel, with no serial mode. Contacts of the same account still land in batches that run at the same time.',
          after: `<ee:transform doc:name="Contacts to CSV">
  <ee:message>
    <ee:set-payload><![CDATA[%dw 2.0
output application/csv
---
payload]]></ee:set-payload>
  </ee:message>
</ee:transform>
<salesforce:create-job-bulk-api-v2 config-ref="Salesforce_Config"
    objectType="Contact" operation="insert"
    lineEnding="LF" columnDelimiter="COMMA"/>`,
        },
        {
          label: 'Sort the contacts by AccountId before cutting the chunks of 200',
          ok: false,
          note: 'Sorting helps small accounts, but an account with 3,000 contacts still fills 15 chunks in a row, and the 8 threads pick them up at the same time.',
          after: `<ee:transform doc:name="Chunks of 200">
  <ee:message>
    <ee:set-payload><![CDATA[%dw 2.0
output application/java
import divideBy from dw::core::Arrays
---
(payload orderBy $.AccountId) divideBy 200]]></ee:set-payload>
  </ee:message>
</ee:transform>
<parallel-foreach collection="#[payload]" maxConcurrency="8">
  <salesforce:create config-ref="Salesforce_Config" type="Contact">
    <salesforce:records>#[payload]</salesforce:records>
  </salesforce:create>
</parallel-foreach>`,
        },
      ],
    },
    retest: [
      ['INFO', 'contacts-loadFlow: 31500 contacts read, 2210 account groups, largest Bayline Carriers with 3100'],
      ['DEBUG', 'contacts-loadFlow: thread 1 owns Bayline Carriers, chunk 16 of 16 created'],
      ['INFO', 'contacts-loadFlow: 31500 contacts created, 0 UNABLE_TO_LOCK_ROW'],
    ],
    second: {
      title: 'One failed chunk stops all later chunks of the same account',
      symptom: 'Most accounts load, but Bayline Carriers has 400 contacts in Salesforce out of 3,100. The log shows one error for that account and then nothing.',
      error: 'SALESFORCE:CONNECTIVITY: Read timed out (chunk 3 of 16, chunks 4 to 16 never sent)',
      log: [
        ['WARN', 'contacts-loadFlow: account Bayline Carriers, chunk 3 of 16 failed: SALESFORCE:CONNECTIVITY Read timed out after 30000 ms'],
        ['INFO', 'contacts-loadFlow: error handler continued, account Bayline Carriers ended with 400 of 3100 contacts'],
        ['INFO', 'contacts-loadFlow: 0 UNABLE_TO_LOCK_ROW, 2209 other accounts complete'],
      ],
      causes: [
        { label: 'The parallel threads lock the same parent account again.', ok: false },
        { label: 'The org reaches the daily API limit halfway through the run.', ok: false },
        { label: 'A timeout on one chunk ends the inner For Each, so the remaining chunks of that account are never sent.', ok: true },
        { label: 'The grouping transform leaves most contacts of Bayline Carriers out.', ok: false },
      ],
      fixWhere: 'src/main/mule/contacts-load.xml: inside the inner For Each of contacts-loadFlow, around the Salesforce Create',
      fix: [
        {
          label: 'Raise the readTimeout of Salesforce_Config to 120 seconds',
          ok: false,
          note: 'Fewer timeouts, but any other error on a chunk still ends the inner For Each and drops the chunks after it.',
          log: [['INFO', 'Salesforce_Config: readTimeout 120 s'], ['WARN', 'contacts-loadFlow: Bayline Carriers chunk 9 failed, chunks 10 to 16 never sent']],
        },
        {
          label: 'Put a Try scope with On Error Continue around the create inside the inner For Each, and send the failed chunk to a rejects queue',
          ok: true,
          note: 'An error now ends only that chunk. The next chunks of the account go on in order, and the failed 200 contacts wait in the queue with their chunk number.',
          log: [['WARN', 'contacts-loadFlow: Bayline Carriers chunk 3 failed, parked in contact-rejects'], ['INFO', 'contacts-loadFlow: Bayline Carriers chunks 4 to 16 created']],
        },
        {
          label: 'Change the flow error handler to On Error Propagate',
          ok: false,
          note: 'The first error now stops the whole parallel loop, so every thread stops and more accounts are left unloaded.',
          log: [['ERROR', 'contacts-loadFlow: run aborted at account Bayline Carriers, 1800 accounts not started']],
        },
        {
          label: 'Set maxConcurrency of the Parallel For Each to 1',
          ok: false,
          note: 'The load is slower and the error still ends the inner For Each of the account it hits.',
          log: [['INFO', 'contacts-loadFlow: maxConcurrency 1, run time 5 h 10 min'], ['WARN', 'contacts-loadFlow: Bayline Carriers chunk 3 failed, chunks 4 to 16 never sent']],
        },
      ],
      deployed: [['INFO', 'contacts-loadFlow: chunk failures are parked and the account goes on with its next chunk']],
      lesson: 'One thread per account means one error path per account. The first fix gave each account a single chain of chunks, so a failure in the chain hides everything behind it. Next time, check what an error in the middle of a chain does to the rest.',
    },
    cause: 'Inserting a contact locks its parent account for a moment. The flow cut the list by contact id, so the contacts of one large account sat in many chunks, and the parallel threads asked for the same parent lock at once. After 10 seconds of waiting Salesforce fails the row with UNABLE_TO_LOCK_ROW.',
    runbook: {
      quick: 'Reload only the failed rows with one thread, at a quiet time.',
      permanent: 'Group the records by their parent (AccountId) before the parallel loop, so one thread owns one parent and loads its children in order. Keep chunks at 200 records a call.',
      where: ['src/main/mule/contacts-load.xml: the chunking transform and the parallel-foreach of contacts-loadFlow'],
      prevent: ['Look for parents with many children in the data before choosing a parallel design', 'Report failed rows by error code after each load, not only a total'],
    },
  },

  {
    id: 'salesforce-duplicate-on-retry',
    title: 'A retry after a timeout creates the account twice',
    severity: 'P2',
    error: 'SALESFORCE:CONNECTIVITY: Read timed out (the create had already been saved)',
    symptom: 'Sales finds two or three copies of new customer accounts. Each copy was made by the same sync after a timeout.',
    story:
      'customers-sfdc-sync creates a Salesforce account for every new Brightmart customer. The create sits in until-successful with 3 retries. Last week the sales team added an Apex trigger that makes a save take up to 40 seconds. The connector gives up after 30 seconds and retries, but Salesforce had saved the first create. Sales found 37 duplicate accounts this morning.',
    app: 'customers-sfdc-sync',
    flow: {
      name: 'customers-syncFlow',
      steps: [
        ['src', 'Anypoint MQ Subscriber', 'customer-created queue'],
        ['map', 'Transform Message', 'customer to Account'],
        ['retry', 'Until Successful', 'maxRetries 3'],
        ['sfdc', 'Salesforce Create', 'Account, readTimeout 30 s'],
      ],
      handler: ['On Error Propagate', 'ANY'],
      after: [
        ['src', 'Anypoint MQ Subscriber', 'customer-created queue'],
        ['map', 'Transform Message', 'customer to Account, with ERP_Customer_Id__c'],
        ['retry', 'Until Successful', 'maxRetries 3'],
        ['sfdc', 'Salesforce Upsert', 'Account on ERP_Customer_Id__c'],
      ],
    },
    failAt: 'sfdc',
    metrics: [
      { id: 'dupes', label: 'Duplicate accounts in Salesforce', start: 37, broken: 0.5, patched: -4, fixed: -4 },
      { id: 'retries', label: 'Retries after a timeout', start: 41, broken: 0.5, patched: 0, fixed: 0.25 },
      { id: 'synced', label: 'New customers synced', start: 212, broken: 1, patched: 0, fixed: 1 },
    ],
    logs: {
      start: [
        ['WARN', 'customers-syncFlow: SALESFORCE:CONNECTIVITY Read timed out after 30000 ms, customer C-88412, retry 1'],
        ['INFO', 'customers-syncFlow: customer C-88412 created as Account 001{id}'],
      ],
      broken: [
        ['WARN', 'customers-syncFlow: Read timed out after 30000 ms, customer C-{n}, retry 1'],
        ['INFO', 'customers-syncFlow: customer C-{n} created as Account 001{id} (second copy)'],
      ],
      patched: [['INFO', 'Salesforce: duplicate account merged, Account 001{id}']],
      fixed: [['INFO', 'customers-syncFlow: customer C-{n} upserted, Account 001{id}']],
    },
    evidence: [
      { title: 'SELECT Name, CreatedDate, CreatedBy.Name FROM Account WHERE Name = \'Bayline Carriers Depot 4\'', text: 'Bayline Carriers Depot 4  02:14:07  svc-mule\nBayline Carriers Depot 4  02:14:38  svc-mule\nBayline Carriers Depot 4  02:15:12  svc-mule' },
      { title: 'Salesforce debug log: AccountTrigger', text: 'AccountTrigger before insert: credit check callout 31,840 ms\nDML insert Account: success' },
      { title: 'The create in customers-sync.xml', text: '<until-successful maxRetries="3" millisBetweenRetries="2000">\n  <salesforce:create config-ref="Salesforce_Config" type="Account">\n    <salesforce:records>#[[payload]]</salesforce:records>\n  </salesforce:create>\n</until-successful>' },
    ],
    quick: {
      options: [
        { label: 'Merge the duplicates in Salesforce and hold the queue until the admin makes the trigger faster', ok: true, note: 'Sales gets one account per customer again and no new copies are made while the queue is held. The flow still creates a new record on every retry, so the next slow save makes copies again.', log: [['INFO', 'Salesforce: 37 duplicate accounts merged'], ['INFO', 'customers-syncFlow: subscriber paused, 0 messages in flight']] },
        { label: 'Delete the newest copy of each account', ok: false, note: 'Contacts and opportunities may already hang on the copy you delete. Merging keeps them; deleting loses them.' },
        { label: 'Restart customers-sfdc-sync', ok: false, note: 'The trigger is still slow and the retry still creates. The next timeout makes the next copy.', log: [['INFO', 'Application restarted'], ['WARN', 'customers-syncFlow: Read timed out after 30000 ms, retry 1']] },
      ],
      relapse: 8,
      back: [['INFO', 'customers-syncFlow: subscriber resumed'], ['WARN', 'customers-syncFlow: Read timed out after 30000 ms, retry 1'], ['WARN', 'customers-syncFlow: second Account created for the same customer']],
    },
    permanent: {
      file: 'src/main/mule/customers-sync.xml',
      where: 'Anypoint Studio: the Salesforce operation inside Until Successful of customers-syncFlow',
      lang: 'xml',
      before: `<until-successful maxRetries="3" millisBetweenRetries="2000">
  <salesforce:create config-ref="Salesforce_Config" type="Account">
    <salesforce:records>#[[payload]]</salesforce:records>
  </salesforce:create>
</until-successful>`,
      options: [
        {
          label: 'Upsert on an external id field that holds the ERP customer number',
          ok: true,
          note: 'ERP_Customer_Id__c is a unique external id field. The first try creates the account. A retry with the same number finds it and updates it in place, so a retry can never make a copy.',
          after: `<!-- ERP_Customer_Id__c: External ID, Unique, set by the transform -->
<until-successful maxRetries="3" millisBetweenRetries="2000">
  <salesforce:upsert config-ref="Salesforce_Config"
      objectType="Account"
      externalIdFieldName="ERP_Customer_Id__c">
    <salesforce:records>#[[payload]]</salesforce:records>
  </salesforce:upsert>
</until-successful>`,
        },
        {
          label: 'Remove until-successful so the create runs once',
          ok: false,
          note: 'No more copies, but a real timeout before the save now loses the customer. The message fails and nobody resends it.',
          after: `<salesforce:create config-ref="Salesforce_Config" type="Account">
  <salesforce:records>#[[payload]]</salesforce:records>
</salesforce:create>`,
        },
        {
          label: 'Query Salesforce for the account name before the create',
          ok: false,
          note: 'While the first create is still saving, the query finds nothing and the retry creates anyway. Names are not unique either, so real customers with the same name are skipped.',
          after: `<until-successful maxRetries="3" millisBetweenRetries="2000">
  <salesforce:query config-ref="Salesforce_Config">
    <salesforce:salesforce-query>SELECT Id FROM Account WHERE Name = ':name'</salesforce:salesforce-query>
    <salesforce:parameters><![CDATA[#[{ name: payload.Name }]]]></salesforce:parameters>
  </salesforce:query>
  <choice>
    <when expression="#[isEmpty(payload)]">
      <salesforce:create config-ref="Salesforce_Config" type="Account">
        <salesforce:records>#[[vars.account]]</salesforce:records>
      </salesforce:create>
    </when>
  </choice>
</until-successful>`,
        },
        {
          label: 'Raise readTimeout on the Salesforce configuration to 120 seconds',
          ok: false,
          note: 'Fewer timeouts, but a dropped connection or a save slower than 120 seconds still triggers a retry, and the retry still creates.',
          after: `<salesforce:sfdc-config name="Salesforce_Config"
    readTimeout="120" readTimeoutUnit="SECONDS">
  <salesforce:basic-connection username="\${sfdc.user}"
      password="\${secure::sfdc.password}"
      securityToken="\${secure::sfdc.token}"
      url="\${sfdc.loginUrl}"/>
</salesforce:sfdc-config>
<until-successful maxRetries="3" millisBetweenRetries="2000">
  <salesforce:create config-ref="Salesforce_Config" type="Account">
    <salesforce:records>#[[payload]]</salesforce:records>
  </salesforce:create>
</until-successful>`,
        },
      ],
    },
    retest: [
      ['WARN', 'customers-syncFlow: Read timed out after 30000 ms, customer C-{n}, retry 1'],
      ['INFO', 'customers-syncFlow: upsert on ERP_Customer_Id__c matched Account 001{id}, updated, created false'],
      ['INFO', 'customers-syncFlow: 0 duplicate accounts created'],
    ],
    second: {
      title: 'The retry upsert fails with DUPLICATE_VALUE while the first save still runs',
      symptom: 'Some new customers land in the failed list although their account exists in Salesforce. The error names a duplicate value on the external id.',
      error: 'SALESFORCE:INVALID_INPUT: DUPLICATE_VALUE: duplicate value found: ERP_Customer_Id__c duplicates value on record with id 001',
      log: [
        ['WARN', 'customers-syncFlow: customer C-{n}, Read timed out after 30000 ms, retry 1 in 2 s'],
        ['ERROR', 'customers-syncFlow: retry 3 failed with DUPLICATE_VALUE on ERP_Customer_Id__c, customer C-{n}, until-successful ended after 6 s'],
        ['INFO', 'Salesforce: Account 001{id} for customer C-{n} saved 41 s after the first upsert'],
      ],
      causes: [
        { label: 'ERP_Customer_Id__c lost its External ID flag, so the upsert cannot match.', ok: false },
        { label: 'The retries come within 6 seconds, while the first save still runs and is not yet visible, so the retry tries to insert and hits the unique value.', ok: true },
        { label: 'Two different customers carry the same ERP customer number.', ok: false },
        { label: 'The connector has no free connection for the retries.', ok: false },
      ],
      fixWhere: 'src/main/mule/customers-sync.xml: a Try scope around salesforce:upsert inside until-successful of customers-syncFlow',
      fix: [
        {
          label: 'Raise maxRetries to 10 with 5000 ms between retries',
          ok: false,
          note: 'It waits up to 50 seconds, so most saves finish. A slower trigger or a busy hour still outlasts it, and each message holds a thread meanwhile.',
          log: [['WARN', 'customers-syncFlow: customer C-{n}, retry 10 failed with DUPLICATE_VALUE']],
        },
        {
          label: 'Remove the Unique flag from ERP_Customer_Id__c',
          ok: false,
          note: 'Copies of the account become possible again, and an upsert that finds two matches fails with a different error.',
          log: [['WARN', 'customers-syncFlow: upsert matched 2 accounts for customer C-{n}']],
        },
        {
          label: 'Catch DUPLICATE_VALUE in a Try scope, read the account by ERP_Customer_Id__c with salesforce:query, and go on with its id',
          ok: true,
          note: 'The error proves the first save won. Reading the account by its external id gives the id the next step needs, and no copy is made.',
          log: [['INFO', 'customers-syncFlow: DUPLICATE_VALUE handled, Account 001{id} read by ERP_Customer_Id__c']],
        },
        {
          label: 'Remove until-successful so the upsert runs once',
          ok: false,
          note: 'A real timeout before the save now loses the customer, and nobody sends the message again.',
          log: [['ERROR', 'customers-syncFlow: customer C-{n} failed once, no retry, message dropped']],
        },
      ],
      deployed: [['INFO', 'customers-syncFlow: retry found Account 001{id} by ERP_Customer_Id__c, flow continues']],
      lesson: 'The upsert made a retry safe from copies, but a retry can still meet a save that has not ended. The first fix hid it because it removed the copies that used to show the overlap. Next time, ask what the retry sees while the first call is still running.',
    },
    cause: 'A timeout only means Mule stopped waiting. Salesforce went on and saved the account. The retry sent a create, and a create always makes a new record, so every slow save became a copy.',
    runbook: {
      quick: 'Merge the duplicates in Salesforce (merge keeps related records), and hold the sync until the slow trigger is fixed.',
      permanent: 'Make the write idempotent: a unique External ID field with the source key, and salesforce:upsert with externalIdFieldName in place of salesforce:create. Then a retry is always safe.',
      where: ['src/main/mule/customers-sync.xml: the salesforce operation inside until-successful', 'Salesforce Setup: Account field ERP_Customer_Id__c, External ID and Unique'],
      prevent: ['Never retry a create; retry only upserts or reads', 'Add a Salesforce duplicate rule on the external id as a second safety net'],
    },
  },

  {
    id: 'salesforce-deleted-missing',
    title: 'Deleted accounts never reach the warehouse',
    severity: 'P2',
    error: 'No error: the query never returns deleted records',
    symptom: 'Sales deleted or merged 1,240 accounts this quarter. The warehouse still counts them, and revenue per customer is wrong.',
    story:
      'accounts-sfdc-extract reads the accounts changed since the last run from Salesforce every hour and upserts them into the Brightmart data warehouse. When sales merges two accounts, Salesforce deletes the loser. The finance team found 1,240 accounts that are gone in Salesforce but still active in the warehouse, with their orders counted twice.',
    app: 'accounts-sfdc-extract',
    flow: {
      name: 'accounts-extractFlow',
      steps: [
        ['src', 'Scheduler', 'every hour'],
        ['wm', 'Object Store Retrieve', 'lastRun watermark'],
        ['sfdc', 'Salesforce Query', 'Account WHERE SystemModstamp > lastRun'],
        ['db', 'Database Bulk upsert', 'DW.CUSTOMER'],
      ],
      handler: ['On Error Propagate', 'ANY'],
      after: [
        ['src', 'Scheduler', 'every hour'],
        ['wm', 'Object Store Retrieve', 'lastRun watermark'],
        ['sfdc', 'Salesforce Query all', 'Account with IsDeleted, since lastRun'],
        ['db', 'Database Bulk upsert', 'DW.CUSTOMER, IsDeleted sets is_active = N'],
      ],
    },
    failAt: 'sfdc',
    metrics: [
      { id: 'ghosts', label: 'Deleted accounts still active in the warehouse', start: 1240, broken: 2, patched: -120, fixed: -150 },
      { id: 'applied', label: 'Deletes applied in the warehouse', start: 0, broken: 0, patched: 120, fixed: 150, retest: 1 },
    ],
    logs: {
      start: [
        ['INFO', 'accounts-extractFlow: 214 accounts changed since 01:00, upserted into DW.CUSTOMER'],
        ['WARN', 'Finance: 1240 customers in DW.CUSTOMER have no matching Account in Salesforce'],
      ],
      broken: [
        ['INFO', 'accounts-extractFlow: {n} accounts read, upserted into DW.CUSTOMER'],
        ['DEBUG', 'Salesforce: Account merged by a sales user, losing record deleted'],
      ],
      patched: [['INFO', 'DW: batch of deleted Salesforce ids marked inactive, customer {n}']],
      fixed: [['INFO', 'accounts-extractFlow: changes read with queryAll, deleted ones marked inactive, customer {n}']],
    },
    evidence: [
      { title: 'SELECT COUNT(*) FROM DW.CUSTOMER WHERE is_active = \'Y\'', text: 'COUNT(*)\n--------\n  48,912\nSalesforce Account count: 47,672' },
      { title: 'Salesforce Recycle Bin, Accounts', text: '1,240 accounts deleted in the last 15 days\n1,118 of them by Merge Accounts' },
      { title: 'The query in accounts-extract.xml', text: '<salesforce:query config-ref="Salesforce_Config">\n  <salesforce:salesforce-query>SELECT Id, Name, ERP_Account_Id__c, SystemModstamp\n    FROM Account WHERE SystemModstamp > :lastRun</salesforce:salesforce-query>\n</salesforce:query>' },
    ],
    quick: {
      options: [
        { label: 'Export the deleted account ids from the Recycle Bin and mark them inactive in the warehouse', ok: true, note: 'The 1,240 ghosts are cleaned and finance reports are right again. Every merge from now on makes a new ghost, because the hourly extract still cannot see deletes.', log: [['INFO', 'Recycle Bin export: 1240 Account ids'], ['INFO', 'DW: UPDATE DW.CUSTOMER SET is_active = \'N\' for the exported ids started']] },
        { label: 'Reset the watermark and run a full extract', ok: false, note: 'A full extract reads every account that exists. The deleted ones do not exist in a normal query, so they stay active in the warehouse.', log: [['INFO', 'accounts-extractFlow: full extract, 47672 accounts read and upserted'], ['WARN', 'DW.CUSTOMER still has 1240 active customers with no Salesforce account']] },
        { label: 'Ask sales to stop merging accounts', ok: false, note: 'Merging is how sales keeps Salesforce clean. The integration has to follow deletes, not forbid them.' },
      ],
      relapse: 9,
      back: [['DEBUG', 'Salesforce: 60 accounts merged by sales today'], ['WARN', 'DW.CUSTOMER: 60 new customers active with no Salesforce account']],
    },
    permanent: {
      file: 'src/main/mule/accounts-extract.xml',
      where: 'Anypoint Studio: the Salesforce query of accounts-extractFlow and the warehouse mapping',
      lang: 'xml',
      before: `<salesforce:query config-ref="Salesforce_Config">
  <salesforce:salesforce-query>SELECT Id, Name, ERP_Account_Id__c, SystemModstamp
    FROM Account WHERE SystemModstamp > :lastRun</salesforce:salesforce-query>
  <salesforce:parameters><![CDATA[#[{ lastRun: vars.lastRun }]]]></salesforce:parameters>
</salesforce:query>`,
      options: [
        {
          label: 'Use Query all, select IsDeleted, and mark deleted accounts inactive',
          ok: true,
          note: 'salesforce:query-all also returns records in the Recycle Bin. A delete updates SystemModstamp, so the deleted account comes with the next hourly run, and the mapping turns IsDeleted into is_active N.',
          after: `<salesforce:query-all config-ref="Salesforce_Config">
  <salesforce:salesforce-query>SELECT Id, Name, ERP_Account_Id__c, IsDeleted, SystemModstamp
    FROM Account WHERE SystemModstamp > :lastRun</salesforce:salesforce-query>
  <salesforce:parameters><![CDATA[#[{ lastRun: vars.lastRun }]]]></salesforce:parameters>
</salesforce:query-all>
<ee:transform doc:name="Account to DW.CUSTOMER">
  <ee:message>
    <ee:set-payload><![CDATA[%dw 2.0
output application/java
---
payload map {
  sfdc_id: $.Id,
  name: $.Name,
  erp_account_id: $.ERP_Account_Id__c,
  is_active: if ($.IsDeleted as Boolean) "N" else "Y"
}]]></ee:set-payload>
  </ee:message>
</ee:transform>`,
        },
        {
          label: 'Add IsDeleted = true to the WHERE clause of the same query',
          ok: false,
          note: 'salesforce:query never returns records in the Recycle Bin, whatever the filter says. The query returns the same live accounts as before and still no deleted ones.',
          after: `<salesforce:query config-ref="Salesforce_Config">
  <salesforce:salesforce-query>SELECT Id, Name, ERP_Account_Id__c, SystemModstamp
    FROM Account WHERE SystemModstamp > :lastRun
    OR IsDeleted = true</salesforce:salesforce-query>
  <salesforce:parameters><![CDATA[#[{ lastRun: vars.lastRun }]]]></salesforce:parameters>
</salesforce:query>`,
        },
        {
          label: 'Filter on LastModifiedDate in place of SystemModstamp',
          ok: false,
          note: 'The field is not the problem. The query hides deleted records whatever field you filter on, and SystemModstamp is the better watermark anyway.',
          after: `<salesforce:query config-ref="Salesforce_Config">
  <salesforce:salesforce-query>SELECT Id, Name, ERP_Account_Id__c, LastModifiedDate
    FROM Account WHERE LastModifiedDate > :lastRun</salesforce:salesforce-query>
  <salesforce:parameters><![CDATA[#[{ lastRun: vars.lastRun }]]]></salesforce:parameters>
</salesforce:query>`,
        },
      ],
    },
    retest: [
      ['DEBUG', 'Salesforce: 12 accounts merged by sales, losing records deleted'],
      ['INFO', 'accounts-extractFlow: queryAll since 03:00, 230 rows, 12 with IsDeleted true'],
      ['INFO', 'accounts-extractFlow: 12 customers set is_active N in DW.CUSTOMER'],
    ],
    second: {
      title: 'Merged accounts leave their orders on the deleted customer',
      symptom: 'The warehouse now marks merged accounts inactive, but their orders still sit on the inactive customer. Revenue per active customer is lower than sales expects.',
      error: 'No error: the delete is applied, but the orders are not moved to the surviving account',
      log: [
        ['INFO', 'accounts-extractFlow: queryAll since 03:00, 230 rows, 12 with IsDeleted true'],
        ['INFO', 'accounts-extractFlow: 12 customers set is_active N, MasterRecordId read from Salesforce but not used'],
        ['WARN', 'DW: 340 orders belong to 12 inactive customers, 0 moved to the surviving customer'],
      ],
      causes: [
        { label: 'A merge deletes the losing account, and its orders must move to the surviving account named in MasterRecordId, which the mapping ignores.', ok: true },
        { label: 'The query all misses some deleted accounts, so ghosts stay active.', ok: false },
        { label: 'The Recycle Bin purged the accounts before the extract read them.', ok: false },
        { label: 'The watermark skips accounts changed in the same second as the last run.', ok: false },
      ],
      fixWhere: 'src/main/mule/accounts-extract.xml: the SELECT of the query all, and a Database update after the account mapping',
      fix: [
        {
          label: 'Set the orders of inactive customers to cancelled',
          ok: false,
          note: 'It removes real revenue from the reports, and the orders are valid.',
          log: [['WARN', 'DW: 340 orders cancelled, revenue down 1.2 million']],
        },
        {
          label: 'Delete the inactive customers from DW.CUSTOMER',
          ok: false,
          note: 'The orders then point at a customer that does not exist, and the foreign key or the reports fail.',
          log: [['ERROR', 'DW: foreign key ORDER_CUSTOMER_FK violated, 340 orders']],
        },
        {
          label: 'Run a weekly reconcile of the order counts per customer',
          ok: false,
          note: 'It finds the gap a week later and moves nothing. Every merge still leaves its orders behind.',
          log: [['WARN', 'DW: weekly reconcile found 340 orders on inactive customers, report only']],
        },
        {
          label: 'Add MasterRecordId to the SELECT and run a db:update that moves the orders of a deleted customer to the master customer before it is marked inactive',
          ok: true,
          note: 'The orders follow the merge, so the surviving customer carries the full history and revenue per customer is right.',
          log: [['INFO', 'accounts-extractFlow: 340 orders moved from 12 deleted customers to their master customers']],
        },
      ],
      deployed: [['INFO', 'accounts-extractFlow: merge of Account {id} into master {id}, orders moved, customer set is_active N']],
      lesson: 'Marking a record inactive is only half of a merge. The first fix removed the ghosts, and only then did the orders on them show up. Next time, ask what else points at a record that is deleted, and where those records must go.',
    },
    cause: 'salesforce:query only returns live records. A deleted or merged account moves to the Recycle Bin, and a normal query no longer sees it, so the extract never told the warehouse. The warehouse kept every deleted account active.',
    runbook: {
      quick: 'Export the deleted Account ids from the Recycle Bin (or with queryAll in Workbench) and mark them inactive in the warehouse.',
      permanent: 'Read changes with salesforce:query-all, select IsDeleted, and map IsDeleted to an inactive flag in the target. Keep SystemModstamp as the watermark.',
      where: ['src/main/mule/accounts-extract.xml: salesforce:query of accounts-extractFlow and the mapping to DW.CUSTOMER'],
      prevent: ['The Recycle Bin keeps records 15 days: an extract that stops longer than that misses deletes, so alert when the watermark is older than a day', 'Reconcile the count of active customers with Salesforce every week'],
    },
  },

  {
    id: 'salesforce-jwt-invalid-grant',
    title: 'JWT login fails after the admin user is deactivated',
    severity: 'P1',
    error: 'SALESFORCE:CONNECTIVITY: invalid_grant: user is not admin approved to access this app',
    symptom: 'Every Salesforce call fails since Monday morning. The connection logs in as a person, and that person left the company.',
    story:
      'cases-sfdc-sync sends support cases from the Bayline Carriers ticket tool to Salesforce. It logs in with the OAuth JWT bearer flow. When the integration was built, the principal was set to the Salesforce admin who built it. He left on Friday, and on Monday the access review deactivated his user. Since 06:00 every token request is refused and cases pile up.',
    app: 'cases-sfdc-sync',
    flow: {
      name: 'cases-syncFlow',
      steps: [
        ['src', 'HTTP Listener', 'POST /cases from the ticket tool'],
        ['map', 'Transform Message', 'ticket to Case'],
        ['auth', 'Salesforce JWT login', 'principal: a person'],
        ['sfdc', 'Salesforce Upsert', 'Case on Ticket_Id__c'],
      ],
      handler: ['On Error Propagate', 'ANY: 500 to the ticket tool'],
      after: [
        ['src', 'HTTP Listener', 'POST /cases from the ticket tool'],
        ['map', 'Transform Message', 'ticket to Case'],
        ['auth', 'Salesforce JWT login', 'principal: svc integration user from properties'],
        ['sfdc', 'Salesforce Upsert', 'Case on Ticket_Id__c'],
      ],
    },
    failAt: 'auth',
    metrics: [
      { id: 'waiting', label: 'Cases waiting in the ticket tool', start: 310, broken: 12, patched: -40, fixed: -40 },
      { id: 'refused', label: 'Token requests refused', start: 52, broken: 4, patched: 0, fixed: 0 },
    ],
    logs: {
      start: [
        ['ERROR', 'Salesforce_Config: SALESFORCE:CONNECTIVITY invalid_grant: user is not admin approved to access this app'],
        ['ERROR', 'cases-syncFlow: 500 returned to the ticket tool, case BC-88120'],
      ],
      broken: [
        ['ERROR', 'Salesforce_Config: token request for principal d.moreau refused: invalid_grant'],
        ['WARN', 'Ticket tool: case BC-{n} sync failed, will retry in 15 minutes'],
      ],
      patched: [['INFO', 'cases-syncFlow: case BC-{n} upserted as Case 500{id}']],
      fixed: [['INFO', 'cases-syncFlow: case BC-{n} upserted as Case 500{id} (svc-mule-cases)']],
      deployed: [['INFO', 'Salesforce_Config: JWT token issued for svc-mule-cases']],
    },
    evidence: [
      { title: 'Salesforce Setup: Login History, user d.moreau', text: '06:00:14  OAuth 2.0 JWT Bearer  Failed: User is inactive\n06:00:44  OAuth 2.0 JWT Bearer  Failed: User is inactive' },
      { title: 'Salesforce Setup: Connected App "Mule Cases Sync"', text: 'Permitted Users: Admin approved users are pre-authorized\nPermission set: Mule Cases Integration (assigned: d.moreau)\nCertificate: mule-jwt.crt, valid until 2027-08-01' },
      { title: 'The connection in global.xml', text: '<salesforce:jwt-connection\n    consumerKey="${sfdc.consumerKey}"\n    principal="d.moreau@example-bayline.com" ... />' },
    ],
    quick: {
      options: [
        { label: 'Ask the Salesforce admin to reactivate the user for 48 hours while the change is made', ok: true, note: 'Token requests work again and the ticket tool resends the waiting cases. Security allows it for two days only, and a person\'s user is no place for an integration.', log: [['INFO', 'Salesforce: user d.moreau reactivated until Wednesday 18:00'], ['INFO', 'Salesforce_Config: JWT token issued']] },
        { label: 'Restart cases-sfdc-sync', ok: false, note: 'The restart asks for a new token for the same inactive user and gets the same invalid_grant.', log: [['INFO', 'Application restarted'], ['ERROR', 'Salesforce_Config: invalid_grant: user is not admin approved to access this app']] },
        { label: 'Upload a new certificate to the connected app', ok: false, note: 'The certificate is valid until 2027. A wrong certificate gives a different error. The login history says the user is inactive.' },
        { label: 'Reset the password of the user', ok: false, note: 'The JWT bearer flow never uses a password. The user is inactive, not locked.' },
      ],
      relapse: 9,
      back: [['INFO', 'Salesforce: user d.moreau deactivated again (48 hours ended)'], ['ERROR', 'Salesforce_Config: invalid_grant: user is not admin approved to access this app']],
    },
    permanent: {
      file: 'src/main/mule/global.xml',
      where: 'Anypoint Studio: the Salesforce_Config connector configuration, and the properties file per environment',
      lang: 'xml',
      before: `<salesforce:sfdc-config name="Salesforce_Config">
  <salesforce:jwt-connection
      consumerKey="\${sfdc.consumerKey}"
      keyStore="jwt/mule-jwt.jks"
      storePassword="\${secure::sfdc.storePassword}"
      certificateAlias="mule-jwt"
      principal="d.moreau@example-bayline.com"
      tokenEndpoint="https://login.salesforce.com/services/oauth2/token"
      audienceUrl="https://login.salesforce.com"/>
</salesforce:sfdc-config>`,
      options: [
        {
          label: 'Log in as a dedicated integration user, read from the properties of each environment',
          ok: true,
          note: 'svc-mule-cases is an integration user that belongs to no person and has the connected app permission set, so it is pre-authorized. Principal, endpoints and keystore come from properties, so sandbox and production each get their own values and an access review never touches it.',
          after: `<!-- config/prod.yaml
sfdc:
  jwt:
    principal: "svc-mule-cases@example-bayline.com"
    keyStore: "jwt/mule-jwt.jks"
    alias: "mule-jwt"
  tokenEndpoint: "https://login.salesforce.com/services/oauth2/token"
  audienceUrl: "https://login.salesforce.com"
-->
<salesforce:sfdc-config name="Salesforce_Config">
  <salesforce:jwt-connection
      consumerKey="\${sfdc.consumerKey}"
      keyStore="\${sfdc.jwt.keyStore}"
      storePassword="\${secure::sfdc.storePassword}"
      certificateAlias="\${sfdc.jwt.alias}"
      principal="\${sfdc.jwt.principal}"
      tokenEndpoint="\${sfdc.tokenEndpoint}"
      audienceUrl="\${sfdc.audienceUrl}"/>
</salesforce:sfdc-config>`,
        },
        {
          label: 'Set the principal to another admin on the team',
          ok: false,
          note: 'It works until that person changes role or leaves. Then the same failure comes back, and every case looks created by a human.',
          after: `<salesforce:sfdc-config name="Salesforce_Config">
  <salesforce:jwt-connection
      consumerKey="\${sfdc.consumerKey}"
      keyStore="jwt/mule-jwt.jks"
      storePassword="\${secure::sfdc.storePassword}"
      certificateAlias="mule-jwt"
      principal="a.lindqvist@example-bayline.com"
      tokenEndpoint="https://login.salesforce.com/services/oauth2/token"
      audienceUrl="https://login.salesforce.com"/>
</salesforce:sfdc-config>`,
        },
        {
          label: 'Switch to a basic connection with username, password and security token',
          ok: false,
          note: 'Passwords expire under the org policy, and every reset changes the security token, so the login breaks again in 90 days. The security team allows only certificate login for integrations.',
          after: `<salesforce:sfdc-config name="Salesforce_Config">
  <salesforce:basic-connection username="\${sfdc.user}"
      password="\${secure::sfdc.password}"
      securityToken="\${secure::sfdc.token}"
      url="https://login.salesforce.com/services/Soap/u/60.0"/>
</salesforce:sfdc-config>`,
        },
        {
          label: 'Add reconnect-forever to the JWT connection',
          ok: false,
          note: 'Reconnection retries a lost connection. An inactive user is refused on every try, so the app keeps knocking and the login history fills up.',
          after: `<salesforce:sfdc-config name="Salesforce_Config">
  <salesforce:jwt-connection
      consumerKey="\${sfdc.consumerKey}"
      keyStore="jwt/mule-jwt.jks"
      storePassword="\${secure::sfdc.storePassword}"
      certificateAlias="mule-jwt"
      principal="d.moreau@example-bayline.com"
      tokenEndpoint="https://login.salesforce.com/services/oauth2/token"
      audienceUrl="https://login.salesforce.com">
    <reconnection>
      <reconnect-forever frequency="30000"/>
    </reconnection>
  </salesforce:jwt-connection>
</salesforce:sfdc-config>`,
        },
      ],
    },
    retest: [
      ['INFO', 'Salesforce: quarterly access review, user d.moreau deactivated for good'],
      ['INFO', 'Salesforce_Config: JWT token issued for svc-mule-cases, not affected'],
      ['INFO', 'cases-syncFlow: case BC-{n} upserted as Case 500{id}'],
    ],
    second: {
      title: 'The integration user logs in but cannot write cases',
      symptom: 'Tokens are issued again, but every case is refused with an access error. The old admin user could write them without a problem.',
      error: 'SALESFORCE:INSUFFICIENT_ACCESS: INSUFFICIENT_ACCESS_OR_READONLY: insufficient access rights on object id',
      log: [
        ['INFO', 'Salesforce_Config: JWT token issued for svc-mule-cases'],
        ['ERROR', 'cases-syncFlow: SALESFORCE:INSUFFICIENT_ACCESS on Case, case BC-{n}'],
        ['WARN', 'Salesforce: svc-mule-cases has permission set Mule Cases Integration, object Case: no Create, no Edit'],
      ],
      causes: [
        { label: 'The token request is refused again for the new user.', ok: false },
        { label: 'The connected app limits logins by IP address and Mule is outside the range.', ok: false },
        { label: 'The certificate in the keystore has expired.', ok: false },
        { label: 'The integration user may log in, but its permission set gives no create or edit access on Case and its fields.', ok: true },
      ],
      fixWhere: 'Salesforce Setup: a permission set for svc-mule-cases, kept in the metadata of the pipeline',
      fix: [
        {
          label: 'Assign the System Administrator profile to svc-mule-cases',
          ok: false,
          note: 'It works, but the user can now change anything in the org. The security team does not allow admin rights for an integration.',
          log: [['WARN', 'Salesforce: svc-mule-cases has the System Administrator profile, flagged by the access review']],
        },
        {
          label: 'Go back to the principal of a named person',
          ok: false,
          note: 'It brings back the first problem. The person can leave again, and the cases look made by a human.',
          log: [['ERROR', 'Salesforce_Config: invalid_grant: user is not admin approved to access this app']],
        },
        {
          label: 'Give svc-mule-cases a permission set with Create and Edit on Case and field access to Ticket_Id__c and Priority__c',
          ok: true,
          note: 'The user gets exactly the access the flow needs and nothing more, and the permission set travels with the metadata to every org.',
          log: [['INFO', 'Salesforce: permission set Mule Cases Data assigned to svc-mule-cases'], ['INFO', 'cases-syncFlow: case BC-{n} upserted as Case 500{id}']],
        },
        {
          label: 'Change the flow to salesforce:create in place of upsert',
          ok: false,
          note: 'Create needs the same object access. The refusal is about the permissions of the user, not the operation.',
          log: [['ERROR', 'cases-syncFlow: SALESFORCE:INSUFFICIENT_ACCESS on Case, case BC-{n}']],
        },
      ],
      deployed: [['INFO', 'cases-syncFlow: case BC-{n} upserted as Case 500{id} by svc-mule-cases']],
      lesson: 'The person who built the integration had far more access than the flow needs, so nobody listed the access it used. A new user shows every missing permission at once. Next time, write down the objects and fields a flow touches before the user is changed.',
    },
    cause: 'The JWT bearer flow logs in as the user named in principal, and that user must be active and approved for the connected app. The principal was a person\'s user, typed into the XML. When the person left, the user was deactivated and Salesforce refused every token.',
    runbook: {
      quick: 'Ask the Salesforce admin to reactivate the user for a short time, and have the ticket tool resend the failed cases.',
      permanent: 'Create a dedicated integration user, assign it the permission set of the connected app (Admin approved users are pre-authorized), and read principal, keystore and endpoints from properties per environment.',
      where: ['src/main/mule/global.xml: salesforce:jwt-connection of Salesforce_Config', 'src/main/resources/config/prod.yaml and secure properties', 'Salesforce Setup: the connected app policies and permission set'],
      prevent: ['Never use a person\'s login for an integration; keep a list of integration users outside the access review', 'Alert on the first invalid_grant and track the certificate expiry date'],
    },
  },

  {
    id: 'salesforce-duplicate-external-id',
    title: 'One upsert batch holds the same external id twice',
    severity: 'P2',
    error: 'DUPLICATE_EXTERNAL_ID: Duplicate external id specified: A-10442',
    symptom: 'The account upsert fails for whole batches of 200. The error names an account number that appears twice in the same batch.',
    story:
      'accounts-sfdc-upsert reads the account changes of the day from the Brightmart ERP. The ERP writes one change row per edit, so an account edited three times has three rows. The flow sends them to Salesforce in batches of 200 with an upsert on ERP_Account_Id__c. When two rows of the same account land in one batch, Salesforce refuses the whole call. Yesterday 31 batches failed and 6,200 accounts were not updated.',
    app: 'accounts-sfdc-upsert',
    flow: {
      name: 'accounts-upsertFlow',
      steps: [
        ['src', 'Scheduler', 'every 30 min'],
        ['read', 'Database Select', 'change rows since last run'],
        ['map', 'Transform Message', 'change rows to Accounts'],
        ['each', 'For Each', 'batchSize 200'],
        ['sfdc', 'Salesforce Upsert', 'Account on ERP_Account_Id__c'],
      ],
      handler: ['On Error Continue', 'ANY: logs the batch'],
      after: [
        ['src', 'Scheduler', 'every 30 min'],
        ['read', 'Database Select', 'change rows since last run'],
        ['map', 'Transform Message', 'latest change per account'],
        ['each', 'For Each', 'batchSize 200'],
        ['sfdc', 'Salesforce Upsert', 'Account on ERP_Account_Id__c'],
      ],
    },
    failAt: 'sfdc',
    metrics: [
      { id: 'stale', label: 'Accounts not updated in Salesforce', start: 6200, broken: 200, patched: -400, fixed: -700 },
      { id: 'failedBatches', label: 'Batches refused today', start: 31, broken: 1, patched: 0, fixed: 0 },
      { id: 'updated', label: 'Accounts updated today', start: 18400, broken: 0, patched: 400, fixed: 700, max: 30000 },
    ],
    logs: {
      start: [
        ['INFO', 'accounts-upsertFlow: 6840 change rows read, 35 batches of 200'],
        ['ERROR', 'accounts-upsertFlow: batch 12 failed: DUPLICATE_EXTERNAL_ID: Duplicate external id specified: A-10442'],
      ],
      broken: [
        ['ERROR', 'accounts-upsertFlow: batch {n} of 200 refused: DUPLICATE_EXTERNAL_ID: Duplicate external id specified: A-{n}'],
        ['INFO', 'accounts-upsertFlow: batch {n} of 200 upserted'],
      ],
      patched: [['INFO', 'accounts-upsertFlow (manual run): batch {n}, one row per account, 200 upserted']],
      fixed: [['INFO', 'accounts-upsertFlow: batch {n}, 200 accounts, latest change kept, upserted']],
    },
    evidence: [
      { title: 'Change rows of account A-10442 in the ERP', text: 'A-10442  08:02:11  credit_limit 5000\nA-10442  08:02:40  credit_limit 7500\nA-10442  08:03:05  payment_terms NET45' },
      { title: 'Salesforce API response for batch 12', text: '[{"success":false,"errors":[{"statusCode":"DUPLICATE_EXTERNAL_ID","message":"Duplicate external id specified: A-10442","fields":["ERP_Account_Id__c"]}]}]' },
      { title: 'The transform in accounts-upsert.xml', text: '%dw 2.0\noutput application/java\n---\npayload map {\n  ERP_Account_Id__c: $.accountNo,\n  Credit_Limit__c: $.creditLimit,\n  Payment_Terms__c: $.paymentTerms\n}' },
    ],
    quick: {
      options: [
        { label: 'Run the batches again with a batch size of 1 for the failed accounts', ok: true, note: 'One account per call cannot hold the same id twice, so the 6,200 accounts load. The calls are slow and the order of the rows decides which edit wins. Tomorrow the flow runs with 200 again.', log: [['INFO', 'accounts-upsertFlow (manual run): 6200 accounts, batchSize 1']] },
        { label: 'Rerun the failed batches as they are', ok: false, note: 'The same rows are in the same batches, so the same ids are twice in the same call. Every batch is refused again.', log: [['ERROR', 'accounts-upsertFlow: batch {n} of 200 refused: DUPLICATE_EXTERNAL_ID: Duplicate external id specified: A-{n}']] },
        { label: 'Make ERP_Account_Id__c not unique in Salesforce', ok: false, note: 'Salesforce needs a unique external id to match a record. Without it the upsert has nothing to match on and the accounts would be copied.' },
      ],
      relapse: 8,
      back: [['INFO', 'accounts-upsertFlow: next run, batchSize 200, 33 batches'], ['ERROR', 'accounts-upsertFlow: batch {n} of 200 refused: DUPLICATE_EXTERNAL_ID: Duplicate external id specified: A-{n}']],
    },
    permanent: {
      file: 'src/main/mule/accounts-upsert.xml',
      where: 'Anypoint Studio: the Transform Message before the For Each of accounts-upsertFlow',
      lang: 'xml',
      before: `<ee:transform doc:name="Change rows to Accounts">
  <ee:message>
    <ee:set-payload><![CDATA[%dw 2.0
output application/java
---
payload map {
  ERP_Account_Id__c: $.accountNo,
  Credit_Limit__c: $.creditLimit,
  Payment_Terms__c: $.paymentTerms
}]]></ee:set-payload>
  </ee:message>
</ee:transform>`,
      options: [
        {
          label: 'Keep only the latest change row of each account before the batches are cut',
          ok: true,
          note: 'Sorting by change time and then distinctBy the account number leaves one row per id in the whole list, so no batch can hold the same id twice. The last edit is the one Salesforce gets.',
          after: `<ee:transform doc:name="Latest change per account">
  <ee:message>
    <ee:set-payload><![CDATA[%dw 2.0
output application/java
---
(payload orderBy -($.changedAt as DateTime))
  distinctBy $.accountNo
  map {
    ERP_Account_Id__c: $.accountNo,
    Credit_Limit__c: $.creditLimit,
    Payment_Terms__c: $.paymentTerms
  }]]></ee:set-payload>
  </ee:message>
</ee:transform>`,
        },
        {
          label: 'Set the For Each batch size to 1',
          ok: false,
          note: 'No duplicates inside a call, but 6,840 rows become 6,840 calls. The run spends the daily API limit and takes hours.',
          after: `<foreach collection="#[payload]" batchSize="1">
  <salesforce:upsert config-ref="Salesforce_Config"
      objectType="Account" externalIdFieldName="ERP_Account_Id__c">
    <salesforce:records>#[payload]</salesforce:records>
  </salesforce:upsert>
</foreach>`,
        },
        {
          label: 'Use distinctBy on the whole row after the mapping',
          ok: false,
          note: 'distinctBy on the whole object removes only rows that are equal in every field. Two edits of the same account have different values, so both stay and the id is still twice in the batch.',
          after: `<ee:transform doc:name="Change rows to Accounts">
  <ee:message>
    <ee:set-payload><![CDATA[%dw 2.0
output application/java
---
(payload map {
  ERP_Account_Id__c: $.accountNo,
  Credit_Limit__c: $.creditLimit,
  Payment_Terms__c: $.paymentTerms
}) distinctBy $]]></ee:set-payload>
  </ee:message>
</ee:transform>`,
        },
        {
          label: 'Wrap the upsert in until-successful with 3 retries',
          ok: false,
          note: 'The retry sends the same batch with the same duplicate, so it is refused each time. Three more refused calls per batch.',
          after: `<foreach collection="#[payload]" batchSize="200">
  <until-successful maxRetries="3" millisBetweenRetries="5000">
    <salesforce:upsert config-ref="Salesforce_Config"
        objectType="Account" externalIdFieldName="ERP_Account_Id__c">
      <salesforce:records>#[payload]</salesforce:records>
    </salesforce:upsert>
  </until-successful>
</foreach>`,
        },
      ],
    },
    retest: [
      ['INFO', 'accounts-upsertFlow: 6910 change rows read, 5120 accounts after the latest change is kept'],
      ['DEBUG', 'accounts-upsertFlow: account A-10442 sent once, credit_limit 7500, payment_terms NET45'],
      ['INFO', 'accounts-upsertFlow: 26 batches of up to 200 upserted, 0 DUPLICATE_EXTERNAL_ID'],
    ],
    second: {
      title: 'Keeping only the latest change row blanks the fields of the earlier rows',
      symptom: 'Salesforce accepts every batch now, but some accounts lose their credit limit. Support finds the field empty after the 30 minute run.',
      error: 'No error: the upsert writes null to fields that only an earlier change row carried',
      log: [
        ['DEBUG', 'accounts-upsertFlow: account A-10442 sent once, the latest row has only payment_terms NET45'],
        ['WARN', 'accounts-upsertFlow: account A-10442 Credit_Limit__c sent as null, 7500 was in an earlier change row'],
        ['WARN', 'Salesforce: 912 accounts have Credit_Limit__c empty since 08:30'],
      ],
      causes: [
        { label: 'A validation rule in Salesforce clears the credit limit.', ok: false },
        { label: 'Each change row carries one changed field, so the latest row alone has the other fields empty, and the upsert writes them as null.', ok: true },
        { label: 'The flow still sends the same external id twice in a batch.', ok: false },
        { label: 'The distinctBy keeps the oldest row of each account.', ok: false },
      ],
      fixWhere: 'src/main/mule/accounts-upsert.xml: the Transform Message before the For Each of accounts-upsertFlow',
      fix: [
        {
          label: 'Combine the change rows of each account in time order into one row, so later values win and untouched fields keep their earlier value',
          ok: true,
          note: 'groupBy the account number, sort each group by change time and merge the rows with ++. One row per id leaves, and it holds every field changed in the window.',
          log: [['INFO', 'accounts-upsertFlow: A-10442 merged from 3 rows, credit_limit 7500, payment_terms NET45']],
        },
        {
          label: 'Keep the oldest row of each account instead',
          ok: false,
          note: 'It drops the newest edits, so Salesforce gets old values. The other fields are still missing.',
          log: [['WARN', 'accounts-upsertFlow: A-10442 sent with credit_limit 5000, the 7500 edit is lost']],
        },
        {
          label: 'Query Salesforce for the current values of each account and fill the empty fields',
          ok: false,
          note: 'It costs one query per account, 5,120 calls a run, and the values can change between the query and the upsert.',
          log: [['WARN', 'accounts-upsertFlow: 5120 queries added, API use up by 5 thousand a run']],
        },
        {
          label: 'Set every empty field to 0 before the upsert',
          ok: false,
          note: 'A credit limit of 0 is real data. Accounts then show a blocked credit limit that nobody set.',
          log: [['WARN', 'Salesforce: 912 accounts have Credit_Limit__c 0, orders on hold']],
        },
      ],
      deployed: [['INFO', 'accounts-upsertFlow: 5120 accounts sent, rows merged per account, 0 fields blanked']],
      lesson: 'Reducing to one row per id fixed the duplicate error, but it assumed that each row holds the full account. Rows that carry only the changed fields need a merge, not a pick. Next time, look at what is in each duplicate before one is thrown away.',
    },
    cause: 'Salesforce refuses an upsert call when the same external id appears twice in it, because it cannot tell which row should win. The ERP writes one change row per edit, and the flow cut the list into batches without reducing it to one row per account.',
    runbook: {
      quick: 'Rerun the failed accounts with a batch size of 1 once, and tell the owners that the order of the rows decides the final values.',
      permanent: 'Reduce the list to one row per external id before the batches are cut: orderBy the change time, descending, then distinctBy the id. Then map the fields.',
      where: ['src/main/mule/accounts-upsert.xml: the Transform Message before the foreach of accounts-upsertFlow'],
      prevent: ['Log how many rows were dropped as older changes, so a sudden jump is visible', 'Check the failed batches by error code after each run, not only a total'],
    },
  },

  {
    id: 'salesforce-save-result-ignored',
    title: 'A create call with rows that failed is logged as a success',
    severity: 'P2',
    error: 'No exception: the create returned a SaveResult list with items where successful is false',
    symptom: 'The flow logs 500 leads created every run. Marketing counts about 410 new leads, and nobody knows which ones are missing.',
    story:
      'leads-sfdc-load sends the web store sign-ups of Brightmart to Salesforce as leads, 500 a run. The create operation does not throw when single rows are refused, for example a missing last name or a bad email. It returns one result per row. The flow never reads that list and logs the size of the input. For three weeks about 90 leads a day have been lost without an error.',
    app: 'leads-sfdc-load',
    flow: {
      name: 'leads-loadFlow',
      steps: [
        ['src', 'Anypoint MQ Subscriber', 'signup-batches queue'],
        ['map', 'Transform Message', 'sign-ups to Leads'],
        ['sfdc', 'Salesforce Create', 'Lead, 500 a call'],
        ['log', 'Logger', 'leads created'],
      ],
      handler: ['On Error Propagate', 'ANY'],
      after: [
        ['src', 'Anypoint MQ Subscriber', 'signup-batches queue'],
        ['map', 'Transform Message', 'sign-ups to Leads'],
        ['sfdc', 'Salesforce Create', 'Lead, 500 a call'],
        ['chk', 'Transform Message', 'failed rows with their error'],
        ['dlq', 'Anypoint MQ Publish', 'signup-rejects queue'],
      ],
    },
    failAt: 'sfdc',
    metrics: [
      { id: 'lost', label: 'Sign-ups lost without an error', start: 1890, broken: 90, patched: -120, fixed: -90 },
      { id: 'parked', label: 'Rejected sign-ups in the rejects queue', start: 0, broken: 0, patched: 0, fixed: 90, retest: 1 },
      { id: 'created', label: 'Leads created today', start: 410, broken: 4, patched: 0, fixed: 4 },
    ],
    logs: {
      start: [
        ['INFO', 'leads-loadFlow: 500 leads created'],
        ['WARN', 'Marketing: 410 new leads in Salesforce today, 500 sign-ups in the web store'],
      ],
      broken: [
        ['INFO', 'leads-loadFlow: 500 leads created'],
        ['DEBUG', 'leads-loadFlow: SaveResult items, 410 successful true, 90 successful false (REQUIRED_FIELD_MISSING, INVALID_EMAIL_ADDRESS)'],
      ],
      patched: [['INFO', 'leads-loadFlow (manual reload): 90 corrected sign-ups created']],
      fixed: [['WARN', 'leads-loadFlow: 90 of 500 rows refused, sent to signup-rejects with their error code']],
    },
    evidence: [
      { title: 'Salesforce: new Lead records today', text: 'Created today: 410\nWeb store sign-ups today: 500' },
      { title: 'Payload after salesforce:create (debug)', text: '{ "items": [\n  { "id": "00Q5e00000A1", "successful": true, "errors": [] },\n  { "id": null, "successful": false, "errors": [{ "statusCode": "REQUIRED_FIELD_MISSING", "message": "Required fields are missing: [LastName]" }] },\n  ... ] }' },
      { title: 'The end of leads-load.xml', text: '<salesforce:create config-ref="Salesforce_Config" type="Lead">\n  <salesforce:records>#[payload]</salesforce:records>\n</salesforce:create>\n<logger level="INFO" message="#[sizeOf(vars.leads) ++ \' leads created\']"/>' },
    ],
    quick: {
      options: [
        { label: 'Compare the sign-ups with the leads and reload the missing ones after fixing their data by hand', ok: true, note: 'The 1,890 lost sign-ups are found and loaded, so marketing has its leads. The flow still ignores the result list, so the next bad row is lost the same way.', log: [['INFO', 'Reconcile: 1890 sign-ups with no Lead found, data corrected by support'], ['INFO', 'leads-loadFlow (manual reload): 1890 leads created']] },
        { label: 'Restart leads-sfdc-load', ok: false, note: 'There is no stuck state. The flow runs as designed and the refused rows are still not read.', log: [['INFO', 'Application restarted'], ['INFO', 'leads-loadFlow: 500 leads created']] },
        { label: 'Replay the last 3 weeks of the signup-batches queue', ok: false, note: 'The refused rows are refused again for the same data errors, and the 410 good rows of every run are created a second time as duplicate leads.', log: [['INFO', 'Replaying 3 weeks of signup-batches'], ['WARN', 'Salesforce: duplicate leads created, 8200 rows']] },
      ],
      relapse: 8,
      back: [['INFO', 'leads-loadFlow: 500 leads created'], ['DEBUG', 'leads-loadFlow: SaveResult items, 87 successful false, not read']],
    },
    permanent: {
      file: 'src/main/mule/leads-load.xml',
      where: 'Anypoint Studio: the end of leads-loadFlow, after the Salesforce Create',
      lang: 'xml',
      before: `<salesforce:create config-ref="Salesforce_Config" type="Lead">
  <salesforce:records>#[payload]</salesforce:records>
</salesforce:create>
<logger level="INFO" message="#[sizeOf(vars.leads) ++ ' leads created']"/>`,
      options: [
        {
          label: 'Read the result of each row, and send the refused rows with their error to a rejects queue',
          ok: true,
          note: 'The result list has the same order as the input, so zip it with the input and keep the rows where successful is false. Those go to a queue with the status code and message, and the log counts both groups. Nothing is lost without a trace.',
          after: `<salesforce:create config-ref="Salesforce_Config" type="Lead">
  <salesforce:records>#[vars.leads]</salesforce:records>
</salesforce:create>
<ee:transform doc:name="Refused rows with their error">
  <ee:message>
    <ee:set-variable variableName="refused"><![CDATA[%dw 2.0
output application/json
---
(vars.leads zip payload.items) filter (not $[1].successful) map {
  lead: $[0],
  statusCode: $[1].errors[0].statusCode,
  message: $[1].errors[0].message
}]]></ee:set-variable>
  </ee:message>
</ee:transform>
<logger level="WARN" message="#[sizeOf(vars.refused) ++ ' of ' ++ sizeOf(vars.leads) ++ ' rows refused']"/>
<foreach collection="#[vars.refused]">
  <anypoint-mq:publish config-ref="Anypoint_MQ_Config" destination="signup-rejects"/>
</foreach>`,
        },
        {
          label: 'Wrap the create in a Try scope with On Error Continue',
          ok: false,
          note: 'The create does not raise an error when single rows are refused. The handler never runs, so the refused rows are still hidden.',
          after: `<try>
  <salesforce:create config-ref="Salesforce_Config" type="Lead">
    <salesforce:records>#[payload]</salesforce:records>
  </salesforce:create>
  <error-handler>
    <on-error-continue type="ANY">
      <logger level="ERROR" message="#[error.description]"/>
    </on-error-continue>
  </error-handler>
</try>`,
        },
        {
          label: 'Log the first item of the result list after the create',
          ok: false,
          note: 'The first row says nothing about the other 499. A good first row shows success while rows 2 to 500 are refused.',
          after: `<salesforce:create config-ref="Salesforce_Config" type="Lead">
  <salesforce:records>#[payload]</salesforce:records>
</salesforce:create>
<logger level="INFO" message="#['first row successful: ' ++ payload.items[0].successful]"/>`,
        },
        {
          label: 'Check the count of items in the result against the count sent',
          ok: false,
          note: 'The result has one item for every row sent, refused or not. The counts always match, so the check passes while 90 rows failed.',
          after: `<salesforce:create config-ref="Salesforce_Config" type="Lead">
  <salesforce:records>#[payload]</salesforce:records>
</salesforce:create>
<validation:is-true expression="#[sizeOf(payload.items) == sizeOf(vars.leads)]"/>`,
        },
      ],
    },
    retest: [
      ['INFO', 'leads-loadFlow: 500 leads sent, create returned 500 results'],
      ['WARN', 'leads-loadFlow: 91 of 500 rows refused (REQUIRED_FIELD_MISSING 62, INVALID_EMAIL_ADDRESS 29), sent to signup-rejects'],
      ['INFO', 'leads-loadFlow: 409 leads created, 91 rejected rows waiting for review'],
    ],
    second: {
      title: 'Rejected sign-ups expire from the rejects queue before anyone reviews them',
      symptom: 'Support finds that some sign-ups refused two weeks ago are in neither Salesforce nor the rejects queue. The queue holds only the newest week.',
      error: 'No error: Anypoint MQ deletes messages when their time to live ends',
      log: [
        ['INFO', 'leads-loadFlow: 91 rejected rows published to signup-rejects'],
        ['WARN', 'Anypoint MQ: signup-rejects holds 640 messages, oldest 6 days 22 hours, time to live 7 days'],
        ['WARN', 'Anypoint MQ: 97 messages of signup-rejects expired and were removed'],
      ],
      causes: [
        { label: 'The publish to signup-rejects fails for some rows.', ok: false },
        { label: 'The messages in signup-rejects reach their 7 day time to live before anyone reviews them, and an expired message is deleted.', ok: true },
        { label: 'The create call refuses more rows than before.', ok: false },
        { label: 'The queue is cleaned by hand every night.', ok: false },
      ],
      fixWhere: 'src/main/mule/leads-load.xml: the part of leads-loadFlow after the refused rows are found, and a REJECTED_LEAD table',
      fix: [
        {
          label: 'Set the time to live of signup-rejects to 14 days',
          ok: false,
          note: 'The wait is longer, but a holiday backlog is still older than 14 days, and the rows then vanish the same way.',
          log: [['INFO', 'signup-rejects: time to live 14 days'], ['WARN', 'Anypoint MQ: 31 messages of signup-rejects expired after 14 days']],
        },
        {
          label: 'Resend the rejected rows to Salesforce every night',
          ok: false,
          note: 'The rows are refused again for the same data errors, and the queue never empties.',
          log: [['WARN', 'leads-loadFlow: 91 of 91 resent rows refused again']],
        },
        {
          label: 'Add a dead letter queue to signup-rejects',
          ok: false,
          note: 'A dead letter queue takes messages that fail too many deliveries, not messages that expire. The expired rows are still removed.',
          log: [['WARN', 'Anypoint MQ: signup-rejects-dlq holds 0 messages, 97 messages expired']],
        },
        {
          label: 'Write each refused row to a REJECTED_LEAD table with its error code, status and received time, and alert when a row is older than 5 days',
          ok: true,
          note: 'A table row stays until someone closes it. The age alert shows the backlog before anything is lost, and a reviewer can resend or fix each row.',
          log: [['INFO', 'leads-loadFlow: 91 refused rows inserted into REJECTED_LEAD, status OPEN']],
        },
      ],
      deployed: [['INFO', 'leads-loadFlow: REJECTED_LEAD holds 91 rows, oldest 0 days, no alert']],
      lesson: 'A queue is a place to pass messages, not to keep records that need a person. The first fix gave refused rows a home that deletes them by age. Next time, check how long a place keeps data against how long the work on it takes.',
    },
    cause: 'salesforce:create saves each row on its own. When a row is refused, the call still ends as a success, and the refusal sits in the result list. The flow never read that list, so refused rows did not raise an error and nobody saw them.',
    runbook: {
      quick: 'Compare the source rows with the Salesforce records, correct the data of the missing ones, and load them again.',
      permanent: 'After every create, update or upsert, read the result of each row (successful, errors). Send the refused rows with their status code to a rejects queue, and log the counts of both groups.',
      where: ['src/main/mule/leads-load.xml: the end of leads-loadFlow, after salesforce:create'],
      prevent: ['Treat a result list as data to check, never as proof that all rows worked', 'Alert when the rejects queue grows faster than an agreed number a day'],
    },
  },

  {
    id: 'salesforce-query-out-of-memory',
    title: 'A query of 2 million rows runs the app out of memory',
    severity: 'P2',
    error: 'java.lang.OutOfMemoryError: Java heap space',
    symptom: 'The weekly order-history extract worked for a year. This week the app restarts in the middle of the run, and the target table is half filled.',
    story:
      'orders-sfdc-extract copies the order lines of Salesforce into a Brightmart reporting table every Sunday. The query returns the rows in pages and the flow turns the whole result into a list with a transform before it writes to the database. That was fine with 300,000 rows. This week the query returns 2.1 million rows, the transform builds one list of them all, and the worker runs out of heap.',
    app: 'orders-sfdc-extract',
    flow: {
      name: 'orders-extractFlow',
      steps: [
        ['src', 'Scheduler', 'every Sunday 02:00'],
        ['sfdc', 'Salesforce Query', 'Order_Line__c, all rows'],
        ['map', 'Transform Message', 'whole result to rows'],
        ['db', 'Database Bulk insert', 'RPT.ORDER_LINE'],
      ],
      handler: ['On Error Propagate', 'ANY'],
      after: [
        ['src', 'Scheduler', 'every Sunday 02:00'],
        ['sfdc', 'Salesforce Query', 'Order_Line__c, streamed in pages'],
        ['each', 'For Each', 'batchSize 1000'],
        ['map', 'Transform Message', 'one batch to rows'],
        ['db', 'Database Bulk insert', 'RPT.ORDER_LINE, 1000 a call'],
      ],
    },
    failAt: 'map',
    metrics: [
      { id: 'loaded', label: 'Rows in RPT.ORDER_LINE (thousands)', start: 640, broken: 0, patched: 120, fixed: 400, max: 2100 },
      { id: 'heap', label: 'Heap used (percent)', start: 96, broken: 0, patched: -30, fixed: -70, max: 100 },
      { id: 'restarts', label: 'Restarts this week', start: 4, broken: 0.25, patched: 0, fixed: 0 },
    ],
    logs: {
      start: [
        ['INFO', 'orders-extractFlow: query started, Order_Line__c'],
        ['WARN', 'orders-sfdc-extract: heap at 88% after 640000 rows'],
        ['ERROR', 'orders-extractFlow: java.lang.OutOfMemoryError: Java heap space'],
      ],
      broken: [
        ['ERROR', 'orders-sfdc-extract: GC overhead limit exceeded, worker restarted'],
        ['INFO', 'orders-extractFlow: query started, Order_Line__c'],
      ],
      patched: [['INFO', 'orders-extractFlow (manual, 1 year of data): {n} rows inserted']],
      fixed: [['INFO', 'orders-extractFlow: batch {n} of 1000 rows inserted, heap steady']],
    },
    evidence: [
      { title: 'Runtime Manager: orders-sfdc-extract, memory', text: 'Worker 0.1 vCore, heap 512 MB\n02:00  heap 31%\n02:09  heap 88%\n02:11  OutOfMemoryError, worker restarted' },
      { title: 'SELECT COUNT() FROM Order_Line__c', text: 'Year ago:   310,000\nLast week: 1,980,000\nToday:     2,100,000' },
      { title: 'The mapping in orders-extract.xml', text: '%dw 2.0\noutput application/java\n---\npayload map {\n  line_id: $.Id,\n  order_no: $.Order__r.Name,\n  qty: $.Quantity__c\n}' },
    ],
    quick: {
      options: [
        { label: 'Run the extract by hand for one month of data at a time, 6 runs', ok: true, note: 'Each run reads about 300,000 rows, which fits in the heap, so the table is filled. It is manual work, and the Sunday run still reads everything and fails again.', log: [['INFO', 'orders-extractFlow (manual): month 1 of 6, 350000 rows inserted'], ['INFO', 'RPT.ORDER_LINE: 2100000 rows after 6 runs']] },
        { label: 'Restart orders-sfdc-extract and run it again', ok: false, note: 'The app starts with an empty heap and fills it again at the same point. It fails at the same row count.', log: [['INFO', 'Application restarted'], ['ERROR', 'orders-extractFlow: java.lang.OutOfMemoryError: Java heap space']] },
        { label: 'Add a LIMIT 500000 to the query', ok: false, note: 'The run finishes, but 1.6 million rows are never copied. The report looks complete and is wrong.', log: [['INFO', 'orders-extractFlow: 500000 rows inserted'], ['WARN', 'RPT.ORDER_LINE: 1600000 rows missing against Salesforce']] },
      ],
      relapse: 8,
      back: [['INFO', 'orders-extractFlow: next Sunday, 2140000 rows'], ['ERROR', 'orders-extractFlow: java.lang.OutOfMemoryError: Java heap space']],
    },
    permanent: {
      file: 'src/main/mule/orders-extract.xml',
      where: 'Anypoint Studio: the Transform Message and the Database operation after the Salesforce Query of orders-extractFlow',
      lang: 'xml',
      before: `<salesforce:query config-ref="Salesforce_Config">
  <salesforce:salesforce-query>SELECT Id, Order__r.Name, Quantity__c
    FROM Order_Line__c</salesforce:salesforce-query>
</salesforce:query>
<ee:transform doc:name="Whole result to rows">
  <ee:message>
    <ee:set-payload><![CDATA[%dw 2.0
output application/java
---
payload map {
  line_id: $.Id,
  order_no: $.Order__r.Name,
  qty: $.Quantity__c
}]]></ee:set-payload>
  </ee:message>
</ee:transform>
<db:bulk-insert config-ref="Database_Config">
  <db:sql>INSERT INTO RPT.ORDER_LINE (line_id, order_no, qty) VALUES (:line_id, :order_no, :qty)</db:sql>
</db:bulk-insert>`,
      options: [
        {
          label: 'Read the pages as a stream and insert them in batches of 1000',
          ok: true,
          note: 'The connector returns the rows page by page. A For Each with a batch size takes 1000 rows, maps them and inserts them, then lets go of them. The heap holds one batch at a time, so 2 million rows or 20 million use the same memory.',
          after: `<salesforce:query config-ref="Salesforce_Config">
  <salesforce:salesforce-query>SELECT Id, Order__r.Name, Quantity__c
    FROM Order_Line__c</salesforce:salesforce-query>
  <repeatable-file-store-iterable inMemoryObjects="2000"/>
</salesforce:query>
<foreach batchSize="1000">
  <ee:transform doc:name="One batch to rows">
    <ee:message>
      <ee:set-payload><![CDATA[%dw 2.0
output application/java
---
payload map {
  line_id: $.Id,
  order_no: $.Order__r.Name,
  qty: $.Quantity__c
}]]></ee:set-payload>
    </ee:message>
  </ee:transform>
  <db:bulk-insert config-ref="Database_Config">
    <db:sql>INSERT INTO RPT.ORDER_LINE (line_id, order_no, qty) VALUES (:line_id, :order_no, :qty)</db:sql>
  </db:bulk-insert>
</foreach>`,
        },
        {
          label: 'Move the app to a larger worker with 2 vCores',
          ok: false,
          note: 'More heap delays the failure. The row count grows every month, and the transform still builds one list of all rows, so a larger table fails again on the larger worker.',
          after: `<!-- Runtime Manager: orders-sfdc-extract, worker size 2 vCores, heap about 3.5 GB -->
<salesforce:query config-ref="Salesforce_Config">
  <salesforce:salesforce-query>SELECT Id, Order__r.Name, Quantity__c
    FROM Order_Line__c</salesforce:salesforce-query>
</salesforce:query>
<ee:transform doc:name="Whole result to rows">
  <ee:message>
    <ee:set-payload><![CDATA[%dw 2.0
output application/java
---
payload map {
  line_id: $.Id,
  order_no: $.Order__r.Name,
  qty: $.Quantity__c
}]]></ee:set-payload>
  </ee:message>
</ee:transform>
<db:bulk-insert config-ref="Database_Config">
  <db:sql>INSERT INTO RPT.ORDER_LINE (line_id, order_no, qty) VALUES (:line_id, :order_no, :qty)</db:sql>
</db:bulk-insert>`,
        },
        {
          label: 'Page the query with LIMIT 2000 and a growing OFFSET in a loop',
          ok: false,
          note: 'SOQL allows an OFFSET of 2,000 at most. After that the query fails, and each page is a new call that sorts the data again.',
          after: `<foreach collection="#[(0 to 1000) as Array]">
  <salesforce:query config-ref="Salesforce_Config">
    <salesforce:salesforce-query>SELECT Id, Order__r.Name, Quantity__c
      FROM Order_Line__c ORDER BY Id LIMIT 2000 OFFSET :off</salesforce:salesforce-query>
    <salesforce:parameters><![CDATA[#[{ off: payload * 2000 }]]]></salesforce:parameters>
  </salesforce:query>
</foreach>`,
        },
        {
          label: 'Add inMemory streaming with a large buffer to the query',
          ok: false,
          note: 'An in-memory buffer keeps the rows on the heap. A large buffer holds the whole result there, so the memory use is the same as before.',
          after: `<salesforce:query config-ref="Salesforce_Config">
  <salesforce:salesforce-query>SELECT Id, Order__r.Name, Quantity__c
    FROM Order_Line__c</salesforce:salesforce-query>
  <repeatable-in-memory-iterable initialBufferSize="2000000" bufferSizeIncrement="500000"/>
</salesforce:query>
<ee:transform doc:name="Whole result to rows">
  <ee:message>
    <ee:set-payload><![CDATA[%dw 2.0
output application/java
---
payload map {
  line_id: $.Id,
  order_no: $.Order__r.Name,
  qty: $.Quantity__c
}]]></ee:set-payload>
  </ee:message>
</ee:transform>`,
        },
      ],
    },
    retest: [
      ['INFO', 'orders-extractFlow: query started, 2140000 rows expected'],
      ['DEBUG', 'orders-extractFlow: batch 1070 of 2140, heap 34%'],
      ['INFO', 'orders-extractFlow: 2140000 rows inserted in 2140 batches, peak heap 38%, no restart'],
    ],
    second: {
      title: 'A restart in the middle of the run makes the rerun insert every row twice',
      symptom: 'The extract no longer runs out of memory, but the report table holds 3.6 million rows against 2.1 million in Salesforce. The platform restarted the app during the run.',
      error: 'No error: the rerun inserts all rows again after a restart at batch 1480',
      log: [
        ['WARN', 'orders-sfdc-extract: worker restarted by the platform at 02:58, batch 1480 of 2140'],
        ['INFO', 'orders-extractFlow: rerun started, query Order_Line__c, 2140000 rows expected'],
        ['WARN', 'RPT.ORDER_LINE: 3620000 rows, 1480000 line_id values appear twice'],
      ],
      causes: [
        { label: 'The insert has no key, so a rerun after a restart writes again the rows that the first run already wrote.', ok: true },
        { label: 'The heap fills again and the worker restarts for lack of memory.', ok: false },
        { label: 'Salesforce returns some order lines twice in the stream.', ok: false },
        { label: 'The database rolls back each batch at a restart and loads it again.', ok: false },
      ],
      fixWhere: 'src/main/mule/orders-extract.xml: the SQL of the db:bulk-insert inside the For Each of orders-extractFlow',
      fix: [
        {
          label: 'Truncate RPT.ORDER_LINE by hand before each rerun',
          ok: false,
          note: 'It depends on a person knowing that a restart happened. Reports read an empty table for hours, and a missed truncate brings the copies back.',
          log: [['WARN', 'RPT.ORDER_LINE: table empty at 07:00, report job failed']],
        },
        {
          label: 'Change the insert into a MERGE keyed on line_id, so a rerun updates the rows that exist',
          ok: true,
          note: 'The same line_id is written once, whatever the number of runs. A restart at any batch leaves the table right after the rerun.',
          log: [['INFO', 'orders-extractFlow: batch 1481 of 2140, MERGE updated 1000 rows, 0 inserted']],
        },
        {
          label: 'Turn off automatic restarts in Runtime Manager',
          ok: false,
          note: 'The platform still restarts a worker for patches and failures. The setting only stops the restart after a hang.',
          log: [['WARN', 'orders-sfdc-extract: worker replaced during platform patch at 02:58']],
        },
        {
          label: 'Raise the batch size from 1000 to 5000 rows',
          ok: false,
          note: 'Fewer batches, but a restart still leaves written batches behind and the rerun writes them again.',
          log: [['WARN', 'RPT.ORDER_LINE: 1475000 line_id values appear twice']],
        },
      ],
      deployed: [['INFO', 'orders-extractFlow: batch {n} of 2140 merged by line_id, rerun safe']],
      lesson: 'Streaming made the run long, and a long run is more likely to be cut in the middle. The first fix did not change what a second run does to rows that exist. Next time, ask what happens when the job is stopped at 70 percent and started again.',
    },
    cause: 'The flow turned the whole query result into one list before it wrote anything. Memory use grew with the row count. At 300,000 rows it fit in the heap, at 2.1 million rows it did not.',
    runbook: {
      quick: 'Run the extract by hand in slices (for example one month of CreatedDate at a time) so each run fits in the heap.',
      permanent: 'Treat the query result as a stream: a repeatable file store iterable on the query, then a foreach with a batch size that maps and inserts one batch at a time. Never collect the whole result in a variable or one transform.',
      where: ['src/main/mule/orders-extract.xml: the salesforce:query, the transform and the db:bulk-insert of orders-extractFlow'],
      prevent: ['Test every extract with ten times the expected rows', 'Alert when heap use passes 80% during a run, so growth is seen before the crash'],
    },
  },

  {
    id: 'salesforce-soql-apostrophe',
    title: 'A customer name with an apostrophe breaks the SOQL query',
    severity: 'P3',
    error: 'SALESFORCE:INVALID_INPUT: MALFORMED_QUERY: unexpected token: \'s\'',
    symptom: 'Orders for a few partners fail at the account lookup. All of the names have an apostrophe, such as Bayline\'s Cold Chain.',
    story:
      'orders-sfdc-lookup finds the Salesforce account of a Bayline Carriers shipment order by its customer name, before it attaches the order. The query is built by joining text. A name with an apostrophe closes the quoted value early, so Salesforce sees a broken query. 3 to 4 orders a day fail, and a name with a quote and a clause in it would change the query itself.',
    app: 'orders-sfdc-lookup',
    flow: {
      name: 'orders-lookupFlow',
      steps: [
        ['src', 'HTTP Listener', 'POST /shipments'],
        ['sfdc', 'Salesforce Query', 'Account by Name, built as text'],
        ['map', 'Transform Message', 'order with account id'],
        ['http', 'HTTP Request', 'carrier tracking API'],
      ],
      handler: ['On Error Propagate', 'ANY: 502 to the caller'],
      after: [
        ['src', 'HTTP Listener', 'POST /shipments'],
        ['sfdc', 'Salesforce Query', 'Account by Name, with a parameter'],
        ['map', 'Transform Message', 'order with account id'],
        ['http', 'HTTP Request', 'carrier tracking API'],
      ],
    },
    failAt: 'sfdc',
    metrics: [
      { id: 'failed', label: 'Shipment orders rejected today', start: 4, broken: 0.25, patched: -1, fixed: -4 },
      { id: 'ok', label: 'Shipment orders accepted today', start: 296, broken: 2, patched: 1, fixed: 3 },
    ],
    logs: {
      start: [
        ['INFO', 'orders-lookupFlow: shipment order SH-77120 for customer "Bayline\'s Cold Chain"'],
        ['ERROR', 'orders-lookupFlow: SALESFORCE:INVALID_INPUT: MALFORMED_QUERY: unexpected token: \'s\''],
      ],
      broken: [
        ['ERROR', 'orders-lookupFlow: MALFORMED_QUERY for customer name with an apostrophe, order SH-{n}'],
        ['INFO', 'orders-lookupFlow: order SH-{n} attached to Account 001{id}'],
      ],
      patched: [['INFO', 'orders-lookupFlow (manual): order SH-{n} attached to Account 001{id}']],
      fixed: [['INFO', 'orders-lookupFlow: order SH-{n} attached to Account 001{id}, name with apostrophe matched']],
    },
    evidence: [
      { title: 'Query text sent to Salesforce for SH-77120', text: 'SELECT Id FROM Account WHERE Name = \'Bayline\'s Cold Chain\'' },
      { title: 'Salesforce response', text: '[{"message":"unexpected token: \'s\'","errorCode":"MALFORMED_QUERY"}]' },
      { title: 'The query in orders-lookup.xml', text: '<salesforce:query config-ref="Salesforce_Config">\n  <salesforce:salesforce-query>#["SELECT Id FROM Account WHERE Name = \'" ++ payload.customerName ++ "\'"]</salesforce:salesforce-query>\n</salesforce:query>' },
    ],
    quick: {
      options: [
        { label: 'Create the failed orders in Salesforce by hand and ask the partners to resend the shipments', ok: true, note: 'The orders go through once the name is matched by a person, so the partners are served today. The query is still built from text, so the next name with an apostrophe fails the same way.', log: [['INFO', 'Support: 4 shipment orders attached by hand'], ['INFO', 'orders-lookupFlow: resend accepted, order SH-{n}']] },
        { label: 'Restart orders-sfdc-lookup', ok: false, note: 'The query text is wrong for that name, whatever the state of the app. The same name fails the same way.', log: [['INFO', 'Application restarted'], ['ERROR', 'orders-lookupFlow: MALFORMED_QUERY: unexpected token: \'s\'']] },
        { label: 'Ask the partner to remove apostrophes from their names', ok: false, note: 'The name is the real legal name, and the account in Salesforce has the apostrophe. A changed name finds no account.' },
      ],
      relapse: 7,
      back: [['INFO', 'orders-lookupFlow: order SH-{n} for customer "Bayline\'s Cold Chain"'], ['ERROR', 'orders-lookupFlow: MALFORMED_QUERY: unexpected token: \'s\'']],
    },
    permanent: {
      file: 'src/main/mule/orders-lookup.xml',
      where: 'Anypoint Studio: the Salesforce Query of orders-lookupFlow',
      lang: 'xml',
      before: `<salesforce:query config-ref="Salesforce_Config">
  <salesforce:salesforce-query>#["SELECT Id FROM Account WHERE Name = '" ++ payload.customerName ++ "'"]</salesforce:salesforce-query>
</salesforce:query>`,
      options: [
        {
          label: 'Use a named parameter in the query and pass the name in the parameters',
          ok: true,
          note: 'The connector sends the value as data and escapes it, so an apostrophe or a quote is part of the name and can never change the query. The query text is fixed, which also closes the door on SOQL injection.',
          after: `<salesforce:query config-ref="Salesforce_Config">
  <salesforce:salesforce-query>SELECT Id FROM Account WHERE Name = :customerName</salesforce:salesforce-query>
  <salesforce:parameters><![CDATA[#[{ customerName: payload.customerName }]]]></salesforce:parameters>
</salesforce:query>`,
        },
        {
          label: 'Replace the apostrophe with a space before the query',
          ok: false,
          note: 'The query runs, but it looks for "Bayline s Cold Chain", which no account has. The lookup returns nothing and the order has no account.',
          after: `<salesforce:query config-ref="Salesforce_Config">
  <salesforce:salesforce-query>#["SELECT Id FROM Account WHERE Name = '" ++ (payload.customerName replace "'" with " ") ++ "'"]</salesforce:salesforce-query>
</salesforce:query>`,
        },
        {
          label: 'Escape the apostrophe with a backslash in DataWeave',
          ok: false,
          note: 'It fixes this name, but a name that already holds a backslash or a trailing quote breaks the query again. Hand made escaping misses cases that the connector handles.',
          after: `<salesforce:query config-ref="Salesforce_Config">
  <salesforce:salesforce-query>#["SELECT Id FROM Account WHERE Name = '" ++ (payload.customerName replace "'" with "\\\\'") ++ "'"]</salesforce:salesforce-query>
</salesforce:query>`,
        },
        {
          label: 'Wrap the query in a Try scope and fall back to the account number on an error',
          ok: false,
          note: 'The shipment has no account number at this step. The fallback has nothing to look up, and a broken query is hidden in place of fixed.',
          after: `<try>
  <salesforce:query config-ref="Salesforce_Config">
    <salesforce:salesforce-query>#["SELECT Id FROM Account WHERE Name = '" ++ payload.customerName ++ "'"]</salesforce:salesforce-query>
  </salesforce:query>
  <error-handler>
    <on-error-continue type="SALESFORCE:INVALID_INPUT">
      <set-payload value="#[[]]"/>
    </on-error-continue>
  </error-handler>
</try>`,
        },
      ],
    },
    retest: [
      ['INFO', 'orders-lookupFlow: shipment order SH-{n} for customer "Bayline\'s Cold Chain"'],
      ['DEBUG', 'orders-lookupFlow: query SELECT Id FROM Account WHERE Name = :customerName, 1 row'],
      ['INFO', 'orders-lookupFlow: order SH-{n} attached to Account 001{id}, 0 MALFORMED_QUERY today'],
    ],
    second: {
      title: 'Two accounts share a name and the order goes to the first one',
      symptom: 'Orders for names with an apostrophe are accepted, but the partner says some shipments show on the wrong depot account.',
      error: 'No error: the query returns 2 accounts and the flow takes the first',
      log: [
        ['INFO', 'orders-lookupFlow: query Name = :customerName returned 2 rows, using row 1'],
        ['DEBUG', 'orders-lookupFlow: rows Account 001{id} with postal code 2100, Account 001{id} with postal code 8000'],
        ['INFO', 'orders-lookupFlow: order SH-{n} ships to postal code 8000, attached to the account with postal code 2100'],
      ],
      causes: [
        { label: 'The parameter escaping of the connector breaks some names.', ok: false },
        { label: 'Account names are not unique, so the query returns two accounts and the flow takes the first row.', ok: true },
        { label: 'The partner sends a wrong customer name on those orders.', ok: false },
        { label: 'The sharing rules hide the right account from the integration user.', ok: false },
      ],
      fixWhere: 'src/main/mule/orders-lookup.xml: the Salesforce Query and the Transform Message after it in orders-lookupFlow',
      fix: [
        {
          label: 'Add ORDER BY CreatedDate DESC LIMIT 1 to the query',
          ok: false,
          note: 'It picks the newest account every time, which is a guess. Half of the depots still get the wrong shipments.',
          log: [['WARN', 'orders-lookupFlow: order SH-{n} attached to the newest account, wrong depot']],
        },
        {
          label: 'Match the name with LIKE and a percent sign',
          ok: false,
          note: 'LIKE finds more accounts, not fewer, so the lookup gets worse.',
          log: [['WARN', 'orders-lookupFlow: query returned 5 rows for order SH-{n}']],
        },
        {
          label: 'Pick the account that has the most orders',
          ok: false,
          note: 'A busy depot gets the shipments of a quiet one. The flow chooses by volume, not by the right place.',
          log: [['WARN', 'orders-lookupFlow: order SH-{n} attached to the busiest account, wrong depot']],
        },
        {
          label: 'Query on Name and BillingPostalCode, both as named parameters, and answer 422 when the query does not return exactly one row',
          ok: true,
          note: 'The postal code of the shipment tells the depots apart. A name that matches none or more than one account is refused and not guessed.',
          log: [['INFO', 'orders-lookupFlow: query on Name and BillingPostalCode returned 1 row, order SH-{n} attached']],
        },
      ],
      deployed: [['INFO', 'orders-lookupFlow: lookup by Name and BillingPostalCode, 1 row, order SH-{n} attached']],
      lesson: 'The broken query hid the fact that a name is not a key. Once the query ran, the lookup picked a row by luck. Next time, check how many rows a lookup can return and what the flow does when there are two.',
    },
    cause: 'The query was built by joining text, so the customer name became part of the SOQL. An apostrophe in the name closed the quoted value early and Salesforce saw a broken query. The same flaw lets a crafted name change what the query does.',
    runbook: {
      quick: 'Attach the failed orders by hand and have the partners resend them.',
      permanent: 'Never build a query from text. Write the query with a named parameter (:customerName) and pass the values in salesforce:parameters.',
      where: ['src/main/mule/orders-lookup.xml: salesforce:salesforce-query of orders-lookupFlow'],
      prevent: ['Review every query that uses ++ or string joins, in every flow', 'Test lookups with names that hold an apostrophe, a quote and a percent sign'],
    },
  },

  {
    id: 'salesforce-event-gap-after-restart',
    title: 'Shipment events published while the app was down never arrive',
    severity: 'P1',
    error: 'No error thrown: replay id of the Shipment_Status__e subscription jumped from 4180221 to 4180957',
    symptom: 'After a deployment, 736 shipment status changes never reached the warehouse. Nothing failed in the logs, and the app is healthy.',
    story:
      'shipments-events-sub listens to the Shipment_Status__e platform event of Brightmart and updates the warehouse when Bayline Carriers marks a shipment as picked up or delivered. The listener starts with replayOption ONLY_NEW, so it only sees events published after it connects. A deployment kept the app down for 38 minutes at 02:10, and every event published in that window was never delivered. Salesforce still holds those events for 72 hours.',
    app: 'shipments-events-sub',
    flow: {
      name: 'shipments-eventsFlow',
      steps: [
        ['sub', 'Salesforce Subscribe channel listener', '/event/Shipment_Status__e, ONLY_NEW'],
        ['map', 'Transform Message', 'event to warehouse update'],
        ['http', 'HTTP Request', 'warehouse API'],
      ],
      handler: ['On Error Continue', 'ANY: logs the event'],
      after: [
        ['sub', 'Salesforce Replay channel listener', '/event/Shipment_Status__e, resume from the last replay id'],
        ['idem', 'Idempotent Message Validator', 'by replay id'],
        ['map', 'Transform Message', 'event to warehouse update'],
        ['http', 'HTTP Request', 'warehouse API'],
      ],
    },
    failAt: 'sub',
    metrics: [
      { id: 'missed', label: 'Shipment events not delivered', start: 736, broken: 14, patched: -120, fixed: -750 },
      { id: 'stale', label: 'Shipments with a wrong status in the warehouse', start: 512, broken: 10, patched: -90, fixed: -520 },
    ],
    logs: {
      start: [
        ['INFO', 'shipments-eventsFlow: listener connected to /event/Shipment_Status__e, replay ONLY_NEW'],
        ['WARN', 'shipments-eventsFlow: replay id 4180957 received, last seen before the restart was 4180221'],
      ],
      broken: [
        ['WARN', 'shipments-eventsFlow: events between replay id 4180222 and 4180956 were never received'],
        ['INFO', 'shipments-eventsFlow: event {id} delivered, replay id {n}'],
      ],
      patched: [['INFO', 'shipments-eventsFlow (backfill): shipment SH-{n} status synced from Salesforce']],
      fixed: [['INFO', 'shipments-eventsFlow: resumed from replay id {n}, event {id} delivered once']],
    },
    evidence: [
      { title: 'Salesforce: published events of Shipment_Status__e today', text: 'Published since 00:00: 5,904\nDelivered to shipments-events-sub: 5,168\nDifference: 736 (all between 02:10 and 02:48)' },
      { title: 'The listener in shipments-events.xml', text: '<salesforce:subscribe-channel-listener config-ref="Salesforce_Config"\n    streamingChannel="/event/Shipment_Status__e"\n    replayOption="ONLY_NEW"/>' },
      { title: 'Salesforce: event retention', text: 'Shipment_Status__e events are kept for 72 hours and can be replayed by replay id.' },
    ],
    quick: {
      options: [
        { label: 'Query the shipments changed since 02:10 and push their status to the warehouse by hand', ok: true, note: 'The warehouse shows the right status again for the 736 shipments. The listener still starts from ONLY_NEW, so the next restart loses events again.', log: [['INFO', 'Support: 736 shipment statuses read from Salesforce and sent to the warehouse'], ['INFO', 'shipments-eventsFlow: warehouse in step with Salesforce at 03:20']] },
        { label: 'Restart shipments-events-sub', ok: false, note: 'ONLY_NEW starts at the end of the stream again. The missed events stay missed.', log: [['INFO', 'Application restarted'], ['WARN', 'shipments-eventsFlow: listener connected, replay ONLY_NEW, no earlier events delivered']] },
        { label: 'Ask the Salesforce admin to keep platform events for longer than 72 hours', ok: false, note: 'The retention is fixed by the platform. The events are still there, but the listener never asks for them.' },
      ],
      relapse: 8,
      back: [['WARN', 'shipments-eventsFlow: app restarted at 04:05, events between replay id {n} and {n} were never received']],
    },
    permanent: {
      file: 'src/main/mule/shipments-events.xml',
      where: 'Anypoint Studio: the listener source of shipments-eventsFlow',
      lang: 'xml',
      before: `<salesforce:subscribe-channel-listener config-ref="Salesforce_Config"
    streamingChannel="/event/Shipment_Status__e"
    replayOption="ONLY_NEW"/>`,
      options: [
        {
          label: 'Use the replay channel listener so the app resumes from the last replay id, and drop repeats by replay id',
          ok: true,
          note: 'The connector keeps the last replay id it handled and asks Salesforce for everything after it when the app starts. Events published while the app was down arrive in order. A repeat after a restart is dropped by the validator.',
          after: `<salesforce:replay-channel-listener config-ref="Salesforce_Config"
    streamingChannel="/event/Shipment_Status__e"
    replayOption="ALL"/>
<idempotent-message-validator doc:name="Drop repeats by replay id"
    idExpression="#[attributes.replayId]"/>`,
        },
        {
          label: 'Add a reconnection strategy that retries the listener without end',
          ok: false,
          note: 'The listener reconnects faster after a drop, but it still starts at the end of the stream with ONLY_NEW. Events published while it was down are not asked for.',
          after: `<salesforce:sfdc-config name="Salesforce_Config">
  <salesforce:basic-connection username="\${sfdc.user}"
      password="\${secure::sfdc.password}"
      securityToken="\${secure::sfdc.token}"
      url="\${sfdc.loginUrl}">
    <reconnection>
      <reconnect-forever frequency="5000"/>
    </reconnection>
  </salesforce:basic-connection>
</salesforce:sfdc-config>
<salesforce:subscribe-channel-listener config-ref="Salesforce_Config"
    streamingChannel="/event/Shipment_Status__e"
    replayOption="ONLY_NEW"/>`,
        },
        {
          label: 'Replace the listener with a scheduler that queries the Shipment object every minute',
          ok: false,
          note: 'A poll sees the latest state only. It spends an API call every minute, and a status that changed twice between two polls shows only the last change.',
          after: `<scheduler>
  <scheduling-strategy>
    <fixed-frequency frequency="1" timeUnit="MINUTES"/>
  </scheduling-strategy>
</scheduler>
<salesforce:query config-ref="Salesforce_Config">
  <salesforce:salesforce-query>SELECT Id, Status__c FROM Shipment__c WHERE LastModifiedDate &gt; :since</salesforce:salesforce-query>
  <salesforce:parameters><![CDATA[#[{ since: vars.lastRun }]]]></salesforce:parameters>
</salesforce:query>`,
        },
        {
          label: 'Wrap the warehouse call in until-successful',
          ok: false,
          note: 'The warehouse call never failed. The events were lost before the flow started, so there is nothing to retry.',
          after: `<salesforce:subscribe-channel-listener config-ref="Salesforce_Config"
    streamingChannel="/event/Shipment_Status__e"
    replayOption="ONLY_NEW"/>
<until-successful maxRetries="5" millisBetweenRetries="3000">
  <http:request config-ref="Warehouse_HTTP" method="POST" path="/shipments/status"/>
</until-successful>`,
        },
      ],
    },
    retest: [
      ['INFO', 'shipments-eventsFlow: app stopped for 40 minutes, 780 events published in that time'],
      ['INFO', 'shipments-eventsFlow: listener resumed from replay id {n}'],
      ['INFO', 'shipments-eventsFlow: 780 events delivered, 0 missed, 3 repeats dropped by replay id'],
    ],
    second: {
      title: 'After every restart the replay of 72 hours puts old statuses on top of new ones',
      symptom: 'After a restart, shipments that were delivered show picked up again for about an hour. The warehouse API receives about 41,000 events after each restart.',
      error: 'No error: the validator forgot the replay ids, so 72 hours of old events pass as new',
      log: [
        ['INFO', 'shipments-eventsFlow: resumed with replayOption ALL, 41000 events in the last 72 hours'],
        ['WARN', 'shipments-eventsFlow: idempotent validator store is empty after the restart, 0 repeats dropped'],
        ['WARN', 'Warehouse: shipment SH-{n} status moved from Delivered to PickedUp by replay id {n}'],
      ],
      causes: [
        { label: 'The listener is back on ONLY_NEW and misses events.', ok: false },
        { label: 'The warehouse API refuses the status updates.', ok: false },
        { label: 'Salesforce publishes the old events again with new replay ids.', ok: false },
        { label: 'The idempotent validator keeps its replay ids in memory, so a restart empties it and the whole replay passes as new events.', ok: true },
      ],
      fixWhere: 'src/main/mule/shipments-events.xml: the Idempotent Message Validator and an Object Store configuration of shipments-eventsFlow',
      fix: [
        {
          label: 'Give the Idempotent Message Validator a persistent object store with an entry TTL of 4 days',
          ok: true,
          note: 'A persistent store survives a restart, so ids seen before it stay known. The TTL of 4 days is longer than the 72 hour retention, so a replayed id is always found.',
          log: [['INFO', 'shipments-eventsFlow: replay 41000 events, 41000 repeats dropped by the persistent store, 780 new events delivered']],
        },
        {
          label: 'Set replayOption back to ONLY_NEW',
          ok: false,
          note: 'The old statuses stop, but every restart loses the events again and the first problem is back.',
          log: [['WARN', 'shipments-eventsFlow: events between replay id {n} and {n} were never received']],
        },
        {
          label: 'Raise the maxEntries of the in memory store to 100000',
          ok: false,
          note: 'A bigger store is still empty after a restart. The size is not the problem.',
          log: [['WARN', 'shipments-eventsFlow: validator store empty after the restart, 41000 events passed']],
        },
        {
          label: 'Add a scheduler that sets the right status in the warehouse every hour',
          ok: false,
          note: 'The status is wrong for up to an hour after each restart, and the flow still sends 41,000 calls to the warehouse.',
          log: [['WARN', 'Warehouse: 520 shipments with a wrong status until the hourly correction']],
        },
      ],
      deployed: [['INFO', 'shipments-eventsFlow: persistent store with 41000 replay ids, restart safe']],
      lesson: 'Replaying from the last id only works with a memory that outlives the app. The first fix put the memory in the one place a restart erases. Next time, ask where a state is kept and whether it survives the event that made you need it.',
    },
    cause: 'The listener started with ONLY_NEW, so it only saw events published after it connected. Every restart or deployment opened a gap that nothing could fill, and no error showed because from the app side nothing failed.',
    runbook: {
      quick: 'Query the objects that changed during the gap and push their state to the target by hand.',
      permanent: 'Use salesforce:replay-channel-listener so the app resumes from the last replay id, and put an idempotent validator on the replay id for repeats.',
      where: ['src/main/mule/shipments-events.xml: the listener source of shipments-eventsFlow'],
      prevent: ['Alert when the replay id jumps by more than the events handled in a run', 'Test every deployment of an event listener by publishing events while the app is stopped'],
    },
  },

  {
    id: 'salesforce-date-format-rejected',
    title: 'A delivery date in the ERP format is rejected on create',
    severity: 'P2',
    error: 'SALESFORCE:INVALID_INPUT: INVALID_TYPE_ON_FIELD_IN_RECORD: Delivery_Date__c: value not of required type: 03/12/2026',
    symptom: 'Every order that has a delivery date fails with a 400 from Salesforce. Orders without a delivery date still go through.',
    story:
      'orders-sfdc-create receives orders from the Brightmart web store and creates them as Order__c records in Salesforce. The ERP sends the delivery date as text in the form dd/MM/yyyy. The flow passes the text on, and Salesforce expects a date in the form yyyy-MM-dd. Last week only orders without a date went through. After a change on the web store that made the date a required field, every order fails.',
    app: 'orders-sfdc-create',
    flow: {
      name: 'orders-createFlow',
      steps: [
        ['src', 'HTTP Listener', 'POST /orders'],
        ['map', 'Transform Message', 'order to Order__c'],
        ['sfdc', 'Salesforce Create', 'Order__c'],
        ['resp', 'Transform Message', 'order id to the caller'],
      ],
      handler: ['On Error Propagate', 'ANY: 400 or 502 to the caller'],
      after: [
        ['src', 'HTTP Listener', 'POST /orders'],
        ['map', 'Transform Message', 'order to Order__c, date typed as Date'],
        ['sfdc', 'Salesforce Create', 'Order__c'],
        ['resp', 'Transform Message', 'order id to the caller'],
      ],
    },
    failAt: 'sfdc',
    metrics: [
      { id: 'rejected', label: 'Orders rejected today', start: 140, broken: 6, patched: -10, fixed: -150 },
      { id: 'created', label: 'Orders created in Salesforce today', start: 60, broken: 0, patched: 5, fixed: 12 },
    ],
    logs: {
      start: [
        ['INFO', 'orders-createFlow: order WEB-90411, delivery date 03/12/2026'],
        ['ERROR', 'orders-createFlow: SALESFORCE:INVALID_INPUT INVALID_TYPE_ON_FIELD_IN_RECORD: Delivery_Date__c: value not of required type: 03/12/2026'],
      ],
      broken: [
        ['ERROR', 'orders-createFlow: Delivery_Date__c: value not of required type for order WEB-{n}'],
        ['INFO', 'orders-createFlow: order WEB-{n} has no delivery date, created as {id}'],
      ],
      patched: [['INFO', 'orders-createFlow (manual): order WEB-{n} created as {id}']],
      fixed: [['INFO', 'orders-createFlow: order WEB-{n} created as {id}, Delivery_Date__c 2026-12-03']],
    },
    evidence: [
      { title: 'Request body for WEB-90411', text: '{\n  "orderNo": "WEB-90411",\n  "customer": "Bayline Carriers",\n  "deliveryDate": "03/12/2026"\n}' },
      { title: 'Salesforce field Delivery_Date__c', text: 'Type: Date\nAccepted text format in the API: yyyy-MM-dd' },
      { title: 'The mapping in orders-create.xml', text: '%dw 2.0\noutput application/java\n---\n[{\n  Name: payload.orderNo,\n  Delivery_Date__c: payload.deliveryDate\n}]' },
    ],
    quick: {
      options: [
        { label: 'Create the open orders in Salesforce by hand from the web store export', ok: true, note: 'The orders exist in Salesforce and the warehouse can pick them. Every new order with a date still fails, so a person must keep keying them in.', log: [['INFO', 'Support: 11 open orders created by hand'], ['INFO', 'orders-createFlow: no new orders accepted, date format still rejected']] },
        { label: 'Restart orders-sfdc-create', ok: false, note: 'The text 03/12/2026 is not a date for Salesforce, whatever the state of the app.', log: [['INFO', 'Application restarted'], ['ERROR', 'orders-createFlow: Delivery_Date__c: value not of required type']] },
        { label: 'Ask the Salesforce admin to change Delivery_Date__c to a text field', ok: false, note: 'The field feeds reports and date filters. As text it loses both, and sorting by date turns into sorting by characters.' },
      ],
      relapse: 6,
      back: [['ERROR', 'orders-createFlow: Delivery_Date__c: value not of required type for order WEB-{n}']],
    },
    permanent: {
      file: 'src/main/mule/orders-create.xml',
      where: 'Anypoint Studio: the Transform Message before the Salesforce Create of orders-createFlow',
      lang: 'xml',
      before: `<ee:transform doc:name="Order to Order__c">
  <ee:message>
    <ee:set-payload><![CDATA[%dw 2.0
output application/java
---
[{
  Name: payload.orderNo,
  Delivery_Date__c: payload.deliveryDate
}]]]></ee:set-payload>
  </ee:message>
</ee:transform>`,
      options: [
        {
          label: 'Parse the text into a Date with the format dd/MM/yyyy in DataWeave',
          ok: true,
          note: 'The connector gets a real Date and sends it as yyyy-MM-dd. The format is stated once, so 03/12/2026 is the 3rd of December and never the 12th of March. An order without a date maps to null.',
          after: `<ee:transform doc:name="Order to Order__c">
  <ee:message>
    <ee:set-payload><![CDATA[%dw 2.0
output application/java
---
[{
  Name: payload.orderNo,
  Delivery_Date__c: payload.deliveryDate as Date {format: "dd/MM/yyyy"}
}]]]></ee:set-payload>
  </ee:message>
</ee:transform>`,
        },
        {
          label: 'Replace the slashes with dashes in the text',
          ok: false,
          note: 'It builds 03-12-2026, which is still not yyyy-MM-dd. The value stays text, and Salesforce rejects it the same way.',
          after: `<ee:transform doc:name="Order to Order__c">
  <ee:message>
    <ee:set-payload><![CDATA[%dw 2.0
output application/java
---
[{
  Name: payload.orderNo,
  Delivery_Date__c: payload.deliveryDate replace "/" with "-"
}]]]></ee:set-payload>
  </ee:message>
</ee:transform>`,
        },
        {
          label: 'Parse the text as MM/dd/yyyy, the common US format',
          ok: false,
          note: 'The 3rd of December becomes the 12th of March, and the 25th of December fails to parse at all. Days up to 12 give the wrong date without any error.',
          after: `<ee:transform doc:name="Order to Order__c">
  <ee:message>
    <ee:set-payload><![CDATA[%dw 2.0
output application/java
---
[{
  Name: payload.orderNo,
  Delivery_Date__c: payload.deliveryDate as Date {format: "MM/dd/yyyy"}
}]]]></ee:set-payload>
  </ee:message>
</ee:transform>`,
        },
        {
          label: 'Leave Delivery_Date__c out of the record when the create fails',
          ok: false,
          note: 'The order is created, but without the date that the warehouse uses to plan the delivery. The data is lost and no error shows it.',
          after: `<try>
  <salesforce:create config-ref="Salesforce_Config" type="Order__c">
    <salesforce:records>#[payload]</salesforce:records>
  </salesforce:create>
  <error-handler>
    <on-error-continue type="SALESFORCE:INVALID_INPUT">
      <salesforce:create config-ref="Salesforce_Config" type="Order__c">
        <salesforce:records>#[payload map ($ - "Delivery_Date__c")]</salesforce:records>
      </salesforce:create>
    </on-error-continue>
  </error-handler>
</try>`,
        },
      ],
    },
    retest: [
      ['INFO', 'orders-createFlow: order WEB-{n}, delivery date 03/12/2026'],
      ['DEBUG', 'orders-createFlow: Delivery_Date__c typed as Date 2026-12-03'],
      ['INFO', 'orders-createFlow: order created as {id}, 0 rejected today'],
    ],
    second: {
      title: 'Orders from the carrier portal carry a two digit year',
      symptom: 'Web store orders create fine now, but every order that comes from the Bayline Carriers portal fails in the mapping, before it reaches Salesforce.',
      error: 'MULE:EXPRESSION: Cannot coerce String (03/12/26) to Date',
      log: [
        ['INFO', 'orders-createFlow: order WEB-{n} from the web store, delivery date 03/12/2026, created'],
        ['INFO', 'orders-createFlow: order BC-{n} from the carrier portal, delivery date 03/12/26'],
        ['ERROR', 'orders-createFlow: MULE:EXPRESSION Cannot coerce String (03/12/26) to Date, format dd/MM/yyyy'],
      ],
      causes: [
        { label: 'Day and month are swapped again in the mapping.', ok: false },
        { label: 'The Delivery_Date__c field was changed to a date and time field.', ok: false },
        { label: 'The carrier portal sends the year with two digits, and the format dd/MM/yyyy cannot read it.', ok: true },
        { label: 'The web store began to send the date in ISO form.', ok: false },
      ],
      fixWhere: 'src/main/mule/orders-create.xml: the Transform Message before the Salesforce Create of orders-createFlow',
      fix: [
        {
          label: 'Use dd/MM/yy for every order',
          ok: false,
          note: 'The web store sends four digit years, and now those fail to parse. The problem moves to the other source.',
          log: [['ERROR', 'orders-createFlow: Cannot coerce String (03/12/2026) to Date, format dd/MM/yy']],
        },
        {
          label: 'Choose the format by the length of the text, dd/MM/yy for 8 characters and dd/MM/yyyy for 10, and answer 400 for any other length',
          ok: true,
          note: 'Both sources parse to the same Date. A text that fits neither format is refused with a clear message and never guessed.',
          log: [['INFO', 'orders-createFlow: order BC-{n}, 03/12/26 read as 2026-12-03, created as {id}']],
        },
        {
          label: 'Catch the error and use today as the delivery date',
          ok: false,
          note: 'Orders are created, but with a date the customer never chose. The warehouse plans the wrong day and nothing shows it.',
          log: [['WARN', 'orders-createFlow: order BC-{n} created with delivery date of today']],
        },
        {
          label: 'Ask the portal team to send four digit years',
          ok: false,
          note: 'The portal belongs to the partner, and the change takes weeks. The orders fail until then.',
          log: [['ERROR', 'orders-createFlow: order BC-{n} failed, portal still sends 2 digit years']],
        },
      ],
      deployed: [['INFO', 'orders-createFlow: web store and portal dates both read, 0 rejected today']],
      lesson: 'The first fix named one format for one sender. It worked for the data in the test and failed for a second sender with a different habit. Next time, ask who else sends this field and in which form.',
    },
    cause: 'The flow passed the date as text in the ERP format, and the Salesforce Date field accepts only yyyy-MM-dd. Orders without a date hid the problem until a required date field made every order carry one.',
    runbook: {
      quick: 'Create the open orders by hand from the web store export.',
      permanent: 'Map every date and datetime to a typed value in DataWeave with an explicit format (as Date {format: "dd/MM/yyyy"}) before the Salesforce operation.',
      where: ['src/main/mule/orders-create.xml: the Transform Message before salesforce:create in orders-createFlow'],
      prevent: ['Test every mapping with a date whose day is above 12, so a swapped day and month shows up', 'Write the source date format next to the field in the interface contract'],
    },
  },

  {
    id: 'salesforce-record-type-id-hardcoded',
    title: 'A record type id copied from the sandbox fails in production',
    severity: 'P2',
    error: 'SALESFORCE:INVALID_INPUT: INVALID_CROSS_REFERENCE_KEY: invalid cross reference id (RecordTypeId 012Dev000000AbCD)',
    symptom: 'New partner accounts are created fine in the dev sandbox. The first deployment to production fails on every account.',
    story:
      'partners-sfdc-create makes a Salesforce account for every new Bayline Carriers partner of Brightmart, with the record type Carrier_Partner. The developer copied the 18 character id of that record type from the dev sandbox into the DataWeave mapping. Record type ids differ in every org, so production does not know that id. The same mapping would also break after a new sandbox is created.',
    app: 'partners-sfdc-create',
    flow: {
      name: 'partners-createFlow',
      steps: [
        ['src', 'Anypoint MQ Subscriber', 'new-partners queue'],
        ['map', 'Transform Message', 'partner to Account, fixed RecordTypeId'],
        ['sfdc', 'Salesforce Create', 'Account'],
      ],
      handler: ['On Error Propagate', 'ANY: message goes back to the queue'],
      after: [
        ['src', 'Anypoint MQ Subscriber', 'new-partners queue'],
        ['rt', 'Salesforce Query', 'RecordType by DeveloperName, kept after the first read'],
        ['map', 'Transform Message', 'partner to Account, RecordTypeId from the query'],
        ['sfdc', 'Salesforce Create', 'Account'],
      ],
    },
    failAt: 'sfdc',
    metrics: [
      { id: 'queue', label: 'Partners waiting in new-partners', start: 38, broken: 4, patched: -6, fixed: -42 },
      { id: 'created', label: 'Partner accounts created today', start: 0, broken: 0, patched: 3, fixed: 6 },
    ],
    logs: {
      start: [
        ['INFO', 'partners-createFlow: partner BC-2210 read from new-partners'],
        ['ERROR', 'partners-createFlow: SALESFORCE:INVALID_INPUT INVALID_CROSS_REFERENCE_KEY: invalid cross reference id (RecordTypeId 012Dev000000AbCD)'],
      ],
      broken: [
        ['ERROR', 'partners-createFlow: INVALID_CROSS_REFERENCE_KEY for partner BC-{n}, message returned to the queue'],
      ],
      patched: [['INFO', 'partners-createFlow: partner BC-{n} created as {id}, record type from the hotfix']],
      fixed: [['INFO', 'partners-createFlow: partner BC-{n} created as {id}, record type Carrier_Partner looked up as 012Prod000000XyZ']],
    },
    evidence: [
      { title: 'Record type Carrier_Partner of Account in each org', text: 'Dev sandbox:  012Dev000000AbCD\nUAT sandbox:  012Uat000000MnOP\nProduction:   012Prod000000XyZ' },
      { title: 'The mapping in partners-create.xml', text: '%dw 2.0\noutput application/java\n---\n[{\n  Name: payload.partnerName,\n  RecordTypeId: "012Dev000000AbCD"\n}]' },
      { title: 'Salesforce response', text: '[{"message":"invalid cross reference id","errorCode":"INVALID_CROSS_REFERENCE_KEY","fields":["RecordTypeId"]}]' },
    ],
    quick: {
      options: [
        { label: 'Hotfix the production build with the production record type id', ok: true, note: 'The accounts are created and the queue drains. The next deployment from the repository brings back the dev id, and every new sandbox needs another edit.', log: [['INFO', 'Hotfix 1.0.1 deployed with RecordTypeId 012Prod000000XyZ'], ['INFO', 'partners-createFlow: new-partners queue draining']] },
        { label: 'Restart partners-sfdc-create', ok: false, note: 'The id in the mapping does not exist in production. A restart reads the same id.', log: [['INFO', 'Application restarted'], ['ERROR', 'partners-createFlow: INVALID_CROSS_REFERENCE_KEY for partner BC-{n}']] },
        { label: 'Ask the Salesforce admin to give the production record type the dev id', ok: false, note: 'Salesforce makes record type ids. No admin can set one.' },
      ],
      relapse: 7,
      back: [['INFO', 'partners-createFlow: release 1.1.0 deployed from the repository'], ['ERROR', 'partners-createFlow: INVALID_CROSS_REFERENCE_KEY for partner BC-{n}']],
    },
    permanent: {
      file: 'src/main/mule/partners-create.xml',
      where: 'Anypoint Studio: the Transform Message of partners-createFlow, and a query before it',
      lang: 'xml',
      before: `<ee:transform doc:name="Partner to Account">
  <ee:message>
    <ee:set-payload><![CDATA[%dw 2.0
output application/java
---
[{
  Name: payload.partnerName,
  RecordTypeId: "012Dev000000AbCD"
}]]]></ee:set-payload>
  </ee:message>
</ee:transform>`,
      options: [
        {
          label: 'Query the record type by DeveloperName and use the id the org returns',
          ok: true,
          note: 'The developer name Carrier_Partner is the same in every org, and the id comes from the org the app runs against. The same build works in dev, UAT, production and in any new sandbox. The id is read once and kept.',
          after: `<salesforce:query config-ref="Salesforce_Config" target="recordTypeId"
    targetValue="#[payload[0].Id]">
  <salesforce:salesforce-query>SELECT Id FROM RecordType WHERE SobjectType = 'Account' AND DeveloperName = 'Carrier_Partner'</salesforce:salesforce-query>
</salesforce:query>
<ee:transform doc:name="Partner to Account">
  <ee:message>
    <ee:set-payload><![CDATA[%dw 2.0
output application/java
---
[{
  Name: payload.partnerName,
  RecordTypeId: vars.recordTypeId
}]]]></ee:set-payload>
  </ee:message>
</ee:transform>`,
        },
        {
          label: 'Move the id to a property and set a different value in each environment',
          ok: false,
          note: 'The app works in production after someone sets the property. The id is still copied by hand, and it breaks again at the next sandbox refresh or in a new sandbox.',
          after: `<ee:transform doc:name="Partner to Account">
  <ee:message>
    <ee:set-payload><![CDATA[%dw 2.0
output application/java
---
[{
  Name: payload.partnerName,
  RecordTypeId: p("sfdc.carrierRecordTypeId")
}]]]></ee:set-payload>
  </ee:message>
</ee:transform>`,
        },
        {
          label: 'Create the account without a record type',
          ok: false,
          note: 'The create works, but the account gets the default record type. The page layouts, picklists and approval rules of Carrier_Partner are missing.',
          after: `<ee:transform doc:name="Partner to Account">
  <ee:message>
    <ee:set-payload><![CDATA[%dw 2.0
output application/java
---
[{
  Name: payload.partnerName
}]]]></ee:set-payload>
  </ee:message>
</ee:transform>`,
        },
        {
          label: 'Retry the create three times',
          ok: false,
          note: 'The id is wrong on every attempt. Three more calls are refused for each partner, and the message still goes back to the queue.',
          after: `<until-successful maxRetries="3" millisBetweenRetries="2000">
  <salesforce:create config-ref="Salesforce_Config" type="Account">
    <salesforce:records>#[payload]</salesforce:records>
  </salesforce:create>
</until-successful>`,
        },
      ],
    },
    retest: [
      ['INFO', 'partners-createFlow: partner BC-{n} read from new-partners'],
      ['DEBUG', 'partners-createFlow: RecordType Carrier_Partner resolved to 012Prod000000XyZ and kept'],
      ['INFO', 'partners-createFlow: 38 partner accounts created, 0 INVALID_CROSS_REFERENCE_KEY'],
    ],
    second: {
      title: 'The partner region is not a value of the record type picklist',
      symptom: 'Partner accounts are created in production now, but those of Nordic partners fail. All other partners go through.',
      error: 'SALESFORCE:INVALID_INPUT: INVALID_OR_NULL_FOR_RESTRICTED_PICKLIST: bad value for restricted picklist field: Region__c: Nordic',
      log: [
        ['DEBUG', 'partners-createFlow: RecordType Carrier_Partner resolved and kept, partner BC-{n} region Nordic'],
        ['ERROR', 'partners-createFlow: INVALID_OR_NULL_FOR_RESTRICTED_PICKLIST on Region__c, value Nordic'],
        ['INFO', 'Salesforce: record type Carrier_Partner allows Region__c values North, South, East, West'],
      ],
      causes: [
        { label: 'The record type Carrier_Partner limits Region__c to four values, and the partner system sends Nordic, which is not one of them.', ok: true },
        { label: 'The record type id is wrong again in production.', ok: false },
        { label: 'The integration user has no access to the field Region__c.', ok: false },
        { label: 'The query for the record type returns two rows and the flow takes a wrong one.', ok: false },
      ],
      fixWhere: 'src/main/mule/partners-create.xml: the Transform Message of partners-createFlow, and a region lookup table in config/regions.yaml',
      fix: [
        {
          label: 'Make Region__c an unrestricted picklist in Setup',
          ok: false,
          note: 'Any typo is then accepted as a region, and reports show many near equal values. It weakens the data of every other system.',
          log: [['WARN', 'Salesforce: Region__c now holds 14 distinct values']],
        },
        {
          label: 'Send Region__c empty when the value is unknown',
          ok: false,
          note: 'The account is created but without a region, and the territory rules cannot route it.',
          log: [['WARN', 'partners-createFlow: partner BC-{n} created with empty Region__c']],
        },
        {
          label: 'Map the partner region code to a record type value with a lookup table in a property file, and send unknown codes to a rejects queue',
          ok: true,
          note: 'Nordic maps to North, and a code that has no entry is parked for review. The table is data, so a new region needs no code change.',
          log: [['INFO', 'partners-createFlow: region Nordic mapped to North, partner BC-{n} created as {id}']],
        },
        {
          label: 'Retry the create three times',
          ok: false,
          note: 'The value is not allowed on any try. Three more calls are refused for each Nordic partner.',
          log: [['ERROR', 'partners-createFlow: INVALID_OR_NULL_FOR_RESTRICTED_PICKLIST on Region__c, retry 3']],
        },
      ],
      deployed: [['INFO', 'partners-createFlow: 6 Nordic partners created with Region__c North']],
      lesson: 'A correct record type switches on the rules of that record type, such as restricted picklists. The wrong id never got that far, so these rules were never tested. Next time, test with each value the partner system can send.',
    },
    cause: 'The record type id was copied from the dev sandbox into the mapping. Ids are made per org, so production, UAT and every new sandbox have different ones for the same record type.',
    runbook: {
      quick: 'Hotfix the deployed build with the record type id of the target org.',
      permanent: 'Never copy ids between orgs. Query RecordType by SobjectType and DeveloperName with salesforce:query, keep the id, and use it in the mapping.',
      where: ['src/main/mule/partners-create.xml: the query and the Transform Message of partners-createFlow'],
      prevent: ['Search every mapping for 15 and 18 character Salesforce ids before a release', 'Run the release candidate in UAT, which has different ids from dev'],
    },
  },

  {
    id: 'salesforce-nested-null-children',
    title: 'Accounts without contacts break the mapping of a nested query',
    severity: 'P2',
    error: 'MULE:EXPRESSION: You called the function \'map\' with these arguments: 1: Null (null) 2: Function',
    symptom: 'The nightly account export stops at the first account that has no contacts. The accounts after it are never exported.',
    story:
      'accounts-export reads Brightmart accounts and their contacts with one Salesforce query, SELECT Id, Name, (SELECT Id, Email FROM Contacts) FROM Account, and writes a file for Bayline Carriers. For an account with contacts, Salesforce returns the contact list inside a records field. For an account with none, it returns null in place of an empty list. The mapping calls map on that field, and map on null fails the whole run.',
    app: 'accounts-export',
    flow: {
      name: 'accounts-exportFlow',
      steps: [
        ['src', 'Scheduler', 'every night 03:00'],
        ['sfdc', 'Salesforce Query', 'Account with a Contacts sub query'],
        ['map', 'Transform Message', 'accounts and contacts to CSV rows'],
        ['file', 'SFTP Write', 'accounts-2026-12-02.csv'],
      ],
      handler: ['On Error Propagate', 'ANY'],
      after: [
        ['src', 'Scheduler', 'every night 03:00'],
        ['sfdc', 'Salesforce Query', 'Account with a Contacts sub query'],
        ['map', 'Transform Message', 'null contacts treated as an empty list'],
        ['file', 'SFTP Write', 'accounts-2026-12-02.csv'],
      ],
    },
    failAt: 'map',
    metrics: [
      { id: 'exported', label: 'Accounts in last night file', start: 0, broken: 0, patched: 40000, fixed: 52000, max: 52000 },
      { id: 'failedruns', label: 'Failed export runs this week', start: 4, broken: 0.1, patched: -2, fixed: -4 },
    ],
    logs: {
      start: [
        ['INFO', 'accounts-exportFlow: 52000 accounts read, 31200 hold a Contacts list'],
        ['ERROR', 'accounts-exportFlow: MULE:EXPRESSION You called the function \'map\' with these arguments: 1: Null (null) 2: Function'],
      ],
      broken: [
        ['ERROR', 'accounts-exportFlow: account 001{id} has Contacts null, export stopped'],
      ],
      patched: [['INFO', 'accounts-exportFlow (filtered run): 40000 accounts with contacts exported']],
      fixed: [['INFO', 'accounts-exportFlow: 52000 accounts exported, 20800 without contacts']],
    },
    evidence: [
      { title: 'Query result for an account with contacts', text: '{\n  "Id": "001A",\n  "Name": "Bayline Carriers",\n  "Contacts": {\n    "totalSize": 2,\n    "done": true,\n    "records": [{"Id": "003A", "Email": "ops@baylinecarriers.example.com"}]\n  }\n}' },
      { title: 'Query result for an account without contacts', text: '{\n  "Id": "001B",\n  "Name": "Brightmart Depot 14",\n  "Contacts": null\n}' },
      { title: 'The mapping in accounts-export.xml', text: '%dw 2.0\noutput application/csv\n---\npayload flatMap (a) -> a.Contacts.records map (c) -> {\n  account: a.Name,\n  email: c.Email\n}' },
    ],
    quick: {
      options: [
        { label: 'Run the export once with a query that only returns accounts that have contacts', ok: true, note: 'The file is complete for those accounts and the partner has its data. The 20,800 accounts without contacts are missing, and the nightly flow still fails at the first of them.', log: [['INFO', 'accounts-exportFlow (filtered run): 40000 accounts with contacts exported'], ['INFO', 'accounts-2026-12-02.csv written to the partner folder']] },
        { label: 'Restart accounts-export and run it again', ok: false, note: 'The account without contacts is still in the data. The run stops at the same account.', log: [['INFO', 'Application restarted'], ['ERROR', 'accounts-exportFlow: MULE:EXPRESSION map called on Null']] },
        { label: 'Ask the Salesforce admin to add a contact to every account', ok: false, note: 'It invents data to hide a gap in the mapping. A new account without contacts breaks the run again tomorrow.' },
      ],
      relapse: 6,
      back: [['ERROR', 'accounts-exportFlow: account 001{id} has Contacts null, export stopped']],
    },
    permanent: {
      file: 'src/main/mule/accounts-export.xml',
      where: 'Anypoint Studio: the Transform Message of accounts-exportFlow',
      lang: 'xml',
      before: `<ee:transform doc:name="Accounts and contacts to CSV rows">
  <ee:message>
    <ee:set-payload><![CDATA[%dw 2.0
output application/csv
---
payload flatMap (a) -> a.Contacts.records map (c) -> {
  account: a.Name,
  email: c.Email
}]]]></ee:set-payload>
  </ee:message>
</ee:transform>`,
      options: [
        {
          label: 'Default the Contacts list to an empty list and keep one row for an account without contacts',
          ok: true,
          note: 'A null Contacts becomes an empty list, so map has something to run over. An account without contacts still gets one row with an empty email, so no account is lost from the file.',
          after: `<ee:transform doc:name="Accounts and contacts to CSV rows">
  <ee:message>
    <ee:set-payload><![CDATA[%dw 2.0
output application/csv
---
payload flatMap (a) -> do {
  var contacts = (a.Contacts.records default [])
  ---
  if (isEmpty(contacts))
    [{ account: a.Name, email: "" }]
  else
    contacts map (c) -> { account: a.Name, email: c.Email }
}]]]></ee:set-payload>
  </ee:message>
</ee:transform>`,
        },
        {
          label: 'Filter out the accounts where Contacts is null before the mapping',
          ok: false,
          note: 'The run completes, but 20,800 accounts are missing from the file and nothing says so. The partner counts the rows and finds fewer accounts than yesterday.',
          after: `<ee:transform doc:name="Accounts and contacts to CSV rows">
  <ee:message>
    <ee:set-payload><![CDATA[%dw 2.0
output application/csv
---
payload filter ($.Contacts != null) flatMap (a) -> a.Contacts.records map (c) -> {
  account: a.Name,
  email: c.Email
}]]]></ee:set-payload>
  </ee:message>
</ee:transform>`,
        },
        {
          label: 'Query FROM Contact instead and read the account name from the parent',
          ok: false,
          note: 'The query returns only contacts, so an account without contacts has no row. The shape of the file changes, and the account list is shorter again.',
          after: `<salesforce:query config-ref="Salesforce_Config">
  <salesforce:salesforce-query>SELECT Id, Email, Account.Name FROM Contact</salesforce:salesforce-query>
</salesforce:query>`,
        },
        {
          label: 'Wrap the transform in a Try scope that continues on an error',
          ok: false,
          note: 'One error drops the whole payload in one go, not one account. The file is empty or half written and the run still reports success.',
          after: `<try>
  <ee:transform doc:name="Accounts and contacts to CSV rows">
    <ee:message>
      <ee:set-payload><![CDATA[%dw 2.0
output application/csv
---
payload flatMap (a) -> a.Contacts.records map (c) -> {
  account: a.Name,
  email: c.Email
}]]]></ee:set-payload>
    </ee:message>
  </ee:transform>
  <error-handler>
    <on-error-continue type="MULE:EXPRESSION">
      <set-payload value="#[[]]"/>
    </on-error-continue>
  </error-handler>
</try>`,
        },
      ],
    },
    retest: [
      ['INFO', 'accounts-exportFlow: 52000 accounts read, 20800 with Contacts null'],
      ['DEBUG', 'accounts-exportFlow: Contacts null treated as an empty list'],
      ['INFO', 'accounts-exportFlow: 52000 accounts written to accounts-2026-12-02.csv, 0 mapping errors'],
    ],
    second: {
      title: 'Accounts with many contacts are cut off at 200 contacts in the file',
      symptom: 'The export runs to the end now, but the partner sees only 200 contacts for the largest accounts. Bayline Carriers has 3,014 contacts in Salesforce.',
      error: 'No error: the sub query returns 200 child rows per account and marks the rest as not done',
      log: [
        ['INFO', 'accounts-exportFlow: 52000 accounts written, 0 mapping errors'],
        ['DEBUG', 'accounts-exportFlow: account 001A Contacts totalSize 3014, records 200, done false'],
        ['WARN', 'accounts-exportFlow: 61 accounts have Contacts done false, 2800 to 3000 rows each not in the file'],
      ],
      causes: [
        { label: 'Accounts with null Contacts break the mapping again.', ok: false },
        { label: 'The SFTP write cuts the file after a size limit.', ok: false },
        { label: 'A sub query returns only the first 200 child rows of an account, and the rest are marked done false but are never read.', ok: true },
        { label: 'The partner filters out accounts with many contacts.', ok: false },
      ],
      fixWhere: 'src/main/mule/accounts-export.xml: the Transform Message and a query on Contact in accounts-exportFlow',
      fix: [
        {
          label: 'For an account whose Contacts.done is false, read its contacts with a salesforce:query on Contact by AccountId and add those rows',
          ok: true,
          note: 'The sub query gives the first 200 rows and the flag. A direct query on Contact by account reads all the others, so the large accounts are complete.',
          log: [['INFO', 'accounts-exportFlow: 61 large accounts completed with 168000 more contacts']],
        },
        {
          label: 'Add LIMIT 5000 to the sub query',
          ok: false,
          note: 'A sub query returns 200 rows a page whatever the limit. The limit can only make the result smaller.',
          log: [['WARN', 'accounts-exportFlow: Contacts records 200, done false, limit ignored']],
        },
        {
          label: 'Query FROM Contact only and read the account name from the parent',
          ok: false,
          note: 'The accounts without contacts leave the file again, and the 20,800 missing accounts come back as a new problem.',
          log: [['WARN', 'accounts-exportFlow: 20800 accounts missing from the file']],
        },
        {
          label: 'Wrap the SFTP write in until-successful with 3 retries',
          ok: false,
          note: 'The write works every time. The missing rows were never in the data it received.',
          log: [['INFO', 'accounts-exportFlow: file written on the first try, 61 accounts still cut off']],
        },
      ],
      deployed: [['INFO', 'accounts-exportFlow: 61 accounts read beyond 200 contacts, file complete']],
      lesson: 'A run that fails loudly gets fixed. A run that ends with a quiet limit hides until someone compares the numbers. Next time, compare the totals in the output with totalSize from the source, not only the count of accounts.',
    },
    cause: 'For an account without child records, Salesforce returns null in the sub query field, not an empty list. The mapping called map on it, and one such account stopped the run. It passed testing because the test accounts all had contacts.',
    runbook: {
      quick: 'Run a filtered export for the accounts that have contacts so the partner gets most of the data.',
      permanent: 'Read a sub query list with (a.Contacts.records default []) and decide what an empty list means in the output, in place of dropping the account.',
      where: ['src/main/mule/accounts-export.xml: the Transform Message of accounts-exportFlow'],
      prevent: ['Test every nested query mapping with a parent that has no children', 'Compare the number of accounts in the file with the count in the query'],
    },
  },
]
