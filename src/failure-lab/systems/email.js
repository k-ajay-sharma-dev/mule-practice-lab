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

  {
    id: 'email-imap-dead-socket',
    title: 'Returns listener goes quiet and logs nothing',
    severity: 'P2',
    error: 'No error: the poll thread waits on a connection the firewall already dropped',
    symptom: 'Around 11:00 no return mail has been read for 3 hours. The listener shows started and the log has no error.',
    story:
      'Brightmart takes online returns at returns@brightmart.example.com. returns-mail-intake polls INBOX over IMAP every 30 seconds and books each return. Between 04:00 and 08:00 the mailbox is quiet. The firewall between the worker and the mail server drops a connection that is idle for 15 minutes and sends no reset. Mule still thinks the connection is open, the next poll writes into it, and with no read timeout set the poll thread waits for an answer that never comes. The flow stays started, nothing fails, and the customers wait.',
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
      { title: 'The connection in global.xml', text: `<email:imap-config name="Returns_IMAP">
  <email:imaps-connection host="\${mail.imap.host}" port="993"
      user="\${mail.user}" password="\${secure::mail.password}"/>
</email:imap-config>` },
    ],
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
      file: 'src/main/mule/global.xml',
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
    cause: 'The connection has no read timeout. When the firewall drops an idle connection without a reset, the poll writes into it and waits for an answer that never comes. Mule gets no error, so no reconnection runs and the listener stays started and silent.',
    runbook: {
      quick: 'Restart the application to get a new connection and book the waiting returns.',
      permanent: 'Set mail.imaps.connectiontimeout, timeout and writetimeout on the connection, and a reconnect-forever strategy, so a dead socket ends in an error and a new connection.',
      where: ['src/main/mule/global.xml: the Returns_IMAP configuration'],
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
      'Brightmart sends a confirmation mail for every order, with the invoice as a PDF named after the customer. order-confirm-mailer builds a plain text body in DataWeave and sends it with the Email connector. The body has no charset, the mail server then sends it as US-ASCII, and every accent and the euro sign become a question mark. The invoice name with an umlaut arrives as a raw encoded string in some mail apps. Nothing fails, so the first sign was the help desk.',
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
      { title: 'The send in order-confirm.xml', text: `<email:send config-ref="Mail_SMTP" fromAddress="orders@brightmart.example.com"
    subject="#['Ihre Bestellung ' ++ payload.orderId]">
  <email:body contentType="text/plain">
    <email:content>#[vars.mailText]</email:content>
  </email:body>
  <email:attachments>#[{ ('Rechnung_' ++ payload.lastName ++ '.pdf'): vars.invoicePdf }]</email:attachments>
</email:send>` },
    ],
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
      file: 'src/main/mule/order-confirm.xml',
      where: 'Anypoint Studio: the Mail_SMTP configuration and the Email Send of order-confirmFlow',
      lang: 'xml',
      before: `${SMTP}

<email:send config-ref="Mail_SMTP" fromAddress="orders@brightmart.example.com"
    subject="#['Ihre Bestellung ' ++ payload.orderId]">
  <email:body contentType="text/plain">
    <email:content>#[vars.mailText]</email:content>
  </email:body>
  <email:attachments>#[{ ('Rechnung_' ++ payload.lastName ++ '.pdf'): vars.invoicePdf }]</email:attachments>
</email:send>`,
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

<email:send config-ref="Mail_SMTP" fromAddress="orders@brightmart.example.com"
    subject="#['Ihre Bestellung ' ++ payload.orderId]">
  <email:body contentType="text/plain; charset=UTF-8" encoding="UTF-8">
    <email:content>#[vars.mailText]</email:content>
  </email:body>
  <email:attachments>#[{ ('Rechnung_' ++ payload.lastName ++ '.pdf'): vars.invoicePdf }]</email:attachments>
</email:send>`,
        },
        {
          label: 'Remove accents and the euro sign in DataWeave before the send',
          ok: false,
          note: 'The mail reads without question marks, but "Müller" becomes "Muller" and the price shows EUR. Customer names must stay as the customer wrote them, and the real fix is a charset.',
          after: `<ee:transform>
  <ee:set-variable variableName="mailText">%dw 2.0
output text/plain
import * from dw::core::Strings
---
(vars.mailText replace "€" with "EUR") then deaccent($)</ee:set-variable>
</ee:transform>
<email:send config-ref="Mail_SMTP" fromAddress="orders@brightmart.example.com"
    subject="#['Ihre Bestellung ' ++ payload.orderId]">
  <email:body contentType="text/plain">
    <email:content>#[vars.mailText]</email:content>
  </email:body>
</email:send>`,
        },
        {
          label: 'Use charset=ISO-8859-1 on the body',
          ok: false,
          note: 'ISO-8859-1 has the umlauts but not the euro sign, so the price still shows a question mark, and the customers with a Polish or Czech name lose their letters as well.',
          after: `<email:send config-ref="Mail_SMTP" fromAddress="orders@brightmart.example.com"
    subject="#['Ihre Bestellung ' ++ payload.orderId]">
  <email:body contentType="text/plain; charset=ISO-8859-1" encoding="ISO-8859-1">
    <email:content>#[vars.mailText]</email:content>
  </email:body>
</email:send>`,
        },
        {
          label: 'Set the charset on the body only',
          ok: false,
          note: 'The body is right, but the attachment name still goes out as a raw string and the subject is not encoded, so the invoice name and a subject with an umlaut stay broken.',
          after: `<email:send config-ref="Mail_SMTP" fromAddress="orders@brightmart.example.com"
    subject="#['Ihre Bestellung ' ++ payload.orderId]">
  <email:body contentType="text/plain; charset=UTF-8" encoding="UTF-8">
    <email:content>#[vars.mailText]</email:content>
  </email:body>
  <email:attachments>#[{ ('Rechnung_' ++ payload.lastName ++ '.pdf'): vars.invoicePdf }]</email:attachments>
</email:send>`,
        },
      ],
    },
    retest: [
      ['INFO', 'order-confirmFlow: order O-{n} confirmed for Jörg Müller'],
      ['DEBUG', 'Mail_SMTP: Content-Type text/plain; charset=UTF-8, file name encoded as =?UTF-8?Q?Rechnung_M=C3=BCller.pdf?='],
      ['INFO', 'order-confirmFlow: mail delivered, text "Größe M, € 29,90" and the file name show correctly'],
    ],
    cause: 'The body is sent as text/plain with no charset, so the mail goes out as US-ASCII and every character outside it becomes a question mark. The attachment name and the subject are written raw with no MIME encoding, so mail apps show them garbled.',
    runbook: {
      quick: 'Resend the confirmations of the day in another form, such as a PDF from the back office.',
      permanent: 'Declare UTF-8 on the body with contentType charset and encoding, and set mail.mime.charset, mail.mime.encodefilename and mail.mime.encodeparameters on the SMTP connection.',
      where: ['src/main/mule/order-confirm.xml: Mail_SMTP and the email:send of order-confirmFlow'],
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
      'Brightmart answers every request to support@brightmart.example.com with a mail that says the case number. support-auto-reply reads INBOX, opens a case and sends the answer from the same address. A Bayline Carriers dispatcher sent a request while their own out of office was on. Their auto responder replied to our answer, the flow opened a new case for that reply and answered it, and the two systems wrote to each other until the mail server stopped the sender.',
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
      { title: 'The flow in support-reply.xml', text: `<email:listener-imap config-ref="Support_IMAP" folder="INBOX">...</email:listener-imap>
<db:insert config-ref="Support_DB">...</db:insert>
<email:send config-ref="Mail_SMTP" fromAddress="support@brightmart.example.com"
    subject="#['Your request ' ++ vars.caseId]">
  <email:to-addresses>
    <email:to-address value="#[attributes.fromAddress]"/>
  </email:to-addresses>
  <email:body contentType="text/plain">
    <email:content>#['We opened case ' ++ vars.caseId ++ '.']</email:content>
  </email:body>
</email:send>` },
    ],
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
      file: 'src/main/mule/support-reply.xml',
      where: 'Anypoint Studio: before the insert and the Email Send of support-replyFlow',
      lang: 'xml',
      before: `<db:insert config-ref="Support_DB">...</db:insert>
<email:send config-ref="Mail_SMTP" fromAddress="support@brightmart.example.com"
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
      or lower(attributes.fromAddress) == 'support@brightmart.example.com']"/>
<choice>
  <when expression="#[vars.isAutomatic]">
    <logger level="INFO" message="#['Automatic mail from ' ++ attributes.fromAddress ++ ', no case, no answer']"/>
  </when>
  <otherwise>
    <db:insert config-ref="Support_DB">...</db:insert>
    <email:send config-ref="Mail_SMTP" fromAddress="support@brightmart.example.com"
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
    <email:send config-ref="Mail_SMTP" fromAddress="support@brightmart.example.com" subject="#['Your request ' ++ vars.caseId]">...</email:send>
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
    <email:send config-ref="Mail_SMTP" fromAddress="support@brightmart.example.com" subject="#['Your request ' ++ vars.caseId]">...</email:send>
  </when>
</choice>`,
        },
        {
          label: 'Send the answer from no-reply@brightmart.example.com',
          ok: false,
          note: 'The auto responder still answers the address it received from, and a no-reply mailbox that bounces or answers makes a second loop. The answer still has no automatic marker.',
          after: `<email:send config-ref="Mail_SMTP" fromAddress="no-reply@brightmart.example.com"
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
    cause: 'The flow answers every mail it reads, with no check on who sent it. An out of office reply is a mail like any other, so it got its own case and its own answer, which the auto responder answered again. Neither side marked its mails as automatic.',
    runbook: {
      quick: 'Stop the flow, block the looping sender, and close the duplicate cases.',
      permanent: 'Before opening a case, skip mail with Auto-Submitted other than no, Precedence bulk, junk or auto_reply, X-Auto-Response-Suppress, an empty return path or our own address. Send each answer with Auto-Submitted: auto-replied.',
      where: ['src/main/mule/support-reply.xml: the choice before the insert and the email:headers of the send'],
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
      'Brightmart pays Bayline Carriers every night and mails a remittance advice through the partner relay smtp.bayline.example.com. Years ago the connection got the property mail.smtp.ssl.protocols=TLSv1 to work with an old relay. At 22:00 the Bayline mail team switched their relay to TLS 1.2 and 1.3 only. The handshake now ends with a protocol alert before the login, and 640 remittance advices are waiting.',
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
      { title: 'The connection in global.xml', text: `<email:smtp-config name="Bayline_SMTP">
  <email:smtp-connection host="\${bayline.smtp.host}" port="587"
      user="\${bayline.smtp.user}" password="\${secure::bayline.smtp.password}">
    <email:properties>
      <email:property key="mail.smtp.starttls.enable" value="true"/>
      <email:property key="mail.smtp.ssl.protocols" value="TLSv1"/>
    </email:properties>
  </email:smtp-connection>
</email:smtp-config>` },
    ],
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
      file: 'src/main/mule/global.xml',
      where: 'Anypoint Studio: the Bayline_SMTP connection configuration, with a TLS context in global.xml',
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
    cause: 'The connection forces mail.smtp.ssl.protocols to TLSv1, which was needed for an old relay years ago. The Bayline relay now accepts TLS 1.2 and 1.3 only, so the handshake ends with a protocol_version alert before the login.',
    runbook: {
      quick: 'Ask the partner mail team to allow the old protocol for our address for a few days, and mail the waiting advices.',
      permanent: 'Remove the forced TLSv1 property and add a tls:context with enabledProtocols TLSv1.2,TLSv1.3 and a trust store to the SMTP connection, with STARTTLS required.',
      where: ['src/main/mule/global.xml: Bayline_SMTP and the Bayline_TLS context', 'src/main/resources/config-prod.yaml: tls.truststore.*'],
      prevent: ['Search every Mule app for pinned mail.*.ssl.protocols properties', 'Ask partners for their TLS change calendar and test the handshake from the worker before each change'],
    },
  },
]
