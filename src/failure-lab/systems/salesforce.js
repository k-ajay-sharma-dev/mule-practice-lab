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
      'accounts-sfdc-sync sends every changed customer account from the Pelican Wholesale ERP to Salesforce. It loops over the changed accounts and upserts them one at a time. Tonight a new price list touched 60,000 accounts. At 01:40 the org reached its 24 hour limit of 100,000 API requests. Since then every call fails, and the web store integration that shares the org fails too.',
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
      'contacts-sfdc-load loads about 30,000 contacts a night for Northwind Supplies. It cuts the list into chunks of 200 and creates them in a Parallel For Each with 8 threads. Bayline Carriers has 3,000 contacts, so its contacts land in many chunks at once. Every contact insert locks the parent account, and the parallel chunks wait on each other until Salesforce gives up.',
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
      { title: 'SELECT AccountId, COUNT(Id) FROM Contact load file, top 3', text: 'Bayline Carriers   3,014\nPelican Wholesale  1,220\nNorthwind Depot      640\nall others            <40 each' },
      { title: 'Salesforce: failed rows by parent', text: 'UNABLE_TO_LOCK_ROW  4,800 rows\n  Bayline Carriers   3,010\n  Pelican Wholesale  1,190\n  other              600' },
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
      'customers-sfdc-sync creates a Salesforce account for every new Pelican Wholesale customer. The create sits in until-successful with 3 retries. Last week the sales team added an Apex trigger that makes a save take up to 40 seconds. The connector gives up after 30 seconds and retries, but Salesforce had saved the first create. Sales found 37 duplicate accounts this morning.',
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
      'accounts-sfdc-extract reads the accounts changed since the last run from Salesforce every hour and upserts them into the Northwind Supplies data warehouse. When sales merges two accounts, Salesforce deletes the loser. The finance team found 1,240 accounts that are gone in Salesforce but still active in the warehouse, with their orders counted twice.',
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
    cause: 'The JWT bearer flow logs in as the user named in principal, and that user must be active and approved for the connected app. The principal was a person\'s user, typed into the XML. When the person left, the user was deactivated and Salesforce refused every token.',
    runbook: {
      quick: 'Ask the Salesforce admin to reactivate the user for a short time, and have the ticket tool resend the failed cases.',
      permanent: 'Create a dedicated integration user, assign it the permission set of the connected app (Admin approved users are pre-authorized), and read principal, keystore and endpoints from properties per environment.',
      where: ['src/main/mule/global.xml: salesforce:jwt-connection of Salesforce_Config', 'src/main/resources/config/prod.yaml and secure properties', 'Salesforce Setup: the connected app policies and permission set'],
      prevent: ['Never use a person\'s login for an integration; keep a list of integration users outside the access review', 'Alert on the first invalid_grant and track the certificate expiry date'],
    },
  },
]
