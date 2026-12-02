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
      fromAddress="deliveries@brightmart.example.com"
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
<email:send config-ref="Mail_SMTP" fromAddress="reports@brightmart.example.com"
    subject="#['Sales report ' ++ vars.month]">
  <email:to-addresses>
    <email:to-address value="store-managers@brightmart.example.com"/>
  </email:to-addresses>
  <email:body contentType="text/plain">
    <email:content>The sales report of the month is attached.</email:content>
  </email:body>
  <email:attachments>#[{ ('sales_' ++ vars.month ++ '.csv'): payload }]</email:attachments>
</email:send>`

const ALERT_MAIL = `<email:send config-ref="Alert_SMTP"
                fromAddress="alerts@brightmart.example.com"
                subject="#['Price row failed: ' ++ payload.sku]">
              <email:to-addresses>
                <email:to-address value="integration-support@brightmart.example.com"/>
              </email:to-addresses>
              <email:body contentType="text/plain">
                <email:content>#[error.description]</email:content>
              </email:body>
            </email:send>`

export default [
  {
    id: 'email-imap-reprocess',
    title: 'Every claim mail read again after a redeploy',
    severity: 'P2',
    error: 'No error: the listener reads 4,312 old mails as new',
    symptom: 'After a redeploy the claims team sees each claim two or three times. The flow log shows no error.',
    story:
      'Bayline Carriers gets damage claims by mail at claims@bayline.example.com. claims-mail-intake reads INBOX every 60 seconds and creates a row in CLAIMS for each mail. The claims team also works in that mailbox in Outlook, so the listener reads seen mails too and relies on the watermark. Last night the app was redeployed to a new worker with a new property. On start it read all 4,312 mails in INBOX again.',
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
      { title: 'The listener in claims-mail.xml', text: IMAP_LISTENER },
    ],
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
      file: 'src/main/mule/claims-mail.xml',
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
    cause: 'Every handled mail stays in INBOX and the matcher includes seen mails, so the only thing that marks a mail as done is the watermark in the object store. The redeploy to a new worker started with an empty watermark, and the listener read every mail in INBOX as new.',
    runbook: {
      quick: 'Stop the app, archive the old mails out of INBOX, remove the duplicate claims by Message-ID, then start it.',
      permanent: 'Make the mailbox show the state: move each mail to a Processed folder after the claim is saved, and guard the insert with an idempotent validator on the Message-ID header backed by a persistent object store.',
      where: ['src/main/mule/claims-mail.xml: the email:listener-imap and the end of claims-mailFlow', 'The mailbox: a Processed folder the service account can write to'],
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
      'Brightmart takes purchase orders by mail at orders@brightmart.example.com. orders-mail-intake reads the mailbox over IMAP with a user and password, books each order and sends a confirmation over SMTP. At 00:00 the mail team turned off basic authentication for IMAP, POP3 and SMTP on the whole tenant. Since then every login fails and orders wait in the mailbox.',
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
      { title: 'The connections in global.xml', text: O365 },
    ],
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
      file: 'src/main/mule/global.xml',
      where: 'Anypoint Studio: the Orders_IMAP and Orders_SMTP connector configurations, and config-prod.yaml',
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
<!-- config-prod.yaml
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
    cause: 'Both connections log in with a user and password, which is basic authentication. The mail team turned it off for IMAP, POP3 and SMTP, so every login is refused and the listener can only keep reconnecting.',
    runbook: {
      quick: 'Ask the mail team for a short exception for the service account while the OAuth registration is done.',
      permanent: 'The Email connector supports only a user and a password. Register the app in the identity provider with the Graph mail read and send permissions for this mailbox only, and move the read and the send to the Outlook 365 connector with its OAuth client credentials connection, with the client id, secret, token URL and scope in properties.',
      where: ['src/main/mule/global.xml: Orders_IMAP and Orders_SMTP, replaced by Orders_Mail', 'pom.xml: the mule4-outlook365-connector dependency', 'src/main/resources/config-prod.yaml and secure properties: mail.oauth.*', 'The identity provider: the app registration and the mailbox access policy'],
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
      'Brightmart mails every customer the day and time slot of their delivery. At 06:00 delivery-mail-sender reads 2,400 deliveries for the day and sends one mail each in a Parallel For Each. The company mail server allows 30 mails a minute from deliveries@brightmart.example.com. Tonight 2,340 mails were refused, and On Error Continue only logged them, so customers called the help desk.',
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
      { title: 'Mail server policy for deliveries@brightmart.example.com', text: 'Sending limit: 30 messages a minute, 10,000 a day\nOver the limit: 451 4.7.0, the client should try again later' },
      { title: 'Mail team: bulk relay', text: 'relay.mail.example.com, port 587, STARTTLS\nFor application mail, 600 messages a minute per app account\nDKIM signed for brightmart.example.com' },
      { title: 'The send in delivery-mail.xml', text: `<parallel-foreach collection="#[payload]">\n  ${DELIVERY_SEND}\n</parallel-foreach>` },
    ],
    quick: {
      options: [
        { label: 'Ask the mail team to raise the limit of the sender for today, then rerun only the 2,340 refused deliveries', ok: true, note: 'The missing mails go out and nobody gets a second one. The raise is for today only, and tomorrow at 06:00 the flow sends 2,400 at once again.', log: [['INFO', 'Mail team: deliveries@brightmart.example.com limit 300 a minute until 23:59'], ['INFO', 'delivery-mailFlow: rerun for 2340 refused deliveries started']] },
        { label: 'Rerun the whole 06:00 flow now', ok: false, note: 'The 60 customers who got a mail get a second one, and the run hits the same limit after 30 mails.', log: [['INFO', 'delivery-mailFlow: 2400 deliveries for today, sending'], ['ERROR', 'delivery-mailFlow: EMAIL:SEND 451 4.7.0 Rate limit exceeded: 30 messages a minute for this sender']] },
        { label: 'Send the mails from a team member mailbox with a mail merge', ok: false, note: 'A personal mailbox has the same kind of limit, and customer data leaves the integration for a laptop.' },
      ],
      relapse: 10,
      back: [['INFO', 'delivery-mailFlow: 06:00, 2400 deliveries for today, sending'], ['ERROR', 'delivery-mailFlow: EMAIL:SEND 451 4.7.0 Rate limit exceeded: 30 messages a minute for this sender']],
    },
    permanent: {
      file: 'src/main/mule/delivery-mail.xml',
      where: 'Anypoint Studio: the Mail_SMTP configuration and the Parallel For Each of delivery-mailFlow, with config-prod.yaml',
      lang: 'xml',
      before: `${SMTP}

<parallel-foreach collection="#[payload]">
  ${DELIVERY_SEND}
</parallel-foreach>`,
      options: [
        {
          label: 'Send through the bulk relay with 4 at a time, and retry a refused mail after a minute',
          ok: true,
          note: 'The relay is built for application mail and takes 600 a minute, so 2,400 mails go out in about 5 minutes. maxConcurrency 4 keeps the app well under that. If the relay answers with a 4xx, until-successful waits 60 seconds and tries again, the way the SMTP answer asks, in place of logging the mail as lost.',
          after: `<!-- config-prod.yaml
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

<parallel-foreach collection="#[payload]" maxConcurrency="4">
  <until-successful maxRetries="3" millisBetweenRetries="60000">
  ${DELIVERY_SEND}
  </until-successful>
</parallel-foreach>`,
        },
        {
          label: 'Wrap the send in until-successful, 5 retries 1 second apart',
          ok: false,
          note: 'The limit is per minute. Retries a second later are refused again and count against the same limit, so fewer mails get through.',
          after: `${SMTP}

<parallel-foreach collection="#[payload]">
  <until-successful maxRetries="5" millisBetweenRetries="1000">
  ${DELIVERY_SEND}
  </until-successful>
</parallel-foreach>`,
        },
        {
          label: 'Put all customers in the BCC of one mail',
          ok: false,
          note: 'Each customer needs their own date and time slot, so one mail cannot carry it. Mail servers also cap recipients per message, often at 500.',
          after: `${SMTP}

<email:send config-ref="Mail_SMTP" fromAddress="deliveries@brightmart.example.com"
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

<parallel-foreach collection="#[payload]" maxConcurrency="32">
  ${DELIVERY_SEND}
</parallel-foreach>`,
        },
      ],
    },
    retest: [
      ['INFO', 'delivery-mailFlow: 06:00, 2600 deliveries for today, sending through the relay'],
      ['WARN', 'delivery-mailFlow: relay answered 451 4.7.0 for delivery D-{n}, retry in 60 s'],
      ['INFO', 'delivery-mailFlow: delivery D-{n} mailed on the second try'],
      ['INFO', 'delivery-mailFlow: 2600 of 2600 mailed in 5 minutes, 0 refused'],
    ],
    cause: 'The flow sends every mail of the day at once from a normal mailbox, which the mail server limits to 30 a minute. A 451 answer means try again later, but On Error Continue only logs it, so each refused mail is lost.',
    runbook: {
      quick: 'Get a raised limit for today and rerun only the deliveries that were refused.',
      permanent: 'Send application mail through the bulk relay the mail team provides, cap the Parallel For Each with maxConcurrency, and retry a 4xx answer after a delay with until-successful in place of logging it.',
      where: ['src/main/mule/delivery-mail.xml: Mail_SMTP and the parallel-foreach of delivery-mailFlow', 'src/main/resources/config-prod.yaml: smtp.relay.*'],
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
      'Brightmart mails a sales report to 40 store managers every night. sales-report-mailer selects the sales lines of the month, writes them as CSV and attaches the file. On the last night of the month the CSV is 61 MB, a little over 82 MB once it is encoded in the mail, and the mail server takes up to 35 MB. The send fails, and the scheduler tries again each hour.',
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
      { title: 'The send in sales-report.xml', text: '<email:send config-ref="Mail_SMTP" ...>\n  <email:attachments>#[{ (\'sales_\' ++ vars.month ++ \'.csv\'): payload }]</email:attachments>\n</email:send>' },
    ],
    quick: {
      options: [
        { label: 'Save tonight\'s CSV on the shared reports site by hand and mail the managers the link', ok: true, note: 'The managers get the report this morning. The next nights of the month the file is still over the limit, and the flow fails again.', log: [['INFO', 'sales_2026-11.csv uploaded to the reports site'], ['INFO', 'Mail to store-managers@brightmart.example.com: the link to the report']] },
        { label: 'Run the flow again by hand', ok: false, note: 'The CSV is the same size and the server refuses it the same way.', log: [['INFO', 'sales-reportFlow: started by hand'], ['ERROR', 'sales-reportFlow: EMAIL:SEND 552 5.3.4 Message size exceeds fixed maximum message size']] },
        { label: 'Ask the mail team to raise the size limit to 150 MB', ok: false, note: 'Many store mailboxes and phones refuse such a mail on the receiving side, and 40 copies of 82 MB fill the mail stores every night.' },
      ],
      relapse: 10,
      back: [['INFO', 'sales-reportFlow: 01:00, CSV 63.0 MB'], ['ERROR', 'sales-reportFlow: EMAIL:SEND 552 5.3.4 Message size exceeds fixed maximum message size']],
    },
    permanent: {
      file: 'src/main/mule/sales-report.xml',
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
<email:send config-ref="Mail_SMTP" fromAddress="reports@brightmart.example.com"
    subject="#['Sales report ' ++ vars.month]">
  <email:to-addresses>
    <email:to-address value="store-managers@brightmart.example.com"/>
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
      ['INFO', 'sales-reportFlow: mail with the link sent to store-managers@brightmart.example.com'],
    ],
    cause: 'The flow attaches the whole month of sales lines to one mail. The file grows every day of the month, and encoding adds about a third. On the last nights the mail is over the 35 MB the server accepts, and the whole file is held in memory to build it.',
    runbook: {
      quick: 'Put the file on a shared site by hand and send the managers the link.',
      permanent: 'Do not attach data that grows. Stream it to storage (blob or a file share) and mail a link with a sign in and an expiry. Keep attachments for small files with a known top size.',
      where: ['src/main/mule/sales-report.xml: db:select, the transform and email:send', 'A store-report-in-blob flow in the common library, with the container and link expiry in properties'],
      prevent: ['Test the report with month-end data before go-live', 'Log the size of each report and alert above 20 MB'],
    },
  },

  {
    id: 'email-alert-flood',
    title: 'One alert mail per failed record floods support',
    severity: 'P3',
    error: 'EMAIL:SEND: 421 4.7.0 Sending limit reached for alerts@brightmart.example.com',
    symptom: 'A bad price file sends 18,400 alert mails. The support mailbox fills up and a real outage alert is lost in it.',
    story:
      'Brightmart loads about 52,000 vendor prices every night with a Batch Job in price-feed-sync. Each failed record sends a mail to integration-support@brightmart.example.com from the error handler in the batch step. Tonight the vendor left the currency column empty and 18,400 records failed. The support team got 18,400 mails, the mail server then blocked the sender, and an alert about an order system outage went unseen for an hour.',
    app: 'price-feed-sync',
    flow: {
      name: 'price-feedFlow',
      steps: [
        ['src', 'Scheduler', 'cron 02:00'],
        ['job', 'Batch Job', 'price-feed-batch, maxFailedRecords -1'],
        ['step', 'Batch Step', 'upsert-price'],
        ['mail', 'Email Send', 'in the step error handler, one mail per record'],
      ],
      handler: ['On Error Propagate', 'inside the batch step: sends a mail'],
      after: [
        ['src', 'Scheduler', 'cron 02:00'],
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
        ['ERROR', 'upsert-price: EMAIL:SEND 421 4.7.0 Sending limit reached for alerts@brightmart.example.com'],
        ['WARN', 'Support: order-api outage alert from 02:40 found under 9000 price alerts'],
      ],
      patched: [['INFO', 'Support mailbox rule: price alert moved to the Price feed folder']],
      fixed: [['INFO', 'price-feed-batch: record {n} upserted']],
    },
    evidence: [
      { title: 'Support mailbox', text: 'Unread: 6,200 and rising\nSubject: Price row failed: SKU-40112\nSubject: Price row failed: SKU-40113\nSubject: Price row failed: SKU-40114' },
      { title: 'Batch job result (Runtime Manager)', text: 'price-feed-batch  instance 7f3a\nTotal 52000  Successful 33600  Failed 18400' },
      { title: 'The batch step in price-feed.xml', text: `<batch:step name="upsert-price">\n  <try>\n    <db:update config-ref="Pricing_DB">...</db:update>\n    <error-handler>\n      <on-error-propagate type="ANY">\n        <email:send config-ref="Alert_SMTP" .../>\n      </on-error-propagate>\n    </error-handler>\n  </try>\n</batch:step>` },
    ],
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
      file: 'src/main/mule/price-feed.xml',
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
    <email:send config-ref="Alert_SMTP" fromAddress="alerts@brightmart.example.com"
        subject="#['Price feed: ' ++ payload.failedRecords ++ ' of ' ++ payload.totalRecords ++ ' rows failed']">
      <email:to-addresses>
        <email:to-address value="integration-support@brightmart.example.com"/>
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
    cause: 'The mail is sent from the error handler inside the batch step, which runs once for every record that fails. One bad column in the vendor file makes thousands of records fail, so support gets thousands of mails, the mail server blocks the sender, and real alerts are buried.',
    runbook: {
      quick: 'Stop the schedule, move the flood out of the support mailbox with a rule, and reload when the vendor sends a good file.',
      permanent: 'Never mail from inside a record. Let failed records fail, collect them in a batch step with acceptPolicy ONLY_FAILURES and an aggregator, and send one summary mail with the counts and the failed rows from On Complete.',
      where: ['src/main/mule/price-feed.xml: the batch steps and batch:on-complete of price-feed-batch', 'The Alert_SMTP configuration in the common error library'],
      prevent: ['Validate the vendor file header and a sample of rows before the batch starts, and reject the whole file once', 'Send alerts for one job to one thread or one incident, not one per record'],
    },
  },
]
