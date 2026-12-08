// Production incidents of the email failures: what is done in the consoles. The contract is in ./index.js.
import { startApp, stopApp, finishDeploys } from '../platform.js'
import { mailMsg, newAccount, newMailServer, samplePdf, webAddFolder, webFlag, webMove, webSend } from '../platform-mailserver.js'
import { app, restart, running, stop } from './kit.js'
import { extraStep } from './http.js'
import { inStudio } from './second.js'

const DAY = 86400000
const WHERE = 'Mail server'
const CLAIMS = 'claims@brightmart.example'
const INVOICES = 'invoices@brightmart.example'
const REPORTS = 'reports@brightmart.example'
const MANAGERS = 'store-managers@brightmart.example'

// one mailbox of the lab. Without Processed: the fix needs that folder, so someone has to make it.
function seedMailbox(s, address, name, folders) {
  s.mailServer ??= newMailServer()
  const acc = newAccount(name, 'lab-mail-password', { folders: { INBOX: [], Sent: [], Junk: [] } })
  for (const [folder, mails] of Object.entries(folders)) acc.folders[folder] = mails.map((m) => ({ ...mailMsg({ to: [address], ...m }), uid: acc.uidNext++ }))
  s.mailServer.accounts[address] = acc
}
const box = (s, address, folder) => s.mailServer?.accounts?.[address]?.folders?.[folder] ?? []

// claims that are done sit in INBOX next to the ones of today
const OLD = [1, 2, 3].map((n) => `Claim CL-${4300 + n}: damaged pallet`)
const archiveClaims = {
  where: WHERE,
  stops: true,
  how: (f) => `Runtime Manager: Stop ${f.app}. Mail server, mailbox ${CLAIMS}: create the folder Archive, then move the three claim mails of earlier days from Inbox to Archive (open a mail, More, Move to). Leave the mails of today. Then Start the application. The database team removes the duplicate claims.`,
  seed: (s) =>
    seedMailbox(s, CLAIMS, 'Claims', {
      INBOX: [
        ...OLD.map((subject, i) => ({ from: 'driver@bayline.example.com', subject, date: s.clock - (5 - i) * DAY, flags: ['\\Seen'], text: 'Handled. The claim is in CLAIMS.' })),
        ...[4310, 4311].map((n, i) => ({ from: 'driver@bayline.example.com', subject: `Claim CL-${n}: wet cartons`, date: s.clock - (i + 1) * 20 * 60000, text: 'New claim of tonight.' })),
      ],
    }),
  done: (s, f) => Boolean(app(s, f)?.store?.stopped) && running(s, f) && OLD.every((t) => box(s, CLAIMS, 'Archive').some((m) => m.subject === t)) && box(s, CLAIMS, 'INBOX').length === 2,
  solve: (s, f) => {
    let n = webAddFolder(stopApp(s, f.app), CLAIMS, 'Archive')
    for (const m of box(n, CLAIMS, 'INBOX').filter((x) => OLD.includes(x.subject))) n = webMove(n, CLAIMS, 'INBOX', m.uid, 'Archive')
    return finishDeploys(startApp(n, f.app))
  },
}

const unreadInvoices = {
  where: WHERE,
  how: () => `Mail server, mailbox ${INVOICES}, folder INVOICES: three of the mails that the flow marked as read but never saved stand for the whole backlog here. Open each one and use Mark, As unread. The listener reads them again.`,
  seed: (s) =>
    seedMailbox(s, INVOICES, 'Supplier invoices', {
      INBOX: [],
      INVOICES: [88121, 88122, 88123].map((n, i) => ({ from: 'billing@supplier.example.com', subject: `Invoice ${n}`, date: s.clock - (4 - i) * 3600000, flags: ['\\Seen'], text: 'The invoice is attached as invoice.pdf.', attachments: [samplePdf('invoice.pdf', 48213)] })),
    }),
  done: (s) => box(s, INVOICES, 'INVOICES').length === 3 && box(s, INVOICES, 'INVOICES').every((m) => !m.flags.includes('\\Seen')),
  solve: (s) => box(s, INVOICES, 'INVOICES').reduce((n, m) => webFlag(n, INVOICES, 'INVOICES', m.uid, '\\Seen', false), s),
}

const LINK = 'https://reports.brightmart.example/sales/2026-10.csv'
const mailTheLink = {
  where: WHERE,
  how: () => `The CSV of tonight is saved on the shared reports site: ${LINK}. Mail server, mailbox ${REPORTS}: Compose a mail to ${MANAGERS} with that link in the message, no attachment, and Send.`,
  seed: (s) => {
    seedMailbox(s, REPORTS, 'Brightmart reports', {})
    seedMailbox(s, MANAGERS, 'Store managers', {})
  },
  done: (s) => box(s, MANAGERS, 'INBOX').some((m) => m.text.includes(LINK) && !m.attachments.length),
  solve: (s) => webSend(s, REPORTS, { to: [MANAGERS], subject: 'Sales report of the month', text: `Download the report: ${LINK}` }).state,
}

export const QUICK = {
  'email-imap-dead-socket': restart(),
  'email-alert-flood': stop(),
  'email-auto-reply-loop': stop(),
  'email-imap-reprocess': archiveClaims,
  'email-stream-closed-async': unreadInvoices,
  'email-attachment-too-big': mailTheLink,
}

export const FIX = {}

// the fix moves each handled mail to Processed, and the folder has to be there
const processedFolder = (address) => (lab, { f }) =>
  extraStep(lab, f, {
    title: 'Create the Processed folder',
    how: `The fix moves each handled mail to a folder named Processed. Mail server, mailbox ${address}: create the folder Processed under the folder list.`,
    done: (s) => Boolean(s.mailServer?.accounts?.[address]?.folders?.Processed),
    solve: (s) => webAddFolder(s, address, 'Processed'),
  })

// the second problem is a change in the code: the file as the first fix left it, changed in Studio and deployed again
const code = (name, say, before, after, ...need) => inStudio({ name, say, before, after, need })

export const SECOND = {
  'email-imap-reprocess': code(
    'claim-duplicates',
    'catch VALIDATION:DUPLICATE_MESSAGE with On Error Continue, log it and move that mail to a folder named Duplicates.',
    `<error-handler>
  <on-error-propagate type="ANY"/>
</error-handler>`,
    `<error-handler>
  <on-error-continue type="VALIDATION:DUPLICATE_MESSAGE">
    <logger level="INFO" message="#['Known claim mail ' ++ vars.emailId]"/>
    <email:move-to-folder config-ref="Claims_IMAP" emailId="#[vars.emailId]" sourceFolder="INBOX" targetFolder="Duplicates"/>
  </on-error-continue>
  <on-error-propagate type="ANY"/>
</error-handler>`,
    /<on-error-continue[^>]*VALIDATION:DUPLICATE_MESSAGE/,
    /<email:(move-to-folder|move)\b[^>]*Duplicates/,
  ),
  'email-basic-auth-off': code(
    'order-confirm-send',
    'handle at most 4 mails at once (maxConcurrency of the flow) and put Until Successful around the send, with 30 seconds between the tries.',
    `<flow name="orders-mailFlow">
  <outlook365:send-message config-ref="Orders_Mail"/>
</flow>`,
    `<flow name="orders-mailFlow" maxConcurrency="4">
  <until-successful maxRetries="3" millisBetweenRetries="30000">
    <outlook365:send-message config-ref="Orders_Mail"/>
  </until-successful>
</flow>`,
    /<flow\b[^>]*maxConcurrency="[1-4]"/,
    /<until-successful\b[^>]*millisBetweenRetries="[3-9]\d{4}"[^>]*>[\s\S]*send/,
  ),
  'email-smtp-rate-limit': code(
    'relay-connection',
    'give the relay connection time to answer: add the property mail.smtp.timeout with 120000 (120 seconds).',
    `<email:smtp-config name="Mail_SMTP">
  <email:smtp-connection host="\${smtp.relay.host}" port="587">
    <email:properties>
      <email:property key="mail.smtp.starttls.enable" value="true"/>
    </email:properties>
  </email:smtp-connection>
</email:smtp-config>`,
    `<email:smtp-config name="Mail_SMTP">
  <email:smtp-connection host="\${smtp.relay.host}" port="587">
    <email:properties>
      <email:property key="mail.smtp.starttls.enable" value="true"/>
      <email:property key="mail.smtp.timeout" value="120000"/>
    </email:properties>
  </email:smtp-connection>
</email:smtp-config>`,
    /mail\.smtp\.timeout"\s+value="1[2-9]\d{4}"/,
  ),
  'email-attachment-too-big': code(
    'report-upload',
    'write the CSV to a file first (File Write), so that the database cursor closes, and upload that file after it.',
    `<flow-ref name="store-report-in-blob" target="reportLink"/>`,
    `<file:write path="#['work/sales_' ++ vars.month ++ '.csv']"/>
<file:read path="#['work/sales_' ++ vars.month ++ '.csv']"/>
<flow-ref name="store-report-in-blob" target="reportLink"/>`,
    /<file:write\b[\s\S]*store-report-in-blob/,
  ),
  'email-alert-flood': code(
    'failed-rows-file',
    'let only one batch thread write the file at a time: set lock to true on the File Write of the aggregator.',
    `<batch:aggregator size="500">
  <file:write path="#['/data/failed/price_' ++ vars.runDate ++ '.csv']" mode="APPEND"/>
</batch:aggregator>`,
    `<batch:aggregator size="500">
  <file:write path="#['/data/failed/price_' ++ vars.runDate ++ '.csv']" mode="APPEND" lock="true"/>
</batch:aggregator>`,
    /<file:write\b[^>]*\slock="true"/,
  ),
  'email-imap-dead-socket': code(
    'returns-watchdog',
    'build the watchdog flow: a Scheduler, a read of the time of the last good poll from the object store (os:retrieve) and an alert mail when it is older than 10 minutes.',
    `<flow name="returns-watchdogFlow">
  <logger level="DEBUG" message="watchdog not built yet"/>
</flow>`,
    `<flow name="returns-watchdogFlow">
  <scheduler><scheduling-strategy><fixed-frequency frequency="5" timeUnit="MINUTES"/></scheduling-strategy></scheduler>
  <os:retrieve key="lastPoll" target="lastPoll"/>
  <choice>
    <when expression="#[now() - vars.lastPoll > |PT10M|]">
      <email:send config-ref="Alert_SMTP" subject="No good poll of the returns mailbox for 10 minutes"/>
    </when>
  </choice>
</flow>`,
    /<scheduler\b/,
    /<os:retrieve\b/,
    /<email:send\b/,
  ),
  'email-charset-garbled': code(
    'mime-names',
    'keep a long file name in one piece: add the property mail.mime.splitlongparameters with false.',
    `<email:smtp-config name="Mail_SMTP">
  <email:smtp-connection host="\${smtp.host}" port="587">
    <email:properties>
      <email:property key="mail.mime.encodefilename" value="true"/>
    </email:properties>
  </email:smtp-connection>
</email:smtp-config>`,
    `<email:smtp-config name="Mail_SMTP">
  <email:smtp-connection host="\${smtp.host}" port="587">
    <email:properties>
      <email:property key="mail.mime.encodefilename" value="true"/>
      <email:property key="mail.mime.splitlongparameters" value="false"/>
    </email:properties>
  </email:smtp-connection>
</email:smtp-config>`,
    /mail\.mime\.splitlongparameters"\s+value="false"/,
  ),
  'email-auto-reply-loop': code(
    'auto-mail-rule',
    'trust the Auto-Submitted header when the mail has one (if ... else), and look at Precedence only when it has none.',
    `<set-variable variableName="isAutomatic" value="#[(attributes.headers.'Auto-Submitted' default 'no') != 'no' or (attributes.headers.'Precedence' default '') matches /(?i)(bulk|junk|auto_reply)/]"/>`,
    `<set-variable variableName="isAutomatic" value="#[if (attributes.headers.'Auto-Submitted' != null) attributes.headers.'Auto-Submitted' != 'no' else (attributes.headers.'Precedence' default '') matches /(?i)(bulk|junk|auto_reply)/]"/>`,
    /if\s*\([^"]*Auto-Submitted[^"]*else[^"]*Precedence/,
  ),
  'email-stream-closed-async': code(
    'invoice-listener',
    'take 25 mails per poll at most (set limit="25" on the listener), so that one IMAP session stays short.',
    `<flow name="invoice-mailFlow">
  <email:listener-imap config-ref="Invoice_IMAP" folder="INVOICES">
    <scheduling-strategy><fixed-frequency frequency="30000"/></scheduling-strategy>
  </email:listener-imap>
</flow>`,
    `<flow name="invoice-mailFlow">
  <email:listener-imap config-ref="Invoice_IMAP" folder="INVOICES" limit="25">
    <scheduling-strategy><fixed-frequency frequency="30000"/></scheduling-strategy>
  </email:listener-imap>
</flow>`,
    /<email:listener-imap\b[^>]*\slimit="([1-9]|1\d|2\d)"/,
  ),
  'email-sent-before-commit': code(
    'confirmation-resend',
    'build the resend flow: a Scheduler, a select of the orders with confirmed = \'N\', the send of their confirmation, and a count of the tries in the column send_tries.',
    `<flow name="confirmation-resendFlow">
  <logger level="DEBUG" message="no resend yet"/>
</flow>`,
    `<flow name="confirmation-resendFlow">
  <scheduler><scheduling-strategy><fixed-frequency frequency="5" timeUnit="MINUTES"/></scheduling-strategy></scheduler>
  <db:select config-ref="Orders_DB"><db:sql>SELECT order_no, email FROM ORDERS WHERE confirmed = 'N' AND send_tries &lt; 10</db:sql></db:select>
  <foreach>
    <db:update config-ref="Orders_DB"><db:sql>UPDATE ORDERS SET send_tries = send_tries + 1 WHERE order_no = :no</db:sql></db:update>
    <email:send config-ref="Mail_SMTP" subject="Your order"/>
  </foreach>
</flow>`,
    /<scheduler\b/,
    /confirmed\s*=\s*'N'/,
    /send_tries/,
    /<email:send\b/,
  ),
  'email-one-bad-recipient': code(
    'offer-bounces',
    'mark a subscriber as bounced only when the relay answers 550 5.1.1 for the address (a when with 5.1.1 on the On Error Continue). A connection error gets its own handler and marks nobody.',
    `<error-handler>
  <on-error-continue type="EMAIL:SEND, EMAIL:CONNECTIVITY">
    <db:update config-ref="Offers_DB"><db:sql>UPDATE SUBSCRIBERS SET bounced = 'Y' WHERE id = :id</db:sql></db:update>
  </on-error-continue>
</error-handler>`,
    `<error-handler>
  <on-error-continue type="EMAIL:SEND" when="#[error.description contains '5.1.1']">
    <db:update config-ref="Offers_DB"><db:sql>UPDATE SUBSCRIBERS SET bounced = 'Y' WHERE id = :id</db:sql></db:update>
  </on-error-continue>
  <on-error-continue type="EMAIL:CONNECTIVITY">
    <logger level="WARN" message="relay not reachable, tried again later"/>
  </on-error-continue>
</error-handler>`,
    /<on-error-continue\b[^>]*when="[^"]*5\.1\.1/,
  ),
  'email-attachment-overwritten': code(
    'price-file-path',
    'name the folder after a hash of the Message-ID (MD5, 32 characters), not after the Message-ID itself.',
    `<set-variable variableName="mailKey" value="#[attributes.headers.'Message-ID' replace /[^A-Za-z0-9]/ with '_']"/>`,
    `<set-variable variableName="mailKey" value="#[dw::Crypto::MD5(attributes.headers.'Message-ID' as Binary)]"/>`,
    /mailKey[\s\S]*(MD5|hashWith)\s*\(/,
  ),
}

export const OVERRIDES = {
  'email-imap-reprocess': processedFolder(CLAIMS),
  'email-stream-closed-async': processedFolder(INVOICES),
}
