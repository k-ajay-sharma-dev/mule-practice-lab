// Email failures: what goes wrong in a Mule flow that reads mail with an IMAP listener or sends mail over SMTP with
// the Email connector, and the change to the flow or the configuration that stops it for good.
// The data shape is documented at the top of systems/sftp.js.

const SMTP = `<email:smtp-config name="Mail_SMTP">
  <email:smtp-connection host="\${smtp.host}" port="587"
      user="\${smtp.user}" password="\${secure::smtp.password}">
    <email:properties>
      <email:property key="mail.smtp.starttls.enable" value="true"/>
    </email:properties>
  </email:smtp-connection>
</email:smtp-config>`

const IMAP_LISTENER = `<email:listener-imap config-ref="Claims_IMAP" folder="INBOX"
    deleteAfterRetrieve="false" watermarkEnabled="true">
  <scheduling-strategy>
    <fixed-frequency frequency="60000"/>
  </scheduling-strategy>
  <email:imap-matcher seen="INCLUDE"/>
</email:listener-imap>`

const O365 = `<email:imap-config name="Orders_IMAP">
  <email:imaps-connection host="\${mail.imap.host}" port="993"
      user="\${mail.user}" password="\${secure::mail.password}"/>
</email:imap-config>

<email:smtp-config name="Orders_SMTP">
  <email:smtp-connection host="\${mail.smtp.host}" port="587"
      user="\${mail.user}" password="\${secure::mail.password}">
    <email:properties>
      <email:property key="mail.smtp.starttls.enable" value="true"/>
    </email:properties>
  </email:smtp-connection>
</email:smtp-config>`

const DELIVERY_SEND = `<email:send config-ref="Mail_SMTP"
      fromAddress="deliveries@brightmart.example"
      subject="#['Your delivery on ' ++ payload.deliveryDate]">
    <email:to-addresses>
      <email:to-address value="#[payload.email]"/>
    </email:to-addresses>
    <email:body contentType="text/html; charset=UTF-8">
      <email:content>#[payload.html]</email:content>
    </email:body>
  </email:send>`

const REPORT_BEFORE = `<db:select config-ref="Sales_DB">
  <db:sql>SELECT * FROM SALES_LINES WHERE sale_month = :month</db:sql>
  <db:input-parameters>#[{ month: vars.month }]</db:input-parameters>
</db:select>
<ee:transform>
  <ee:set-payload>%dw 2.0
output application/csv
---
payload</ee:set-payload>
</ee:transform>
<email:send config-ref="Mail_SMTP" fromAddress="reports@brightmart.example"
    subject="#['Sales report ' ++ vars.month]">
  <email:to-addresses>
    <email:to-address value="store-managers@brightmart.example"/>
  </email:to-addresses>
  <email:body contentType="text/plain">
    <email:content>The sales report of the month is attached.</email:content>
  </email:body>
  <email:attachments>#[{ ('sales_' ++ vars.month ++ '.csv'): payload }]</email:attachments>
</email:send>`

const ALERT_MAIL = `<email:send config-ref="Alert_SMTP"
                fromAddress="alerts@brightmart.example"
                subject="#['Price row failed: ' ++ payload.sku]">
              <email:to-addresses>
                <email:to-address value="integration-support@brightmart.example"/>
              </email:to-addresses>
              <email:body contentType="text/plain">
                <email:content>#[error.description]</email:content>
              </email:body>
            </email:send>`

// Checks used by the guided fixes below: every test must pass, none may match, or a property of an email:properties block.
const all = (...tests) => (v) => tests.every((t) => (t instanceof RegExp ? t.test(v) : t(v)))
const no = (re) => (v) => !re.test(v)
const props = (v) => [...v.matchAll(/<email:property\b([^>]*)\/>/g)].map((m) => ({ key: /key\s*=\s*["']([^"']*)["']/.exec(m[1])?.[1], value: /value\s*=\s*["']([^"']*)["']/.exec(m[1])?.[1] }))
const prop = (key, ok) => (v) => props(v).some((p) => p.key === key && ok(p.value ?? ''))

export default [
  {
    id: 'email-imap-reprocess',
    title: 'Every claim mail read again after a redeploy',
    severity: 'P2',
    error: 'No error: the listener reads 4,312 old mails as new',
    symptom: 'After a redeploy the claims team sees each claim two or three times. The flow log shows no error.',
    story:
      'Bayline Carriers sends Brightmart damage claims by mail to claims@brightmart.example. claims-mail-intake reads INBOX every 60 seconds and creates a row in CLAIMS for each mail. The claims team also works in that mailbox in Outlook. At 01:12 the app was redeployed to a new worker with a new property. Since then old claims are created again.',
    app: 'claims-mail-intake',
    flow: {
      name: 'claims-mailFlow',
      steps: [
        ['src', 'On New Email IMAP', 'INBOX, every 60 s, seen INCLUDE, watermark'],
        ['parse', 'Transform Message', 'mail to claim'],
        ['db', 'Database Insert', 'CLAIMS'],
        ['log', 'Logger', 'claim created'],
      ],
      handler: ['On Error Propagate', 'ANY'],
      after: [
        ['src', 'On New Email IMAP', 'INBOX, every 60 s'],
        ['idem', 'Idempotent Message Validator', 'key: Message-ID header'],
        ['parse', 'Transform Message', 'mail to claim'],
        ['db', 'Database Insert', 'CLAIMS'],
        ['move', 'Email Move to folder', 'INBOX to Processed'],
      ],
    },
    failAt: 'src',
    metrics: [
      { id: 'dupes', label: 'Duplicate claims created', start: 2140, broken: 35, patched: 0, fixed: 0 },
      { id: 'inbox', label: 'Mails in INBOX the listener scans', start: 4312, broken: 4, patched: -400, fixed: -400 },
    ],
    logs: {
      start: [
        ['INFO', 'claims-mail-intake 1.4.2 started on a new worker, object store for the watermark is empty'],
        ['INFO', 'claims-mailFlow: INBOX scan, 4312 mails match (seen INCLUDE, no watermark yet)'],
      ],
      broken: [
        ['INFO', 'claims-mailFlow: claim CL-{n} created from a mail received in March'],
        ['INFO', 'claims-mailFlow: claim CL-{n} created from a mail received in April'],
        ['WARN', 'Claims team: CL-{n} is the same claim as one closed last month'],
      ],
      patched: [['INFO', 'claims-mailFlow: INBOX scan, new mail only, claim CL-{n} created']],
      fixed: [['INFO', 'claims-mailFlow: claim CL-{n} created, mail moved to Processed']],
    },
    evidence: [
      { title: 'Runtime Manager: claims-mail-intake', text: 'Deployed 1.4.2 at 01:12 to a new worker\nObject store v2 (persistent): watermark key not found, starting from the oldest mail' },
      { title: 'SELECT message_id, COUNT(*) FROM CLAIMS GROUP BY message_id HAVING COUNT(*) > 1', text: 'MESSAGE_ID                         COUNT(*)\n<a81f2@mail.example.com>                  3\n<c09e1@mail.example.com>                  2\n... 2140 rows' },
      { title: 'The listener in claims-mail-intake.xml', text: IMAP_LISTENER },
    ],
    guide: {
      plain: {
        happened: 'After a redeploy the claims app created claims again for mails it had already handled.',
        why: 'The app only knows a mail is done through a note it keeps in its own store, and the new worker started with an empty store. All 4,312 mails in INBOX looked new, and 2,140 duplicate claims were made.',
        goal: 'Change the listener file so a handled mail leaves INBOX, and the Message-ID is checked before a claim is saved.',
      },
      terms: [
        ['INBOX', 'The main folder of the mailbox, where new mail arrives.'],
        ['Watermark', 'A note the listener keeps about how far it has read. If the note is lost, it starts again from the oldest mail.'],
        ['Object store', 'A small storage area of the app where it keeps notes such as the watermark.'],
        ['Message-ID', 'A unique id that every mail carries in its header. The same mail always has the same id.'],
        ['Idempotent', 'Doing the same thing twice has the same result as doing it once. Here: one mail gives one claim.'],
      ],
      tools: [
        { id: 'rm', title: 'Runtime Manager: claims-mail-intake', relevant: true, text: 'Version 1.4.2 deployed at 01:12 to a new worker\nObject store v2: key watermark not found\nListener starts from the oldest mail', says: 'The note about how far the listener had read is gone after the redeploy, so it started from the first mail.' },
        { id: 'claims', title: 'Database: claims with the same message_id', relevant: true, text: 'CLAIMS grouped by message_id, more than one row\n<a81f2@mail.example.com>   3 rows\n<c09e1@mail.example.com>   2 rows\n2140 duplicate rows in all', says: 'The same mail made several claims. The duplicates are the damage, not the cause.' },
        { id: 'xml', title: 'The listener in claims-mail-intake.xml', relevant: true, text: 'email:listener-imap folder="INBOX"\n  watermarkEnabled="true"  seen="INCLUDE"\nAfter the insert: no move, no check of the Message-ID', says: 'A handled mail stays in INBOX and read mails are included, so only the watermark says what is done.' },
        { id: 'server', title: 'Mail server status', relevant: false, text: 'IMAP service: up\nLogin of the service account: ok\nMailbox size: 4,312 mails, 2.1 GB, inside the quota', says: 'The server and the login are fine. The app reads the mailbox well, it only reads too much of it.' },
        { id: 'db', title: 'Claims database health', relevant: false, text: 'Connections in use: 6 of 40\nAverage insert time: 8 ms\nErrors in the last hour: 0', says: 'The database is healthy. It stored every claim the app gave it.' },
        { id: 'cpu', title: 'Worker CPU and memory', relevant: false, text: 'CPU 22%\nHeap 41%\nRestarts since 01:12: 0', says: 'The worker runs fine. This is not a resource problem.' },
      ],
      edit: {
        hints: [
          'Open src/main/mule/claims-mail-intake.xml. Change this: the IMAP listener of claims-mailFlow and the end of the flow.',
          'Two changes: move the handled mail to a Processed folder after the insert, and check the Message-ID before the insert. The watermark is no longer what you trust.',
          '1. In <email:listener-imap>, replace true with false 2. After the line </email:listener-imap> add <set-variable variableName="emailId" value="#[attributes.id]"/> 3. After the line <set-variable variableName="emailId" value="#[attributes.id]"/> add <idempotent-message-validator idExpression="#[attributes.headers.\'Message-ID\']" objectStore="processed-claim-mails"/> 4. After the line <idempotent-message-validator idExpression="#[attributes.headers.\'Message-ID\']" objectStore="processed-claim-mails"/> add <ee:transform doc:name="mail to claim"/> <db:insert config-ref="Claims_DB">...</db:insert> 5. After the line <ee:transform doc:name="mail to claim"/> <db:insert config-ref="Claims_DB">...</db:insert> add <!-- the mail is done: take it out of INBOX --> <email:move-to-folder config-ref="Claims_IMAP" emailId="#[vars.emailId]" sourceFolder="INBOX" targetFolder="Processed"/>',
        ],
        template: `<email:listener-imap config-ref="Claims_IMAP" folder="INBOX"
    deleteAfterRetrieve="false" watermarkEnabled="[[wm|true]]">
  <scheduling-strategy>
    <fixed-frequency frequency="60000"/>
  </scheduling-strategy>
  <email:imap-matcher seen="INCLUDE"/>
</email:listener-imap>
[[vars|]]
[[idem|]]
[[steps|]]
[[mv|]]`,
        pass: {
          wm: 'false',
          vars: `<set-variable variableName="emailId" value="#[attributes.id]"/>`,
          idem: `<idempotent-message-validator idExpression="#[attributes.headers.'Message-ID']" objectStore="processed-claim-mails"/>`,
          steps: `<ee:transform doc:name="mail to claim"/> <db:insert config-ref="Claims_DB">...</db:insert>`,
          mv: `<!-- the mail is done: take it out of INBOX --> <email:move-to-folder config-ref="Claims_IMAP" emailId="#[vars.emailId]" sourceFolder="INBOX" targetFolder="Processed"/>`,
        },
        fields: {
          wm: { accept: (v) => /^["']?false["']?$/i.test(v), note: 'The listener still trusts only the watermark, so a lost watermark reads every mail again.' },
          vars: { accept: all(/<set-variable\b/, /variableName\s*=\s*["']emailId["']/, /attributes\.id/), note: 'The flow does not keep the id of the mail, so it cannot move that mail later.' },
          idem: { accept: all(/<idempotent-message-validator\b/, /idExpression\s*=[^>]*Message-ID/i, /objectStore\s*=\s*["'][^"']+["']/), note: 'A mail that comes back is not stopped before the insert, or the check does not use the Message-ID header.' },
          steps: { accept: all(/<ee:transform\b/, /<db:insert\b/), note: 'The mail to claim step and the insert are missing after the check.' },
          mv: { accept: all(/<email:move-to-folder\b/, /emailId\s*=/, /targetFolder\s*=\s*["']Processed["']/i), note: 'The handled mail is not moved to Processed, so it stays in INBOX.' },
        },
        wrongLog: [
          ['INFO', 'Deploying the new version of the application...'],
          ['INFO', 'claims-mail-intake started on a new worker, the object store is empty'],
          ['WARN', 'claims-mailFlow: INBOX scan, 4312 mails match, they are read again and make duplicate claims'],
        ],
      },
    },
    quick: {
      options: [
        { label: 'Stop the app, move every mail older than today from INBOX to an Archive folder, delete the duplicate claims by Message-ID, start the app', ok: true, note: 'INBOX now holds only new mail, so the listener has little to read again. The design still keeps every handled mail in INBOX, so the next redeploy that loses the watermark reads all of them again.', log: [['INFO', 'Outlook: 4312 mails moved from INBOX to Archive'], ['INFO', 'DELETE FROM CLAIMS duplicates by message_id: 2140 rows'], ['INFO', 'claims-mail-intake started']] },
        { label: 'Restart the application', ok: false, note: 'The watermark is still empty and every mail is still in INBOX. The restart reads them all again and adds more duplicates.', log: [['INFO', 'Application restarted'], ['INFO', 'claims-mailFlow: INBOX scan, 4312 mails match']] },
        { label: 'Mark every mail in INBOX as read', ok: false, note: 'The matcher has seen INCLUDE, so read mails are picked up all the same.', log: [['INFO', 'Outlook: 4312 mails marked as read'], ['INFO', 'claims-mailFlow: INBOX scan, 4312 mails match']] },
      ],
      relapse: 8,
      back: [['INFO', 'claims-mail-intake 1.4.3 deployed to a new worker, watermark empty'], ['WARN', 'claims-mailFlow: the 2 days of mail in INBOX are read again and create duplicate claims']],
    },
    permanent: {
      file: 'src/main/mule/claims-mail-intake.xml',
      where: 'Anypoint Studio: the IMAP listener of claims-mailFlow and the end of the flow',
      lang: 'xml',
      before: IMAP_LISTENER,
      options: [
        {
          label: 'Move each handled mail to a Processed folder, and check the Message-ID before the insert',
          ok: true,
          note: 'Once a claim is saved, the mail leaves INBOX, so INBOX only ever holds mail that is not done. A redeploy or a lost watermark has nothing old to read. The idempotent validator on the Message-ID header, in a persistent object store, stops a second claim if a mail is moved back by hand. Whether the team opened the mail in Outlook no longer matters.',
          after: `<email:listener-imap config-ref="Claims_IMAP" folder="INBOX"
    deleteAfterRetrieve="false" watermarkEnabled="false">
  <scheduling-strategy>
    <fixed-frequency frequency="60000"/>
  </scheduling-strategy>
  <email:imap-matcher seen="INCLUDE"/>
</email:listener-imap>
<set-variable variableName="emailId" value="#[attributes.id]"/>
<idempotent-message-validator
    idExpression="#[attributes.headers.'Message-ID']"
    objectStore="processed-claim-mails"/>
<ee:transform doc:name="mail to claim"/>
<db:insert config-ref="Claims_DB">...</db:insert>
<!-- the mail is done: take it out of INBOX -->
<email:move-to-folder config-ref="Claims_IMAP"
    emailId="#[vars.emailId]"
    sourceFolder="INBOX" targetFolder="Processed"/>`,
        },
        {
          label: 'Set deleteAfterRetrieve="true" on the listener',
          ok: false,
          note: 'The mail is deleted when it is read, before the claim is saved. If the insert fails, the claim and the original mail are both gone, and the claims team must keep the original mails.',
          after: `<email:listener-imap config-ref="Claims_IMAP" folder="INBOX"
    deleteAfterRetrieve="true" watermarkEnabled="true">
  <scheduling-strategy>
    <fixed-frequency frequency="60000"/>
  </scheduling-strategy>
  <email:imap-matcher seen="INCLUDE"/>
</email:listener-imap>`,
        },
        {
          label: 'Change the matcher to seen="EXCLUDE"',
          ok: false,
          note: 'The claims team opens mails in Outlook, which marks them as seen. A mail they open before the next poll is skipped and never becomes a claim.',
          after: `<email:listener-imap config-ref="Claims_IMAP" folder="INBOX"
    deleteAfterRetrieve="false" watermarkEnabled="true">
  <scheduling-strategy>
    <fixed-frequency frequency="60000"/>
  </scheduling-strategy>
  <email:imap-matcher seen="EXCLUDE"/>
</email:listener-imap>`,
        },
      ],
    },
    retest: [
      ['INFO', 'claims-mail-intake 1.4.3 deployed to a new worker'],
      ['DEBUG', 'claims-mailFlow: INBOX holds 6 mails, the 4312 handled mails are in Processed'],
      ['INFO', 'claims-mailFlow: 6 claims created, 6 mails moved to Processed'],
      ['DEBUG', 'claims-mailFlow: Message-ID <{id}@mail.example.com> already processed, skipped'],
    ],
    second: {
      title: 'Mails moved back by hand raise an error at every poll',
      symptom: 'The log shows the same validation error each minute. 9 mails stay in INBOX as unread and the claims team sees no claim for them.',
      error: 'VALIDATION:DUPLICATE_MESSAGE: Message with id <a81f2@mail.example.com> has already been processed',
      log: [
        ['INFO', 'claims-mailFlow: poll {n}, 31 mails read once each, 31 moved to Processed, 9 left in INBOX'],
        ['ERROR', 'claims-mailFlow: VALIDATION:DUPLICATE_MESSAGE <{id}@mail.example.com> already processed, key found in processed-claim-mails'],
        ['WARN', 'claims-mailFlow: On Error Propagate ended the flow before the move step, the mail stays in INBOX'],
      ],
      causes: [
        { label: 'The object store lost its keys on the redeploy, so the validator treats the mails as new.', ok: false },
        { label: 'The move to Processed is refused for these mails because the mailbox is full.', ok: false },
        { label: 'The validator raises an error for a mail it already knows. The flow ends in On Error Propagate before the move step, so the mail stays in INBOX and is read again at every poll.', ok: true },
        { label: 'The matcher reads each mail twice per poll, so the second read is rejected.', ok: false },
      ],
      fixWhere: 'src/main/mule/claim-duplicates.xml: an error handler for the idempotent-message-validator in claims-mailFlow',
      fix: [
        { label: 'Set the entryTtl of the processed-claim-mails store to 1 day', ok: false, note: 'The key is forgotten after a day, so the mail passes the validator again and a second claim is created for the same mail.', log: [['INFO', 'processed-claim-mails: entryTtl 1 day, app redeployed'], ['WARN', 'claims-mailFlow: mail <{id}@mail.example.com> passed the validator again, claim CL-{n} created twice']] },
        { label: 'Catch VALIDATION:DUPLICATE_MESSAGE with On Error Continue, log it and move the mail to a Duplicates folder', ok: true, note: 'A mail that is already known is a normal case, not a failure. The handler moves it out of INBOX, so INBOX holds only mail that still needs work, and no second claim is created.', log: [['INFO', 'claims-mailFlow: mail <{id}@mail.example.com> already processed, moved to Duplicates']] },
        { label: 'Delete the 9 mails from INBOX by hand', ok: false, note: 'The log goes quiet, but the claims team must keep the original mails, and the next mail that is moved back raises the error again.', log: [['INFO', 'Outlook: 9 mails deleted from INBOX'], ['ERROR', 'claims-mailFlow: VALIDATION:DUPLICATE_MESSAGE on the next mail that was moved back']] },
        { label: 'Change the handler of the flow to On Error Continue for ANY', ok: false, note: 'Every error is hidden, including a failed insert. The mail is still not moved, so it stays in INBOX and a lost claim leaves no trace.', log: [['INFO', 'Handler changed to On Error Continue ANY, app redeployed'], ['WARN', 'claims-mailFlow: 9 mails still in INBOX, no error in the log']] },
      ],
      deployed: [['INFO', 'claims-mailFlow: 9 known mails moved to Duplicates, INBOX holds 0 old mails']],
      lesson: 'The validator only became a problem once a handled mail came back. A step that raises an error on purpose needs its own handler. Next time ask what happens to the mail on every way out of the flow, not only the good one.',
    },
    cause: 'Every handled mail stays in INBOX and the matcher includes seen mails, so the only thing that marks a mail as done is the watermark in the object store. The redeploy to a new worker started with an empty watermark, and the listener read every mail in INBOX as new.',
    runbook: {
      quick: 'Stop the app, archive the old mails out of INBOX, remove the duplicate claims by Message-ID, then start it.',
      permanent: 'Make the mailbox show the state: move each mail to a Processed folder after the claim is saved, and guard the insert with an idempotent validator on the Message-ID header backed by a persistent object store.',
      where: ['src/main/mule/claims-mail-intake.xml: the email:listener-imap and the end of claims-mailFlow', 'The mailbox: a Processed folder the service account can write to'],
      prevent: ['A unique key on CLAIMS.message_id', 'Alert when one poll reads far more mails than the usual 10 to 20'],
    },
  },

  {
    id: 'email-basic-auth-off',
    title: 'Mail logins refused after basic auth is turned off',
    severity: 'P1',
    error: 'EMAIL:CONNECTIVITY: A1 NO AUTHENTICATE failed',
    symptom: 'At midnight the mail team turned off password logins for IMAP and SMTP. No order mail has been read since.',
    story:
      'Brightmart takes purchase orders by mail at orders@brightmart.example. orders-mail-intake reads the mailbox over IMAP, books each order and sends a confirmation over SMTP. Since midnight every login fails and orders wait in the mailbox.',
    app: 'orders-mail-intake',
    flow: {
      name: 'orders-mailFlow',
      steps: [
        ['src', 'On New Email IMAP', 'Orders_IMAP, user and password'],
        ['parse', 'Transform Message', 'mail body to order'],
        ['db', 'Database Insert', 'ORDERS'],
        ['send', 'Email Send', 'Orders_SMTP, confirmation'],
      ],
      handler: ['On Error Propagate', 'ANY'],
    },
    failAt: 'src',
    metrics: [
      { id: 'waiting', label: 'Order mails waiting', start: 38, broken: 2, patched: -4, fixed: -4 },
      { id: 'refused', label: 'Logins refused', start: 120, broken: 4, patched: 0, fixed: 0 },
      { id: 'sent', label: 'Confirmations sent', start: 0, broken: 0, patched: 3, fixed: 3 },
    ],
    logs: {
      start: [
        ['ERROR', 'Orders_IMAP: EMAIL:CONNECTIVITY A1 NO AUTHENTICATE failed'],
        ['WARN', 'Orders_IMAP: reconnecting in 30000 ms'],
      ],
      broken: [
        ['ERROR', 'Orders_IMAP: EMAIL:CONNECTIVITY A1 NO AUTHENTICATE failed'],
        ['WARN', 'Orders_IMAP: reconnecting in 30000 ms'],
      ],
      patched: [['INFO', 'orders-mailFlow: order NW-{n} booked, confirmation sent']],
      fixed: [['INFO', 'orders-mailFlow: order NW-{n} booked, confirmation sent']],
      deployed: [['INFO', 'Orders_Mail: token received (client credentials), reading INBOX through Microsoft Graph']],
    },
    evidence: [
      { title: 'Mail team change record', text: '00:00 Basic authentication turned off for IMAP, POP3 and SMTP AUTH, all mailboxes\nService accounts must use OAuth 2.0 (client credentials)' },
      { title: 'Mail server sign in log for svc-orders-mail', text: '00:00:31 IMAP  basic auth  Failure: protocol not allowed for basic auth\n00:01:01 IMAP  basic auth  Failure: protocol not allowed for basic auth' },
      { title: 'The connections in orders-mail-intake.xml', text: O365 },
    ],
    guide: {
      plain: {
        happened: 'The app that reads order mails cannot log in to the mailbox any more, and orders wait unread.',
        why: 'At midnight the mail team turned off logins with a user and a password. This app logs in with nothing else, so every login is refused.',
        goal: 'Change the connection file so the app logs in with OAuth 2.0 and its own token, with no password.',
      },
      terms: [
        ['Basic authentication', 'Logging in with a user name and a password. The mail server refuses it now.'],
        ['OAuth 2.0', 'A way to log in where the app gets a short token from an identity system, not a password.'],
        ['Client credentials', 'An OAuth type for an app that has no person behind it: the app proves itself with a client id and a secret.'],
        ['Token', 'A short code the app shows to the mail server to prove it may read the mailbox. It expires and is renewed by itself.'],
        ['Microsoft Graph', 'The web interface of Microsoft 365 for mail. The Outlook 365 connector reads and sends through it.'],
      ],
      tools: [
        { id: 'change', title: 'Mail team change record', relevant: true, text: '00:00 Basic authentication off for IMAP, POP3 and SMTP AUTH\nScope: all mailboxes of the tenant\nService accounts must use OAuth 2.0', says: 'The server stopped accepting passwords for the whole tenant at midnight. Nothing is wrong with this one mailbox.' },
        { id: 'signin', title: 'Sign in log of svc-orders-mail', relevant: true, text: '00:00:31  IMAP  basic auth  Failure\n00:01:01  IMAP  basic auth  Failure\nReason: protocol not allowed for basic auth', says: 'The server refuses the method of the login, not the password itself.' },
        { id: 'xml', title: 'The connections in orders-mail-intake.xml', relevant: true, text: 'Orders_IMAP: email:imaps-connection, user and password\nOrders_SMTP: email:smtp-connection, user and password\nNo OAuth setting anywhere', says: 'Both connections send a password. That is the method the server now refuses.' },
        { id: 'secure', title: 'Secure property mail.password', relevant: false, text: 'mail.password   set, changed 3 weeks ago\nThe app reads the property without an error', says: 'The password is in place and was right before midnight. A new password would not help.' },
        { id: 'net', title: 'Network check from the worker to the mail host', relevant: false, text: 'IMAP port 993: open\nSMTP port 587: open\nRound trip: 14 ms', says: 'The mail host can be reached. It answers, and the answer to the login is no.' },
        { id: 'box', title: 'Mailbox orders@brightmart.example in the admin console', relevant: false, text: 'Status: active\nOrder mails waiting: 38\nQuota used: 12%', says: 'The mailbox is fine and holds the 38 waiting orders.' },
      ],
      edit: {
        hints: [
          'Open src/main/mule/orders-mail-intake.xml. Change this: the Orders_IMAP and Orders_SMTP connector configurations, and config.yaml.',
          'The Email connector knows only a user and a password. The Outlook 365 connector can log in with OAuth 2.0 client credentials: a client id and a secret, and a token that renews by itself.',
          '1. Replace <email:imap-config name="Orders_IMAP"> with <!-- pom.xml: com.mulesoft.connectors:mule4-outlook365-connector, classifier mule-plugin. Orders_Mail replaces Orders_IMAP and Orders_SMTP. --> <outlook365:outlook365-config name="Orders_Mail"> 2. Replace <email:imaps-connection host="${mail.imap.host}" port="993" user="${mail.user}" password="${secure::mail.password}"/> with <outlook365:oauth-client-credentials-connection> <outlook365:oauth-client-credentials clientId="${mail.oauth.clientId}" clientSecret="${secure::mail.oauth.clientSecret}" tokenUrl="${mail.oauth.tokenUrl}" scopes="${mail.oauth.scope}"/> </outlook365:oauth-client-credentials-connection> 3. Replace </email:imap-config> with </outlook365:outlook365-config>',
        ],
        template: `[[open|<email:imap-config name="Orders_IMAP">]]
  [[conn|<email:imaps-connection host="\${mail.imap.host}" port="993" user="\${mail.user}" password="\${secure::mail.password}"/>]]
[[close|</email:imap-config>]]

[[smtp|<email:smtp-config name="Orders_SMTP"> <email:smtp-connection host="\${mail.smtp.host}" port="587" user="\${mail.user}" password="\${secure::mail.password}"> <email:properties> <email:property key="mail.smtp.starttls.enable" value="true"/> </email:properties> </email:smtp-connection> </email:smtp-config>]]`,
        pass: {
          open: `<!-- pom.xml: com.mulesoft.connectors:mule4-outlook365-connector, classifier mule-plugin. Orders_Mail replaces Orders_IMAP and Orders_SMTP. --> <outlook365:outlook365-config name="Orders_Mail">`,
          conn: `<outlook365:oauth-client-credentials-connection> <outlook365:oauth-client-credentials clientId="\${mail.oauth.clientId}" clientSecret="\${secure::mail.oauth.clientSecret}" tokenUrl="\${mail.oauth.tokenUrl}" scopes="\${mail.oauth.scope}"/> </outlook365:oauth-client-credentials-connection>`,
          close: `</outlook365:outlook365-config>`,
          smtp: `<!-- config.yaml mail.oauth.tokenUrl: "https://login.microsoftonline.com/TENANT_ID/oauth2/v2.0/token" mail.oauth.scope: "https://graph.microsoft.com/.default" -->`,
        },
        fields: {
          open: { accept: all(/<outlook365:outlook365-config\s+name\s*=\s*["'][^"']+["']\s*>/, no(/email:imap-config/)), note: 'The config still uses the Email connector, which logs in only with a user and a password. Use the Outlook 365 connector.' },
          conn: { accept: all(/<outlook365:oauth-client-credentials-connection>/, /<outlook365:oauth-client-credentials\b[^>]*\bclientId\s*=/, /clientSecret\s*=/, /tokenUrl\s*=/, /scopes\s*=/, /<\/outlook365:oauth-client-credentials-connection>/, no(/authorization-code/)), note: 'The connection still sends a password, or it uses a login that needs a person. The app needs OAuth client credentials with a client id, secret, token URL and scope.' },
          close: { accept: (v) => /^<\/outlook365:outlook365-config>$/.test(v), note: 'The new connector config is not closed with its own closing tag.' },
          smtp: { accept: all(/mail\.oauth\.tokenUrl/, /mail\.oauth\.scope/, /login\.microsoftonline\.com/, no(/email:smtp/)), note: 'The old SMTP config still stands, or the token URL and scope are not kept in properties. The Outlook 365 connector sends mail too.' },
        },
        wrongLog: [
          ['INFO', 'Deploying the new version of the application...'],
          ['ERROR', 'Orders_IMAP: EMAIL:CONNECTIVITY A1 NO AUTHENTICATE failed'],
          ['WARN', 'Orders_IMAP: reconnecting in 30000 ms, 38 order mails still wait'],
        ],
      },
    },
    quick: {
      options: [
        { label: 'Ask the mail team for a temporary basic auth exception for svc-orders-mail', ok: true, note: 'The logins work again and the orders flow. The exception has an end date, and the mail team will not extend it.', log: [['INFO', 'Mail team: svc-orders-mail added to the basic auth exception policy until Friday'], ['INFO', 'Orders_IMAP: connected to INBOX']] },
        { label: 'Reset the password of svc-orders-mail and update secure properties', ok: false, note: 'The password was right. The server refuses any password login on these protocols now.', log: [['INFO', 'Secure property mail.password updated, app restarted'], ['ERROR', 'Orders_IMAP: EMAIL:CONNECTIVITY A1 NO AUTHENTICATE failed']] },
        { label: 'Restart the application', ok: false, note: 'The login is refused on the server side. A restart sends the same password and gets the same answer.', log: [['INFO', 'Application restarted'], ['ERROR', 'Orders_IMAP: EMAIL:CONNECTIVITY A1 NO AUTHENTICATE failed']] },
      ],
      relapse: 10,
      back: [['INFO', 'Mail team: basic auth exception for svc-orders-mail ended'], ['ERROR', 'Orders_IMAP: EMAIL:CONNECTIVITY A1 NO AUTHENTICATE failed']],
    },
    permanent: {
      file: 'src/main/mule/orders-mail-intake.xml',
      where: 'Anypoint Studio: the Orders_IMAP and Orders_SMTP connector configurations, and config.yaml',
      lang: 'xml',
      before: O365,
      options: [
        {
          label: 'Use OAuth 2.0 client credentials with the Outlook 365 connector for reading and sending',
          ok: true,
          note: 'The Email connector logs in only with a user and a password, so it has no OAuth connection. The Outlook 365 connector reads and sends mail for this mailbox through Microsoft Graph with an OAuth 2.0 client credentials connection. The app gets its own registration in the identity provider with the Mail.ReadWrite and Mail.Send application permissions, limited to this one mailbox. Mule asks for a token with the client id and secret and gets a new one by itself, with no user and no password. The secret goes in secure properties. The IMAP listener becomes the On New Email source and the send becomes the Send message operation of that connector.',
          after: `<!-- pom.xml: com.mulesoft.connectors:mule4-outlook365-connector, classifier mule-plugin.
     Orders_Mail replaces Orders_IMAP and Orders_SMTP. -->
<outlook365:outlook365-config name="Orders_Mail">
  <outlook365:oauth-client-credentials-connection>
    <outlook365:oauth-client-credentials
        clientId="\${mail.oauth.clientId}"
        clientSecret="\${secure::mail.oauth.clientSecret}"
        tokenUrl="\${mail.oauth.tokenUrl}"
        scopes="\${mail.oauth.scope}"/>
  </outlook365:oauth-client-credentials-connection>
</outlook365:outlook365-config>
<!-- config.yaml
mail.oauth.tokenUrl: "https://login.microsoftonline.com/TENANT_ID/oauth2/v2.0/token"
mail.oauth.scope: "https://graph.microsoft.com/.default" -->`,
        },
        {
          label: 'Create an app password for svc-orders-mail and use it in place of the password',
          ok: false,
          note: 'An app password is still a password sent with basic authentication. With basic auth off for the protocol, the server refuses it the same way.',
          after: `<email:imap-config name="Orders_IMAP">
  <email:imaps-connection host="\${mail.imap.host}" port="993"
      user="\${mail.user}" password="\${secure::mail.appPassword}"/>
</email:imap-config>`,
        },
        {
          label: 'Switch the listener to POP3 with the same account',
          ok: false,
          note: 'Basic auth is off for POP3 as well. And POP3 has no folders, so the flow loses the way to keep track of handled mail.',
          after: `<email:pop3-config name="Orders_POP3">
  <email:pop3s-connection host="\${mail.pop3.host}" port="995"
      user="\${mail.user}" password="\${secure::mail.password}"/>
</email:pop3-config>`,
        },
        {
          label: 'Use OAuth 2.0 authorization code, signed in once by a team member',
          ok: false,
          note: 'An unattended app has no user to sign in. The token belongs to one person: when their password changes, they leave, or the refresh token expires, the flow stops again at night.',
          after: `<outlook365:outlook365-config name="Orders_Mail">
  <outlook365:oauth-authorization-code-connection>
    <outlook365:oauth-authorization-code
        consumerKey="\${mail.oauth.clientId}"
        consumerSecret="\${secure::mail.oauth.clientSecret}"
        authorizationUrl="\${mail.oauth.authUrl}"
        accessTokenUrl="\${mail.oauth.tokenUrl}"
        scopes="\${mail.oauth.scope}"/>
    <outlook365:oauth-callback-config listenerConfig="HTTP_Listener_config"
        callbackPath="/callback" authorizePath="/authorize"/>
  </outlook365:oauth-authorization-code-connection>
</outlook365:outlook365-config>`,
        },
      ],
    },
    retest: [
      ['INFO', 'Mail team: basic auth exception for svc-orders-mail ended'],
      ['DEBUG', 'Orders_Mail: access token expired, new token requested with client credentials'],
      ['INFO', 'Orders_Mail: INBOX read through Microsoft Graph with OAuth 2.0, order NW-{n} booked'],
    ],
    second: {
      title: 'Graph throttles the mailbox at the order peak',
      symptom: 'After the move to OAuth the logins work. At the 08:00 peak the flow slows down and confirmations arrive 40 minutes late.',
      error: 'Microsoft Graph 429: ApplicationThrottled, MailboxConcurrency limit exceeded, Retry-After 30',
      log: [
        ['INFO', 'orders-mailFlow: 08:00, 412 order mails in the folder, 8 handled at the same time'],
        ['WARN', 'Orders_Mail: Graph answered 429 ApplicationThrottled, MailboxConcurrency, Retry-After 30 s, token valid until 08:52'],
        ['ERROR', 'orders-mailFlow: order NW-{n} confirmation not sent, 429 after 3 tries 1 s apart'],
        ['INFO', 'Orders_Mail: Mail.Send is granted, calls that stay under the limit answer 202'],
      ],
      causes: [
        { label: 'The flow handles 8 mails at once on one mailbox, and Graph allows 4 concurrent requests for an app on one mailbox, so the extra calls are throttled.', ok: true },
        { label: 'The access token expired and the connector cannot get a new one.', ok: false },
        { label: 'The app registration lacks the Mail.Send permission, so Graph refuses the send.', ok: false },
        { label: 'The mail team turned basic authentication off again for the mailbox.', ok: false },
      ],
      fixWhere: 'src/main/mule/order-confirm-send.xml: the maxConcurrency of orders-mailFlow and an until-successful around the Send message operation',
      fix: [
        { label: 'Raise the worker to 1 vCore', ok: false, note: 'The limit is on the Graph side, per app and mailbox. A bigger worker sends more calls at once and is throttled more.', log: [['INFO', 'Worker size changed, app restarted'], ['WARN', 'Orders_Mail: Graph answered 429 ApplicationThrottled, Retry-After 30 s']] },
        { label: 'Poll the mailbox every 1 second to empty it sooner', ok: false, note: 'More polls are more requests against the same limit, so the 429 answers come more often.', log: [['INFO', 'Poll frequency set to 1000, app redeployed'], ['WARN', 'Orders_Mail: Graph answered 429 ApplicationThrottled, Retry-After 30 s']] },
        { label: 'Send the confirmations through SMTP again with the old password', ok: false, note: 'Basic authentication is off for the whole tenant, so the login is refused as on the first night.', log: [['ERROR', 'Orders_SMTP: EMAIL:CONNECTIVITY A1 NO AUTHENTICATE failed']] },
        { label: 'Set maxConcurrency to 4 on the flow and retry a 429 after 30 seconds with until-successful', ok: true, note: 'Four calls at once stay under the mailbox limit. The retry waits for the time that Retry-After gives, in place of 1 second, so a throttled call is not sent again and again.', log: [['INFO', 'orders-mailFlow: maxConcurrency 4, a 429 is retried after 30 s']] },
      ],
      deployed: [['INFO', 'orders-mailFlow: 4 mails at a time, 412 orders booked by 08:19, 0 throttled']],
      lesson: 'The old IMAP login was slow and never came near this limit. Graph is fast and has its own limit on concurrent requests per mailbox. Next time read the limits of a new API and test with a full peak, not with one mail.',
    },
    cause: 'Both connections log in with a user and password, which is basic authentication. The mail team turned it off for IMAP, POP3 and SMTP, so every login is refused and the listener can only keep reconnecting.',
    runbook: {
      quick: 'Ask the mail team for a short exception for the service account while the OAuth registration is done.',
      permanent: 'The Email connector supports only a user and a password. Register the app in the identity provider with the Graph mail read and send permissions for this mailbox only, and move the read and the send to the Outlook 365 connector with its OAuth client credentials connection, with the client id, secret, token URL and scope in properties.',
      where: ['src/main/mule/orders-mail-intake.xml: Orders_IMAP and Orders_SMTP, replaced by Orders_Mail', 'pom.xml: the mule4-outlook365-connector dependency', 'src/main/resources/config.yaml and secure properties: mail.oauth.*', 'The identity provider: the app registration and the mailbox access policy'],
      prevent: ['Keep a list of every Mule app that logs in to mail, and follow the mail team change calendar', 'Alert on repeated EMAIL:CONNECTIVITY errors, not only on failed messages'],
    },
  },

  {
    id: 'email-smtp-rate-limit',
    title: 'Mail server stops the morning delivery mails',
    severity: 'P2',
    error: 'EMAIL:SEND: 451 4.7.0 Rate limit exceeded: 30 messages a minute for this sender',
    symptom: 'The 06:00 run sends 2,400 delivery mails at once. After the first 30, the mail server refuses the rest.',
    story:
      'Brightmart mails every customer the day and time slot of their delivery. At 06:00 delivery-mail-sender reads 2,400 deliveries for the day and sends one mail each. Yesterday 2,340 mails were not delivered and customers called the help desk.',
    app: 'delivery-mail-sender',
    flow: {
      name: 'delivery-mailFlow',
      steps: [
        ['src', 'Scheduler', 'cron 06:00'],
        ['db', 'Database Select', 'DELIVERY_PLAN for today'],
        ['each', 'Parallel For Each', 'no maxConcurrency'],
        ['send', 'Email Send', 'Mail_SMTP, one mail per customer'],
      ],
      handler: ['On Error Continue', 'ANY: logs the error'],
      after: [
        ['src', 'Scheduler', 'cron 06:00'],
        ['db', 'Database Select', 'DELIVERY_PLAN for today'],
        ['each', 'Parallel For Each', 'maxConcurrency 4'],
        ['send', 'Email Send', 'bulk relay, retry a 4xx after 60 s'],
      ],
    },
    failAt: 'send',
    metrics: [
      { id: 'sent', label: 'Delivery mails sent', start: 60, broken: 1, patched: 40, fixed: 120, max: 2400 },
      { id: 'refused', label: 'Mails refused by the server', start: 2340, broken: 20, patched: 0, fixed: 0 },
    ],
    logs: {
      start: [
        ['INFO', 'delivery-mailFlow: 2400 deliveries for today, sending'],
        ['ERROR', 'delivery-mailFlow: EMAIL:SEND 451 4.7.0 Rate limit exceeded: 30 messages a minute for this sender'],
      ],
      broken: [
        ['ERROR', 'delivery-mailFlow: EMAIL:SEND 451 4.7.0 Rate limit exceeded, delivery D-{n} not mailed'],
        ['ERROR', 'delivery-mailFlow: EMAIL:SEND 451 4.7.0 Rate limit exceeded, delivery D-{n} not mailed'],
        ['WARN', 'Help desk: customer asks for the time of delivery D-{n}'],
      ],
      patched: [['INFO', 'delivery-mailFlow: rerun, delivery D-{n} mailed']],
      fixed: [['INFO', 'delivery-mailFlow: delivery D-{n} mailed through the relay']],
    },
    evidence: [
      { title: 'Mail server policy for deliveries@brightmart.example', text: 'Sending limit: 30 messages a minute, 10,000 a day\nOver the limit: 451 4.7.0, the client should try again later' },
      { title: 'Mail team: bulk relay', text: 'relay.mail.example.com, port 587, STARTTLS\nFor application mail, 600 messages a minute per app account\nDKIM signed for brightmart.example' },
      { title: 'The send in delivery-mail-sender.xml', text: `<parallel-foreach collection="#[payload]">\n  ${DELIVERY_SEND}\n</parallel-foreach>` },
    ],
    guide: {
      plain: {
        happened: 'The 06:00 run sends 2,400 delivery mails at once, and the mail server refuses almost all of them.',
        why: 'The mail server allows 30 mails a minute from this address. The flow sends in parallel with no limit, and when the server says try later, the flow only writes it in the log.',
        goal: 'Change the file so the mails go through the bulk relay, a few at a time, and a refused mail is tried again after a minute.',
      },
      terms: [
        ['Rate limit', 'The most mails a server accepts from one sender in a minute.'],
        ['451 answer', 'A mail server answer that means: not now, try again later.'],
        ['Relay', 'A mail server built for application mail. It takes many mails a minute.'],
        ['maxConcurrency', 'How many items a Parallel For Each handles at the same time.'],
        ['until-successful', 'A scope that tries its steps again when they fail, after a wait you choose.'],
      ],
      tools: [
        { id: 'policy', title: 'Mail server policy for deliveries@brightmart.example', relevant: true, text: 'Sending limit: 30 messages a minute, 10,000 a day\nOver the limit: 451 4.7.0\nThe client should try again later', says: 'The sender is capped at 30 a minute. The flow sent 2,400 in a burst.' },
        { id: 'relay', title: 'Mail team page: bulk relay', relevant: true, text: 'relay.mail.example.com, port 587, STARTTLS\nApplication mail: 600 messages a minute per app account\nDKIM signed for brightmart.example', says: 'A relay exists for this kind of mail, and it takes 600 a minute, far above the need.' },
        { id: 'xml', title: 'The send in delivery-mail-sender.xml', relevant: true, text: 'parallel-foreach: no maxConcurrency\nemail:send through Mail_SMTP, the normal mail server\nHandler: On Error Continue, writes the error to the log', says: 'All sends start at once on the limited server, and a refused mail is only logged, never tried again.' },
        { id: 'db', title: 'Database: DELIVERY_PLAN select', relevant: false, text: 'Rows for today: 2,400\nSelect time: 1.2 s\nErrors: 0', says: 'The plan is read fine. The problem comes after the select.' },
        { id: 'worker', title: 'Runtime Manager: worker health', relevant: false, text: 'CPU 31%\nHeap 52%\nRestarts: 0', says: 'The worker is healthy and not short of resources.' },
        { id: 'login', title: 'Mail server: login of the sender account', relevant: false, text: 'Login accepted, TLS 1.2\nFirst 30 mails accepted\nThen: 451 4.7.0 Rate limit exceeded', says: 'The login works. The server only refuses the mails after the 30th.' },
      ],
      edit: {
        hints: [
          'Open src/main/mule/delivery-mail-sender.xml. Change this: the Mail_SMTP configuration and the Parallel For Each of delivery-mailFlow, with config.yaml.',
          'Use the relay: host and user come from properties for the relay. Set maxConcurrency on the Parallel For Each, and put the send in until-successful that waits a minute.',
          '1. In <email:smtp-connection>, replace ${smtp.host} with ${smtp.relay.host} 2. In <email:smtp-connection>, replace user="${smtp.user}" password="${secure::smtp.password}" with user="${smtp.relay.user}" password="${secure::smtp.relay.password}" 3. In <parallel-foreach>, replace > with maxConcurrency="4"> 4. After the line <parallel-foreach collection="#[payload]" maxConcurrency="4"> add <until-successful maxRetries="3" millisBetweenRetries="60000"> 5. After the line </email:send> add </until-successful>',
        ],
        template: `[[props|]]
<email:smtp-config name="Mail_SMTP">
  <email:smtp-connection host="[[host|\${smtp.host}]]" port="587"
      [[creds|user="\${smtp.user}" password="\${secure::smtp.password}"]]>
    <email:properties>
      <email:property key="mail.smtp.starttls.enable" value="true"/>
    </email:properties>
  </email:smtp-connection>
</email:smtp-config>

<flow name="delivery-mailFlow">
  <parallel-foreach collection="#[payload]"[[conc|>]]
    [[retry|]]
    ${DELIVERY_SEND}
    [[retryEnd|]]
  </parallel-foreach>
</flow>`,
        pass: {
          props: `<!-- config.yaml smtp.relay.host: "relay.mail.example.com" smtp.relay.user: "svc-delivery-mail" -->`,
          host: `\${smtp.relay.host}`,
          creds: `user="\${smtp.relay.user}" password="\${secure::smtp.relay.password}"`,
          conc: ` maxConcurrency="4">`,
          retry: `<until-successful maxRetries="3" millisBetweenRetries="60000">`,
          retryEnd: `</until-successful>`,
        },
        fields: {
          props: { accept: all(/smtp\.relay\.host/, /smtp\.relay\.user/), note: 'The relay host and user are not kept in properties.' },
          host: { accept: (v) => /^(\$\{\s*smtp\.relay\.host\s*\}|relay\.mail\.example\.com)$/i.test(v), note: 'The app still connects to the normal mail server, which allows 30 mails a minute. Use the relay host.' },
          creds: { accept: all(/user\s*=\s*["']\$\{smtp\.relay\.user\}["']/, /password\s*=\s*["']\$\{secure::smtp\.relay\.password\}["']/), note: 'The login must be the one of the relay account, from the relay properties.' },
          conc: { accept: (v) => { const m = /^maxConcurrency\s*=\s*["']?(\d+)["']?\s*>$/.exec(v); return Boolean(m) && Number(m[1]) >= 1 && Number(m[1]) <= 10 }, note: 'The Parallel For Each has no cap, or the cap is too high. Keep it small, so the relay is never flooded.' },
          retry: { accept: (v) => { const t = /^<until-successful\b([^>]*)>$/.exec(v); const ms = t && /millisBetweenRetries\s*=\s*["'](\d+)["']/.exec(t[1]); const n = t && /maxRetries\s*=\s*["'](\d+)["']/.exec(t[1]); return Boolean(ms) && Boolean(n) && Number(ms[1]) >= 30000 && Number(n[1]) >= 1 }, note: 'A refused mail must wait at least half a minute before the next try. A retry after 1 second hits the same limit.' },
          retryEnd: { accept: (v) => /^<\/until-successful>$/.test(v), note: 'The until-successful scope is not closed after the send.' },
        },
        wrongLog: [
          ['INFO', 'Deploying the new version of the application...'],
          ['INFO', 'delivery-mailFlow: 06:00, 2400 deliveries for today, sending'],
          ['ERROR', 'delivery-mailFlow: EMAIL:SEND 451 4.7.0 Rate limit exceeded, the mails are still refused'],
        ],
      },
    },
    quick: {
      options: [
        { label: 'Ask the mail team to raise the limit of the sender for today, then rerun only the 2,340 refused deliveries', ok: true, note: 'The missing mails go out and nobody gets a second one. The raise is for today only, and tomorrow at 06:00 the flow sends 2,400 at once again.', log: [['INFO', 'Mail team: deliveries@brightmart.example limit 300 a minute until 23:59'], ['INFO', 'delivery-mailFlow: rerun for 2340 refused deliveries started']] },
        { label: 'Rerun the whole 06:00 flow now', ok: false, note: 'The 60 customers who got a mail get a second one, and the run hits the same limit after 30 mails.', log: [['INFO', 'delivery-mailFlow: 2400 deliveries for today, sending'], ['ERROR', 'delivery-mailFlow: EMAIL:SEND 451 4.7.0 Rate limit exceeded: 30 messages a minute for this sender']] },
        { label: 'Send the mails from a team member mailbox with a mail merge', ok: false, note: 'A personal mailbox has the same kind of limit, and customer data leaves the integration for a laptop.' },
      ],
      relapse: 10,
      back: [['INFO', 'delivery-mailFlow: 06:00, 2400 deliveries for today, sending'], ['ERROR', 'delivery-mailFlow: EMAIL:SEND 451 4.7.0 Rate limit exceeded: 30 messages a minute for this sender']],
    },
    permanent: {
      file: 'src/main/mule/delivery-mail-sender.xml',
      where: 'Anypoint Studio: the Mail_SMTP configuration and the Parallel For Each of delivery-mailFlow, with config.yaml',
      lang: 'xml',
      before: `${SMTP}

<flow name="delivery-mailFlow">
  <parallel-foreach collection="#[payload]">
    ${DELIVERY_SEND}
  </parallel-foreach>
</flow>`,
      options: [
        {
          label: 'Send through the bulk relay with 4 at a time, and retry a refused mail after a minute',
          ok: true,
          note: 'The relay is built for application mail and takes 600 a minute, so 2,400 mails go out in about 5 minutes. maxConcurrency 4 keeps the app well under that. If the relay answers with a 4xx, until-successful waits 60 seconds and tries again, the way the SMTP answer asks, in place of logging the mail as lost.',
          after: `<!-- config.yaml
smtp.relay.host: "relay.mail.example.com"
smtp.relay.user: "svc-delivery-mail" -->
<email:smtp-config name="Mail_SMTP">
  <email:smtp-connection host="\${smtp.relay.host}" port="587"
      user="\${smtp.relay.user}" password="\${secure::smtp.relay.password}">
    <email:properties>
      <email:property key="mail.smtp.starttls.enable" value="true"/>
    </email:properties>
  </email:smtp-connection>
</email:smtp-config>

<flow name="delivery-mailFlow">
  <parallel-foreach collection="#[payload]" maxConcurrency="4">
    <until-successful maxRetries="3" millisBetweenRetries="60000">
    ${DELIVERY_SEND}
    </until-successful>
  </parallel-foreach>
</flow>`,
        },
        {
          label: 'Wrap the send in until-successful, 5 retries 1 second apart',
          ok: false,
          note: 'The limit is per minute. Retries a second later are refused again and count against the same limit, so fewer mails get through.',
          after: `${SMTP}

<flow name="delivery-mailFlow">
  <parallel-foreach collection="#[payload]">
    <until-successful maxRetries="5" millisBetweenRetries="1000">
    ${DELIVERY_SEND}
    </until-successful>
  </parallel-foreach>
</flow>`,
        },
        {
          label: 'Put all customers in the BCC of one mail',
          ok: false,
          note: 'Each customer needs their own date and time slot, so one mail cannot carry it. Mail servers also cap recipients per message, often at 500.',
          after: `${SMTP}

<email:send config-ref="Mail_SMTP" fromAddress="deliveries@brightmart.example"
    subject="Your delivery today">
  <email:bcc-addresses>
    <email:bcc-address value="#[payload.email joinBy ',']"/>
  </email:bcc-addresses>
  <email:body contentType="text/plain">
    <email:content>Your order is delivered today.</email:content>
  </email:body>
</email:send>`,
        },
        {
          label: 'Set maxConcurrency to 32 to send them all before the limit starts',
          ok: false,
          note: 'The limit counts mails a minute from the first one. Sending faster reaches 30 sooner and the rest is refused as before.',
          after: `${SMTP}

<flow name="delivery-mailFlow">
  <parallel-foreach collection="#[payload]" maxConcurrency="32">
    ${DELIVERY_SEND}
  </parallel-foreach>
</flow>`,
        },
      ],
    },
    retest: [
      ['INFO', 'delivery-mailFlow: 06:00, 2600 deliveries for today, sending through the relay'],
      ['WARN', 'delivery-mailFlow: relay answered 451 4.7.0 for delivery D-{n}, retry in 60 s'],
      ['INFO', 'delivery-mailFlow: delivery D-{n} mailed on the second try'],
      ['INFO', 'delivery-mailFlow: 2600 of 2600 mailed in 5 minutes, 0 refused'],
    ],
    second: {
      title: 'Customers get the delivery mail twice',
      symptom: 'The morning run ends with 0 refused. The help desk now gets calls from customers who hold two identical delivery mails.',
      error: 'No error: 190 deliveries were mailed twice, with 2 queue ids each',
      log: [
        ['INFO', 'delivery-mailFlow: 2600 deliveries read, 2600 different delivery ids'],
        ['WARN', 'Mail_SMTP: read timed out after 30000 ms waiting for the answer to D-{n}'],
        ['INFO', 'delivery-mailFlow: until-successful retry for D-{n} in 60 s'],
        ['WARN', 'Relay log: D-{n} accepted twice, 250 OK both times, 2 queue ids'],
      ],
      causes: [
        { label: 'The select returns some deliveries twice, so they are mailed twice.', ok: false },
        { label: 'The relay answers slowly under load. The read times out after the relay has accepted the mail, until-successful sends it again, and the customer gets two.', ok: true },
        { label: 'The Parallel For Each runs one delivery in two threads at once.', ok: false },
        { label: 'The relay limit is too low again and refuses the mails, so they are sent again.', ok: false },
      ],
      fixWhere: 'src/main/mule/relay-connection.xml: the email:properties of the Mail_SMTP connection in delivery-mail-sender.xml',
      fix: [
        { label: 'Set mail.smtp.timeout to 120 seconds on the relay connection, so a slow answer is waited for in place of retried', ok: true, note: 'The mail is accepted once and its answer is read once. The retry is left for a real 4xx answer, where the relay has not taken the mail.', log: [['INFO', 'Mail_SMTP: mail.smtp.timeout 120000, app redeployed']] },
        { label: 'Set maxRetries to 0 on the until-successful', ok: false, note: 'The copies stop, but a 4xx answer from the relay is no longer retried and those mails are lost again, as in the first incident.', log: [['INFO', 'until-successful maxRetries 0, app redeployed'], ['ERROR', 'delivery-mailFlow: EMAIL:SEND 451 4.7.0 for D-{n}, not retried, not mailed']] },
        { label: 'Raise millisBetweenRetries to 300000', ok: false, note: 'The second copy goes out 5 minutes later in place of 1. The customer still gets two mails and the run takes much longer.', log: [['INFO', 'millisBetweenRetries 300000, app redeployed'], ['WARN', 'Relay log: D-{n} accepted twice, 5 minutes apart']] },
        { label: 'Set maxConcurrency to 1', ok: false, note: 'The run is much slower and a slow answer still times out. The retry still sends a second copy.', log: [['INFO', 'maxConcurrency 1, app redeployed'], ['WARN', 'Mail_SMTP: read timed out after 30000 ms waiting for the answer to D-{n}']] },
      ],
      deployed: [['INFO', 'delivery-mailFlow: slow answers are waited for up to 120 s, 2600 mailed, 0 sent twice']],
      lesson: 'The retry that saved the lost mails also sends a second copy when only the answer is lost. Next time ask what happens to a call that worked but timed out, and look in the relay log for one delivery id twice.',
    },
    cause: 'The flow sends every mail of the day at once from a normal mailbox, which the mail server limits to 30 a minute. A 451 answer means try again later, but On Error Continue only logs it, so each refused mail is lost.',
    runbook: {
      quick: 'Get a raised limit for today and rerun only the deliveries that were refused.',
      permanent: 'Send application mail through the bulk relay the mail team provides, cap the Parallel For Each with maxConcurrency, and retry a 4xx answer after a delay with until-successful in place of logging it.',
      where: ['src/main/mule/delivery-mail-sender.xml: Mail_SMTP and the parallel-foreach of delivery-mailFlow', 'src/main/resources/config.yaml: smtp.relay.*'],
      prevent: ['Store a mailed flag per delivery, so a rerun only sends what is missing', 'Agree the sending volume with the mail team before go-live and test with a full day of deliveries'],
    },
  },

  {
    id: 'email-attachment-too-big',
    title: 'Month-end report too big for the mail server',
    severity: 'P2',
    error: 'EMAIL:SEND: 552 5.3.4 Message size exceeds fixed maximum message size',
    symptom: 'The nightly sales report goes out fine all month. At month end the CSV is 61 MB and the mail is refused.',
    story:
      'Brightmart mails a sales report to 40 store managers every night. sales-report-mailer selects the sales lines of the month and sends them as a CSV file. The report went out all month. On the last night of the month the send fails, and the scheduler tries again each hour.',
    app: 'sales-report-mailer',
    flow: {
      name: 'sales-reportFlow',
      steps: [
        ['src', 'Scheduler', 'cron 01:00, then every hour on error'],
        ['db', 'Database Select', 'SALES_LINES of the month'],
        ['csv', 'Transform Message', 'output application/csv'],
        ['send', 'Email Send', 'CSV as attachment'],
      ],
      handler: ['On Error Propagate', 'ANY'],
      after: [
        ['src', 'Scheduler', 'cron 01:00'],
        ['db', 'Database Select', 'SALES_LINES, fetchSize 5000'],
        ['csv', 'Transform Message', 'CSV, deferred'],
        ['store', 'Flow Reference', 'store-report-in-blob, link valid 7 days'],
        ['send', 'Email Send', 'link in the body, no attachment'],
      ],
    },
    failAt: 'send',
    metrics: [
      { id: 'managers', label: 'Store managers with the report', start: 0, broken: 0, patched: 5, fixed: 8, max: 40 },
      { id: 'failed', label: 'Send attempts refused', start: 3, broken: 0.25, patched: 0, fixed: 0 },
    ],
    logs: {
      start: [
        ['INFO', 'sales-reportFlow: 612400 sales lines, CSV 61.2 MB'],
        ['ERROR', 'sales-reportFlow: EMAIL:SEND 552 5.3.4 Message size exceeds fixed maximum message size'],
      ],
      broken: [
        ['INFO', 'sales-reportFlow: hourly retry, building the CSV again'],
        ['WARN', 'sales-reportFlow: heap 81% while the attachment is encoded'],
        ['ERROR', 'sales-reportFlow: EMAIL:SEND 552 5.3.4 Message size exceeds fixed maximum message size'],
        ['WARN', 'Store manager: no sales report this morning'],
      ],
      patched: [['INFO', 'Store manager {n}: opened the report from the shared site']],
      fixed: [['INFO', 'Store manager {n}: downloaded the report from the link']],
    },
    evidence: [
      { title: 'Mail server limits', text: 'Max message size: 35 MB (including encoding)\nAttachments are base64 encoded: a file grows by about a third' },
      { title: 'Report size by night', text: 'Nov 01   2.1 MB\nNov 15  30.4 MB\nNov 29  58.7 MB\nNov 30  61.2 MB' },
      { title: 'The send in sales-report-mailer.xml', text: '<email:send config-ref="Mail_SMTP" ...>\n  <email:attachments>#[{ (\'sales_\' ++ vars.month ++ \'.csv\'): payload }]</email:attachments>\n</email:send>' },
    ],
    guide: {
      plain: {
        happened: 'The month-end sales report mail is refused by the mail server.',
        why: 'The CSV grows every day. At 61 MB it is about 82 MB once it is encoded for mail, and the mail server takes at most 35 MB.',
        goal: 'Change the file so the report is streamed to blob storage, and the mail carries a link and no file.',
      },
      terms: [
        ['Attachment', 'A file that travels inside the mail.'],
        ['Base64', 'A way to write a file as text for mail. It makes the file about a third bigger.'],
        ['Streaming', 'Reading and writing data piece by piece, so the whole file is never held in memory.'],
        ['deferred', 'A DataWeave setting: rows are made when the next step asks for them, not all at once.'],
        ['fetchSize', 'How many rows the database sends to the app in one block.'],
      ],
      tools: [
        { id: 'limits', title: 'Mail server limits', relevant: true, text: 'Maximum message size: 35 MB, counted after encoding\nAttachments are base64 encoded\nA file grows by about a third', says: 'The server counts the encoded size. A 61 MB file is about 82 MB, far over 35 MB.' },
        { id: 'sizes', title: 'Size of the report by night', relevant: true, text: 'Nov 01    2.1 MB\nNov 15   30.4 MB\nNov 29   58.7 MB\nNov 30   61.2 MB', says: 'The file grows every day. Any attached file will cross the limit at some point of the month.' },
        { id: 'xml', title: 'The send in sales-report-mailer.xml', relevant: true, text: 'email:send  Mail_SMTP, to the store managers\n  email:attachments  the CSV payload\nThe whole month is built in memory', says: 'The data goes in the mail as an attachment, and the file is built whole.' },
        { id: 'db', title: 'Database: SALES_LINES select', relevant: false, text: 'Rows for the month: 612,400\nSelect time: 41 s\nErrors: 0', says: 'The select works. Reading the data is not the problem.' },
        { id: 'boxes', title: 'Mailboxes of the store managers', relevant: false, text: 'Mailboxes: 40\nFree space: more than 1 GB each\nNo mailbox is full', says: 'The receiving side has room. The refusal comes from the sending server.' },
        { id: 'login', title: 'Mail server: login of reports@brightmart.example', relevant: false, text: 'Login accepted, TLS 1.2\nSmall mails of today: accepted', says: 'The login works and small mails go through. Only the big one is refused.' },
      ],
      edit: {
        hints: [
          'Open src/main/mule/sales-report-mailer.xml. Change this: the select, the transform and the send of sales-reportFlow.',
          'Stream the CSV to blob storage, and mail a link that works for 7 days. The select gets a fetchSize, the CSV gets deferred=true, a flow reference stores the file, and the body becomes HTML with the link.',
          '1. Replace <db:select config-ref="Sales_DB"> with <db:select config-ref="Sales_DB" fetchSize="5000"> 2. After the line output application/csv add deferred=true 3. After the line </ee:transform> add <!-- uploads the stream to the reports container, returns a link valid 7 days --> <flow-ref name="store-report-in-blob" target="reportLink"/> 4. In <email:body>, replace text/plain with text/html; charset=UTF-8 5. Replace <email:content>The sales report of the month is attached.</email:content> </email:body> <email:attachments>#[{ (\'sales_\' ++ vars.month ++ \'.csv\'): payload } with <email:content>#[\'<p>The sales report of \' ++ vars.month ++ \' is ready.</p>\' ++ \'<p><a href="\' ++ vars.reportLink ++ \'">Download it</a> (valid 7 days).</p>\' 6. Replace </email:attachments> with </email:content> </email:body>',
        ],
        template: `[[sel|<db:select config-ref="Sales_DB">]]
  <db:sql>SELECT * FROM SALES_LINES WHERE sale_month = :month</db:sql>
  <db:input-parameters>#[{ month: vars.month }]</db:input-parameters>
</db:select>
<ee:transform>
  <ee:set-payload>%dw 2.0
output application/csv [[defer|]]
---
payload</ee:set-payload>
</ee:transform>
[[ref|]]
<email:send config-ref="Mail_SMTP" fromAddress="reports@brightmart.example"
    subject="#['Sales report ' ++ vars.month]">
  <email:to-addresses>
    <email:to-address value="store-managers@brightmart.example"/>
  </email:to-addresses>
  <email:body contentType="[[ct|text/plain]]">
    [[msg|<email:content>The sales report of the month is attached.</email:content> </email:body> <email:attachments>#[{ ('sales_' ++ vars.month ++ '.csv'): payload }]]][[end|</email:attachments>]]
</email:send>`,
        pass: {
          sel: `<db:select config-ref="Sales_DB" fetchSize="5000">`,
          defer: 'deferred=true',
          ref: `<!-- uploads the stream to the reports container, returns a link valid 7 days --> <flow-ref name="store-report-in-blob" target="reportLink"/>`,
          ct: 'text/html; charset=UTF-8',
          msg: `<email:content>#['<p>The sales report of ' ++ vars.month ++ ' is ready.</p>' ++ '<p><a href="' ++ vars.reportLink ++ '">Download it</a> (valid 7 days).</p>'`,
          end: `</email:content> </email:body>`,
        },
        fields: {
          sel: { accept: all(/^<db:select\b/, /config-ref\s*=\s*["']Sales_DB["']/, /fetchSize\s*=\s*["']?[1-9]\d*["']?/, /\/?>$/), note: 'The select has no fetchSize, so it does not hand the rows over in blocks.' },
          defer: { accept: (v) => /^deferred\s*=\s*true$/i.test(v), note: 'The CSV is still built whole in memory. It needs deferred=true.' },
          ref: { accept: all(/<flow-ref\b/, /name\s*=\s*["']store-report-in-blob["']/, /target\s*=\s*["']\w+["']/), note: 'Nothing stores the file in blob storage and keeps a link for the mail.' },
          ct: { accept: (v) => /^text\/html(\s*;\s*charset\s*=\s*"?utf-8"?)?$/i.test(v), note: 'The body is still plain text, so the link cannot be clicked.' },
          msg: { accept: all(/^<email:content>/, /vars\.reportLink/, /href/, no(/email:attachments/)), note: 'The mail does not carry the link from reportLink, or the CSV is still attached.' },
          end: { accept: (v) => /^<\/email:content>\s*<\/email:body>$/.test(v), note: 'The content and the body of the mail are not closed where the old attachment ended.' },
        },
        wrongLog: [
          ['INFO', 'Deploying the new version of the application...'],
          ['INFO', 'sales-reportFlow: 612400 sales lines, CSV 61.2 MB'],
          ['ERROR', 'sales-reportFlow: EMAIL:SEND 552 5.3.4 Message size exceeds fixed maximum message size'],
        ],
      },
    },
    quick: {
      options: [
        { label: 'Save tonight\'s CSV on the shared reports site by hand and mail the managers the link', ok: true, note: 'The managers get the report this morning. The next nights of the month the file is still over the limit, and the flow fails again.', log: [['INFO', 'sales_2026-11.csv uploaded to the reports site'], ['INFO', 'Mail to store-managers@brightmart.example: the link to the report']] },
        { label: 'Run the flow again by hand', ok: false, note: 'The CSV is the same size and the server refuses it the same way.', log: [['INFO', 'sales-reportFlow: started by hand'], ['ERROR', 'sales-reportFlow: EMAIL:SEND 552 5.3.4 Message size exceeds fixed maximum message size']] },
        { label: 'Ask the mail team to raise the size limit to 150 MB', ok: false, note: 'Many store mailboxes and phones refuse such a mail on the receiving side, and 40 copies of 82 MB fill the mail stores every night.' },
      ],
      relapse: 10,
      back: [['INFO', 'sales-reportFlow: 01:00, CSV 63.0 MB'], ['ERROR', 'sales-reportFlow: EMAIL:SEND 552 5.3.4 Message size exceeds fixed maximum message size']],
    },
    permanent: {
      file: 'src/main/mule/sales-report-mailer.xml',
      where: 'Anypoint Studio: the select, the transform and the send of sales-reportFlow',
      lang: 'xml',
      before: REPORT_BEFORE,
      options: [
        {
          label: 'Stream the CSV to blob storage and mail a link in place of the file',
          ok: true,
          note: 'fetchSize and deferred=true stream the rows to the CSV, so memory stays flat. The file goes to a reports container, and the mail carries a link that needs a sign in and expires after 7 days. The mail stays a few KB whatever the size of the month.',
          after: `<db:select config-ref="Sales_DB" fetchSize="5000">
  <db:sql>SELECT * FROM SALES_LINES WHERE sale_month = :month</db:sql>
  <db:input-parameters>#[{ month: vars.month }]</db:input-parameters>
</db:select>
<ee:transform>
  <ee:set-payload>%dw 2.0
output application/csv deferred=true
---
payload</ee:set-payload>
</ee:transform>
<!-- uploads the stream to the reports container, returns a link valid 7 days -->
<flow-ref name="store-report-in-blob" target="reportLink"/>
<email:send config-ref="Mail_SMTP" fromAddress="reports@brightmart.example"
    subject="#['Sales report ' ++ vars.month]">
  <email:to-addresses>
    <email:to-address value="store-managers@brightmart.example"/>
  </email:to-addresses>
  <email:body contentType="text/html; charset=UTF-8">
    <email:content>#['<p>The sales report of ' ++ vars.month ++ ' is ready.</p>'
      ++ '<p><a href="' ++ vars.reportLink ++ '">Download it</a> (valid 7 days).</p>']</email:content>
  </email:body>
</email:send>`,
        },
        {
          label: 'Zip the CSV with the Compression module before attaching it',
          ok: false,
          note: 'Zipped it fits this month, about 12 MB. The report grows every month, the whole file is still built in memory, and the next quarter end goes over again.',
          after: REPORT_BEFORE.replace(
            '<email:send',
            `<compression:compress>
  <compression:compressor>
    <compression:zip-compressor/>
  </compression:compressor>
</compression:compress>
<email:send`,
          ).replace("'.csv'", "'.zip'"),
        },
        {
          label: 'Send the report as 4 mails, one per region',
          ok: false,
          note: 'Each mail is still near the limit at month end, a manager must put 4 files back together, and when one mail is refused nobody can tell that a region is missing.',
          after: `<foreach collection="#[payload groupBy $.region pluck $]">
${REPORT_BEFORE.split('\n').slice(4).join('\n')}
</foreach>`,
        },
      ],
    },
    retest: [
      ['INFO', 'sales-reportFlow: 01:00, 631800 sales lines, CSV 63.0 MB streamed to the reports container'],
      ['DEBUG', 'sales-reportFlow: heap 34%, mail size 6 KB'],
      ['INFO', 'sales-reportFlow: mail with the link sent to store-managers@brightmart.example'],
    ],
    second: {
      title: 'Report upload stops halfway at month end',
      symptom: 'The mail with the link is not sent. The upload to the reports container starts and ends with a database error after 12 minutes.',
      error: 'DB:CONNECTIVITY: The cursor was closed: session idle for more than 600 seconds',
      log: [
        ['INFO', 'sales-reportFlow: 631800 sales lines, streaming to the reports container, heap 31%'],
        ['WARN', 'Reports container: upload throttled, waiting 11 minutes'],
        ['ERROR', 'sales-reportFlow: DB:CONNECTIVITY cursor closed, session idle for 660 s, 38 MB of 63 MB uploaded'],
      ],
      causes: [
        { label: 'The mail server refuses the mail with the link because it is too large.', ok: false },
        { label: 'The heap is full because deferred does not stream the CSV.', ok: false },
        { label: 'The select is read at the speed of the upload. When the container throttles the upload, the cursor sits idle longer than the 600 seconds the database allows, and the database closes it.', ok: true },
        { label: 'The link expiry of 7 days is too short for the upload.', ok: false },
      ],
      fixWhere: 'src/main/mule/report-upload.xml: between the transform and the flow-ref store-report-in-blob of sales-reportFlow',
      fix: [
        { label: 'Raise fetchSize to 50000', ok: false, note: 'The select reads bigger blocks and holds more rows in memory, but the cursor still waits as long when the upload stalls.', log: [['INFO', 'fetchSize 50000, app redeployed'], ['ERROR', 'sales-reportFlow: DB:CONNECTIVITY cursor closed, session idle for 660 s']] },
        { label: 'Ask the database team to remove the idle limit of the reporting user', ok: false, note: 'It hides this stall, but the limit protects the database from forgotten sessions, and a longer stall brings the error back.', log: [['INFO', 'Database team: request refused, the idle limit is the same for all users']] },
        { label: 'Set the reconnection of Sales_DB to reconnect forever', ok: false, note: 'A new connection has no cursor. The select starts again and the upload restarts from the first row, so the file is cut or doubled.', log: [['INFO', 'Sales_DB: reconnect forever, app redeployed'], ['WARN', 'sales-reportFlow: select started again, upload restarted from row 1']] },
        { label: 'Write the CSV to a file in the work folder first, close the cursor, then upload the file to the container', ok: true, note: 'The select reads at the speed of the disk and ends in a few minutes. The upload can stall as long as it needs, because it reads a local file with no database session. About 63 MB of disk is used for a short time.', log: [['INFO', 'sales-reportFlow: select finished, cursor closed, upload reads the local file']] },
      ],
      deployed: [['INFO', 'sales-reportFlow: CSV written to the work folder in 3 minutes, cursor closed, upload of 63 MB started']],
      lesson: 'Streaming kept the database cursor open for as long as the upload took. At month end the upload was slow enough to pass the idle limit. Next time ask which connection stays open while a stream is read, and for how long.',
    },
    cause: 'The flow attaches the whole month of sales lines to one mail. The file grows every day of the month, and encoding adds about a third. On the last nights the mail is over the 35 MB the server accepts, and the whole file is held in memory to build it.',
    runbook: {
      quick: 'Put the file on a shared site by hand and send the managers the link.',
      permanent: 'Do not attach data that grows. Stream it to storage (blob or a file share) and mail a link with a sign in and an expiry. Keep attachments for small files with a known top size.',
      where: ['src/main/mule/sales-report-mailer.xml: db:select, the transform and email:send', 'A store-report-in-blob flow in the common library, with the container and link expiry in properties'],
      prevent: ['Test the report with month-end data before go-live', 'Log the size of each report and alert above 20 MB'],
    },
  },

  {
    id: 'email-alert-flood',
    title: 'One alert mail per failed record floods support',
    severity: 'P3',
    error: 'EMAIL:SEND: 421 4.7.0 Sending limit reached for alerts@brightmart.example',
    symptom: 'A bad price file sends 18,400 alert mails. The support mailbox fills up and a real outage alert is lost in it.',
    story:
      'Brightmart loads about 52,000 vendor prices every night with a Batch Job in price-feed-sync. Tonight many records of the vendor file failed. The support team got thousands of alert mails, the mail server then blocked the sender, and an alert about an order system outage went unseen for an hour.',
    app: 'price-feed-sync',
    flow: {
      name: 'price-feedFlow',
      steps: [
        ['src', 'Scheduler', 'cron 01:00'],
        ['job', 'Batch Job', 'price-feed-batch, maxFailedRecords -1'],
        ['step', 'Batch Step', 'upsert-price'],
        ['mail', 'Email Send', 'in the step error handler, one mail per record'],
      ],
      handler: ['On Error Propagate', 'inside the batch step: sends a mail'],
      after: [
        ['src', 'Scheduler', 'cron 01:00'],
        ['job', 'Batch Job', 'price-feed-batch, maxFailedRecords -1'],
        ['step', 'Batch Step', 'upsert-price, no mail'],
        ['fail', 'Batch Step ONLY_FAILURES', 'aggregator 500, rows to failed CSV'],
        ['mail', 'On Complete', 'one summary mail with the failed CSV'],
      ],
    },
    failAt: 'mail',
    metrics: [
      { id: 'alerts', label: 'Alert mails sent tonight', start: 6200, broken: 300, patched: 0, fixed: 0 },
      { id: 'unread', label: 'Unread mails in the support mailbox', start: 6200, broken: 300, patched: -900, fixed: -900 },
      { id: 'summary', label: 'Summary mails sent', start: 0, broken: 0, patched: 0, fixed: 0, retest: 1 },
    ],
    logs: {
      start: [
        ['INFO', 'price-feed-batch: 52000 records loaded into the batch queue'],
        ['ERROR', 'upsert-price: currency is empty for SKU-{n}, alert mail sent'],
      ],
      broken: [
        ['ERROR', 'upsert-price: currency is empty for SKU-{n}, alert mail sent'],
        ['ERROR', 'upsert-price: currency is empty for SKU-{n}, alert mail sent'],
        ['ERROR', 'upsert-price: EMAIL:SEND 421 4.7.0 Sending limit reached for alerts@brightmart.example'],
        ['WARN', 'Support: order-api outage alert from 01:40 found under 9000 price alerts'],
      ],
      patched: [['INFO', 'Support mailbox rule: price alert moved to the Price feed folder']],
      fixed: [['INFO', 'price-feed-batch: record {n} upserted']],
    },
    evidence: [
      { title: 'Support mailbox', text: 'Unread: 6,200 and rising\nSubject: Price row failed: SKU-40112\nSubject: Price row failed: SKU-40113\nSubject: Price row failed: SKU-40114' },
      { title: 'Batch job result (Runtime Manager)', text: 'price-feed-batch  instance 7f3a\nTotal 52000  Successful 33600  Failed 18400' },
      { title: 'The batch step in price-feed-sync.xml', text: `<batch:step name="upsert-price">\n  <try>\n    <db:update config-ref="Pricing_DB">...</db:update>\n    <error-handler>\n      <on-error-propagate type="ANY">\n        <email:send config-ref="Alert_SMTP" .../>\n      </on-error-propagate>\n    </error-handler>\n  </try>\n</batch:step>` },
    ],
    guide: {
      plain: {
        happened: 'One bad price file made the app send 18,400 alert mails to support, and a real outage alert was lost in them.',
        why: 'The alert mail is sent from the error handler of the record step, so every failed record sends its own mail. The mail server then blocked the sender.',
        goal: 'Change the file so failed records are collected, and one summary mail is sent when the job ends.',
      },
      terms: [
        ['Batch job', 'A Mule job that handles a big list of records, one record at a time, in steps.'],
        ['ONLY_FAILURES', 'A batch step setting: the step receives only the records that failed in an earlier step.'],
        ['Aggregator', 'A batch block that gathers records and handles them in groups, here 500 at a time.'],
        ['On Complete', 'A phase that runs once, when the whole batch job is done.'],
        ['Error handler', 'The part of a scope that decides what happens when a step fails.'],
      ],
      tools: [
        { id: 'box', title: 'Support mailbox', relevant: true, text: 'Unread: 6,200 and rising\nPrice row failed: SKU-40112\nPrice row failed: SKU-40113\nSame sender, one mail per SKU', says: 'Every mail is about one single row. The flood is one mail per failed record.' },
        { id: 'job', title: 'Runtime Manager: batch job price-feed-batch', relevant: true, text: 'Instance 7f3a\nTotal 52000   Successful 33600   Failed 18400', says: '18,400 failed records and 18,400 mails: one for one.' },
        { id: 'xml', title: 'The batch step in price-feed-sync.xml', relevant: true, text: 'batch:step upsert-price\n  try  db:update\n    on-error-propagate ANY  email:send to integration-support', says: 'The mail is sent inside the step that runs for each record.' },
        { id: 'db', title: 'Pricing database', relevant: false, text: '33,600 rows upserted tonight\nDeadlocks: 0\nTimeouts: 0', says: 'The database works. The failed rows fail on their data, not on the database.' },
        { id: 'worker', title: 'Runtime Manager: worker health', relevant: false, text: 'CPU 38%\nHeap 55%\nRestarts: 0', says: 'The worker is healthy. This is not a resource problem.' },
        { id: 'sched', title: 'Scheduler of price-feedFlow', relevant: false, text: 'Cron 01:00 fired once\nOne job instance started', says: 'The job started once. It is not running twice.' },
      ],
      edit: {
        hints: [
          'Open src/main/mule/price-feed-sync.xml. Change this: the batch steps and the On Complete of price-feed-batch.',
          'Let the record fail without a mail. A second step with ONLY_FAILURES gets the failed records and writes them 500 at a time to one file. On Complete sends one mail with that file.',
          '1. Replace <try> <db:update config-ref="Pricing_DB">...</db:update> <error-handler> <on-error-propagate type="ANY"> with <db:update config-ref="Pricing_DB">...</db:update> </batch:step> <batch:step name="collect-failures" acceptPolicy="ONLY_FAILURES"> <batch:aggregator size="500"> <file:write path="#[\'/data/failed/price_\' ++ vars.runDate ++ \'.csv\']" mode="APPEND"> <file:content>#[output application/csv header=false --- payload]</file:content> </file:write> </batch:aggregator> </batch:step> </batch:process-records> <batch:on-complete> 2. In <email:send>, replace Price row failed: \' ++ payload.sku with Price feed: \' ++ payload.failedRecords ++ \' of \' ++ payload.totalRecords ++ \' rows failed\' 3. In <email:content>, replace error.description with \'Loaded: \' ++ payload.successfulRecords ++ \'. Failed: \' ++ payload.failedRecords ++ \'. The failed rows are attached.\' 4. After the line </email:body> add <email:attachments>#[{ \'failed_prices.csv\': vars.failedFile }]</email:attachments> 5. Replace </on-error-propagate> </error-handler> </try> </batch:step> </batch:process-records> with </batch:on-complete>',
        ],
        template: `<batch:job jobName="price-feed-batch" maxFailedRecords="-1">
  <batch:process-records>
    <batch:step name="upsert-price">
      [[steps|<try> <db:update config-ref="Pricing_DB">...</db:update> <error-handler> <on-error-propagate type="ANY">]]
        <email:send config-ref="Alert_SMTP"
            fromAddress="alerts@brightmart.example"
            subject="#['[[subj|Price row failed: ' ++ payload.sku]]]">
          <email:to-addresses>
            <email:to-address value="integration-support@brightmart.example"/>
          </email:to-addresses>
          <email:body contentType="text/plain">
            <email:content>#[[[cont|error.description]]]</email:content>
          </email:body>
          [[att|]]
        </email:send>
      [[close|</on-error-propagate> </error-handler> </try> </batch:step> </batch:process-records>]]
</batch:job>`,
        pass: {
          steps: `<db:update config-ref="Pricing_DB">...</db:update> </batch:step> <batch:step name="collect-failures" acceptPolicy="ONLY_FAILURES"> <batch:aggregator size="500"> <file:write path="#['/data/failed/price_' ++ vars.runDate ++ '.csv']" mode="APPEND"> <file:content>#[output application/csv header=false --- payload]</file:content> </file:write> </batch:aggregator> </batch:step> </batch:process-records> <batch:on-complete>`,
          subj: `Price feed: ' ++ payload.failedRecords ++ ' of ' ++ payload.totalRecords ++ ' rows failed'`,
          cont: `'Loaded: ' ++ payload.successfulRecords ++ '. Failed: ' ++ payload.failedRecords ++ '. The failed rows are attached.'`,
          att: `<email:attachments>#[{ 'failed_prices.csv': vars.failedFile }]</email:attachments>`,
          close: `</batch:on-complete>`,
        },
        fields: {
          steps: { accept: all(/<db:update\b/, /<batch:step\b[^>]*acceptPolicy\s*=\s*["']ONLY_FAILURES["']/, /<batch:aggregator\b[^>]*size\s*=\s*["'][1-9]\d*["']/, /<batch:on-complete>/, no(/<try\b/), no(/on-error-propagate/)), note: 'Records still send a mail from the error handler, or there is no step for failures only with an aggregator, or On Complete is not opened.' },
          subj: { accept: all(/failedRecords|totalRecords/, no(/payload\.sku/)), note: 'The subject is still about one SKU. A summary mail names the counts of the job.' },
          cont: { accept: all(/successfulRecords|failedRecords/, no(/error\.description/)), note: 'The content is still the error of one record. A summary gives loaded and failed counts.' },
          att: { accept: all(/<email:attachments>/, /vars\.failedFile/), note: 'The failed rows are not attached to the summary mail.' },
          close: { accept: (v) => /^<\/batch:on-complete>$/.test(v), note: 'The On Complete phase is not closed after the mail.' },
        },
        wrongLog: [
          ['INFO', 'Deploying the new version of the application...'],
          ['ERROR', 'upsert-price: currency is empty for a record, alert mail sent'],
          ['WARN', 'Support mailbox: unread mails still rise, one mail for each failed record'],
        ],
      },
    },
    quick: {
      options: [
        { label: 'Stop the price-feed-sync schedule, move the price alerts out of the support mailbox with a rule, and reload once the vendor fixes the file', ok: true, note: 'The flood stops and support can see real alerts again. The flow still mails once per failed record, so the next bad file floods the mailbox again.', log: [['INFO', 'Runtime Manager: price-feedFlow schedule stopped'], ['INFO', 'Support mailbox: rule created, subject starts with Price row failed, move to Price feed']] },
        { label: 'Restart the application', ok: false, note: 'The batch job is stored in a persistent queue. After the restart it goes on with the remaining records and keeps sending mails.', log: [['INFO', 'Application restarted'], ['INFO', 'price-feed-batch: instance 7f3a resumed, 9200 records left'], ['ERROR', 'upsert-price: currency is empty for SKU-{n}, alert mail sent']] },
        { label: 'Delete every mail in the support mailbox', ok: false, note: 'The flood keeps coming, and the real outage alert is deleted with the rest.' },
      ],
      relapse: 10,
      back: [['INFO', 'Vendor price file reloaded, 2600 rows with a currency of 3 digits'], ['ERROR', 'upsert-price: currency is not valid for SKU-{n}, alert mail sent'], ['WARN', 'The flood is back: the flow still mails once per failed record.']],
    },
    permanent: {
      file: 'src/main/mule/price-feed-sync.xml',
      where: 'Anypoint Studio: the batch steps and the On Complete of price-feed-batch',
      lang: 'xml',
      before: `<batch:job jobName="price-feed-batch" maxFailedRecords="-1">
  <batch:process-records>
    <batch:step name="upsert-price">
      <try>
        <db:update config-ref="Pricing_DB">...</db:update>
        <error-handler>
          <on-error-propagate type="ANY">
            ${ALERT_MAIL}
          </on-error-propagate>
        </error-handler>
      </try>
    </batch:step>
  </batch:process-records>
</batch:job>`,
      options: [
        {
          label: 'Collect the failed records in a step for failures only, and send one summary mail in On Complete',
          ok: true,
          note: 'The record still fails, so the batch counts it. A second step with acceptPolicy ONLY_FAILURES receives only the failed records, and its aggregator writes them 500 at a time to one CSV. On Complete runs once per job and sends one mail with the counts and the CSV. 18,400 failures become one mail.',
          after: `<batch:job jobName="price-feed-batch" maxFailedRecords="-1">
  <batch:process-records>
    <batch:step name="upsert-price">
      <db:update config-ref="Pricing_DB">...</db:update>
    </batch:step>
    <batch:step name="collect-failures" acceptPolicy="ONLY_FAILURES">
      <batch:aggregator size="500">
        <file:write path="#['/data/failed/price_' ++ vars.runDate ++ '.csv']"
            mode="APPEND">
          <file:content>#[output application/csv header=false --- payload]</file:content>
        </file:write>
      </batch:aggregator>
    </batch:step>
  </batch:process-records>
  <batch:on-complete>
    <email:send config-ref="Alert_SMTP" fromAddress="alerts@brightmart.example"
        subject="#['Price feed: ' ++ payload.failedRecords ++ ' of ' ++ payload.totalRecords ++ ' rows failed']">
      <email:to-addresses>
        <email:to-address value="integration-support@brightmart.example"/>
      </email:to-addresses>
      <email:body contentType="text/plain">
        <email:content>#['Loaded: ' ++ payload.successfulRecords ++ '. Failed: ' ++ payload.failedRecords ++ '. The failed rows are attached.']</email:content>
      </email:body>
      <email:attachments>#[{ 'failed_prices.csv': vars.failedFile }]</email:attachments>
    </email:send>
  </batch:on-complete>
</batch:job>`,
        },
        {
          label: 'Wrap the alert mail in an Async scope',
          ok: false,
          note: 'The batch step no longer waits for the mail, but it is still one mail per failed record. The mailbox floods as fast.',
          after: `<batch:job jobName="price-feed-batch" maxFailedRecords="-1">
  <batch:process-records>
    <batch:step name="upsert-price">
      <try>
        <db:update config-ref="Pricing_DB">...</db:update>
        <error-handler>
          <on-error-propagate type="ANY">
            <async>
            ${ALERT_MAIL}
            </async>
          </on-error-propagate>
        </error-handler>
      </try>
    </batch:step>
  </batch:process-records>
</batch:job>`,
        },
        {
          label: 'Set a variable alertSent after the first mail and skip the mail when it is true',
          ok: false,
          note: 'Each batch record has its own variables. A variable set while one record runs is not seen by the next record, so every record still sends its mail.',
          after: `<batch:job jobName="price-feed-batch" maxFailedRecords="-1">
  <batch:process-records>
    <batch:step name="upsert-price">
      <try>
        <db:update config-ref="Pricing_DB">...</db:update>
        <error-handler>
          <on-error-propagate type="ANY">
            <choice>
              <when expression="#[vars.alertSent != true]">
                ${ALERT_MAIL}
                <set-variable variableName="alertSent" value="#[true]"/>
              </when>
            </choice>
          </on-error-propagate>
        </error-handler>
      </try>
    </batch:step>
  </batch:process-records>
</batch:job>`,
        },
        {
          label: 'Set maxFailedRecords to 100 so the job stops early',
          ok: false,
          note: 'Support still gets about 100 mails, and the job stops with thousands of good prices behind the bad ones not loaded.',
          after: `<batch:job jobName="price-feed-batch" maxFailedRecords="100">
  <batch:process-records>
    <batch:step name="upsert-price">
      <try>
        <db:update config-ref="Pricing_DB">...</db:update>
        <error-handler>
          <on-error-propagate type="ANY">
            ${ALERT_MAIL}
          </on-error-propagate>
        </error-handler>
      </try>
    </batch:step>
  </batch:process-records>
</batch:job>`,
        },
      ],
    },
    retest: [
      ['INFO', 'price-feed-batch: 51200 records loaded, vendor file with 2600 bad currency codes'],
      ['DEBUG', 'collect-failures: 500 failed records written to price_20261104.csv'],
      ['INFO', 'price-feed-batch complete: 48600 loaded, 2600 failed'],
      ['INFO', 'On Complete: one summary mail sent to integration-support with failed_prices.csv'],
    ],
    second: {
      title: 'The failed rows file has torn lines',
      symptom: 'The summary mail arrives with the failed rows. The CSV has 69 lines that start in the middle of another line, and 2,531 clean rows for 2,600 failures.',
      error: 'No error: the CSV has torn lines, 2,531 clean rows of 2,600 failed records',
      log: [
        ['INFO', 'collect-failures: block of 500 written by thread batch-3'],
        ['WARN', 'collect-failures: batch-3 and batch-5 append to price_20261104.csv at the same time'],
        ['WARN', 'On Complete: all steps done, 2600 records failed, 2531 clean rows in the CSV, 69 torn'],
        ['INFO', 'Vendor file check: 2600 bad rows, no line break inside a field'],
      ],
      causes: [
        { label: 'The aggregator size of 500 cuts records at the end of each block.', ok: false },
        { label: 'The vendor file has line breaks inside a field, so rows are broken before the batch reads them.', ok: false },
        { label: 'The On Complete mail reads the CSV before the last block is written.', ok: false },
        { label: 'Two batch threads append to the same file at the same time, and their blocks overlap.', ok: true },
      ],
      fixWhere: 'src/main/mule/failed-rows-file.xml: the File Write inside the aggregator of the collect-failures step in price-feed-sync.xml',
      fix: [
        { label: 'Set lock to true on the File Write inside the aggregator', ok: true, note: 'The connector holds a lock on the file while one block is written, so the second thread waits for the first block to end. Each block of 500 rows lands in one piece and nothing is torn.', log: [['INFO', 'collect-failures: File Write lock true, app redeployed']] },
        { label: 'Set the aggregator size to 5000', ok: false, note: 'Bigger blocks take longer to write, so two threads overlap more, not less. The file has more torn lines.', log: [['INFO', 'aggregator size 5000, app redeployed'], ['WARN', 'On Complete: 2600 records failed, 2204 clean rows in the CSV, 396 torn']] },
        { label: 'Change the File Write mode from APPEND to OVERWRITE', ok: false, note: 'Each block replaces the one before it, so the CSV holds only the last 500 failed rows.', log: [['INFO', 'File Write mode OVERWRITE, app redeployed'], ['WARN', 'On Complete: 2600 records failed, 500 rows in the CSV']] },
        { label: 'Repair the torn lines by hand in a spreadsheet before the mail goes out', ok: false, note: 'The job sends its mail at 01:00 and nobody is there to repair a file. The next bad vendor file tears the lines again.' },
      ],
      deployed: [['INFO', 'collect-failures: 2600 rows written in 6 blocks, 0 torn lines']],
      lesson: 'The first fix sent every failed record through one shared file, and a batch step runs several threads. A shared file needs a lock. Next time ask what is shared between threads after a change that collects results in one place.',
    },
    cause: 'The mail is sent from the error handler inside the batch step, which runs once for every record that fails. One bad column in the vendor file makes thousands of records fail, so support gets thousands of mails, the mail server blocks the sender, and real alerts are buried.',
    runbook: {
      quick: 'Stop the schedule, move the flood out of the support mailbox with a rule, and reload when the vendor sends a good file.',
      permanent: 'Never mail from inside a record. Let failed records fail, collect them in a batch step with acceptPolicy ONLY_FAILURES and an aggregator, and send one summary mail with the counts and the failed rows from On Complete.',
      where: ['src/main/mule/price-feed-sync.xml: the batch steps and batch:on-complete of price-feed-batch', 'The Alert_SMTP configuration in the common error library'],
      prevent: ['Validate the vendor file header and a sample of rows before the batch starts, and reject the whole file once', 'Send alerts for one job to one thread or one incident, not one per record'],
    },
  },

  {
    id: 'email-imap-dead-socket',
    title: 'Returns listener goes quiet and logs nothing',
    severity: 'P2',
    error: 'No error: the poll thread waits on a connection the firewall already dropped',
    symptom: 'Yesterday around 11:00 no return mail has been read for 3 hours. The listener shows started and the log has no error.',
    story:
      'Brightmart takes online returns at returns@brightmart.example. returns-mail-intake polls INBOX over IMAP every 30 seconds and books each return. Between 04:00 and 08:00 the mailbox is quiet. Yesterday around 11:00 customers asked why their returns were not booked. The flow was started and the log had no error.',
    app: 'returns-mail-intake',
    flow: {
      name: 'returns-mailFlow',
      steps: [
        ['src', 'On New Email IMAP', 'Returns_IMAP, every 30 s, no timeouts'],
        ['parse', 'Transform Message', 'mail to return'],
        ['db', 'Database Insert', 'RETURNS'],
        ['log', 'Logger', 'return booked'],
      ],
      handler: ['On Error Propagate', 'ANY'],
      after: [
        ['src', 'On New Email IMAP', 'Returns_IMAP, read timeout 30 s, reconnect forever'],
        ['parse', 'Transform Message', 'mail to return'],
        ['db', 'Database Insert', 'RETURNS'],
        ['log', 'Logger', 'return booked'],
      ],
    },
    failAt: 'src',
    metrics: [
      { id: 'waiting', label: 'Return mails waiting in INBOX', start: 6, broken: 18, patched: -30, fixed: -30 },
      { id: 'hung', label: 'Minutes since the last poll', start: 190, broken: 5, patched: -190, fixed: -190 },
      { id: 'booked', label: 'Returns booked this hour', start: 0, broken: 0, patched: 6, fixed: 6 },
    ],
    logs: {
      start: [
        ['INFO', 'returns-mailFlow: INBOX poll, 2 mails read, return R-{n} booked'],
        ['WARN', 'returns-mailFlow: last poll finished 190 minutes ago, no error logged'],
      ],
      broken: [
        ['WARN', 'returns-mailFlow: poll started and not finished, thread waiting in the socket read'],
        ['WARN', 'Customer service: return R-{n} not in the system, mail sent 2 hours ago'],
      ],
      patched: [['INFO', 'returns-mailFlow: INBOX poll, 14 mails read, return R-{n} booked']],
      fixed: [['INFO', 'returns-mailFlow: INBOX poll, return R-{n} booked']],
    },
    evidence: [
      { title: 'Thread dump of returns-mail-intake', text: '"returns-mailFlow.01" WAITING\n  at java.net.SocketInputStream.socketRead0(Native Method)\n  at com.sun.mail.iap.ResponseInputStream.readResponse\n  at com.sun.mail.imap.IMAPFolder.getMessageCount\nNo timeout is set on this socket' },
      { title: 'Firewall idle timeout', text: 'TCP sessions idle for more than 900 s are removed from the table\nNo RST is sent to either side, the next packet is silently dropped' },
      { title: 'The connection in returns-mail-intake.xml', text: `<email:imap-config name="Returns_IMAP">
  <email:imaps-connection host="\${mail.imap.host}" port="993"
      user="\${mail.user}" password="\${secure::mail.password}"/>
</email:imap-config>` },
    ],
    guide: {
      plain: {
        happened: 'Yesterday around 11:00 the returns listener stopped reading mail. It shows started and logs no error.',
        why: 'A firewall drops a connection that stays idle for 15 minutes and tells nobody. The app writes into the dead connection and waits for an answer, and no timeout is set, so it waits for ever.',
        goal: 'Change the connection so a dead connection ends with an error after 30 seconds, and the app opens a new one by itself.',
      },
      terms: [
        ['Firewall', 'A network device between the worker and the mail server that allows or drops connections.'],
        ['Idle timeout', 'The time after which the firewall removes a connection that sends no data. Here 900 seconds.'],
        ['Socket read', 'The app waiting for data on a network connection.'],
        ['Read timeout', 'The longest time the app waits for an answer before it gives up with an error.'],
        ['Reconnection', 'A rule that tells Mule to open a new connection after an error.'],
      ],
      tools: [
        { id: 'dump', title: 'Thread dump of returns-mail-intake', relevant: true, text: '"returns-mailFlow.01" WAITING\n  at java.net.SocketInputStream.socketRead0\n  at com.sun.mail.imap.IMAPFolder.getMessageCount\nSocket read timeout: none', says: 'The poll thread sits in a network read with no time limit. It is stuck, not failed.' },
        { id: 'fw', title: 'Firewall: session table rule', relevant: true, text: 'Idle TCP sessions are removed after 900 s\nNo reset is sent to either side\nThe next packet is dropped without an answer', says: 'The firewall removes the idle connection in silence, so the app never learns that it is dead.' },
        { id: 'xml', title: 'The connection in returns-mail-intake.xml', relevant: true, text: 'email:imaps-connection Returns_IMAP\nNo mail.imaps.timeout property\nNo reconnection strategy', says: 'Nothing limits a read and nothing opens a new connection after a failure.' },
        { id: 'server', title: 'Mail server status', relevant: false, text: 'IMAP service: up\nA manual login of returns@ works\nMails waiting in INBOX: 6', says: 'The server works. Six return mails wait to be read.' },
        { id: 'worker', title: 'Runtime Manager: worker health', relevant: false, text: 'CPU 3%\nHeap 38%\nRestarts: 0', says: 'The worker is calm. A hung thread uses no CPU.' },
        { id: 'db', title: 'Returns database', relevant: false, text: 'RETURNS: last insert at 07:58\nConnections in use: 2 of 40\nErrors: 0', says: 'The database is fine. It gets no new returns.' },
      ],
      edit: {
        hints: [
          'Open src/main/mule/returns-mail-intake.xml. Change this: the Returns_IMAP connection configuration.',
          'Two things: the timeout properties on the connection (the read one is the key) and a reconnection strategy that never gives up. The connection tag must stop being self-closing.',
          '1. In <email:imaps-connection>, replace /> with > <reconnection> <reconnect-forever frequency="10000"/> </reconnection> 2. After the line user="${mail.user}" password="${secure::mail.password}"> <reconnection> <reconnect-forever frequency="10000"/> </reconnection> add <email:properties> <email:property key="mail.imaps.connectiontimeout" value="15000"/> <email:property key="mail.imaps.timeout" value="30000"/> <email:property key="mail.imaps.writetimeout" value="30000"/> </email:properties> 3. After the line <email:properties> <email:property key="mail.imaps.connectiontimeout" value="15000"/> <email:property key="mail.imaps.timeout" value="30000"/> <email:property key="mail.imaps.writetimeout" value="30000"/> </email:properties> add </email:imaps-connection>',
        ],
        template: `<email:imap-config name="Returns_IMAP">
  <email:imaps-connection host="\${mail.imap.host}" port="993"
      user="\${mail.user}" password="\${secure::mail.password}"[[open|/>]]
  [[props|]]
  [[end|]]
</email:imap-config>`,
        pass: {
          open: `> <reconnection> <reconnect-forever frequency="10000"/> </reconnection>`,
          props: `<email:properties> <email:property key="mail.imaps.connectiontimeout" value="15000"/> <email:property key="mail.imaps.timeout" value="30000"/> <email:property key="mail.imaps.writetimeout" value="30000"/> </email:properties>`,
          end: `</email:imaps-connection>`,
        },
        fields: {
          open: { accept: all(/^>/, /<reconnection>/, /<reconnect-forever\b/, /<\/reconnection>/), note: 'The connection has no reconnection strategy, or its tag is still self-closing. Without a reconnection the app does not open a new connection.' },
          props: { accept: all(/<email:properties>/, prop('mail.imaps.timeout', (x) => Number(x) >= 1000 && Number(x) <= 300000), /<\/email:properties>/), note: 'There is no read timeout. A connect timeout alone does not help, because the hang is in a read on a connection that is already open.' },
          end: { accept: (v) => /^<\/email:imaps-connection>$/.test(v), note: 'The connection element is not closed.' },
        },
        wrongLog: [
          ['INFO', 'Deploying the new version of the application...'],
          ['WARN', 'returns-mailFlow: poll started and not finished, thread waiting in the socket read'],
          ['WARN', 'Returns_IMAP: no read timeout is reached, 6 return mails still wait'],
        ],
      },
    },
    quick: {
      options: [
        { label: 'Restart the application and read the waiting mails', ok: true, note: 'The restart opens a fresh connection and the waiting returns are booked. Nothing changed in the flow, so the next quiet night the firewall drops the connection again and the poll hangs again.', log: [['INFO', 'Application restarted'], ['INFO', 'Returns_IMAP: connected to INBOX'], ['INFO', 'returns-mailFlow: INBOX poll, 24 mails read, return R-{n} booked']] },
        { label: 'Change the poll frequency from 30 seconds to 5 seconds', ok: false, note: 'A faster poll still writes into the dead connection once it is dropped, and still waits with no timeout. It only makes the hang start sooner.', log: [['INFO', 'Application redeployed with frequency 5000'], ['WARN', 'returns-mailFlow: poll started and not finished, thread waiting in the socket read']] },
        { label: 'Stop and start the flow in Runtime Manager every morning', ok: false, note: 'The hang can start at any quiet hour, not at one fixed time, and each hang still costs hours of waiting returns.' },
      ],
      relapse: 12,
      back: [['INFO', 'returns-mailFlow: 04:00, mailbox quiet'], ['WARN', 'returns-mailFlow: poll started and not finished, thread waiting in the socket read']],
    },
    permanent: {
      file: 'src/main/mule/returns-mail-intake.xml',
      where: 'Anypoint Studio: the Returns_IMAP connection configuration',
      lang: 'xml',
      before: `<email:imap-config name="Returns_IMAP">
  <email:imaps-connection host="\${mail.imap.host}" port="993"
      user="\${mail.user}" password="\${secure::mail.password}"/>
</email:imap-config>`,
      options: [
        {
          label: 'Set a connect, read and write timeout on the connection and a reconnection strategy that never gives up',
          ok: true,
          note: 'With mail.imaps.timeout the read on a dead socket ends after 30 seconds with an error, so the poll thread is free again. The connection is then seen as broken, and reconnect-forever opens a new one every 10 seconds until the server answers. A drop by the firewall costs one poll, not hours.',
          after: `<email:imap-config name="Returns_IMAP">
  <email:imaps-connection host="\${mail.imap.host}" port="993"
      user="\${mail.user}" password="\${secure::mail.password}">
    <reconnection>
      <reconnect-forever frequency="10000"/>
    </reconnection>
    <email:properties>
      <email:property key="mail.imaps.connectiontimeout" value="15000"/>
      <email:property key="mail.imaps.timeout" value="30000"/>
      <email:property key="mail.imaps.writetimeout" value="30000"/>
    </email:properties>
  </email:imaps-connection>
</email:imap-config>`,
        },
        {
          label: 'Add a reconnection strategy only',
          ok: false,
          note: 'A reconnection runs when Mule gets an error. A read on a dead socket never returns and never raises one, so the strategy is never used.',
          after: `<email:imap-config name="Returns_IMAP">
  <email:imaps-connection host="\${mail.imap.host}" port="993"
      user="\${mail.user}" password="\${secure::mail.password}">
    <reconnection>
      <reconnect-forever frequency="10000"/>
    </reconnection>
  </email:imaps-connection>
</email:imap-config>`,
        },
        {
          label: 'Set only the connection timeout to 15 seconds',
          ok: false,
          note: 'mail.imaps.connectiontimeout covers opening a new connection. The hang is in a read on a connection that is already open, which needs mail.imaps.timeout.',
          after: `<email:imap-config name="Returns_IMAP">
  <email:imaps-connection host="\${mail.imap.host}" port="993"
      user="\${mail.user}" password="\${secure::mail.password}">
    <email:properties>
      <email:property key="mail.imaps.connectiontimeout" value="15000"/>
    </email:properties>
  </email:imaps-connection>
</email:imap-config>`,
        },
        {
          label: 'Raise the poll thread pool so a hung poll does not block the next one',
          ok: false,
          note: 'The listener never runs two polls of one source at the same time. More threads change nothing, and each hung poll still holds a thread for good.',
          after: `<email:imap-config name="Returns_IMAP">
  <email:imaps-connection host="\${mail.imap.host}" port="993"
      user="\${mail.user}" password="\${secure::mail.password}"/>
</email:imap-config>
<!-- a bigger pool in the scheduler settings of the runtime does not end a socket read -->`,
        },
      ],
    },
    retest: [
      ['INFO', 'returns-mailFlow: 04:00, mailbox quiet, connection idle for 16 minutes'],
      ['WARN', 'Returns_IMAP: read timed out after 30000 ms on a closed connection, reconnecting in 10000 ms'],
      ['INFO', 'Returns_IMAP: reconnected to INBOX'],
      ['INFO', 'returns-mailFlow: INBOX poll, 3 mails read, return R-{n} booked'],
    ],
    second: {
      title: 'A mail server outage goes unseen behind reconnect forever',
      symptom: 'The mail server was down from 13:00 to 17:30. Runtime Manager showed the app as started with no errors, and nobody was told while 52 returns waited.',
      error: 'No error: Returns_IMAP wrote one WARN line per attempt and raised no alert',
      log: [
        ['WARN', 'Returns_IMAP: connection refused by mail.brightmart.example:993, reconnecting in 10000 ms (attempt 1620)'],
        ['WARN', 'Returns_IMAP: connection refused by mail.brightmart.example:993, reconnecting in 10000 ms (attempt 1621)'],
        ['INFO', 'Runtime Manager: returns-mail-intake is Running, 0 errors, 0 alerts, last finished poll 4 h 31 min ago'],
      ],
      causes: [
        { label: 'The read timeout of 30 seconds cuts good connections, so every poll fails.', ok: false },
        { label: 'The poll thread is hung in a socket read again.', ok: false },
        { label: 'The firewall drops the idle connection again after 15 minutes.', ok: false },
        { label: 'The reconnection never ends and only writes a WARN line, so Runtime Manager sees no error and sends no alert for a long outage.', ok: true },
      ],
      fixWhere: 'src/main/mule/returns-watchdog.xml: the end of returns-mailFlow and a new returns-watchdogFlow, with the alert address in config.yaml',
      fix: [
        { label: 'Raise the log level of Returns_IMAP to DEBUG', ok: false, note: 'It adds lines to a log that nobody reads at 15:00. No alert is raised and the outage is still found by the customers.', log: [['INFO', 'Log level DEBUG set for Returns_IMAP'], ['WARN', 'Returns_IMAP: connection refused, reconnecting in 10000 ms, no alert raised']] },
        { label: 'Save the time of each finished poll in an object store, and add a Scheduler flow that sends an alert mail when the last poll is older than 10 minutes', ok: true, note: 'The alert depends on the age of the last good poll, not on an error, so it fires for a refused connection, a hung poll and a stopped source alike. The watchdog flow runs on its own schedule and does not need the listener to work.', log: [['INFO', 'returns-watchdogFlow: last poll finished 12 minutes ago, alert mail sent to integration-support']] },
        { label: 'Change reconnect-forever to a reconnect with count 3', ok: false, note: 'After 3 attempts the source gives up and stays stopped when the server comes back, so the flow needs a manual start, and the outage is still silent.', log: [['INFO', 'Returns_IMAP: reconnect count 3, app redeployed'], ['ERROR', 'Returns_IMAP: reconnection failed after 3 attempts, source stopped']] },
        { label: 'Set the reconnect frequency to 1000 ms', ok: false, note: 'The app tries 10 times as often and writes 10 times as many WARN lines. There is still no alert, and the load on a server that is trying to come back grows.', log: [['INFO', 'Returns_IMAP: reconnect frequency 1000, app redeployed'], ['WARN', 'Returns_IMAP: connection refused, reconnecting in 1000 ms']] },
      ],
      deployed: [['WARN', 'returns-watchdogFlow: last poll finished 10 minutes ago, alert mail sent to integration-support']],
      lesson: 'Reconnect forever turns an error into a quiet wait, so the usual error alerts never fire. Next time add an alert on the age of the last good poll, not only on errors.',
    },
    cause: 'The connection has no read timeout. When the firewall drops an idle connection without a reset, the poll writes into it and waits for an answer that never comes. Mule gets no error, so no reconnection runs and the listener stays started and silent.',
    runbook: {
      quick: 'Restart the application to get a new connection and book the waiting returns.',
      permanent: 'Set mail.imaps.connectiontimeout, timeout and writetimeout on the connection, and a reconnect-forever strategy, so a dead socket ends in an error and a new connection.',
      where: ['src/main/mule/returns-mail-intake.xml: the Returns_IMAP configuration'],
      prevent: ['Alert when no poll has finished for 10 minutes, not only on errors', 'Set timeouts on every connector config by default'],
    },
  },

  {
    id: 'email-charset-garbled',
    title: 'Customer mails show question marks in place of accents',
    severity: 'P3',
    error: 'No error: the mail is sent, the text and the attachment name arrive garbled',
    symptom: 'German customers receive "Gr??e" and "?29,90" in the order mail, and the invoice file is named "Rechnung_M=FCller.pdf".',
    story:
      'Brightmart sends a confirmation mail for every order, with the invoice as a PDF named after the customer. German customers call the help desk: accents and the euro sign show as question marks, and some mail apps show a strange file name. Nothing fails in order-confirm-mailer.',
    app: 'order-confirm-mailer',
    flow: {
      name: 'order-confirmFlow',
      steps: [
        ['src', 'VM Listener', 'order-confirmed queue'],
        ['body', 'Transform Message', 'order to mail text'],
        ['send', 'Email Send', 'text/plain, no charset, PDF attached'],
      ],
      handler: ['On Error Propagate', 'ANY'],
      after: [
        ['src', 'VM Listener', 'order-confirmed queue'],
        ['body', 'Transform Message', 'order to mail text, UTF-8'],
        ['send', 'Email Send', 'UTF-8 body and filename encoding'],
      ],
    },
    failAt: 'send',
    metrics: [
      { id: 'garbled', label: 'Mails with garbled text today', start: 420, broken: 40, patched: 0, fixed: 0 },
      { id: 'calls', label: 'Help desk calls about the mail', start: 18, broken: 3, patched: -8, fixed: -18 },
    ],
    logs: {
      start: [
        ['INFO', 'order-confirmFlow: confirmation mailed for order O-{n} to Jörg.Müller@example.com'],
        ['WARN', 'Help desk: customer sees "Gr??e" and "?29,90" in the confirmation of O-{n}'],
      ],
      broken: [
        ['INFO', 'order-confirmFlow: confirmation mailed for order O-{n}'],
        ['WARN', 'Help desk: the invoice of order O-{n} is named Rechnung_M=FCller.pdf'],
      ],
      patched: [['INFO', 'Help desk: customer {n} received the confirmation of O-{n} again as a PDF']],
      fixed: [['INFO', 'order-confirmFlow: confirmation mailed for order O-{n}, text and file name are correct']],
    },
    evidence: [
      { title: 'Raw headers of a received mail', text: 'Content-Type: text/plain\nContent-Transfer-Encoding: 7bit\nContent-Type: application/pdf; name="Rechnung_M=FCller.pdf"\nBody: Gr??e aus Hamburg, Summe ?29,90' },
      { title: 'The send in order-confirm-mailer.xml', text: `<email:send config-ref="Mail_SMTP" fromAddress="orders@brightmart.example"
    subject="#['Ihre Bestellung ' ++ payload.orderId]">
  <email:body contentType="text/plain">
    <email:content>#[vars.mailText]</email:content>
  </email:body>
  <email:attachments>#[{ ('Rechnung_' ++ payload.lastName ++ '.pdf'): vars.invoicePdf }]</email:attachments>
</email:send>` },
    ],
    guide: {
      plain: {
        happened: 'German customers get order mails with question marks in place of accents and the euro sign, and the invoice file has a broken name.',
        why: 'The mail does not say which character set it uses, so it goes out as plain US-ASCII. Every accent and the euro sign is lost, and the file name is written raw.',
        goal: 'Change the file so the body is declared as UTF-8 and the subject and the file name are encoded.',
      },
      terms: [
        ['Charset', 'The table of characters a text uses. The receiver needs to know which one.'],
        ['US-ASCII', 'A very old character set with no accents and no euro sign.'],
        ['UTF-8', 'A modern character set that holds the letters of every language and the euro sign.'],
        ['MIME encoding', 'A way to write special characters in the header of a mail so that every mail app reads them.'],
        ['Header', 'The lines at the top of a mail that describe it, such as the content type.'],
      ],
      tools: [
        { id: 'headers', title: 'Raw headers of a received mail', relevant: true, text: 'Content-Type: text/plain\nContent-Transfer-Encoding: 7bit\nattachment name="Rechnung_M=FCller.pdf"\nBody as shown: Gr??e aus Hamburg, Summe ?29,90', says: 'The mail names no charset, and the file name is a raw string. The text was already damaged when it left.' },
        { id: 'xml', title: 'The send in order-confirm-mailer.xml', relevant: true, text: 'email:body contentType="text/plain"\n  no charset, no encoding\nemail:attachments  Rechnung_ + lastName + .pdf', says: 'The body has no charset, and the attachment name is built from the surname with no encoding.' },
        { id: 'smtp', title: 'Mail_SMTP properties', relevant: true, text: 'mail.smtp.starttls.enable = true\nNo mail.mime.* property', says: 'Nothing on the connection asks for encoded subjects and file names.' },
        { id: 'queue', title: 'VM queue order-confirmed', relevant: false, text: 'Depth: 0\nDead letters: 0\nMessages today: 420', says: 'The orders arrive and are handled. The queue is fine.' },
        { id: 'relay', title: 'Mail server delivery log', relevant: false, text: 'Accepted today: 420\nRefused: 0\nDeferred: 0', says: 'The server accepted every mail. Nothing is refused or lost on its side.' },
        { id: 'db', title: 'ORDERS table', relevant: false, text: 'Name stored: Jörg Müller\nCity stored: Hamburg\nEncoding of the column: UTF-8', says: 'The data is stored right. The text breaks only when the mail is sent.' },
      ],
      edit: {
        hints: [
          'Open src/main/mule/order-confirm-mailer.xml. Change this: the Mail_SMTP configuration and the Email Send of order-confirmFlow.',
          'Declare UTF-8 on the body (contentType and encoding), and ask the connection to encode the charset, the file name and the parameters with three mail.mime properties.',
          '1. After the line <email:property key="mail.smtp.starttls.enable" value="true"/> add <email:property key="mail.mime.charset" value="UTF-8"/> 2. After the line <email:property key="mail.mime.charset" value="UTF-8"/> add <email:property key="mail.mime.encodefilename" value="true"/> 3. After the line <email:property key="mail.mime.encodefilename" value="true"/> add <email:property key="mail.mime.encodeparameters" value="true"/> 4. Replace <email:body contentType="text/plain"> with <email:body contentType="text/plain; charset=UTF-8" encoding="UTF-8">',
        ],
        template: `<email:smtp-config name="Mail_SMTP">
  <email:smtp-connection host="\${smtp.host}" port="587"
      user="\${smtp.user}" password="\${secure::smtp.password}">
    <email:properties>
      <email:property key="mail.smtp.starttls.enable" value="true"/>
      [[p1|]]
      [[p2|]]
      [[p3|]]
    </email:properties>
  </email:smtp-connection>
</email:smtp-config>

<flow name="order-confirmFlow">
  <email:send config-ref="Mail_SMTP" fromAddress="orders@brightmart.example"
      subject="#['Ihre Bestellung ' ++ payload.orderId]">
    [[body|<email:body contentType="text/plain">]]
      <email:content>#[vars.mailText]</email:content>
    </email:body>
    <email:attachments>#[{ ('Rechnung_' ++ payload.lastName ++ '.pdf'): vars.invoicePdf }]</email:attachments>
  </email:send>
</flow>`,
        pass: {
          p1: `<email:property key="mail.mime.charset" value="UTF-8"/>`,
          p2: `<email:property key="mail.mime.encodefilename" value="true"/>`,
          p3: `<email:property key="mail.mime.encodeparameters" value="true"/>`,
          body: `<email:body contentType="text/plain; charset=UTF-8" encoding="UTF-8">`,
        },
        fields: {
          p1: { accept: prop('mail.mime.charset', (x) => /^utf-8$/i.test(x)), note: 'The charset of the subject and the header is not set to UTF-8.' },
          p2: { accept: prop('mail.mime.encodefilename', (x) => /^true$/i.test(x)), note: 'The file name is still written raw, so mail apps show it garbled.' },
          p3: { accept: prop('mail.mime.encodeparameters', (x) => /^true$/i.test(x)), note: 'The parameters of the attachment header are not encoded.' },
          body: { accept: all(/^<email:body\b/, /contentType\s*=\s*["']text\/plain\s*;\s*charset\s*=\s*UTF-8["']/i, /encoding\s*=\s*["']UTF-8["']/i), note: 'The body does not say UTF-8 in both places. ISO-8859-1 has no euro sign and loses other letters too.' },
        },
        wrongLog: [
          ['INFO', 'Deploying the new version of the application...'],
          ['INFO', 'order-confirmFlow: confirmation mailed for an order, text sent as US-ASCII'],
          ['WARN', 'Help desk: the customer still sees "Gr??e" or a file named Rechnung_M=FCller.pdf'],
        ],
      },
    },
    quick: {
      options: [
        { label: 'Resend the mails of today as a PDF from the shop back office', ok: true, note: 'The customers get a readable confirmation. The flow is unchanged, so every new order is garbled again.', log: [['INFO', 'Back office: 420 confirmations resent as PDF'], ['INFO', 'Help desk: calls about the mail are down']] },
        { label: 'Restart the application', ok: false, note: 'The charset is missing in the flow. After a restart the next mail has the same plain header.', log: [['INFO', 'Application restarted'], ['INFO', 'order-confirmFlow: confirmation mailed for order O-{n}, text still garbled']] },
        { label: 'Ask customers to set their mail app to UTF-8', ok: false, note: 'The mail does not say which charset it uses, and the text already lost the characters. No setting on the receiving side can bring them back.' },
      ],
      relapse: 8,
      back: [['INFO', 'order-confirmFlow: new orders arrive'], ['WARN', 'Help desk: customer sees "Gr??e" and "?29,90" in the confirmation of O-{n}']],
    },
    permanent: {
      file: 'src/main/mule/order-confirm-mailer.xml',
      where: 'Anypoint Studio: the Mail_SMTP configuration and the Email Send of order-confirmFlow',
      lang: 'xml',
      before: `${SMTP}

<flow name="order-confirmFlow">
  <email:send config-ref="Mail_SMTP" fromAddress="orders@brightmart.example"
      subject="#['Ihre Bestellung ' ++ payload.orderId]">
    <email:body contentType="text/plain">
      <email:content>#[vars.mailText]</email:content>
    </email:body>
    <email:attachments>#[{ ('Rechnung_' ++ payload.lastName ++ '.pdf'): vars.invoicePdf }]</email:attachments>
  </email:send>
</flow>`,
      options: [
        {
          label: 'Send the body as UTF-8 and turn on MIME encoding of the subject and the file name',
          ok: true,
          note: 'contentType with charset=UTF-8 and encoding="UTF-8" make the body carry its charset, so accents and the euro sign arrive as they are. mail.mime.charset covers the subject, and mail.mime.encodefilename with mail.mime.encodeparameters write the attachment name in the encoded form that mail apps decode. The text is not changed anywhere.',
          after: `<email:smtp-config name="Mail_SMTP">
  <email:smtp-connection host="\${smtp.host}" port="587"
      user="\${smtp.user}" password="\${secure::smtp.password}">
    <email:properties>
      <email:property key="mail.smtp.starttls.enable" value="true"/>
      <email:property key="mail.mime.charset" value="UTF-8"/>
      <email:property key="mail.mime.encodefilename" value="true"/>
      <email:property key="mail.mime.encodeparameters" value="true"/>
    </email:properties>
  </email:smtp-connection>
</email:smtp-config>

<flow name="order-confirmFlow">
  <email:send config-ref="Mail_SMTP" fromAddress="orders@brightmart.example"
      subject="#['Ihre Bestellung ' ++ payload.orderId]">
    <email:body contentType="text/plain; charset=UTF-8" encoding="UTF-8">
      <email:content>#[vars.mailText]</email:content>
    </email:body>
    <email:attachments>#[{ ('Rechnung_' ++ payload.lastName ++ '.pdf'): vars.invoicePdf }]</email:attachments>
  </email:send>
</flow>`,
        },
        {
          label: 'Remove accents and the euro sign in DataWeave before the send',
          ok: false,
          note: 'The mail reads without question marks, but "Müller" becomes "Muller" and the price shows EUR. Customer names must stay as the customer wrote them, and the real fix is a charset.',
          after: `<flow name="order-confirmFlow">
  <ee:transform>
    <ee:set-variable variableName="mailText">%dw 2.0
  output text/plain
  import * from dw::core::Strings
  ---
  (vars.mailText replace "€" with "EUR") then deaccent($)</ee:set-variable>
  </ee:transform>
  <email:send config-ref="Mail_SMTP" fromAddress="orders@brightmart.example"
      subject="#['Ihre Bestellung ' ++ payload.orderId]">
    <email:body contentType="text/plain">
      <email:content>#[vars.mailText]</email:content>
    </email:body>
  </email:send>
</flow>`,
        },
        {
          label: 'Use charset=ISO-8859-1 on the body',
          ok: false,
          note: 'ISO-8859-1 has the umlauts but not the euro sign, so the price still shows a question mark, and the customers with a Polish or Czech name lose their letters as well.',
          after: `<flow name="order-confirmFlow">
  <email:send config-ref="Mail_SMTP" fromAddress="orders@brightmart.example"
      subject="#['Ihre Bestellung ' ++ payload.orderId]">
    <email:body contentType="text/plain; charset=ISO-8859-1" encoding="ISO-8859-1">
      <email:content>#[vars.mailText]</email:content>
    </email:body>
  </email:send>
</flow>`,
        },
        {
          label: 'Set the charset on the body only',
          ok: false,
          note: 'The body is right, but the attachment name still goes out as a raw string and the subject is not encoded, so the invoice name and a subject with an umlaut stay broken.',
          after: `<flow name="order-confirmFlow">
  <email:send config-ref="Mail_SMTP" fromAddress="orders@brightmart.example"
      subject="#['Ihre Bestellung ' ++ payload.orderId]">
    <email:body contentType="text/plain; charset=UTF-8" encoding="UTF-8">
      <email:content>#[vars.mailText]</email:content>
    </email:body>
    <email:attachments>#[{ ('Rechnung_' ++ payload.lastName ++ '.pdf'): vars.invoicePdf }]</email:attachments>
  </email:send>
</flow>`,
        },
      ],
    },
    retest: [
      ['INFO', 'order-confirmFlow: order O-{n} confirmed for Jörg Müller'],
      ['DEBUG', 'Mail_SMTP: Content-Type text/plain; charset=UTF-8, file name encoded as =?UTF-8?Q?Rechnung_M=C3=BCller.pdf?='],
      ['INFO', 'order-confirmFlow: mail delivered, text "Größe M, € 29,90" and the file name show correctly'],
    ],
    second: {
      title: 'Long surnames lose the invoice file name in older mail apps',
      symptom: 'Short names show right since the charset fix. Customers with a long double surname get an invoice called "attachment.bin" in the older Outlook of their company.',
      error: 'No error: the long file name is written as three continuation parameters that the client does not join',
      log: [
        ['INFO', 'order-confirmFlow: order O-{n}, Content-Type application/pdf, body UTF-8, subject encoded'],
        ['DEBUG', 'Mail_SMTP: file name Rechnung_Müller-Lüdenscheidt-Hartmann.pdf written as name*0*, name*1*, name*2*'],
        ['WARN', 'Help desk: invoice of order O-{n} shows as attachment.bin, short names are fine'],
      ],
      causes: [
        { label: 'The charset of the body is wrong again, so the client shows a generic name.', ok: false },
        { label: 'The encoded file name is longer than 60 characters, so mail.mime.splitlongparameters cuts it into several continuation parameters, and the older client does not join them.', ok: true },
        { label: 'The PDF has no content type, so the client calls it a bin file.', ok: false },
        { label: 'The Transform adds a space at the end of long surnames.', ok: false },
      ],
      fixWhere: 'src/main/mule/mime-names.xml: the email:properties of the Mail_SMTP configuration in order-confirm-mailer.xml',
      fix: [
        { label: 'Set mail.mime.encodefilename back to false', ok: false, note: 'The continuation parameters go away, but the umlauts in the file names are garbled again, which was the first incident.', log: [['INFO', 'mail.mime.encodefilename false, app redeployed'], ['WARN', 'Help desk: invoice of order O-{n} is named Rechnung_M=FCller.pdf']] },
        { label: 'Send the PDF in a zip file', ok: false, note: 'The zip has the same long name with the same continuation parameters, and the customer must open one more file.', log: [['INFO', 'order-confirmFlow: invoice zipped, name written as name*0*, name*1*, name*2*'], ['WARN', 'Help desk: the zip shows as attachment.bin']] },
        { label: 'Set mail.mime.splitlongparameters to false so the file name is written in one piece', ok: true, note: 'The name is one encoded value, which the older client reads. The file name keeps its umlauts and its full length, and nothing else in the mail changes.', log: [['DEBUG', 'Mail_SMTP: file name written in one piece, mail.mime.splitlongparameters false']] },
        { label: 'Cut the surname to 20 characters in the file name', ok: false, note: 'It hides the limit for this customer, but a name that is long after encoding still hits it, and the file no longer carries the full customer name.', log: [['INFO', 'Transform: surname cut to 20 characters, app redeployed'], ['WARN', 'Help desk: invoice for a surname with 8 umlauts shows as attachment.bin']] },
      ],
      deployed: [['DEBUG', 'Mail_SMTP: file name written in one piece, 71 characters, mail.mime.splitlongparameters false']],
      lesson: 'The first fix encoded the names, and encoding makes a long name much longer, so it is cut into parts. Next time test with the longest real surname you have, not only with one umlaut.',
    },
    cause: 'The body is sent as text/plain with no charset, so the mail goes out as US-ASCII and every character outside it becomes a question mark. The attachment name and the subject are written raw with no MIME encoding, so mail apps show them garbled.',
    runbook: {
      quick: 'Resend the confirmations of the day in another form, such as a PDF from the back office.',
      permanent: 'Declare UTF-8 on the body with contentType charset and encoding, and set mail.mime.charset, mail.mime.encodefilename and mail.mime.encodeparameters on the SMTP connection.',
      where: ['src/main/mule/order-confirm-mailer.xml: Mail_SMTP and the email:send of order-confirmFlow'],
      prevent: ['Keep a test order with an umlaut, the euro sign and a long file name in every mail test', 'Read the raw headers of one received mail after each change to the send'],
    },
  },

  {
    id: 'email-auto-reply-loop',
    title: 'Auto reply sent back and forth with a partner mailbox',
    severity: 'P2',
    error: 'EMAIL:SEND: 421 4.7.0 Too many messages to bayline.example.com in 1 hour',
    symptom: 'In 40 minutes the shared mailbox sends and receives 3,100 mails with a Bayline Carriers address, and the mail server blocks the sender.',
    story:
      'Brightmart answers every request to support@brightmart.example with a mail that says the case number. support-auto-reply reads INBOX, opens a case and sends the answer from the same address. After one request from a Bayline Carriers dispatcher, thousands of mails and cases appeared and the mail server stopped the sender.',
    app: 'support-auto-reply',
    flow: {
      name: 'support-replyFlow',
      steps: [
        ['src', 'On New Email IMAP', 'support INBOX, every 30 s'],
        ['case', 'Database Insert', 'CASES, one case per mail'],
        ['send', 'Email Send', 'answer with the case number, to the sender'],
      ],
      handler: ['On Error Propagate', 'ANY'],
      after: [
        ['src', 'On New Email IMAP', 'support INBOX, every 30 s'],
        ['auto', 'Choice', 'skip automatic mail and own address'],
        ['case', 'Database Insert', 'CASES, one case per mail'],
        ['send', 'Email Send', 'Auto-Submitted: auto-replied'],
      ],
    },
    failAt: 'send',
    metrics: [
      { id: 'cases', label: 'Cases opened by the loop', start: 1500, broken: 60, patched: 0, fixed: 0 },
      { id: 'mails', label: 'Mails exchanged per hour', start: 3100, broken: 150, patched: -3100, fixed: -3100 },
    ],
    logs: {
      start: [
        ['INFO', 'support-replyFlow: case C-{n} opened for dispatch@bayline.example.com, answer sent'],
        ['INFO', 'support-replyFlow: case C-{n} opened for dispatch@bayline.example.com, answer sent'],
      ],
      broken: [
        ['INFO', 'support-replyFlow: case C-{n} opened for "Automatic reply: Your request C-{n}", answer sent'],
        ['WARN', 'support-replyFlow: 1500 cases from one sender in 40 minutes'],
        ['ERROR', 'support-replyFlow: EMAIL:SEND 421 4.7.0 Too many messages to bayline.example.com in 1 hour'],
      ],
      patched: [['INFO', 'Support: loop with dispatch@bayline.example.com stopped, 1500 cases closed as duplicates']],
      fixed: [['INFO', 'support-replyFlow: mail from dispatch@bayline.example.com is an automatic reply, no case opened']],
    },
    evidence: [
      { title: 'Headers of the mail from the Bayline auto responder', text: 'From: dispatch@bayline.example.com\nSubject: Automatic reply: Your request C-90412\nAuto-Submitted: auto-replied\nX-Auto-Response-Suppress: All\nPrecedence: auto_reply' },
      { title: 'Cases by sender in the last hour', text: 'dispatch@bayline.example.com   1512\nother senders                    41' },
      { title: 'The flow in support-auto-reply.xml', text: `<email:listener-imap config-ref="Support_IMAP" folder="INBOX">...</email:listener-imap>
<db:insert config-ref="Support_DB">...</db:insert>
<email:send config-ref="Mail_SMTP" fromAddress="support@brightmart.example"
    subject="#['Your request ' ++ vars.caseId]">
  <email:to-addresses>
    <email:to-address value="#[attributes.fromAddress]"/>
  </email:to-addresses>
  <email:body contentType="text/plain">
    <email:content>#['We opened case ' ++ vars.caseId ++ '.']</email:content>
  </email:body>
</email:send>` },
    ],
    guide: {
      plain: {
        happened: 'In 40 minutes the support mailbox and a partner mailbox sent 3,100 mails to each other, and the mail server blocked the sender.',
        why: 'The flow answers every mail it reads. An out of office reply is a mail too, so it got a case and an answer, and the partner robot answered that answer again.',
        goal: 'Change the file so automatic mail is skipped, and our own answers are marked as automatic.',
      },
      terms: [
        ['Auto responder', 'A system that answers mail by itself, such as an out of office message.'],
        ['Auto-Submitted header', 'A line in the mail header that says a machine wrote the mail. The value no means a person wrote it.'],
        ['Precedence header', 'A header that marks bulk, junk or automatic mail, for example auto_reply.'],
        ['Loop', 'Two systems that answer each other for ever.'],
        ['Return path', 'The address a mail bounces to. Automatic mail often has an empty one.'],
      ],
      tools: [
        { id: 'headers', title: 'Headers of the mail from the Bayline auto responder', relevant: true, text: 'From: dispatch@bayline.example.com\nSubject: Automatic reply: Your request C-90412\nAuto-Submitted: auto-replied\nPrecedence: auto_reply', says: 'The partner mail says in its header that a machine wrote it. The flow ignores that header.' },
        { id: 'cases', title: 'Cases by sender in the last hour', relevant: true, text: 'dispatch@bayline.example.com   1512 cases\nother senders                    41 cases', says: 'One sender made almost all the cases. That is the loop.' },
        { id: 'xml', title: 'The flow in support-auto-reply.xml', relevant: true, text: 'email:listener-imap  support INBOX\ndb:insert  one case per mail\nemail:send  answer to the sender, no Auto-Submitted header\nNo check of the mail before the insert', says: 'Every mail gets a case and an answer, and the answer is not marked as automatic.' },
        { id: 'tls', title: 'Mail server: checks for bayline.example.com', relevant: false, text: 'DNS: ok\nTLS handshake: ok, TLS 1.3\nSender block: 421 after 3,100 mails', says: 'The connection is fine. The block is the effect of the loop, not its cause.' },
        { id: 'db', title: 'Support database', relevant: false, text: 'CASES insert time: 6 ms\nErrors: 0\nRows made by the loop: 1,512', says: 'The database did its job for every mail it got.' },
        { id: 'worker', title: 'Runtime Manager: worker health', relevant: false, text: 'CPU 18%\nHeap 44%\nRestarts: 0', says: 'The worker is healthy. This is not a resource problem.' },
      ],
      edit: {
        hints: [
          'Open src/main/mule/support-auto-reply.xml. Change this: before the insert and the Email Send of support-replyFlow.',
          'Before the insert, decide if the mail is automatic. If it is, log it and stop. If not, insert and answer. Mark your answer with the header Auto-Submitted: auto-replied.',
          '1. At the top add <set-variable variableName="isAutomatic" value="#[(attributes.headers.\'Auto-Submitted\' default \'no\') != \'no\' or (attributes.headers.\'Precedence\' default \'\') matches /(?i)(bulk|junk|auto_reply)/ or (attributes.headers.\'X-Auto-Response-Suppress\' default \'\') != \'\' or (attributes.returnPath default \'\') == \'\' or lower(attributes.fromAddress) == \'support@brightmart.example\']"/> 2. After the line <set-variable variableName="isAutomatic" value="#[(attributes.headers.\'Auto-Submitted\' default \'no\') != \'no\' or (attributes.headers.\'Precedence\' default \'\') matches /(?i)(bulk|junk|auto_reply)/ or (attributes.headers.\'X-Auto-Response-Suppress\' default \'\') != \'\' or (attributes.returnPath default \'\') == \'\' or lower(attributes.fromAddress) == \'support@brightmart.example\']"/> add <choice> <when expression="#[vars.isAutomatic]"> <logger level="INFO" message="#[\'Automatic mail from \' ++ attributes.fromAddress ++ \', no case, no answer\']"/> </when> <otherwise> 3. After the line </email:body> add <email:headers>#[{ \'Auto-Submitted\': \'auto-replied\', \'X-Auto-Response-Suppress\': \'All\' }]</email:headers> 4. After the line </email:send> add </otherwise> </choice>',
        ],
        template: `[[isauto|]]
[[branch|]]
<db:insert config-ref="Support_DB">...</db:insert>
<email:send config-ref="Mail_SMTP" fromAddress="support@brightmart.example"
    subject="#['Your request ' ++ vars.caseId]">
  <email:to-addresses>
    <email:to-address value="#[attributes.fromAddress]"/>
  </email:to-addresses>
  <email:body contentType="text/plain">
    <email:content>#['We opened case ' ++ vars.caseId ++ '.']</email:content>
  </email:body>
  [[hdr|]]
</email:send>
[[end|]]`,
        pass: {
          isauto: `<set-variable variableName="isAutomatic" value="#[(attributes.headers.'Auto-Submitted' default 'no') != 'no' or (attributes.headers.'Precedence' default '') matches /(?i)(bulk|junk|auto_reply)/ or (attributes.headers.'X-Auto-Response-Suppress' default '') != '' or (attributes.returnPath default '') == '' or lower(attributes.fromAddress) == 'support@brightmart.example']"/>`,
          branch: `<choice> <when expression="#[vars.isAutomatic]"> <logger level="INFO" message="#['Automatic mail from ' ++ attributes.fromAddress ++ ', no case, no answer']"/> </when> <otherwise>`,
          hdr: `<email:headers>#[{ 'Auto-Submitted': 'auto-replied', 'X-Auto-Response-Suppress': 'All' }]</email:headers>`,
          end: `</otherwise> </choice>`,
        },
        fields: {
          isauto: { accept: all(/<set-variable\b/, /variableName\s*=\s*["']isAutomatic["']/, /Auto-Submitted/, /Precedence/), note: 'The flow does not decide if a mail is automatic. Read at least Auto-Submitted and Precedence.' },
          branch: { accept: all(/<choice>/, /<when\b[^>]*vars\.isAutomatic/, /<otherwise>/), note: 'Automatic mail still goes to the insert and the answer. Add a choice that stops it.' },
          hdr: { accept: all(/<email:headers>/, /Auto-Submitted/, /auto-replied/), note: 'Our answer is not marked as automatic, so the other side may answer it and start a loop.' },
          end: { accept: (v) => /^<\/otherwise>\s*<\/choice>$/.test(v), note: 'The choice is not closed after the send.' },
        },
        wrongLog: [
          ['INFO', 'Deploying the new version of the application...'],
          ['INFO', 'support-replyFlow: case opened for "Automatic reply: Your request", answer sent'],
          ['ERROR', 'support-replyFlow: second automatic reply in 2 minutes, loop started again'],
        ],
      },
    },
    quick: {
      options: [
        { label: 'Stop the flow, block dispatch@bayline.example.com in the mail rules and close the duplicate cases', ok: true, note: 'The loop ends and the mail server unblocks the sender. Any other automatic responder, from any other partner, starts the same loop again.', log: [['INFO', 'Runtime Manager: support-replyFlow stopped'], ['INFO', 'Mail rules: dispatch@bayline.example.com blocked'], ['INFO', 'UPDATE CASES SET status = DUPLICATE: 1512 rows']] },
        { label: 'Restart the application', ok: false, note: 'The mailbox still holds the unread automatic replies. After the restart the flow answers them and the loop goes on.', log: [['INFO', 'Application restarted'], ['INFO', 'support-replyFlow: case C-{n} opened for "Automatic reply: Your request C-{n}", answer sent']] },
        { label: 'Delete the mails from Bayline Carriers in the mailbox', ok: false, note: 'Real requests from that carrier are deleted with them, and the next automatic reply from anyone starts the loop again.' },
      ],
      relapse: 12,
      back: [['INFO', 'support-replyFlow: request from a vendor with an out of office on'], ['ERROR', 'support-replyFlow: second automatic reply in 2 minutes, loop started again']],
    },
    permanent: {
      file: 'src/main/mule/support-auto-reply.xml',
      where: 'Anypoint Studio: before the insert and the Email Send of support-replyFlow',
      lang: 'xml',
      before: `<db:insert config-ref="Support_DB">...</db:insert>
<email:send config-ref="Mail_SMTP" fromAddress="support@brightmart.example"
    subject="#['Your request ' ++ vars.caseId]">
  <email:to-addresses>
    <email:to-address value="#[attributes.fromAddress]"/>
  </email:to-addresses>
  <email:body contentType="text/plain">
    <email:content>#['We opened case ' ++ vars.caseId ++ '.']</email:content>
  </email:body>
</email:send>`,
      options: [
        {
          label: 'Skip mails that are automatic or from our own address, and mark our answer as an automatic reply',
          ok: true,
          note: 'RFC 3834 says a system that answers by itself must not answer a mail that has an Auto-Submitted value other than no, and must mark its own answers with Auto-Submitted: auto-replied. The flow also skips Precedence bulk, junk and auto_reply, an empty return path, and its own address. Two systems that follow this rule can never loop, whatever the partner has set up.',
          after: `<set-variable variableName="isAutomatic"
    value="#[(attributes.headers.'Auto-Submitted' default 'no') != 'no'
      or (attributes.headers.'Precedence' default '') matches /(?i)(bulk|junk|auto_reply)/
      or (attributes.headers.'X-Auto-Response-Suppress' default '') != ''
      or (attributes.returnPath default '') == ''
      or lower(attributes.fromAddress) == 'support@brightmart.example']"/>
<choice>
  <when expression="#[vars.isAutomatic]">
    <logger level="INFO" message="#['Automatic mail from ' ++ attributes.fromAddress ++ ', no case, no answer']"/>
  </when>
  <otherwise>
    <db:insert config-ref="Support_DB">...</db:insert>
    <email:send config-ref="Mail_SMTP" fromAddress="support@brightmart.example"
        subject="#['Your request ' ++ vars.caseId]">
      <email:to-addresses>
        <email:to-address value="#[attributes.fromAddress]"/>
      </email:to-addresses>
      <email:body contentType="text/plain">
        <email:content>#['We opened case ' ++ vars.caseId ++ '.']</email:content>
      </email:body>
      <email:headers>#[{ 'Auto-Submitted': 'auto-replied', 'X-Auto-Response-Suppress': 'All' }]</email:headers>
    </email:send>
  </otherwise>
</choice>`,
        },
        {
          label: 'Skip the answer when the subject starts with "Automatic reply"',
          ok: false,
          note: 'The text of the subject depends on the language and the product of the sender: "Out of Office", "Abwesenheit", "Re:". The standard header is the same for all of them.',
          after: `<choice>
  <when expression="#[not (attributes.subject startsWith 'Automatic reply')]">
    <db:insert config-ref="Support_DB">...</db:insert>
    <email:send config-ref="Mail_SMTP" fromAddress="support@brightmart.example" subject="#['Your request ' ++ vars.caseId]">...</email:send>
  </when>
</choice>`,
        },
        {
          label: 'Answer a sender at most once every 5 minutes',
          ok: false,
          note: 'The loop slows down to one round every 5 minutes and goes on all day. The flow still opens a case for each automatic mail and still answers a robot.',
          after: `<os:retrieve key="#['last-' ++ attributes.fromAddress]" objectStore="lastAnswer">
  <os:default-value>#[null]</os:default-value>
</os:retrieve>
<choice>
  <when expression="#[isEmpty(payload) or now() > ((payload as DateTime) + |PT5M|)]">
    <db:insert config-ref="Support_DB">...</db:insert>
    <email:send config-ref="Mail_SMTP" fromAddress="support@brightmart.example" subject="#['Your request ' ++ vars.caseId]">...</email:send>
  </when>
</choice>`,
        },
        {
          label: 'Send the answer from no-reply@brightmart.example',
          ok: false,
          note: 'The auto responder still answers the address it received from, and a no-reply mailbox that bounces or answers makes a second loop. The answer still has no automatic marker.',
          after: `<email:send config-ref="Mail_SMTP" fromAddress="no-reply@brightmart.example"
    subject="#['Your request ' ++ vars.caseId]">
  <email:to-addresses>
    <email:to-address value="#[attributes.fromAddress]"/>
  </email:to-addresses>
  <email:body contentType="text/plain">
    <email:content>#['We opened case ' ++ vars.caseId ++ '.']</email:content>
  </email:body>
</email:send>`,
        },
      ],
    },
    retest: [
      ['INFO', 'support-replyFlow: request from dispatch@bayline.example.com, case C-{n} opened, answer sent with Auto-Submitted: auto-replied'],
      ['DEBUG', 'support-replyFlow: Bayline auto responder answered, Auto-Submitted is auto-replied'],
      ['INFO', 'support-replyFlow: automatic mail from dispatch@bayline.example.com, no case, no answer'],
    ],
    second: {
      title: 'Real requests from a partner are skipped as automatic',
      symptom: 'Bayline dispatchers say their requests get no answer since the loop fix. The log says automatic mail, no case, no answer.',
      error: 'No error: 74 real requests were logged as automatic mail and skipped',
      log: [
        ['WARN', 'support-replyFlow: automatic mail from planner@bayline.example.com, no case, no answer (74 today)'],
        ['DEBUG', 'support-replyFlow: headers of a skipped mail: Precedence bulk, Auto-Submitted no, subject "Pickup change for load 4471"'],
        ['INFO', 'support-replyFlow: case C-{n} opened for dispatch@bayline.example.com, same domain, no Precedence header'],
      ],
      causes: [
        { label: 'The mail server drops these mails before the flow reads them.', ok: false },
        { label: 'The Auto-Submitted header says auto-replied, so the skip is right.', ok: false },
        { label: 'The Bayline mail gateway sets Precedence bulk on every mail, and the check treats that header alone as automatic.', ok: true },
        { label: 'The flow skips every mail from the bayline.example.com domain.', ok: false },
      ],
      fixWhere: 'src/main/mule/auto-mail-rule.xml: the isAutomatic variable before the choice in support-replyFlow',
      fix: [
        { label: 'Trust Auto-Submitted when it is present, and read Precedence and the other headers only when it is missing', ok: true, note: 'Auto-Submitted: no is the sender saying that a person wrote the mail, even when a gateway adds Precedence bulk. Mail with no Auto-Submitted header is still checked with the old rules, so the loop stays closed.', log: [['INFO', 'support-replyFlow: Auto-Submitted no from planner@bayline.example.com, case C-{n} opened, answer sent']] },
        { label: 'Add planner@bayline.example.com to a list of allowed senders', ok: false, note: 'It fixes this sender. The next partner gateway that adds Precedence bulk drops its requests in the same way, and the list grows by hand.', log: [['INFO', 'Allowed senders: planner@bayline.example.com added'], ['WARN', 'support-replyFlow: automatic mail from dispatch2@bayline.example.com, no case (Precedence bulk)']] },
        { label: 'Remove the Precedence and X-Auto-Response-Suppress checks', ok: false, note: 'Bulk mail and old auto responders that set only these headers get a case and an answer again, and the loop of the first incident can start.', log: [['INFO', 'Checks removed, app redeployed'], ['WARN', 'support-replyFlow: case C-{n} opened for "Automatic reply: Your request C-{n}"']] },
        { label: 'Answer every skipped mail with a fixed text that asks the sender to call', ok: false, note: 'Answering automatic mail is what made the loop. The planner gets a text, but two robots can write to each other again.', log: [['INFO', 'support-replyFlow: fixed answer sent to a skipped mail'], ['WARN', 'support-replyFlow: second automatic reply in 2 minutes, loop started again']] },
      ],
      deployed: [['INFO', 'support-replyFlow: planner@bayline.example.com has Auto-Submitted no, 74 waiting requests answered']],
      lesson: 'The skip rule was strict enough to stop the loop and also caught real mail from a gateway that marks all of it as bulk. Next time count the mails that a new rule skips for each sender and read some of them.',
    },
    cause: 'The flow answers every mail it reads, with no check on who sent it. An out of office reply is a mail like any other, so it got its own case and its own answer, which the auto responder answered again. Neither side marked its mails as automatic.',
    runbook: {
      quick: 'Stop the flow, block the looping sender, and close the duplicate cases.',
      permanent: 'Before opening a case, skip mail with Auto-Submitted other than no, Precedence bulk, junk or auto_reply, X-Auto-Response-Suppress, an empty return path or our own address. Send each answer with Auto-Submitted: auto-replied.',
      where: ['src/main/mule/support-auto-reply.xml: the choice before the insert and the email:headers of the send'],
      prevent: ['Alert when one sender opens more than 10 cases in an hour', 'Test the flow with an out of office mailbox in the test environment'],
    },
  },

  {
    id: 'email-smtp-old-tls',
    title: 'Remittance mails to Bayline refused after the relay drops old TLS',
    severity: 'P2',
    error: 'EMAIL:CONNECTIVITY: javax.net.ssl.SSLHandshakeException: Received fatal alert: protocol_version',
    symptom: 'From 22:00 every remittance mail to Bayline Carriers fails at connect. The credentials are fine.',
    story:
      'Brightmart pays Bayline Carriers every night and mails a remittance advice through the partner relay smtp.bayline.example.com. The mail connection was set up years ago. Since 22:00 yesterday every send fails before the login, and 640 remittance advices are waiting.',
    app: 'remittance-mailer',
    flow: {
      name: 'remittance-mailFlow',
      steps: [
        ['src', 'Scheduler', 'cron 22:30'],
        ['db', 'Database Select', 'REMITTANCE not yet mailed'],
        ['each', 'For Each', 'one mail per payment'],
        ['send', 'Email Send', 'Bayline_SMTP, STARTTLS, TLSv1'],
      ],
      handler: ['On Error Propagate', 'ANY'],
      after: [
        ['src', 'Scheduler', 'cron 22:30'],
        ['db', 'Database Select', 'REMITTANCE not yet mailed'],
        ['each', 'For Each', 'one mail per payment'],
        ['send', 'Email Send', 'Bayline_SMTP, TLS context 1.2 and 1.3'],
      ],
    },
    failAt: 'send',
    metrics: [
      { id: 'waiting', label: 'Remittance advices waiting', start: 640, broken: 12, patched: -640, fixed: -640 },
      { id: 'handshake', label: 'Handshakes refused', start: 1, broken: 1, patched: 0, fixed: 0 },
    ],
    logs: {
      start: [
        ['INFO', 'remittance-mailFlow: 640 remittance advices to mail'],
        ['ERROR', 'Bayline_SMTP: EMAIL:CONNECTIVITY javax.net.ssl.SSLHandshakeException: Received fatal alert: protocol_version'],
      ],
      broken: [
        ['ERROR', 'Bayline_SMTP: EMAIL:CONNECTIVITY Received fatal alert: protocol_version, payment P-{n} not mailed'],
        ['WARN', 'Bayline Carriers: no remittance advice for payment P-{n}, accounts receivable asks for it'],
      ],
      patched: [['INFO', 'remittance-mailFlow: payment P-{n} mailed through the temporary old TLS rule']],
      fixed: [['INFO', 'remittance-mailFlow: payment P-{n} mailed, TLSv1.3 negotiated']],
    },
    evidence: [
      { title: 'Bayline mail team change', text: '22:00 smtp.bayline.example.com accepts TLS 1.2 and TLS 1.3 only\nTLS 1.0 and 1.1 are refused with the protocol_version alert' },
      { title: 'Handshake test from the worker', text: 'openssl s_client -starttls smtp -connect smtp.bayline.example.com:587 -tls1\n  alert protocol version\nopenssl s_client ... -tls1_2\n  Protocol: TLSv1.2, Verify return code: 0 (ok)' },
      { title: 'The connection in remittance-mailer.xml', text: `<email:smtp-config name="Bayline_SMTP">
  <email:smtp-connection host="\${bayline.smtp.host}" port="587"
      user="\${bayline.smtp.user}" password="\${secure::bayline.smtp.password}">
    <email:properties>
      <email:property key="mail.smtp.starttls.enable" value="true"/>
      <email:property key="mail.smtp.ssl.protocols" value="TLSv1"/>
    </email:properties>
  </email:smtp-connection>
</email:smtp-config>` },
    ],
    guide: {
      plain: {
        happened: 'Every remittance mail to Bayline fails at connect, before the login, and 640 advices wait.',
        why: 'Years ago the app was told to use only TLS 1.0 for an old relay. At 22:00 Bayline switched their relay to TLS 1.2 and 1.3 only, so the handshake ends at once.',
        goal: 'Change the connection so the app can use TLS 1.2 and 1.3, and keeps STARTTLS required.',
      },
      terms: [
        ['TLS', 'The protocol that makes a connection private. It has versions: 1.0 and 1.1 are old, 1.2 and 1.3 are current.'],
        ['Handshake', 'The first talk when two sides open a TLS connection. They agree on a version.'],
        ['STARTTLS', 'A step that turns a plain mail connection into a TLS connection.'],
        ['Trust store', 'A file with the certificates the app trusts, so it can check who it talks to.'],
        ['protocol_version alert', 'An answer that means: I do not speak the version you offered.'],
      ],
      tools: [
        { id: 'change', title: 'Bayline mail team change', relevant: true, text: '22:00 smtp.bayline.example.com accepts TLS 1.2 and 1.3 only\nTLS 1.0 and 1.1 are refused\nAnswer: protocol_version alert', says: 'The partner removed the old versions at 22:00. This is when our mails started to fail.' },
        { id: 'test', title: 'Handshake test from the worker', relevant: true, text: 'openssl s_client -tls1\n  alert protocol version\nopenssl s_client -tls1_2\n  Protocol: TLSv1.2, Verify return code: 0 (ok)', says: 'The old version is refused and TLS 1.2 works from the same worker.' },
        { id: 'xml', title: 'The connection in remittance-mailer.xml', relevant: true, text: 'Bayline_SMTP\n  mail.smtp.starttls.enable = true\n  mail.smtp.ssl.protocols = TLSv1', says: 'The app is told to offer only TLS 1.0, so it never offers a version the relay accepts.' },
        { id: 'pw', title: 'Secure property bayline.smtp.password', relevant: false, text: 'Set, changed 2 weeks ago\nNo login is tried yet in the failed runs', says: 'The password is not the problem. The error comes before the login.' },
        { id: 'dns', title: 'DNS and port check for smtp.bayline.example.com', relevant: false, text: 'Name resolves\nPort 587 open\nRound trip: 22 ms', says: 'The relay can be reached. Only the version of TLS is refused.' },
        { id: 'db', title: 'Remittance database', relevant: false, text: 'Rows not yet mailed: 640\nSelect time: 0.4 s\nErrors: 0', says: 'The advices are read fine. They wait because the send fails.' },
      ],
      edit: {
        hints: [
          'Open src/main/mule/remittance-mailer.xml. Change this: the Bayline_SMTP connection configuration, with a TLS context in remittance-mailer.xml.',
          'Remove the forced TLSv1 property. Add a tls:context that enables TLS 1.2 and 1.3 with a trust store, and point the connection to it. Keep STARTTLS required.',
          '1. At the top add <tls:context name="Bayline_TLS" enabledProtocols="TLSv1.2,TLSv1.3"> 2. After the line <tls:context name="Bayline_TLS" enabledProtocols="TLSv1.2,TLSv1.3"> add <tls:trust-store path="${tls.truststore.path}" password="${secure::tls.truststore.password}" type="jks"/> </tls:context> 3. In <email:smtp-connection>, replace user="${bayline.smtp.user}" password="${secure::bayline.smtp.password}"> with user="${bayline.smtp.user}" password="${secure::bayline.smtp.password}" tlsContext="Bayline_TLS"> 4. Replace <email:property key="mail.smtp.ssl.protocols" value="TLSv1"/> with <email:property key="mail.smtp.starttls.required" value="true"/>',
        ],
        template: `[[ctx|]]
[[trust|]]
<email:smtp-config name="Bayline_SMTP">
  <email:smtp-connection host="\${bayline.smtp.host}" port="587"
      [[creds|user="\${bayline.smtp.user}" password="\${secure::bayline.smtp.password}">]]
    <email:properties>
      <email:property key="mail.smtp.starttls.enable" value="true"/>
      [[proto|<email:property key="mail.smtp.ssl.protocols" value="TLSv1"/>]]
    </email:properties>
  </email:smtp-connection>
</email:smtp-config>`,
        pass: {
          ctx: `<tls:context name="Bayline_TLS" enabledProtocols="TLSv1.2,TLSv1.3">`,
          trust: `<tls:trust-store path="\${tls.truststore.path}" password="\${secure::tls.truststore.password}" type="jks"/> </tls:context>`,
          creds: `user="\${bayline.smtp.user}" password="\${secure::bayline.smtp.password}" tlsContext="Bayline_TLS">`,
          proto: `<email:property key="mail.smtp.starttls.required" value="true"/>`,
        },
        fields: {
          ctx: { accept: all(/<tls:context\b/, /name\s*=\s*["']Bayline_TLS["']/, (v) => { const m = /enabledProtocols\s*=\s*["']([^"']*)["']/.exec(v); return Boolean(m) && /TLSv1\.2/.test(m[1]) && /TLSv1\.3/.test(m[1]) && !/TLSv1(?![.\d])|TLSv1\.[01]\b/.test(m[1]) }), note: 'The context does not enable both TLS 1.2 and TLS 1.3, or it still allows the old versions.' },
          trust: { accept: all(/<tls:trust-store\b/, /<\/tls:context>/), note: 'The context has no trust store, so the app cannot check the certificate of the relay.' },
          creds: { accept: all(/user\s*=/, /password\s*=/, /tlsContext\s*=\s*["']Bayline_TLS["']/, />$/), note: 'The connection does not use the new TLS context.' },
          proto: { accept: all(prop('mail.smtp.starttls.required', (x) => /^true$/i.test(x)), no(/ssl\.protocols/)), note: 'The property that forces TLSv1 is still there, or STARTTLS is not required.' },
        },
        wrongLog: [
          ['INFO', 'Deploying the new version of the application...'],
          ['ERROR', 'Bayline_SMTP: EMAIL:CONNECTIVITY javax.net.ssl.SSLHandshakeException: Received fatal alert: protocol_version'],
          ['WARN', 'remittance-mailFlow: 640 remittance advices still wait'],
        ],
      },
    },
    quick: {
      options: [
        { label: 'Ask the Bayline mail team to allow TLS 1.0 again for our address until the app is changed', ok: true, note: 'The handshake works and the 640 advices go out. It is a weaker protocol on their side, they will remove it again, and the flow fails again the day they do.', log: [['INFO', 'Bayline mail team: TLS 1.0 allowed for our address until Friday'], ['INFO', 'remittance-mailFlow: 640 advices mailed']] },
        { label: 'Reset the relay password in secure properties', ok: false, note: 'The error comes before the login. The handshake ends on the protocol, so a new password is never sent.', log: [['INFO', 'Secure property bayline.smtp.password updated, app restarted'], ['ERROR', 'Bayline_SMTP: EMAIL:CONNECTIVITY Received fatal alert: protocol_version']] },
        { label: 'Restart the application', ok: false, note: 'The restart offers the same TLS 1.0 and the relay refuses it the same way.', log: [['INFO', 'Application restarted'], ['ERROR', 'Bayline_SMTP: EMAIL:CONNECTIVITY Received fatal alert: protocol_version']] },
      ],
      relapse: 10,
      back: [['INFO', 'Bayline mail team: the temporary TLS 1.0 rule for our address ended'], ['ERROR', 'Bayline_SMTP: EMAIL:CONNECTIVITY Received fatal alert: protocol_version']],
    },
    permanent: {
      file: 'src/main/mule/remittance-mailer.xml',
      where: 'Anypoint Studio: the Bayline_SMTP connection configuration, with a TLS context in remittance-mailer.xml',
      lang: 'xml',
      before: `<email:smtp-config name="Bayline_SMTP">
  <email:smtp-connection host="\${bayline.smtp.host}" port="587"
      user="\${bayline.smtp.user}" password="\${secure::bayline.smtp.password}">
    <email:properties>
      <email:property key="mail.smtp.starttls.enable" value="true"/>
      <email:property key="mail.smtp.ssl.protocols" value="TLSv1"/>
    </email:properties>
  </email:smtp-connection>
</email:smtp-config>`,
      options: [
        {
          label: 'Remove the TLSv1 property and give the connection a TLS context that enables TLS 1.2 and 1.3',
          ok: true,
          note: 'The old property pinned the handshake to a protocol the relay no longer accepts. The tls:context lists the protocols the app may use, so it negotiates TLS 1.3 with this relay and TLS 1.2 with a partner that has no 1.3. The trust store keeps the certificate check on. STARTTLS stays on and a plain connection is never used.',
          after: `<tls:context name="Bayline_TLS" enabledProtocols="TLSv1.2,TLSv1.3">
  <tls:trust-store path="\${tls.truststore.path}"
      password="\${secure::tls.truststore.password}" type="jks"/>
</tls:context>

<email:smtp-config name="Bayline_SMTP">
  <email:smtp-connection host="\${bayline.smtp.host}" port="587"
      user="\${bayline.smtp.user}" password="\${secure::bayline.smtp.password}"
      tlsContext="Bayline_TLS">
    <email:properties>
      <email:property key="mail.smtp.starttls.enable" value="true"/>
      <email:property key="mail.smtp.starttls.required" value="true"/>
    </email:properties>
  </email:smtp-connection>
</email:smtp-config>`,
        },
        {
          label: 'Set mail.smtp.ssl.trust to * so every certificate is accepted',
          ok: false,
          note: 'The failure is the protocol version, not the certificate, so the handshake still ends in the same alert. And * switches off the check of the relay certificate for every later connection.',
          after: `<email:smtp-config name="Bayline_SMTP">
  <email:smtp-connection host="\${bayline.smtp.host}" port="587"
      user="\${bayline.smtp.user}" password="\${secure::bayline.smtp.password}">
    <email:properties>
      <email:property key="mail.smtp.starttls.enable" value="true"/>
      <email:property key="mail.smtp.ssl.protocols" value="TLSv1"/>
      <email:property key="mail.smtp.ssl.trust" value="*"/>
    </email:properties>
  </email:smtp-connection>
</email:smtp-config>`,
        },
        {
          label: 'Send on port 25 with no TLS',
          ok: false,
          note: 'The remittance advices carry bank details and are sent in clear text, and the relay of a partner does not take unencrypted mail from outside.',
          after: `<email:smtp-config name="Bayline_SMTP">
  <email:smtp-connection host="\${bayline.smtp.host}" port="25"
      user="\${bayline.smtp.user}" password="\${secure::bayline.smtp.password}"/>
</email:smtp-config>`,
        },
        {
          label: 'Enable only TLS 1.3 in the context',
          ok: false,
          note: 'This relay takes it, but the next partner relay or a fallback relay that has TLS 1.2 only is refused the same way. Allowing 1.2 and 1.3 covers every current mail server.',
          after: `<tls:context name="Bayline_TLS" enabledProtocols="TLSv1.3">
  <tls:trust-store path="\${tls.truststore.path}"
      password="\${secure::tls.truststore.password}" type="jks"/>
</tls:context>`,
        },
      ],
    },
    retest: [
      ['INFO', 'remittance-mailFlow: 22:30, 655 remittance advices to mail'],
      ['DEBUG', 'Bayline_SMTP: STARTTLS negotiated, protocol TLSv1.3, certificate smtp.bayline.example.com verified'],
      ['INFO', 'remittance-mailFlow: 655 of 655 advices mailed, 0 refused'],
    ],
    second: {
      title: 'A renewed Bayline certificate breaks the new trust store',
      symptom: 'Five weeks after the TLS fix the remittance mails fail at connect again, with a certificate error this time. 655 advices wait.',
      error: 'EMAIL:CONNECTIVITY: javax.net.ssl.SSLHandshakeException: PKIX path building failed: unable to find valid certification path to requested target',
      log: [
        ['INFO', 'Bayline_SMTP: connect to smtp.bayline.example.com, STARTTLS offered, TLSv1.3'],
        ['ERROR', 'Bayline_SMTP: EMAIL:CONNECTIVITY PKIX path building failed, issuer CN=Bayline Issuing CA 2'],
        ['WARN', 'Bayline_TLS: certificate of smtp.bayline.example.com valid from 02 Nov 21:40, worker time 02 Nov 22:31'],
        ['DEBUG', 'Bayline_TLS: remittance-truststore.jks holds Bayline Root CA and Bayline Issuing CA 1'],
      ],
      causes: [
        { label: 'The relay went back to TLS 1.0 only.', ok: false },
        { label: 'The password of the relay account expired.', ok: false },
        { label: 'Bayline renewed the certificate with a new issuing CA that the trust store of the app does not hold.', ok: true },
        { label: 'The clock of the worker is wrong, so the certificate looks not yet valid.', ok: false },
      ],
      fixWhere: 'The trust store file behind tls.truststore.path in config.yaml, with its password in secure properties',
      fix: [
        { label: 'Set mail.smtp.ssl.trust to the relay host name', ok: false, note: 'The handshake passes because the check of this host certificate is switched off. A forged relay would be accepted too, and the remittance advices carry bank details.', log: [['INFO', 'mail.smtp.ssl.trust set, app redeployed'], ['WARN', 'Bayline_TLS: certificate check off for smtp.bayline.example.com']] },
        { label: 'Import the leaf certificate of the relay into the trust store', ok: false, note: 'It works today. The leaf certificate is renewed every 90 days, so the same error returns at the next renewal.', log: [['INFO', 'remittance-truststore.jks: leaf certificate imported'], ['INFO', 'Bayline_SMTP: connected, valid until 03 Feb, the error returns on that day']] },
        { label: 'Remove the trust store from the tls:context so the Java default store is used', ok: false, note: 'The Bayline issuing CAs are private and are not in the default store, so the path fails in the same way.', log: [['INFO', 'Bayline_TLS: truststore removed, app redeployed'], ['ERROR', 'Bayline_SMTP: EMAIL:CONNECTIVITY PKIX path building failed']] },
        { label: 'Import the Bayline Issuing CA 2 certificate into the trust store file, and ask Bayline for the date of their next change', ok: true, note: 'The store now holds the root and both issuing CAs, so the chain builds for the old and the new certificate. CA certificates change rarely, and the check of the relay certificate stays on.', log: [['INFO', 'remittance-truststore.jks: Bayline Issuing CA 2 imported']] },
      ],
      deployed: [['DEBUG', 'Bayline_TLS: truststore holds Bayline Root CA, Issuing CA 1 and Issuing CA 2, chain verified']],
      lesson: 'The first fix added a trust store that holds only the CA certificates known on that day, so any partner change that adds a CA breaks it. Next time keep the certificate dates of partners in a calendar and test the handshake before each renewal.',
    },
    cause: 'The connection forces mail.smtp.ssl.protocols to TLSv1, which was needed for an old relay years ago. The Bayline relay now accepts TLS 1.2 and 1.3 only, so the handshake ends with a protocol_version alert before the login.',
    runbook: {
      quick: 'Ask the partner mail team to allow the old protocol for our address for a few days, and mail the waiting advices.',
      permanent: 'Remove the forced TLSv1 property and add a tls:context with enabledProtocols TLSv1.2,TLSv1.3 and a trust store to the SMTP connection, with STARTTLS required.',
      where: ['src/main/mule/remittance-mailer.xml: Bayline_SMTP and the Bayline_TLS context', 'src/main/resources/config.yaml: tls.truststore.*'],
      prevent: ['Search every Mule app for pinned mail.*.ssl.protocols properties', 'Ask partners for their TLS change calendar and test the handshake from the worker before each change'],
    },
  },

  {
    id: 'email-stream-closed-async',
    title: 'Invoice mails create an order with an empty attachment',
    severity: 'P2',
    error: 'MULE:UNKNOWN: java.io.IOException: Stream closed',
    symptom: 'About one in three supplier invoice mails fails in the Transform step with Stream closed. The mails are marked as read, so nobody sees them again.',
    story:
      'Brightmart suppliers mail their invoices as PDF to invoices@brightmart.example. A flow reads each mail with the IMAP listener and saves the PDF. About one mail in three now fails with Stream closed, and 212 invoices are marked as read but were never saved.',
    app: 'invoice-mail-intake',
    flow: {
      name: 'invoice-mailFlow',
      steps: [
        ['src', 'On New Email IMAP', 'INVOICES, every 30 s, marks mail as read'],
        ['async', 'Async', 'process the mail in the background'],
        ['parse', 'Transform Message', 'read the PDF attachment'],
        ['db', 'Database Insert', 'SUPPLIER_INVOICES'],
      ],
      handler: ['On Error Continue', 'ANY'],
      after: [
        ['src', 'On New Email IMAP', 'INVOICES, every 30 s'],
        ['parse', 'Transform Message', 'read the PDF attachment into bytes'],
        ['db', 'Database Insert', 'SUPPLIER_INVOICES'],
        ['move', 'Email Move to folder', 'INVOICES to Processed'],
      ],
    },
    failAt: 'parse',
    metrics: [
      { id: 'lost', label: 'Invoices read but not saved', start: 212, broken: 9, patched: -212, fixed: -212 },
      { id: 'closed', label: 'Stream closed errors', start: 1, broken: 1, patched: 0, fixed: 0 },
    ],
    logs: {
      start: [
        ['INFO', 'invoice-mailFlow: 30 s poll, 14 new mails, each one handed to the async scope'],
        ['ERROR', 'invoice-mailFlow/async: MULE:UNKNOWN java.io.IOException: Stream closed in Transform Message'],
      ],
      broken: [
        ['ERROR', 'invoice-mailFlow/async: Stream closed, attachment invoice-{n}.pdf unreadable, mail already marked as read'],
        ['WARN', 'Accounts payable: supplier asks why invoice INV-{n} is not paid, no row in SUPPLIER_INVOICES'],
      ],
      patched: [['INFO', 'invoice-mailFlow: invoice INV-{n} saved from the mails put back as unread']],
      fixed: [['INFO', 'invoice-mailFlow: invoice INV-{n} saved, attachment read to bytes, mail moved to Processed']],
    },
    evidence: [
      { title: 'Runtime Manager logs', text: 'ERROR invoice-mailFlow/async java.io.IOException: Stream closed\n  at org.mule.runtime.core.api.streaming.bytes.CursorStreamProvider.openCursor\n  at DataWeave transform: payload.attachments.\'invoice.pdf\'\nThe error is on the async thread, the listener thread already ended' },
      { title: 'Mailbox and table', text: 'INVOICES folder: 212 mails read since Monday, all marked as read\nSELECT COUNT(*) FROM SUPPLIER_INVOICES WHERE received_on >= Monday:  1,874\nMails with an attachment since Monday: 2,086' },
      { title: 'The flow in invoice-mail-intake.xml', text: `<flow name="invoice-mailFlow">
  <email:listener-imap config-ref="Invoice_IMAP" folder="INVOICES">
    <scheduling-strategy>
      <fixed-frequency frequency="30000"/>
    </scheduling-strategy>
  </email:listener-imap>
  <async>
    <ee:transform doc:name="read the PDF attachment"/>
    <db:insert config-ref="Invoice_DB">...</db:insert>
  </async>
</flow>` },
    ],
    guide: {
      plain: {
        happened: 'About one in three invoice mails fails with Stream closed, and those mails are already marked as read.',
        why: 'The flow reads the PDF inside an async scope. The listener can finish the mail and close the folder first, and then the attachment is read from a stream that is closed.',
        goal: 'Change the file so the PDF is read in the listener flow, and the mail is moved only after the insert.',
      },
      terms: [
        ['Async scope', 'A part of a flow that runs later on another thread, while the main flow goes on.'],
        ['Stream', 'Data read piece by piece from a connection. When the connection closes, the stream is closed too.'],
        ['Attachment', 'A file that travels inside a mail, here the PDF of the invoice.'],
        ['Marked as read', 'The listener flags the mail as seen. It is not read again, even if the invoice was lost.'],
        ['Processed folder', 'A folder where finished mails are moved, so INBOX shows only what is left to do.'],
      ],
      tools: [
        { id: 'logs', title: 'Runtime Manager logs', relevant: true, text: 'ERROR invoice-mailFlow/async java.io.IOException: Stream closed\n  at CursorStreamProvider.openCursor\n  in the transform that reads the attachment\nThread: the async thread, the listener thread is done', says: 'The error is on the async thread, after the listener has finished. The stream was closed with the folder.' },
        { id: 'counts', title: 'Mailbox and table counts since Monday', relevant: true, text: 'Mails with an attachment: 2,086\nRows in SUPPLIER_INVOICES: 1,874\nMails marked as read in INVOICES: 212 more than rows', says: '212 mails were read and never saved. That is the lost part, and nothing brings them back by itself.' },
        { id: 'xml', title: 'The flow in invoice-mail-intake.xml', relevant: true, text: 'email:listener-imap  INVOICES, every 30 s\nasync\n  ee:transform  read the PDF attachment\n  db:insert  SUPPLIER_INVOICES', says: 'The transform that reads the stream runs inside the async scope.' },
        { id: 'heap', title: 'Runtime Manager: worker memory', relevant: false, text: 'Heap 47%\nNo OutOfMemoryError\nRestarts: 0', says: 'There is no memory problem. The stream is closed on purpose by the folder.' },
        { id: 'db', title: 'Invoice database', relevant: false, text: 'SUPPLIER_INVOICES: 1,874 rows since Monday\nInsert time: 5 ms\nErrors: 0', says: 'The database saves every invoice it receives. The lost ones never reach it.' },
        { id: 'server', title: 'Mail server status', relevant: false, text: 'IMAP session: ok\nFolder INVOICES: open\nA poll of 14 mails ends in 2 s', says: 'The mail server is fine and fast.' },
      ],
      edit: {
        hints: [
          'Open src/main/mule/invoice-mail-intake.xml. Change this: the async scope in invoice-mailFlow.',
          'Take the async scope away. Read the PDF to bytes in the transform right after the listener, then insert, then move the mail to Processed.',
          '1. Replace <async> <ee:transform doc:name="read the PDF attachment"/> with <ee:transform> <ee:message> <ee:set-payload><![CDATA[%dw 2.0 output application/java --- { supplier: attributes.fromAddress, pdf: payload.attachments."invoice.pdf" as Binary }]]></ee:set-payload> </ee:message> </ee:transform> 2. Replace </async> with <email:move-to-folder config-ref="Invoice_IMAP" emailId="#[attributes.id]" sourceFolder="INVOICES" targetFolder="Processed"/>',
        ],
        template: `<email:listener-imap config-ref="Invoice_IMAP" folder="INVOICES">
  <scheduling-strategy>
    <fixed-frequency frequency="30000"/>
  </scheduling-strategy>
</email:listener-imap>
[[body|<async> <ee:transform doc:name="read the PDF attachment"/>]]
<db:insert config-ref="Invoice_DB">...</db:insert>
[[mv|</async>]]`,
        pass: {
          body: `<ee:transform> <ee:message> <ee:set-payload><![CDATA[%dw 2.0 output application/java --- { supplier: attributes.fromAddress, pdf: payload.attachments."invoice.pdf" as Binary }]]></ee:set-payload> </ee:message> </ee:transform>`,
          mv: `<email:move-to-folder config-ref="Invoice_IMAP" emailId="#[attributes.id]" sourceFolder="INVOICES" targetFolder="Processed"/>`,
        },
        fields: {
          body: { accept: all(no(/<async/), /<ee:transform\b/, /as\s+Binary/, /<\/ee:transform>/), note: 'The async scope is still there, or the PDF is not read into bytes in this step.' },
          mv: { accept: all(/<email:move-to-folder\b/, /sourceFolder\s*=\s*["']INVOICES["']/, /targetFolder\s*=\s*["']Processed["']/, no(/<\/async>/)), note: 'The mail is not moved to Processed after the insert, or the async scope is not removed.' },
        },
        wrongLog: [
          ['INFO', 'Deploying the new version of the application...'],
          ['ERROR', 'invoice-mailFlow/async: MULE:UNKNOWN java.io.IOException: Stream closed'],
          ['WARN', 'invoice-mailFlow: the invoice is unreadable and the mail is already marked as read'],
        ],
      },
    },
    quick: {
      options: [
        { label: 'Mark the 212 mails as unread in the INVOICES folder so the listener reads them again', ok: true, note: 'The next polls read the 212 invoices and save most of them. The flow still reads attachments on an async thread, so every new mail has the same chance of losing its stream.', log: [['INFO', 'Mailbox: 212 mails marked as unread'], ['INFO', 'invoice-mailFlow: 212 invoices read again']] },
        { label: 'Restart the application', ok: false, note: 'The 212 mails are already marked as read and the listener skips them. The restart does not bring one back.', log: [['INFO', 'Application restarted'], ['INFO', 'invoice-mailFlow: 0 new mails']] },
        { label: 'Raise the size of the worker to 1 vCore', ok: false, note: 'The stream is closed by the folder, not by a lack of memory. A bigger worker closes it the same way.', log: [['INFO', 'Worker size changed, app restarted'], ['ERROR', 'invoice-mailFlow/async: Stream closed, attachment unreadable']] },
      ],
      relapse: 9,
      back: [['INFO', 'invoice-mailFlow: 30 s poll, 22 new mails, each one handed to the async scope'], ['ERROR', 'invoice-mailFlow/async: MULE:UNKNOWN java.io.IOException: Stream closed']],
    },
    permanent: {
      file: 'src/main/mule/invoice-mail-intake.xml',
      where: 'Anypoint Studio: the async scope in invoice-mailFlow',
      lang: 'xml',
      before: `<email:listener-imap config-ref="Invoice_IMAP" folder="INVOICES">
  <scheduling-strategy>
    <fixed-frequency frequency="30000"/>
  </scheduling-strategy>
</email:listener-imap>
<async>
  <ee:transform doc:name="read the PDF attachment"/>
  <db:insert config-ref="Invoice_DB">...</db:insert>
</async>`,
      options: [
        {
          label: 'Remove the async scope and read the attachment to bytes in the listener flow before the insert',
          ok: true,
          note: 'The listener keeps the folder open until the flow of that mail is done, so the stream is open while the Transform reads it. Reading it into bytes in this step gives the insert a plain value that does not depend on the folder. A failed mail raises an error while it is still unread, and the mail is moved to Processed only after the insert.',
          after: `<email:listener-imap config-ref="Invoice_IMAP" folder="INVOICES">
  <scheduling-strategy>
    <fixed-frequency frequency="30000"/>
  </scheduling-strategy>
</email:listener-imap>
<ee:transform>
  <ee:message>
    <ee:set-payload><![CDATA[%dw 2.0
output application/java
---
{
  supplier: attributes.fromAddress,
  pdf: payload.attachments."invoice.pdf" as Binary
}]]></ee:set-payload>
  </ee:message>
</ee:transform>
<db:insert config-ref="Invoice_DB">...</db:insert>
<email:move-to-folder config-ref="Invoice_IMAP" emailId="#[attributes.id]"
    sourceFolder="INVOICES" targetFolder="Processed"/>`,
        },
        {
          label: 'Add a sleep of 5 seconds at the start of the async scope',
          ok: false,
          note: 'The folder closes sooner or later, whatever the delay. A sleep only changes which mails lose their stream and holds a thread for each mail.',
          after: `<async>
  <java:invoke-static class="java.lang.Thread" method="sleep(long)">
    <java:args>#[{ millis: 5000 }]</java:args>
  </java:invoke-static>
  <ee:transform doc:name="read the PDF attachment"/>
  <db:insert config-ref="Invoice_DB">...</db:insert>
</async>`,
        },
        {
          label: 'Set a repeatable in-memory stream strategy on the listener',
          ok: false,
          note: 'The attachment is a stream tied to the folder connection. A buffer strategy does not copy it when the folder is closed, so the read in the async scope still fails.',
          after: `<email:listener-imap config-ref="Invoice_IMAP" folder="INVOICES">
  <scheduling-strategy>
    <fixed-frequency frequency="30000"/>
  </scheduling-strategy>
  <repeatable-in-memory-stream initialBufferSize="512" bufferSizeIncrement="256" maxBufferSize="2048" bufferUnit="KB"/>
</email:listener-imap>
<async>
  <ee:transform doc:name="read the PDF attachment"/>
  <db:insert config-ref="Invoice_DB">...</db:insert>
</async>`,
        },
        {
          label: 'Wrap the async scope in a Try with On Error Continue',
          ok: false,
          note: 'The error is swallowed, so the log gets quieter. The invoice is still lost and the mail is still marked as read.',
          after: `<async>
  <try>
    <ee:transform doc:name="read the PDF attachment"/>
    <db:insert config-ref="Invoice_DB">...</db:insert>
    <error-handler>
      <on-error-continue type="ANY">
        <logger level="WARN" message="invoice skipped"/>
      </on-error-continue>
    </error-handler>
  </try>
</async>`,
        },
      ],
    },
    retest: [
      ['INFO', 'invoice-mailFlow: 30 s poll, 22 new mails'],
      ['DEBUG', 'invoice-mailFlow: attachment invoice.pdf read to bytes, 184 KB, folder still open'],
      ['INFO', 'invoice-mailFlow: 22 invoices saved, 22 mails moved to Processed, 0 stream errors'],
    ],
    second: {
      title: 'A big mail backlog outlives the mail server session',
      symptom: 'A supplier mails 380 invoices at once. The poll runs for 30 minutes and ends with an error, and the last 168 mails are read again at the next poll.',
      error: 'EMAIL:CONNECTIVITY: javax.mail.FolderClosedException: * BYE Maximum session time of 30 minutes reached',
      log: [
        ['INFO', 'invoice-mailFlow: poll found 380 mails from one supplier, handled one at a time'],
        ['DEBUG', 'invoice-mailFlow: mail 212 of 380 done after 26 minutes, attachment read 6.8 s, insert 0.2 s, move 0.3 s'],
        ['ERROR', 'Invoice_IMAP: EMAIL:CONNECTIVITY FolderClosedException * BYE Maximum session time of 30 minutes reached'],
        ['WARN', 'invoice-mailFlow: 168 mails stay in INVOICES, the next poll starts with the first of them'],
      ],
      causes: [
        { label: 'One poll handles all 380 mails in one IMAP session, one at a time, and the mail server ends any session after 30 minutes.', ok: true },
        { label: 'The database insert is slow, so the flow cannot keep up.', ok: false },
        { label: 'The Processed folder is missing, so the move step fails and the poll ends.', ok: false },
        { label: 'The password of the mail account was changed in the middle of the poll.', ok: false },
      ],
      fixWhere: 'src/main/mule/invoice-listener.xml: the Invoice_IMAP listener of invoice-mailFlow',
      fix: [
        { label: 'Raise mail.imaps.timeout to 60 minutes', ok: false, note: 'That property is the wait for one answer on the socket. It does not change the 30 minutes of session time that the server allows.', log: [['INFO', 'mail.imaps.timeout 3600000, app redeployed'], ['ERROR', 'Invoice_IMAP: FolderClosedException * BYE Maximum session time of 30 minutes reached']] },
        { label: 'Go back to the async scope so the mails are handled in parallel', ok: false, note: 'The attachment streams are closed before the scope reads them, and the lost invoices of the first incident come back.', log: [['INFO', 'Async scope added, app redeployed'], ['ERROR', 'invoice-mailFlow/async: MULE:UNKNOWN java.io.IOException: Stream closed']] },
        { label: 'Set the listener to take 25 mails per poll (batch size) and poll every 30 seconds', ok: true, note: 'A poll of 25 mails ends in about 3 minutes, far below the 30 minutes of the server. The mails that are left wait for the next poll, so a backlog of 380 takes 16 polls and each one has a fresh session.', log: [['INFO', 'invoice-mailFlow: batch size 25, app redeployed']] },
        { label: 'Set a reconnect forever strategy on the connection', ok: false, note: 'A new session is opened after the error, but the poll must still read the same 168 mails in one session and it ends at the same limit again.', log: [['INFO', 'Invoice_IMAP: reconnect forever, app redeployed'], ['ERROR', 'Invoice_IMAP: FolderClosedException * BYE Maximum session time of 30 minutes reached']] },
      ],
      deployed: [['INFO', 'invoice-mailFlow: 25 mails per poll, 380 invoices handled in 16 polls, each session under 4 minutes']],
      lesson: 'Handling a mail fully inside the poll is right, but it ties the session time to the number of mails that wait. A normal day has 14 mails, so nobody saw the 30 minute limit. Next time test with the biggest backlog you can imagine.',
    },
    cause: 'The flow reads the attachment inside an async scope. The listener finishes the mail, closes the folder and with it the attachment stream, and the scope reads the stream on another thread afterward. The mail is already marked as read, so a failed invoice is never read again.',
    runbook: {
      quick: 'Mark the mails of the last days as unread and let the listener read them again.',
      permanent: 'Handle the mail in the listener flow with no async scope, read the attachment into bytes in the first transform, and move the mail to Processed after the insert.',
      where: ['src/main/mule/invoice-mail-intake.xml: invoice-mailFlow, the async scope and the transform', 'The mailbox: a Processed folder the service account can write to'],
      prevent: ['Never read a mail attachment after the scope that received it has ended', 'Alert when the mails read in a day differ from the rows saved by more than 2 percent'],
    },
  },

  {
    id: 'email-sent-before-commit',
    title: 'Order confirmations sent for orders that were rolled back',
    severity: 'P2',
    error: 'DB:QUERY_EXECUTION: java.sql.SQLTransactionRollbackException: Deadlock found when trying to get lock; try restarting transaction',
    symptom: 'Customers get an order confirmation for an order that does not exist. Support finds no row in ORDERS for the number in the mail.',
    story:
      'Brightmart saves a web order, updates the stock and mails the confirmation in one flow. At peak some customers get a confirmation, but support finds no row in ORDERS for the number in the mail.',
    app: 'web-order-intake',
    flow: {
      name: 'order-confirmFlow',
      steps: [
        ['src', 'Listener', 'POST /orders'],
        ['tx', 'Try', 'transaction ALWAYS_BEGIN'],
        ['db', 'Database Insert', 'ORDERS, then STOCK update'],
        ['send', 'Email Send', 'order confirmation to the customer'],
      ],
      handler: ['On Error Propagate', 'DB:QUERY_EXECUTION'],
      after: [
        ['src', 'Listener', 'POST /orders'],
        ['tx', 'Try', 'transaction ALWAYS_BEGIN, db only'],
        ['db', 'Database Insert', 'ORDERS, then STOCK update'],
        ['send', 'Email Send', 'after the commit, flag CONFIRMED'],
      ],
    },
    failAt: 'db',
    metrics: [
      { id: 'ghost', label: 'Confirmations for missing orders', start: 38, broken: 6, patched: 0, fixed: -38 },
      { id: 'deadlocks', label: 'Deadlock rollbacks per hour', start: 1, broken: 1, patched: 0, fixed: 0 },
    ],
    logs: {
      start: [
        ['INFO', 'order-confirmFlow: order W-{n} inserted inside transaction, confirmation mail sent'],
        ['ERROR', 'order-confirmFlow: DB:QUERY_EXECUTION Deadlock found when trying to get lock, transaction rolled back'],
      ],
      broken: [
        ['ERROR', 'order-confirmFlow: DB:QUERY_EXECUTION deadlock on STOCK, order W-{n} rolled back, the confirmation mail is already sent'],
        ['WARN', 'Support: customer holds a confirmation for order W-{n}, ORDERS has no such row'],
      ],
      patched: [['WARN', 'order-confirmFlow: one order at a time, no deadlock, mails still go out before the commit']],
      fixed: [['INFO', 'order-confirmFlow: order W-{n} committed, then the confirmation mail was sent']],
    },
    evidence: [
      { title: 'Database deadlock log', text: 'LATEST DETECTED DEADLOCK\n(1) TRANSACTION: UPDATE STOCK SET qty = qty - 1 WHERE sku = \'SKU-1042\'\n(2) TRANSACTION: UPDATE STOCK SET qty = qty - 2 WHERE sku = \'SKU-1042\'\nWE ROLL BACK TRANSACTION (1)' },
      { title: 'Mail log against ORDERS', text: 'Confirmations sent today: 4,120\nRows in ORDERS today: 4,082\nDifference: 38 mails with an order number that was never committed' },
      { title: 'The flow in web-order-intake.xml', text: `<try transactionalAction="ALWAYS_BEGIN">
  <db:insert config-ref="Orders_DB">...</db:insert>
  <email:send config-ref="Mail_SMTP" fromAddress="orders@brightmart.example"
      subject="#['Your order ' ++ vars.orderNo]">...</email:send>
  <db:update config-ref="Orders_DB">...</db:update>
</try>` },
    ],
    guide: {
      plain: {
        happened: 'Customers get an order confirmation for an order that is not in the database.',
        why: 'The mail is sent inside the database transaction. A deadlock rolls the order back, but a mail cannot be taken back, so it has already gone.',
        goal: 'Change the file so only database work is in the transaction, and the mail is sent after the commit with its own error handler and a confirmed flag.',
      },
      terms: [
        ['Transaction', 'A group of database steps that all succeed or all are undone.'],
        ['Rollback', 'Undoing every step of a transaction after an error.'],
        ['Deadlock', 'Two transactions wait for each other, so the database ends one of them.'],
        ['Commit', 'The moment a transaction is saved for good. Before it, the order does not exist.'],
        ['Try scope', 'A part of a flow that can hold a transaction and an error handler.'],
      ],
      tools: [
        { id: 'deadlock', title: 'Database deadlock log', relevant: true, text: 'LATEST DETECTED DEADLOCK\n(1) UPDATE STOCK SET qty = qty-1 WHERE sku = SKU-1042\n(2) UPDATE STOCK SET qty = qty-2 WHERE sku = SKU-1042\nWE ROLL BACK TRANSACTION (1)', says: 'Two orders for the same SKU wait for each other. The database rolls one back, and its order is gone.' },
        { id: 'diff', title: 'Mail log compared with ORDERS', relevant: true, text: 'Confirmations sent today: 4,120\nRows in ORDERS today: 4,082\nMails without a committed order: 38', says: 'Exactly the rolled back orders got a mail. The mail went out before the commit.' },
        { id: 'xml', title: 'The flow in web-order-intake.xml', relevant: true, text: 'try transactionalAction=ALWAYS_BEGIN\n  db:insert  ORDERS\n  email:send  confirmation\n  db:update  STOCK', says: 'The mail step sits between two database steps, inside the transaction.' },
        { id: 'relay', title: 'Mail relay log', relevant: false, text: 'Accepted today: 4,120\nRefused: 0\nDeferred: 0', says: 'The relay took every mail. Nothing is wrong with sending.' },
        { id: 'web', title: 'Web traffic to POST /orders', relevant: false, text: 'Requests today: 4,120\nSlowest 5%: 380 ms\nStatus 5xx: 38', says: 'The traffic is normal. The 38 errors are the rolled back orders.' },
        { id: 'worker', title: 'Runtime Manager: worker health', relevant: false, text: 'CPU 55% at the peak\nHeap 60%\nRestarts: 0', says: 'The worker is healthy, even at the peak.' },
      ],
      edit: {
        hints: [
          'Open src/main/mule/web-order-intake.xml. Change this: the Try scope of order-confirmFlow.',
          'Keep the insert and the stock update in the first Try. Close it, and send the mail in a second Try after it. Then set a flag and handle a mail error in that second Try.',
          '1. After the line <db:insert config-ref="Orders_DB">...</db:insert> add <db:update config-ref="Orders_DB">...</db:update> 2. After the line <db:update config-ref="Orders_DB">...</db:update> add </try> <!-- the transaction is committed here --> <try> 3. Replace <db:update config-ref="Orders_DB">...</db:update> with <db:update config-ref="Orders_DB"> <db:sql>UPDATE ORDERS SET confirmed = \'Y\' WHERE order_no = :no</db:sql> <db:input-parameters>#[{ no: vars.orderNo }]</db:input-parameters> </db:update> 4. After the line <db:update config-ref="Orders_DB"> <db:sql>UPDATE ORDERS SET confirmed = \'Y\' WHERE order_no = :no</db:sql> <db:input-parameters>#[{ no: vars.orderNo }]</db:input-parameters> </db:update> add <error-handler> <on-error-continue type="EMAIL:CONNECTIVITY, EMAIL:SEND"> <logger level="WARN" message="#[\'Confirmation for \' ++ vars.orderNo ++ \' not sent, flag stays N\']"/> </on-error-continue> </error-handler>',
        ],
        template: `<try transactionalAction="ALWAYS_BEGIN">
  <db:insert config-ref="Orders_DB">...</db:insert>
  [[upd|]]
  [[commit|]]
  <email:send config-ref="Mail_SMTP" fromAddress="orders@brightmart.example"
      subject="#['Your order ' ++ vars.orderNo]">...</email:send>
  [[flag|<db:update config-ref="Orders_DB">...</db:update>]]
  [[eh|]]
</try>`,
        pass: {
          upd: `<db:update config-ref="Orders_DB">...</db:update>`,
          commit: `</try> <!-- the transaction is committed here --> <try>`,
          flag: `<db:update config-ref="Orders_DB"> <db:sql>UPDATE ORDERS SET confirmed = 'Y' WHERE order_no = :no</db:sql> <db:input-parameters>#[{ no: vars.orderNo }]</db:input-parameters> </db:update>`,
          eh: `<error-handler> <on-error-continue type="EMAIL:CONNECTIVITY, EMAIL:SEND"> <logger level="WARN" message="#['Confirmation for ' ++ vars.orderNo ++ ' not sent, flag stays N']"/> </on-error-continue> </error-handler>`,
        },
        fields: {
          upd: { accept: all(/<db:update\b/, /<\/db:update>/), note: 'The stock update is not in the first transaction before the mail.' },
          commit: { accept: (v) => /^<\/try>\s*(<!--[\s\S]*?-->\s*)?<try\s*>$/.test(v), note: 'The transaction must be closed before the mail, and the mail needs its own Try without a transaction.' },
          flag: { accept: all(/<db:update\b/, /UPDATE\s+ORDERS\s+SET\s+confirmed\s*=\s*['"]Y['"]/i, /<\/db:update>/), note: 'Nothing sets the confirmed flag after the mail, so nobody can tell which orders were confirmed.' },
          eh: { accept: all(/<error-handler>/, /<on-error-continue\b[^>]*type\s*=\s*["'][^"']*EMAIL:/, /<\/error-handler>/, no(/type\s*=\s*["']ANY["']/)), note: 'A mail error is not handled on its own, so a failed mail can undo or hide the order.' },
        },
        wrongLog: [
          ['INFO', 'Deploying the new version of the application...'],
          ['ERROR', 'order-confirmFlow: DB:QUERY_EXECUTION deadlock on STOCK, the confirmation mail is already sent'],
          ['WARN', 'Support: a customer holds a confirmation for an order that is not in ORDERS'],
        ],
      },
    },
    quick: {
      options: [
        { label: 'Limit the flow to 1 concurrent execution with the max concurrency of the flow', ok: true, note: 'Orders are handled one at a time, so the deadlock on STOCK stops. The mails still go out before the commit and the checkout gets much slower, so the first slow stock update brings the problem back.', log: [['INFO', 'order-confirmFlow: maxConcurrency set to 1, app restarted'], ['INFO', 'order-confirmFlow: orders handled one at a time, no deadlock']] },
        { label: 'Send a second mail to the 38 customers that says to ignore the first one', ok: false, note: 'It tells the customers about the mistake, but the next deadlock sends the next wrong confirmation.', log: [['INFO', 'Support: 38 apology mails sent'], ['ERROR', 'order-confirmFlow: DB:QUERY_EXECUTION deadlock, confirmation sent for a rolled back order']] },
        { label: 'Restart the application', ok: false, note: 'The flow keeps the same order of steps. The next deadlock rolls back the order after the mail is sent.', log: [['INFO', 'Application restarted'], ['ERROR', 'order-confirmFlow: DB:QUERY_EXECUTION deadlock, confirmation sent for a rolled back order']] },
      ],
      relapse: 10,
      back: [['INFO', 'order-confirmFlow: stock updates slow down, 3 orders wait for the same lock'], ['ERROR', 'order-confirmFlow: DB:QUERY_EXECUTION deadlock, confirmation sent for a rolled back order']],
    },
    permanent: {
      file: 'src/main/mule/web-order-intake.xml',
      where: 'Anypoint Studio: the Try scope of order-confirmFlow',
      lang: 'xml',
      before: `<try transactionalAction="ALWAYS_BEGIN">
  <db:insert config-ref="Orders_DB">...</db:insert>
  <email:send config-ref="Mail_SMTP" fromAddress="orders@brightmart.example"
      subject="#['Your order ' ++ vars.orderNo]">...</email:send>
  <db:update config-ref="Orders_DB">...</db:update>
</try>`,
      options: [
        {
          label: 'Keep only database steps in the transaction, and send the mail after the Try scope has committed',
          ok: true,
          note: 'The commit is the point where the order exists. A deadlock rolls back the Try and raises the error before the Email Send is reached, so no confirmation leaves for a lost order. The send sits after the scope with its own error handler, so a mail failure never undoes a committed order.',
          after: `<try transactionalAction="ALWAYS_BEGIN">
  <db:insert config-ref="Orders_DB">...</db:insert>
  <db:update config-ref="Orders_DB">...</db:update>
</try>
<!-- the transaction is committed here -->
<try>
  <email:send config-ref="Mail_SMTP" fromAddress="orders@brightmart.example"
      subject="#['Your order ' ++ vars.orderNo]">...</email:send>
  <db:update config-ref="Orders_DB">
    <db:sql>UPDATE ORDERS SET confirmed = 'Y' WHERE order_no = :no</db:sql>
    <db:input-parameters>#[{ no: vars.orderNo }]</db:input-parameters>
  </db:update>
  <error-handler>
    <on-error-continue type="EMAIL:CONNECTIVITY, EMAIL:SEND">
      <logger level="WARN" message="#['Confirmation for ' ++ vars.orderNo ++ ' not sent, flag stays N']"/>
    </on-error-continue>
  </error-handler>
</try>`,
        },
        {
          label: 'Catch the deadlock with On Error Continue and send the mail anyway',
          ok: false,
          note: 'The order is lost with a rollback and the customer still gets the confirmation. It hides the error and keeps the mismatch.',
          after: `<try transactionalAction="ALWAYS_BEGIN">
  <db:insert config-ref="Orders_DB">...</db:insert>
  <db:update config-ref="Orders_DB">...</db:update>
  <error-handler>
    <on-error-continue type="DB:QUERY_EXECUTION">
      <email:send config-ref="Mail_SMTP" fromAddress="orders@brightmart.example"
          subject="#['Your order ' ++ vars.orderNo]">...</email:send>
    </on-error-continue>
  </error-handler>
</try>`,
        },
        {
          label: 'Use an XA transaction so the mail takes part in the commit',
          ok: false,
          note: 'The email connector is not an XA resource and cannot be rolled back. The mail is sent at the Email Send step either way.',
          after: `<try transactionalAction="ALWAYS_BEGIN" transactionType="XA">
  <db:insert config-ref="Orders_DB">...</db:insert>
  <email:send config-ref="Mail_SMTP" fromAddress="orders@brightmart.example"
      subject="#['Your order ' ++ vars.orderNo]">...</email:send>
  <db:update config-ref="Orders_DB">...</db:update>
</try>`,
        },
        {
          label: 'Retry the whole Try scope 3 times with an until-successful scope',
          ok: false,
          note: 'A retry may save the order, but each pass sends the confirmation again before the commit. The customer gets one mail per pass and the lost orders still get a mail.',
          after: `<until-successful maxRetries="3" millisBetweenRetries="1000">
  <try transactionalAction="ALWAYS_BEGIN">
    <db:insert config-ref="Orders_DB">...</db:insert>
    <email:send config-ref="Mail_SMTP" fromAddress="orders@brightmart.example"
        subject="#['Your order ' ++ vars.orderNo]">...</email:send>
    <db:update config-ref="Orders_DB">...</db:update>
  </try>
</until-successful>`,
        },
      ],
    },
    retest: [
      ['INFO', 'order-confirmFlow: order W-{n} inserted, stock update waits on a lock'],
      ['ERROR', 'order-confirmFlow: deadlock on STOCK, transaction rolled back, no mail sent for W-{n}, 409 returned'],
      ['INFO', 'order-confirmFlow: order W-{n} committed, confirmation sent, ORDERS.confirmed set to Y'],
    ],
    second: {
      title: 'Orders whose confirmation failed are never mailed again',
      symptom: 'After the mail relay was down for 25 minutes, support finds 140 committed orders with confirmed = N and no confirmation sent.',
      error: 'No error: EMAIL:CONNECTIVITY was logged at WARN and the flag stays N',
      log: [
        ['WARN', 'order-confirmFlow: Confirmation for W-{n} not sent, flag stays N'],
        ['WARN', 'order-confirmFlow: Confirmation for W-{n} not sent, flag stays N'],
        ['INFO', 'order-confirmFlow: 140 committed orders with confirmed = N, no flow reads them'],
        ['DEBUG', 'ORDERS: a row exists for each of the 140 orders, the transactions were committed'],
      ],
      causes: [
        { label: 'The deadlock rolls back the order again, so the row never exists.', ok: false },
        { label: 'When the send fails the handler only logs it and the flag stays N. Nothing reads the orders with confirmed = N, so the confirmation is never sent again.', ok: true },
        { label: 'The flag is set to Y before the send, so the mail is skipped.', ok: false },
        { label: 'The Email Send moved back into the transaction.', ok: false },
      ],
      fixWhere: 'src/main/mule/confirmation-resend.xml: a new scheduler flow in web-order-intake.xml, and a send_tries column on ORDERS',
      fix: [
        { label: 'Retry the send 3 times with until-successful, 1 second apart', ok: false, note: 'The relay was down for 25 minutes. Three tries in 3 seconds all fail, and the flag stays N as before.', log: [['INFO', 'until-successful maxRetries 3, app redeployed'], ['WARN', 'order-confirmFlow: Confirmation for W-{n} not sent after 3 tries, flag stays N']] },
        { label: 'Set confirmed to Y even when the send fails', ok: false, note: 'The count looks right, but the customer has no mail and nobody can find the order any more.', log: [['INFO', 'ORDERS.confirmed set to Y on a send error'], ['WARN', 'Support: customer asks for the confirmation of W-{n}, the table says Y']] },
        { label: 'Roll back the order when the send fails', ok: false, note: 'A mail outage then loses real orders, and the customer is told that the order failed after paying. The order is the thing to keep.', log: [['ERROR', 'order-confirmFlow: relay down, order W-{n} rolled back, customer already charged']] },
        { label: 'Add a Scheduler flow every 5 minutes that sends the confirmation for orders with confirmed = N, and counts the tries in a column', ok: true, note: 'The orders wait in the table until the relay is back, and each one gets one mail and the flag Y. The column send_tries stops after 10 tries and raises one alert, so a bad address does not repeat for ever.', log: [['INFO', 'order-resendFlow: 140 orders with confirmed = N found']] },
      ],
      deployed: [['INFO', 'order-resendFlow: 140 confirmations sent, flag set to Y, 0 orders over 10 tries']],
      lesson: 'Moving the send out of the transaction made it a step that can fail alone, and nothing owned that failure. Next time ask who retries a step after its error is caught, and where an order with a failed step shows up.',
    },
    cause: 'The Email Send step sits inside the transactional Try scope. A mail cannot be rolled back, so when the stock update deadlocks and the transaction is rolled back, the customer already holds the confirmation for an order that was never saved.',
    runbook: {
      quick: 'Run the flow one order at a time to stop the deadlocks while the flow is changed.',
      permanent: 'Keep only database work in the transaction and put the Email Send after the Try scope, with its own error handler and a confirmed flag on ORDERS.',
      where: ['src/main/mule/web-order-intake.xml: order-confirmFlow, the Try scope and the send after it', 'The ORDERS table: a confirmed column'],
      prevent: ['Review every flow for an email, HTTP or queue step inside a transactional scope', 'Compare confirmations sent with rows committed each day and alert on a difference'],
    },
  },

  {
    id: 'email-one-bad-recipient',
    title: 'One unknown address stops the whole promotion mail',
    severity: 'P3',
    error: 'EMAIL:SEND: javax.mail.SendFailedException: Invalid Addresses; nested exception is: com.sun.mail.smtp.SMTPAddressFailedException: 550 5.1.1 <j.lee@old-mail.example.com> User unknown',
    symptom: 'The Friday promotion goes to nobody. The log shows one rejected address and the flow ends in error with no mail sent.',
    story:
      'Brightmart mails a weekly offer to its loyalty customers. The flow reads the list of 1,200 subscribers for a store group and mails them the offer. Last Friday the log showed one rejected address, and none of the customers got the offer.',
    app: 'offer-mailer',
    flow: {
      name: 'offer-mailFlow',
      steps: [
        ['src', 'Scheduler', 'cron Friday 07:00'],
        ['db', 'Database Select', 'subscribers of store group 7'],
        ['parse', 'Transform Message', 'list of to-addresses'],
        ['send', 'Email Send', 'one mail, 1200 recipients'],
      ],
      handler: ['On Error Propagate', 'ANY'],
      after: [
        ['src', 'Scheduler', 'cron Friday 07:00'],
        ['db', 'Database Select', 'subscribers of store group 7'],
        ['each', 'For Each', 'one mail per subscriber'],
        ['send', 'Email Send', 'one recipient, bad address logged'],
      ],
    },
    failAt: 'send',
    metrics: [
      { id: 'unsent', label: 'Customers without the offer', start: 1200, broken: 1200, patched: -1199, fixed: -1200 },
      { id: 'rejected', label: 'Rejected addresses', start: 1, broken: 1, patched: 0, fixed: 0 },
    ],
    logs: {
      start: [
        ['INFO', 'offer-mailFlow: 1200 subscribers, one mail to 1200 recipients'],
        ['ERROR', 'offer-mailFlow: EMAIL:SEND SendFailedException Invalid Addresses, 550 5.1.1 User unknown'],
      ],
      broken: [
        ['ERROR', 'offer-mailFlow: EMAIL:SEND 550 5.1.1 <j.lee@old-mail.example.com> User unknown, mail rejected for all 1200 recipients'],
        ['WARN', 'Marketing: the Friday offer reached 0 of 1200 customers'],
      ],
      patched: [['INFO', 'offer-mailFlow: address removed by hand, offer mailed to 1199 customers']],
      fixed: [['INFO', 'offer-mailFlow: offer mailed to subscriber S-{n}']],
    },
    evidence: [
      { title: 'Relay response for the one mail', text: 'RCPT TO:<j.lee@old-mail.example.com>\n550 5.1.1 User unknown\nRCPT TO:<(1199 other addresses)> 250 OK\nMessage rejected: the sender is configured to stop on a failed recipient' },
      { title: 'Flow summary', text: 'offer-mailFlow 07:00: 1 Email Send with 1200 to-addresses\nResult: error, 0 mails delivered\nBounce history: 11 addresses bounced last month' },
      { title: 'The send in offer-mailer.xml', text: `<email:send config-ref="Mail_SMTP" fromAddress="offers@brightmart.example"
    subject="This week at Brightmart">
  <email:to-addresses>
    <email:to-address value="#[payload]"/>
  </email:to-addresses>
  <email:body contentType="text/html; charset=UTF-8">
    <email:content>#[vars.offerHtml]</email:content>
  </email:body>
</email:send>` },
    ],
    guide: {
      plain: {
        happened: 'The Friday offer reached nobody, because one address on the list was closed.',
        why: 'All 1,200 subscribers are in the to-list of one mail. When one recipient is unknown, the relay rejects the whole message.',
        goal: 'Change the file so each subscriber gets their own mail, and a bad address fails only its own mail.',
      },
      terms: [
        ['Recipient', 'An address that a mail is sent to.'],
        ['550 5.1.1', 'A mail server answer that says this address does not exist.'],
        ['Bounce', 'A mail that comes back because it could not be delivered.'],
        ['For Each', 'A scope that repeats its steps once for every item of a list.'],
        ['On Error Continue', 'An error handler that deals with the error and lets the flow go on.'],
      ],
      tools: [
        { id: 'relay', title: 'Relay response for the one mail', relevant: true, text: 'RCPT TO:<j.lee@old-mail.example.com>  550 5.1.1 User unknown\n1,199 other recipients: 250 OK\nMessage rejected: stop on a failed recipient', says: 'One bad address makes the relay reject the whole mail for all 1,200 recipients.' },
        { id: 'summary', title: 'Flow summary of offer-mailFlow', relevant: true, text: 'One Email Send with 1,200 to-addresses\nResult: error, 0 mails delivered\nBounces last month: 11 addresses', says: 'Everything is in one send. Closed addresses are normal and will come again.' },
        { id: 'xml', title: 'The send in offer-mailer.xml', relevant: true, text: 'ee:transform  payload map s.email\nemail:send  to-address value payload\nNo loop, no error handler', says: 'One send takes the whole list, and nothing catches an error for a single address.' },
        { id: 'list', title: 'Subscriber list query', relevant: false, text: 'Rows for store group 7: 1,200\nEmpty addresses: 0\nQuery time: 0.3 s', says: 'The list is read fine and every row has an address.' },
        { id: 'smtp', title: 'Relay availability', relevant: false, text: 'Relay up, login accepted\nTLS 1.2\nAnswer time: 90 ms', says: 'The relay works and answers fast. It only refuses this message.' },
        { id: 'html', title: 'The offer HTML', relevant: false, text: 'offerHtml: 38 KB\nRenders in 3 mail apps\nNo broken links', says: 'The content is fine and not too big.' },
      ],
      edit: {
        hints: [
          'Open src/main/mule/offer-mailer.xml. Change this: the Email Send of offer-mailFlow.',
          'Send one mail per subscriber inside a For Each. Wrap the send in a Try with an error handler for EMAIL errors, and mark the subscriber as bounced.',
          '1. Replace <ee:transform> <ee:set-payload>%dw 2.0 output application/java --- payload map (s) -> s.email</ee:set-payload> </ee:transform> with <foreach collection="#[payload]"> <try> 2. After the line <email:to-address value="#[payload add .email 3. After the line </email:send> add <error-handler> <on-error-continue type="EMAIL:SEND, EMAIL:CONNECTIVITY"> <logger level="WARN" message="#[\'Offer not sent to \' ++ payload.email ++ \': \' ++ error.description]"/> <db:update config-ref="Offers_DB"> <db:sql>UPDATE SUBSCRIBERS SET bounced = \'Y\' WHERE id = :id</db:sql> <db:input-parameters>#[{ id: payload.id }]</db:input-parameters> </db:update> </on-error-continue> </error-handler> 4. After the line <error-handler> <on-error-continue type="EMAIL:SEND, EMAIL:CONNECTIVITY"> <logger level="WARN" message="#[\'Offer not sent to \' ++ payload.email ++ \': \' ++ error.description]"/> <db:update config-ref="Offers_DB"> <db:sql>UPDATE SUBSCRIBERS SET bounced = \'Y\' WHERE id = :id</db:sql> <db:input-parameters>#[{ id: payload.id }]</db:input-parameters> </db:update> </on-error-continue> </error-handler> add </try> </foreach>',
        ],
        template: `[[loop|<ee:transform> <ee:set-payload>%dw 2.0 output application/java --- payload map (s) -> s.email</ee:set-payload> </ee:transform>]]
<email:send config-ref="Mail_SMTP" fromAddress="offers@brightmart.example"
    subject="This week at Brightmart">
  <email:to-addresses>
    <email:to-address value="#[payload[[em|]]]"/>
  </email:to-addresses>
  <email:body contentType="text/html; charset=UTF-8">
    <email:content>#[vars.offerHtml]</email:content>
  </email:body>
</email:send>
[[eh|]]
[[end|]]`,
        pass: {
          loop: `<foreach collection="#[payload]"> <try>`,
          em: '.email',
          eh: `<error-handler> <on-error-continue type="EMAIL:SEND, EMAIL:CONNECTIVITY"> <logger level="WARN" message="#['Offer not sent to ' ++ payload.email ++ ': ' ++ error.description]"/> <db:update config-ref="Offers_DB"> <db:sql>UPDATE SUBSCRIBERS SET bounced = 'Y' WHERE id = :id</db:sql> <db:input-parameters>#[{ id: payload.id }]</db:input-parameters> </db:update> </on-error-continue> </error-handler>`,
          end: `</try> </foreach>`,
        },
        fields: {
          loop: { accept: all(/<foreach\b[^>]*collection\s*=\s*["']#\[payload\]["']/, /<try\s*>/, no(/<ee:transform/)), note: 'The list is still sent as one message. Use a For Each with a Try, and no list of addresses.' },
          em: { accept: (v) => /^\.\s*email$/.test(v), note: 'Inside the loop the address is the email of the current subscriber, not the whole payload.' },
          eh: { accept: all(/<error-handler>/, /<on-error-continue\b[^>]*type\s*=\s*["'][^"']*EMAIL:/, /bounced/i, /<\/error-handler>/, no(/type\s*=\s*["']ANY["']/)), note: 'A failed mail is not handled for its own subscriber, or the subscriber is not marked as bounced.' },
          end: { accept: (v) => /^<\/try>\s*<\/foreach>$/.test(v), note: 'The Try and the For Each are not closed after the handler.' },
        },
        wrongLog: [
          ['INFO', 'Deploying the new version of the application...'],
          ['ERROR', 'offer-mailFlow: EMAIL:SEND 550 5.1.1 User unknown, mail rejected for all 1200 recipients'],
          ['WARN', 'Marketing: the offer reached 0 of 1200 customers'],
        ],
      },
    },
    quick: {
      options: [
        { label: 'Take the rejected address off the list by hand and run the flow again', ok: true, note: 'The other 1199 customers get the offer. The next closed address stops the whole send in the same way, and 11 addresses bounced last month.', log: [['INFO', 'Marketing: j.lee@old-mail.example.com removed from the list'], ['INFO', 'offer-mailFlow: offer mailed to 1199 customers']] },
        { label: 'Restart the application', ok: false, note: 'The list still holds the address, and the relay rejects the mail again.', log: [['INFO', 'Application restarted'], ['ERROR', 'offer-mailFlow: EMAIL:SEND 550 5.1.1 User unknown']] },
        { label: 'Raise the SMTP connection timeout to 60 seconds', ok: false, note: 'The relay answers fast with a 550. The timeout is not involved and the answer is the same.', log: [['INFO', 'Connection timeout set to 60000, app restarted'], ['ERROR', 'offer-mailFlow: EMAIL:SEND 550 5.1.1 User unknown']] },
      ],
      relapse: 8,
      back: [['INFO', 'offer-mailFlow: Friday run, 1214 subscribers, one mail to 1214 recipients'], ['ERROR', 'offer-mailFlow: EMAIL:SEND 550 5.1.1 <a.ruiz@gone.example.com> User unknown, mail rejected for all recipients']],
    },
    permanent: {
      file: 'src/main/mule/offer-mailer.xml',
      where: 'Anypoint Studio: the Email Send of offer-mailFlow',
      lang: 'xml',
      before: `<ee:transform>
  <ee:set-payload>%dw 2.0
output application/java
---
payload map (s) -> s.email</ee:set-payload>
</ee:transform>
<email:send config-ref="Mail_SMTP" fromAddress="offers@brightmart.example"
    subject="This week at Brightmart">
  <email:to-addresses>
    <email:to-address value="#[payload]"/>
  </email:to-addresses>
  <email:body contentType="text/html; charset=UTF-8">
    <email:content>#[vars.offerHtml]</email:content>
  </email:body>
</email:send>`,
      options: [
        {
          label: 'Send one mail per subscriber in a For Each, and handle a rejected address for that subscriber only',
          ok: true,
          note: 'A bad address now fails one iteration. The error handler logs it, marks the subscriber as bounced in the database so the next list skips it, and the loop goes on. Each customer also sees only their own address, which a shared to-list did not give.',
          after: `<foreach collection="#[payload]">
  <try>
    <email:send config-ref="Mail_SMTP" fromAddress="offers@brightmart.example"
        subject="This week at Brightmart">
      <email:to-addresses>
        <email:to-address value="#[payload.email]"/>
      </email:to-addresses>
      <email:body contentType="text/html; charset=UTF-8">
        <email:content>#[vars.offerHtml]</email:content>
      </email:body>
    </email:send>
    <error-handler>
      <on-error-continue type="EMAIL:SEND, EMAIL:CONNECTIVITY">
        <logger level="WARN" message="#['Offer not sent to ' ++ payload.email ++ ': ' ++ error.description]"/>
        <db:update config-ref="Offers_DB">
          <db:sql>UPDATE SUBSCRIBERS SET bounced = 'Y' WHERE id = :id</db:sql>
          <db:input-parameters>#[{ id: payload.id }]</db:input-parameters>
        </db:update>
      </on-error-continue>
    </error-handler>
  </try>
</foreach>`,
        },
        {
          label: 'Set mail.smtp.sendpartial to true on the connection',
          ok: false,
          note: 'The relay then delivers to the valid recipients, but the send still raises SendFailedException. The flow ends in error, and a retry or a rerun mails the 1199 customers twice.',
          after: `<email:smtp-config name="Mail_SMTP">
  <email:smtp-connection host="\${smtp.host}" port="587"
      user="\${smtp.user}" password="\${secure::smtp.password}">
    <email:properties>
      <email:property key="mail.smtp.starttls.enable" value="true"/>
      <email:property key="mail.smtp.sendpartial" value="true"/>
    </email:properties>
  </email:smtp-connection>
</email:smtp-config>`,
        },
        {
          label: 'Wrap the Email Send in a Try with On Error Continue',
          ok: false,
          note: 'The log gets quieter, but the relay rejects the one mail with all 1200 recipients, so the flow carries on and nobody gets the offer.',
          after: `<try>
  <email:send config-ref="Mail_SMTP" fromAddress="offers@brightmart.example"
      subject="This week at Brightmart">...</email:send>
  <error-handler>
    <on-error-continue type="EMAIL:SEND">
      <logger level="WARN" message="offer not sent"/>
    </on-error-continue>
  </error-handler>
</try>`,
        },
        {
          label: 'Retry the Email Send 5 times in an until-successful scope',
          ok: false,
          note: 'A closed address does not come back. Each retry gets the same 550 and the flow ends in error after the last one.',
          after: `<until-successful maxRetries="5" millisBetweenRetries="3000">
  <email:send config-ref="Mail_SMTP" fromAddress="offers@brightmart.example"
      subject="This week at Brightmart">...</email:send>
</until-successful>`,
        },
      ],
    },
    retest: [
      ['INFO', 'offer-mailFlow: Friday 07:00, 1214 subscribers, one mail per subscriber'],
      ['WARN', 'offer-mailFlow: offer not sent to a.ruiz@gone.example.com: 550 5.1.1 User unknown, subscriber marked as bounced'],
      ['INFO', 'offer-mailFlow: 1213 of 1214 offers mailed, 1 bounced address marked'],
    ],
    second: {
      title: 'A relay outage marks good subscribers as bounced',
      symptom: 'After a 10 minute relay outage on Friday, 310 subscribers are marked as bounced and get no offer in the weeks after.',
      error: 'No error: EMAIL:CONNECTIVITY was handled like a closed address',
      log: [
        ['WARN', 'offer-mailFlow: Offer not sent to s.park@example.com: Could not connect to SMTP host relay.mail.example.com:587, subscriber marked as bounced'],
        ['WARN', 'offer-mailFlow: Offer not sent to t.novak@example.com: Could not connect to SMTP host relay.mail.example.com:587, subscriber marked as bounced'],
        ['INFO', 'offer-mailFlow: Friday run, 1214 subscribers, 310 marked as bounced, 3 of them with a 550 5.1.1 answer'],
        ['INFO', 'Marketing: 307 of the 310 addresses answer a test mail'],
      ],
      causes: [
        { label: 'The addresses were closed by their providers in the same hour.', ok: false },
        { label: 'The handler marks a subscriber as bounced for any send error, including a connection error that says nothing about the address.', ok: true },
        { label: 'The update sets bounced for the whole list, not for one id.', ok: false },
        { label: 'The relay rejected the offers as spam with a 550 5.7.1 answer.', ok: false },
      ],
      fixWhere: 'src/main/mule/offer-bounces.xml: the error handler inside the For Each of offer-mailFlow',
      fix: [
        { label: 'Mark a subscriber as bounced only for a 550 5.1.1 answer, and retry a connection error without marking anyone', ok: true, note: 'A 550 5.1.1 is the relay saying that the address does not exist, so it is the only answer that marks a subscriber. A connection error says nothing about the address, so the mail is tried again after 60 seconds and the flag stays N.', log: [['INFO', 'offer-mailFlow: connection error for s.park@example.com, retry in 60 s, no mark']] },
        { label: 'Remove the update and only log the error', ok: false, note: 'Closed addresses are tried again every Friday, the bounce rate grows, and the relay can start to limit the sender.', log: [['INFO', 'Update removed, app redeployed'], ['WARN', 'offer-mailFlow: 550 5.1.1 for a.ruiz@gone.example.com, same address as last Friday']] },
        { label: 'Reset every bounced flag to N each Monday', ok: false, note: 'The good addresses come back, and so do all the closed ones, so the relay sees the same hard bounces every week.', log: [['INFO', 'Monday job: 321 bounced flags reset'], ['WARN', 'offer-mailFlow: 11 addresses answer 550 5.1.1 again']] },
        { label: 'Raise the SMTP connection timeout to 5 minutes', ok: false, note: 'The relay refused the connection, so waiting longer changes nothing. The run only takes longer.', log: [['INFO', 'Connection timeout 300000, app redeployed'], ['WARN', 'offer-mailFlow: could not connect after 300 s, subscriber marked as bounced']] },
      ],
      deployed: [['INFO', 'offer-mailFlow: connection error retried after 60 s, no subscriber marked, 1213 of 1214 offers mailed']],
      lesson: 'The first fix made every send error mean a bad address. Only an answer from the relay about the address says that. Next time look at what each error type says about the thing you change in the database.',
    },
    cause: 'The flow puts all 1200 subscribers in one send. When one address is unknown, the relay rejects the recipient and the connector stops the whole message, so the customers with a good address get nothing either.',
    runbook: {
      quick: 'Remove the rejected address from the list by hand and run the flow again.',
      permanent: 'Send one mail per subscriber in a For Each, catch EMAIL:SEND for that mail only, and mark the address as bounced in the database so later runs skip it.',
      where: ['src/main/mule/offer-mailer.xml: offer-mailFlow, the transform and the send', 'The SUBSCRIBERS table: a bounced column and a filter in the select'],
      prevent: ['Read the bounce mailbox and mark hard bounces on the same day', 'Alert when a send run delivers less than 95 percent of the list'],
    },
  },

  {
    id: 'email-attachment-overwritten',
    title: 'Two supplier mails with the same file name leave one document',
    severity: 'P3',
    error: 'No error: the second mail with the attachment price-list.csv replaces the first file',
    symptom: 'Buyers ask for price lists that the log shows as saved. The shared folder holds one price-list.csv per day, not one per supplier.',
    story:
      'Brightmart suppliers mail price lists to prices@brightmart.example, and the flow saves each attachment to a shared folder. Yesterday morning the log said that every file was written, but buyers could not find 31 of the price lists.',
    app: 'supplier-price-intake',
    flow: {
      name: 'price-mailFlow',
      steps: [
        ['src', 'On New Email IMAP', 'PRICES, every 60 s'],
        ['parse', 'Transform Message', 'attachments to a list'],
        ['file', 'File Write', 'folder by attachment name'],
        ['log', 'Logger', 'file written'],
      ],
      handler: ['On Error Propagate', 'ANY'],
      after: [
        ['src', 'On New Email IMAP', 'PRICES, every 60 s'],
        ['parse', 'Transform Message', 'attachments to a list'],
        ['file', 'File Write', 'folder by Message-ID and name, CREATE_NEW'],
        ['log', 'Logger', 'file written'],
      ],
    },
    failAt: 'file',
    metrics: [
      { id: 'overwritten', label: 'Price lists overwritten', start: 31, broken: 4, patched: -31, fixed: -31 },
      { id: 'collisions', label: 'Files with the same name per day', start: 1, broken: 1, patched: 0, fixed: 0 },
    ],
    logs: {
      start: [
        ['INFO', 'price-mailFlow: 7 mails with price-list.csv in this poll'],
        ['WARN', 'price-mailFlow: prices/price-list.csv written 7 times in 60 seconds'],
      ],
      broken: [
        ['INFO', 'price-mailFlow: prices/price-list.csv written, 48 KB, supplier S-{n}'],
        ['WARN', 'Buyers: price list of supplier S-{n} is not in the folder, the log says it was written'],
      ],
      patched: [['INFO', 'price-mailFlow: price lists put back from the mailbox, one folder per supplier']],
      fixed: [['INFO', 'price-mailFlow: prices/{id}/price-list.csv written for supplier S-{n}']],
    },
    evidence: [
      { title: 'The shared folder at 09:00', text: 'prices/price-list.csv    48 KB    08:12\nprices/                  1 file\nMails with an attachment named price-list.csv between 08:00 and 09:00: 31' },
      { title: 'Log of the flow', text: 'INFO  price-mailFlow: prices/price-list.csv written, 31 KB, 08:10\nINFO  price-mailFlow: prices/price-list.csv written, 48 KB, 08:12\nNo error, the File Write mode is the default OVERWRITE' },
      { title: 'The write in supplier-price-intake.xml', text: `<foreach collection="#[payload.attachments pluck $$]">
  <file:write config-ref="Prices_File"
      path="#['prices/' ++ payload]">
    <file:content>#[vars.mailAttachments[payload]]</file:content>
  </file:write>
</foreach>` },
    ],
    guide: {
      plain: {
        happened: 'Buyers cannot find price lists that the log says were saved. The shared folder has one file price-list.csv, not one per supplier.',
        why: 'Most suppliers name the file price-list.csv. The flow writes it under that name with the default mode, which replaces a file that is already there.',
        goal: 'Change the file so each mail gets its own folder, and a write never replaces another file.',
      },
      terms: [
        ['Overwrite', 'Writing a file over an existing file of the same name. The old content is gone.'],
        ['Message-ID', 'A unique id that every mail carries in its header. Two mails never share one.'],
        ['CREATE_NEW', 'A write mode that fails if the path already exists, instead of replacing the file.'],
        ['Path', 'The full name of a file with its folders, such as prices/folder/price-list.csv.'],
        ['Attachment', 'A file that travels inside a mail. The sender chooses its name.'],
      ],
      tools: [
        { id: 'folder', title: 'The shared folder at 09:00', relevant: true, text: 'prices/price-list.csv    48 KB    08:12\nprices/   1 file in all\nMails with price-list.csv between 08:00 and 09:00: 31', says: '31 mails with the same file name left a single file, the last one.' },
        { id: 'log', title: 'Log of the flow', relevant: true, text: 'prices/price-list.csv written, 31 KB, 08:10\nprices/price-list.csv written, 48 KB, 08:12\nNo error, write mode: default OVERWRITE', says: 'Both writes reported success. The second one replaced the first.' },
        { id: 'xml', title: 'The write in supplier-price-intake.xml', relevant: true, text: 'foreach  over the attachments\n  file:write  path = prices/ + attachment name\n  no mode, no folder for the mail', says: 'The path is built from the name the sender chose, so two mails with the same name share a path.' },
        { id: 'space', title: 'File share space', relevant: false, text: 'Free space: 640 GB\nWrite errors today: 0', says: 'The share has room. Files are not lost for lack of space.' },
        { id: 'mailbox', title: 'Mailbox PRICES', relevant: false, text: 'Mails read between 08:00 and 09:00: 31\nAll moved to Processed\nNo read errors', says: 'The mails were read once each. The loss happens when the files are written.' },
        { id: 'perm', title: 'Share permissions of the service account', relevant: false, text: 'Read, write, create folders: allowed', says: 'The account may write and create folders. Access is not the problem.' },
      ],
      edit: {
        hints: [
          'Open src/main/mule/supplier-price-intake.xml. Change this: the File Write in price-mailFlow.',
          'Build a key from the Message-ID and use it as a folder in the path. Set the write mode so an existing file is never replaced, and let the write create the folder.',
          '1. At the top add <set-variable variableName="mailKey" value="#[(attributes.headers.\'Message-ID\' default uuid()) replace /[^A-Za-z0-9]/ with \'_\']"/> 2. In <file:write>, replace payload with vars.mailKey ++ \'/\' ++ (payload replace /[^A-Za-z0-9._-]/ with \'_\') 3. In <file:write>, replace > with mode="CREATE_NEW" createParentDirectories="true">',
        ],
        template: `[[key|]]
<foreach collection="#[payload.attachments pluck $$]">
  <file:write config-ref="Prices_File"
      path="#['prices/' ++ [[pth|payload]]]"[[mode|>]]
    <file:content>#[vars.mailAttachments[payload]]</file:content>
  </file:write>
</foreach>`,
        pass: {
          key: `<set-variable variableName="mailKey" value="#[(attributes.headers.'Message-ID' default uuid()) replace /[^A-Za-z0-9]/ with '_']"/>`,
          pth: `vars.mailKey ++ '/' ++ (payload replace /[^A-Za-z0-9._-]/ with '_')`,
          mode: ` mode="CREATE_NEW" createParentDirectories="true">`,
        },
        fields: {
          key: { accept: all(/<set-variable\b/, /variableName\s*=\s*["']mailKey["']/, /Message-ID/), note: 'There is no key that is different for every mail. The Message-ID is.' },
          pth: { accept: all(/vars\.mailKey/, /payload/), note: 'The path still has no part that is different for every mail, so two mails can share it.' },
          mode: { accept: all(/mode\s*=\s*["']CREATE_NEW["']/, /createParentDirectories\s*=\s*["']true["']/, /^[^>]*>$/), note: 'The write can still replace a file, or it cannot create the new folder. CREATE_NEW refuses an existing path, and the parent folders must be created.' },
        },
        wrongLog: [
          ['INFO', 'Deploying the new version of the application...'],
          ['WARN', 'price-mailFlow: prices/price-list.csv written 7 times in 60 seconds'],
          ['WARN', 'Buyers: price lists are still missing, the log says they were written'],
        ],
      },
    },
    quick: {
      options: [
        { label: 'Read the mails of the morning again from the Processed folder and save each file in a folder with the supplier name by hand', ok: true, note: 'The 31 price lists are back and the buyers can work. The flow still saves each file under the name from the supplier, so the next two mails with the same name overwrite each other.', log: [['INFO', 'Ops: 31 attachments saved by hand to prices/by-supplier/'], ['INFO', 'Buyers: price lists found']] },
        { label: 'Set the poll to 10 seconds', ok: false, note: 'A faster poll still handles the mails one after another, and two files named price-list.csv in one hour still overwrite each other.', log: [['INFO', 'Poll interval set to 10 s, app restarted'], ['WARN', 'price-mailFlow: prices/price-list.csv written 7 times, 6 overwritten']] },
        { label: 'Restart the application', ok: false, note: 'The restart does not bring the files back, and the next mails with the same name overwrite again.', log: [['INFO', 'Application restarted'], ['WARN', 'price-mailFlow: prices/price-list.csv written 5 times in 60 seconds']] },
      ],
      relapse: 9,
      back: [['INFO', 'price-mailFlow: 6 mails with price-list.csv in this poll'], ['WARN', 'price-mailFlow: prices/price-list.csv written 6 times, 5 files overwritten']],
    },
    permanent: {
      file: 'src/main/mule/supplier-price-intake.xml',
      where: 'Anypoint Studio: the File Write in price-mailFlow',
      lang: 'xml',
      before: `<foreach collection="#[payload.attachments pluck $$]">
  <file:write config-ref="Prices_File"
      path="#['prices/' ++ payload]">
    <file:content>#[vars.mailAttachments[payload]]</file:content>
  </file:write>
</foreach>`,
      options: [
        {
          label: 'Write each file to a path built from the Message-ID and the cleaned name, with the write mode CREATE_NEW',
          ok: true,
          note: 'No two mails share a path, so one cannot replace another, and the supplier file name stays in the path. CREATE_NEW also fails when a path already exists, so a mail read twice raises an error instead of a silent overwrite. The name is cleaned so a path in an attachment name cannot leave the folder.',
          after: `<set-variable variableName="mailKey"
    value="#[(attributes.headers.'Message-ID' default uuid()) replace /[^A-Za-z0-9]/ with '_']"/>
<foreach collection="#[payload.attachments pluck $$]">
  <file:write config-ref="Prices_File"
      path="#['prices/' ++ vars.mailKey ++ '/' ++ (payload replace /[^A-Za-z0-9._-]/ with '_')]"
      mode="CREATE_NEW" createParentDirectories="true">
    <file:content>#[vars.mailAttachments[payload]]</file:content>
  </file:write>
</foreach>`,
        },
        {
          label: 'Set the File Write mode to APPEND',
          ok: false,
          note: 'The files no longer replace each other, but the lists of different suppliers are joined into one file. The result is a corrupt CSV that has several header rows.',
          after: `<foreach collection="#[payload.attachments pluck $$]">
  <file:write config-ref="Prices_File"
      path="#['prices/' ++ payload]" mode="APPEND">
    <file:content>#[vars.mailAttachments[payload]]</file:content>
  </file:write>
</foreach>`,
        },
        {
          label: 'Add a lock around the File Write',
          ok: false,
          note: 'A lock makes the writes run one at a time, but each one is still a write to the same path. The second file still replaces the first.',
          after: `<foreach collection="#[payload.attachments pluck $$]">
  <file:write config-ref="Prices_File"
      path="#['prices/' ++ payload]" lock="true">
    <file:content>#[vars.mailAttachments[payload]]</file:content>
  </file:write>
</foreach>`,
        },
        {
          label: 'Add the time in seconds to the file name',
          ok: false,
          note: 'Two mails in the same second share a path and still replace each other. It also loses which supplier sent the file.',
          after: `<foreach collection="#[payload.attachments pluck $$]">
  <file:write config-ref="Prices_File"
      path="#['prices/' ++ (now() as String {format: 'HHmmss'}) ++ '-' ++ payload]">
    <file:content>#[vars.mailAttachments[payload]]</file:content>
  </file:write>
</foreach>`,
        },
      ],
    },
    retest: [
      ['INFO', 'price-mailFlow: 7 mails with price-list.csv in this poll'],
      ['DEBUG', 'price-mailFlow: write prices/{id}/price-list.csv, mode CREATE_NEW'],
      ['INFO', 'price-mailFlow: 7 price lists written to 7 different folders, 0 overwritten'],
    ],
    second: {
      title: 'Long Message-IDs push the path over the share limit',
      symptom: 'Price lists from two suppliers are not saved any more. Their mail systems make very long Message-ID values.',
      error: 'FILE:ILLEGAL_PATH: The path has 284 characters, the share allows 260',
      log: [
        ['WARN', 'price-mailFlow: Message-ID of the mail from supplier S-{n} has 191 characters'],
        ['ERROR', 'price-mailFlow: FILE:ILLEGAL_PATH path has 284 characters, the share allows 260'],
        ['INFO', 'price-mailFlow: prices/{id}/price-list.csv written for 5 other suppliers, short Message-IDs'],
      ],
      causes: [
        { label: 'The CREATE_NEW mode finds the path already used by an earlier mail.', ok: false },
        { label: 'The share is full, so the write is refused.', ok: false },
        { label: 'The path holds the full Message-ID, and a long one makes the path longer than the 260 characters the share allows.', ok: true },
        { label: 'The attachment name has characters that the share refuses.', ok: false },
      ],
      fixWhere: 'src/main/mule/price-file-path.xml: the mailKey variable and the path of the File Write in price-mailFlow',
      fix: [
        { label: 'Cut the Message-ID to its first 40 characters', ok: false, note: 'Mails from one mail system often share the first 40 characters, so they land in one folder, and CREATE_NEW refuses the second file.', log: [['INFO', 'mailKey cut to 40 characters, app redeployed'], ['ERROR', 'price-mailFlow: FILE:FILE_ALREADY_EXISTS prices/{id}/price-list.csv']] },
        { label: 'Ask the file server team for a share that allows longer paths', ok: false, note: 'Excel and the tools on the buyer desktops still stop at 260 characters, so the files are written and cannot be opened.', log: [['INFO', 'File server team: share moved to long paths'], ['WARN', 'Buyers: price-list.csv from supplier S-{n} cannot be opened, path too long']] },
        { label: 'Set the File Write mode back to OVERWRITE for the long names', ok: false, note: 'The files replace each other again, which was the first incident, and the path is still too long.', log: [['INFO', 'Write mode OVERWRITE for long names, app redeployed'], ['ERROR', 'price-mailFlow: FILE:ILLEGAL_PATH path has 284 characters']] },
        { label: 'Build the folder name from a hash of the Message-ID, which has a fixed 32 characters, and keep the cleaned file name', ok: true, note: 'The hash is the same for the same mail and different for different mails, so the path never repeats and never grows past the limit. CREATE_NEW still refuses a mail that is read twice.', log: [['INFO', 'price-mailFlow: folder name is a 32 character hash of the Message-ID']] },
      ],
      deployed: [['INFO', 'price-mailFlow: write prices/{id}/price-list.csv, folder is a 32 character hash, longest path 71 characters']],
      lesson: 'A path made from text that the sender controls has no known length. The first fix used the Message-ID, which is right for uniqueness and wrong for size. Next time check the longest value a new key can have.',
    },
    cause: 'The flow builds the target path from the attachment name only, and the File Write mode is the default OVERWRITE. Suppliers use the same file name, so each new mail replaced the last file and the log still reported a write.',
    runbook: {
      quick: 'Read the lost mails again from the Processed folder and save each attachment by hand under the name of the supplier.',
      permanent: 'Build the path from the Message-ID and a cleaned file name, set the File Write mode to CREATE_NEW, and create the parent folder for each mail.',
      where: ['src/main/mule/supplier-price-intake.xml: price-mailFlow, the For Each and the File Write', 'The shared folder: a retention rule for the prices subfolders'],
      prevent: ['Never use a name given by a sender as a path alone', 'Compare the mails with an attachment and the files written each day and alert on a difference'],
    },
  },
]
