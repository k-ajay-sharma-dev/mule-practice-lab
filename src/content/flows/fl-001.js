import { design, flow, handler, route, router, scope, source, step } from '../../flow/dsl.js'

export default {
  id: 'fl-001',
  category: 'flows',
  title: 'SFTP CSV to Salesforce Upsert',
  level: 'INTERMEDIATE',
  tags: ['myproject', 'sftp', 'salesforce', 'batch', 'csv'],
  estMinutes: 25,
  flowChecks: [
    { label: 'Triggered by an SFTP listener on the inbound folder', rule: { type: 'source', component: 'sftp-listener' } },
    { label: 'Large files are processed with a Batch Job', rule: { type: 'exists', component: 'batch-job' } },
    {
      label: 'Rows are validated inside a batch step (Validate or Raise Error)',
      rule: { type: 'inside', component: ['validation', 'raise-error'], within: 'batch-job' },
    },
    {
      label: 'Rows are validated before they are upserted',
      rule: { type: 'before', first: ['validation', 'raise-error'], then: 'sf-upsert' },
    },
    {
      label: 'Failed rows do not stop the job, so every row is counted (Max failed records -1)',
      rule: {
        type: 'any',
        rules: [
          { type: 'exists', component: 'batch-job', where: { maxFailedRecords: -1 } },
          { type: 'exists', component: 'batch-job', where: { maxFailedRecords: { gte: 50000 } } },
        ],
      },
    },
    {
      label: 'Salesforce Upsert runs inside a Batch Aggregator (bulk chunks)',
      rule: { type: 'inside', component: 'sf-upsert', within: 'batch-aggregator' },
    },
    {
      label: 'Upsert targets Contact and is keyed on the External_Id__c field',
      rule: { type: 'exists', component: 'sf-upsert', where: { objectType: 'Contact', externalIdField: 'External_Id__c' } },
    },
    {
      label: 'The upsert step accepts only rows that passed (NO_FAILURES)',
      rule: { type: 'inside', component: 'sf-upsert', within: 'batch-job', routeWhere: { acceptPolicy: { is: 'NO_FAILURES' } } },
    },
    {
      label: 'Failed rows are collected for the attachment in a step that accepts ONLY_FAILURES (for example Object Store: Store or Database Insert)',
      rule: {
        type: 'inside',
        component: ['os-store', 'db-insert', 'db-bulk-insert', 'file-write', 'sftp-write', 'vm-publish', 'mq-publish', 'jms-publish'],
        within: 'batch-job',
        routeWhere: { acceptPolicy: { is: 'ONLY_FAILURES' } },
      },
    },
    {
      label: 'Summary email is sent once, from the batch job On Complete phase',
      rule: { type: 'inside', component: 'email-send', within: 'batch-job', inSlot: 'onComplete' },
    },
    {
      label: 'The file is moved to /archive after the batch job, on the main path',
      rule: { type: 'before', first: 'batch-job', then: 'sftp-move', thenWhere: { targetPath: 'archive' }, outside: true },
    },
    {
      label: 'A flow-level error handler moves a failed file to /error',
      rule: { type: 'inside', component: 'sftp-move', where: { targetPath: 'error' }, within: ['on-error-propagate', 'on-error-continue'] },
    },
  ],
  simulation: {
    systems: {
      files: {
        '/inbound/contacts/contacts-2026-11-12.csv':
          'externalId,firstName,lastName,email\nC-1001,Asha,Patel,asha.patel@example.com\nC-1002,Tom,Reyes,tom.reyes@example.com\nC-1003,Lena,Fischer,lena.fischer@example.com',
      },
    },
    tests: [
      {
        name: 'A clean file is imported',
        about: 'Every row is valid. The ops team gets one summary and the file goes to /archive.',
        trigger: { file: { path: '/inbound/contacts/contacts-2026-11-12.csv' } },
        expect: {
          noError: true,
          emails: [{ count: 1 }],
          connector: [
            { type: 'sf-upsert', settings: { objectType: 'Contact', externalIdField: 'External_Id__c' }, has: [{ externalId: 'C-1001' }], min: 1 },
            { type: 'sf-upsert', has: [{ externalId: 'C-1003' }], min: 1 },
          ],
          files: { '/archive/contacts-2026-11-12.csv': { exists: true }, '/inbound/contacts/contacts-2026-11-12.csv': { exists: false }, '/error/contacts-2026-11-12.csv': { exists: false } },
        },
      },
      {
        name: 'Some rows are invalid',
        about: 'One row has a bad email and one has no externalId. The job still finishes, sends one summary and archives the file.',
        trigger: { file: { path: '/inbound/contacts/contacts-2026-11-12.csv' } },
        overrides: {
          systems: {
            files: {
              '/inbound/contacts/contacts-2026-11-12.csv':
                'externalId,firstName,lastName,email\nC-1001,Asha,Patel,asha.patel@example.com\nC-1002,Tom,Reyes,tom.reyes.example.com\n,Lena,Fischer,lena.fischer@example.com\nC-1004,Ravi,Kumar,ravi.kumar@example.com',
            },
          },
        },
        expect: {
          noError: true,
          emails: [{ count: 1 }],
          connector: [
            { type: 'sf-upsert', settings: { objectType: 'Contact', externalIdField: 'External_Id__c' }, has: [{ externalId: 'C-1001' }, { externalId: 'C-1004' }], min: 1 },
            { type: 'sf-upsert', has: [{ externalId: 'C-1002' }], count: 0 },
            { type: 'sf-upsert', has: [{ firstName: 'Lena' }], count: 0 },
          ],
          files: { '/archive/contacts-2026-11-12.csv': { exists: true }, '/error/contacts-2026-11-12.csv': { exists: false } },
        },
      },
      {
        name: 'Salesforce rejects the upsert',
        about: 'The bulk upsert fails for the whole chunk. Those rows count as failed, and the job still sends one summary and archives the file.',
        trigger: { file: { path: '/inbound/contacts/contacts-2026-11-12.csv' } },
        overrides: { systems: { calls: { 'sf-upsert': { fault: { type: 'SALESFORCE:CONNECTIVITY', description: 'Unable to reach the Salesforce bulk API' } } } } },
        expect: {
          noError: true,
          emails: [{ count: 1 }],
          files: { '/archive/contacts-2026-11-12.csv': { exists: true }, '/error/contacts-2026-11-12.csv': { exists: false } },
        },
      },
    ],
  },
  referenceFlow: design(
    flow(
      'contacts-sftp-import',
      source('sftp-listener', { directory: '/inbound/contacts', matcher: '*.csv', postAction: 'none' }),
      [
        step('set-variable', { variableName: 'filePath', value: '#[attributes.path]' }),
        step('transform', { script: '%dw 2.0\ninput payload application/csv\noutput application/java\n---\npayload' }),
        router(
          'batch-job',
          { jobName: 'contacts-import', blockSize: 100, maxFailedRecords: -1 },
          [
            route({ name: 'validate-row', acceptPolicy: 'NO_FAILURES' }, [
              step('validation', { check: 'is-email', expression: '#[payload.email]', message: 'Invalid email' }),
              step('validation', { check: 'is-not-blank-string', expression: '#[payload.externalId]', message: 'Missing externalId' }),
            ]),
            route({ name: 'upsert-contacts', acceptPolicy: 'NO_FAILURES' }, [
              scope('batch-aggregator', { size: 200 }, [
                step('sf-upsert', { objectType: 'Contact', externalIdField: 'External_Id__c' }),
              ]),
            ]),
            route({ name: 'collect-failures', acceptPolicy: 'ONLY_FAILURES' }, [
              step('os-store', { key: '#[uuid()]', value: '#[payload]' }),
            ]),
          ],
          {
            onComplete: [
              step('transform', {
                script:
                  '%dw 2.0\noutput text/plain\n---\n"Processed: " ++ (payload.processedRecords as String) ++ ", failed: " ++ (payload.failedRecords as String)',
              }),
              step('email-send', { toAddresses: 'ops@example.com', subject: 'Contact import summary' }),
            ],
          },
        ),
        step('sftp-move', { sourcePath: '#[vars.filePath]', targetPath: '/archive' }),
      ],
      [
        handler('on-error-propagate', { type: 'ANY' }, [
          step('sftp-move', { sourcePath: '#[vars.filePath]', targetPath: '/error' }),
          step('logger', { level: 'ERROR', message: '#[error.description]' }),
        ]),
      ],
    ),
  ),
  description: `
A supplier drops a CSV of contacts (5,000 to 50,000 rows) on SFTP every night in \`/inbound/contacts/\`. The columns are \`externalId\`, \`firstName\`, \`lastName\` and \`email\`.

**Requirements**
- Pick up each new file once; move it to \`/archive/\` on success, \`/error/\` on failure.
- Validate each row (email format, mandatory \`externalId\`).
- Upsert valid rows to Salesforce \`Contact\` on \`External_Id__c\`, in bulk chunks rather than one call per row.
- A bad row, or a chunk that Salesforce rejects, must not stop the run: every row is counted as processed or failed, and the file is still archived.
- Email a summary (processed / failed counts) to the ops team; attach failed rows as CSV.

**What each system sends back**
- The SFTP listener gives the file content as the payload (CSV text) and the file details in \`attributes\`: \`attributes.path\` is the full path, for example \`/inbound/contacts/contacts-2026-11-12.csv\`, and \`attributes.fileName\` is the name. Keep the path in a variable, because the payload changes later.
- Salesforce Upsert answers with one result per record. The flow does not need it.
- In On Complete the payload is the batch job result, with the counts in \`payload.processedRecords\` and \`payload.failedRecords\`.

**What failures look like**
- A row that fails a Validation check raises a \`VALIDATION\` error. Inside a batch step it becomes a failed record, not a flow error.
- When Salesforce cannot be reached, the upsert raises \`SALESFORCE:CONNECTIVITY\`. Inside the Batch Aggregator every record of that chunk becomes a failed record. With Max failed records -1 the job goes on, sends one summary and the file is still archived.

**Design the flow(s):** sources, processors, scopes, error handling, and where DataWeave is used.
`,
  answerTemplate: `## Trigger

## Processing

## Salesforce upsert

## Error handling and file moves

## Summary email
`,
  keyPoints: [
    'SFTP On New or Updated File with a post-action (move/rename) or explicit Move operation to avoid re-processing.',
    'Batch Job (or streaming) for 50k rows instead of loading everything in memory.',
    'Validation in a batch step with an accept policy, or filter into valid/invalid sets with DataWeave.',
    'Salesforce Upsert in a Batch Aggregator (chunks up to 200) on External_Id__c.',
    'On Complete phase builds the summary from batch result counts and sends the email.',
    'Failed rows collected and written as CSV attachment; file moved to /error/ on job-level failure.',
  ],
  solution: `
1. **Trigger:** SFTP *On New or Updated File* on \`/inbound/contacts/\`, matcher \`*.csv\`, with *Auto delete* off. Stream the content (repeatable file-store stream).
2. **Parse:** DataWeave reads the CSV (\`input payload application/csv\`) and maps rows to objects.
3. **Batch Job**
   - *Step 1, Validate:* check email regex and \`externalId\`; invalid records raise an error and become failed records. Set \`maxFailedRecords="-1"\` so the job keeps going: by default it stops at the first failed record.
   - *Step 2, Upsert* (accept \`NO_FAILURES\`): **Batch Aggregator size 200** → Salesforce *Upsert* \`Contact\` on \`External_Id__c\`.
   - *Step 3, Collect failures* (accept \`ONLY_FAILURES\`): append failed rows to an Object Store / temp file.
   - *On Complete:* build the summary from the batch result counts (\`payload.processedRecords\`, \`payload.failedRecords\`), generate the failures CSV, send via Email connector.
4. **File handling:** after the job is dispatched, move the file to \`/archive/\`; a flow-level On Error Propagate moves it to \`/error/\` and alerts if parsing fails.
5. **Idempotency:** the file move prevents double pick-up; Salesforce upsert on an external ID makes reruns safe.
`,
}
