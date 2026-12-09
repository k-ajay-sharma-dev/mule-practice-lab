// The guided lab p-golive-20: Production failures of the files, the mail, the vault and the logs. See platform-labs.js for the
// shape of a lab.
//
// It starts from the solved state of part 16 (everything live in Production, built lazily from golive.lab.js) and puts one
// bad Tuesday morning on top of it: ten incidents, each in another system behind a System API, three of them chained.
import { advance, callApi, DAY, MINUTE, mark, runNow, setSchedule } from '../platform.js'
import { ask, change, OPS } from '../platform-kit.js'
import { addAlert, runSearch, viewHec } from '../platform-observability.js'
import { closeTicket, toReview } from '../platform-release.js'
import { MB, setMailServer, webAddFolder } from '../platform-mailserver.js'
import { addSecretVersion, createSas, putFile, setServerSettings, setServerUser, setVaultAccess, transfer } from '../platform-systems.js'
import { LABS as GOLIVE } from './golive.lab.js'
import { editApp } from './golive-18/base.js'
import {
  ARCHIVE, BLOB_ACCOUNT, CHANGE, CONTAINER, DW_APP, DW_FLOW, ERROR_DIR, EXPORT_APP, EXPORT_FLOW, FILES_ACCOUNT, FTP_HOST, GOOD_LOG4J, HISTORY_APP, IN_DIR, inject, lighten, LOGGED, MAIL_APP, NOTIFY, POS_APP, POS_VENDOR, POS_ZIPS, PRD, SAS_SECRET,
  SCAN_APP, SFTP_APP, SFTP_HOST, SFTP_USER, SHARE, SHARE_TARGET, STOCK_NAME, SUPPLIER_KEY, SUPPLIER_USER, VAULT, WEB, WEB_CLIENT, ORDER_BODY, BOX, prd,
} from './golive-20/base.js'
import { alertsClear, closed, hecValue, seen, STUDIO } from './golive-20/checks.js'
import { sftp, ftp } from './golive-20/ch-files.js'
import { scanner, blob, vault } from './golive-20/ch-azure.js'
import { smtp, imap, attach } from './golive-20/ch-mail.js'
import { splunk, scheduler } from './golive-20/ch-logs.js'

const saved = (s) => JSON.parse(JSON.stringify(s))
let SOLVED = null
// part 16 solved, played once: the first start of the lab takes a few seconds
const part16 = () => {
  if (!SOLVED) {
    const l = GOLIVE.find((x) => x.id === 'p-golive-16')
    SOLVED = saved(l.solve(saved(l.start())))
  }
  return SOLVED
}

const opening = [
  {
    title: 'Read the reports of the morning',
    how: 'Open the Inbox from the menu under Lab tools. Ten reports came in between 06:30 and 07:30, from the supplier, the POS team, the warehouse, marketing, finance, the digital team, customer service, security, operations and supply planning. Each chapter below is one of them.',
    done: (s) => seen(s, 'inbox'),
  },
]

const closing = [
  {
    title: 'Let the alerts of the morning clear',
    how: 'Move the clock 6 minutes. Monitoring, Alerts, Production: the alerts of stock-files-sys-api, pos-export-sys-api, scanner-files-sys-api, customer-export-sys-api, order-history-sys-api and order-mail-sys-api are OK again.',
    done: alertsClear,
  },
  ask(
    'What the ten incidents have in common',
    'Files, mail, secrets and logs failed for ten different reasons, and most of them were found by a customer or a partner before a person at Brightmart saw an alert. What do they share, and what changes the picture?',
    [
      'They are all bugs in the Mule flows, so write more MUnit tests',
      'They are random and nothing helps',
      'They are settings and credentials of systems around the apps: a property, a right, a firewall rule, a time zone, a token, a switch. Keep these values in version control per environment, change them through a reviewed release with a smoke test through the real path, and alert on the result: errors of every app, and data that stops changing',
      'They all happen at night, so freeze every change at night',
    ],
    2,
    'The Mule code was the same before and after each of these mornings. What changed was configuration and access: made by a developer, a hosting company, a network team, a clean-up script or a rotation job. The defence is the same for all: review the change, test the path after it, and watch the result, because three of the ten were silent: nothing failed, so no error alert could fire.',
  ),
  {
    title: 'Close the emergency change with the review',
    how: `Change board, ${CHANGE}, Move to Review. Close code Successful with issues. Close notes: the ten causes, the fix of each and one prevention for each (at least 60 characters). Close change.`,
    done: closed,
  },
]

const STEPS = [...opening, ...sftp, ...ftp, ...scanner, ...blob, ...vault, ...smtp, ...imap, ...attach, ...splunk, ...scheduler, ...closing]
const ANSWERS = Object.fromEntries(STEPS.map((x, i) => [i, x.right]).filter(([i]) => STEPS[i].ask))

const withoutKey = (state, name, key) => {
  const { [key]: _gone, ...props } = prd(state, name).props
  return change(state, name, { props })
}
const checkout = (state, cid) => {
  const client = state.clients.find((c) => c.name === WEB_CLIENT)
  return callApi(state, { env: PRD, app: WEB, method: 'POST', path: '/checkout', body: ORDER_BODY, client: client.name, clientId: client.clientId, clientSecret: client.clientSecret, cid }).state
}

const lab = {
  id: 'p-golive-20',
  group: 'Brightmart go-live',
  title: 'Go-live part 20: Production failures of the files, the mail, the vault and the logs',
  minutes: 150,
  scenario: `A bad Tuesday morning at Brightmart. ${OPS} has ten reports: the stock file of the supplier is only half loaded, the sales zips of the shops are not read, the handhelds of the warehouse get no pick list, the customer export of marketing is missing, the order history stopped, customers get no confirmation mail and return mails stay unread, the Splunk logs stopped at 03:00, and a stock snapshot job is silent. The files, the mail, the vault and the logs each have their own console. Find the real cause of each one in the console where its evidence is, fix it with the smallest change, prove it, and say how it is prevented. Four of the ten are chained: the first fix shows the second. An emergency change covers the apps.`,
  start() {
    return STUDIO.start(inject(part16()))
  },
  steps: STEPS,
  why: 'A failure of a file, a mail, a secret or a log is read from the app to the system behind it. The app log names the call and the code, and each code has its own meaning: 403 with ForbiddenByPolicy is a right, with Forbidden on a disabled secret is a version, AuthorizationPermissionMismatch is a SAS without the permission and AuthenticationFailed with a time frame is a SAS that ended, 530 is a TLS that was not started, 552 is a size, NO TRYCREATE is a folder that is gone, and Invalid token against Incorrect index tells a rotated token from a wrong index. Then the system console holds the other half: the server log of an SFTP or FTP server, the activity log of a storage account or a vault, the log of the mail server, the page of the tokens in Splunk. Many of these causes were changes of settings made outside the code, and some left no error at all: a schedule that is switched off, a time zone, a file read before it was finished. The fix is the smallest change in the right place, it is made under a change, and it is proved with the file, the mail or the event that was missing. The prevention is a reviewed release of settings, a test through the real path, and an alert on the result.',
  docs: 'https://docs.mulesoft.com/runtime-manager/monitoring',
  solve(start) {
    const marks = ['inbox', `logs:${SFTP_APP}`, `sftp:${SFTP_HOST}`, `history:${SFTP_APP}`, `dash:${SFTP_APP}`, `logs:${POS_APP}`, `sftp:${FTP_HOST}`, `logs:${SCAN_APP}`, `share:${FILES_ACCOUNT}`, `logs:${EXPORT_APP}`, `blob:${BLOB_ACCOUNT}`, `vault:${VAULT}`, `schedules:${EXPORT_APP}`, `logs:${HISTORY_APP}`, `history:${HISTORY_APP}`, `logs:${MAIL_APP}`, 'mail-log', `history:${MAIL_APP}`, `mail:${BOX}`, 'splunk:search', `logs:${DW_APP}`, `schedules:${DW_APP}`]
    let s = marks.reduce((x, k) => mark(x, k), start)
    // 1. SFTP: the size check, the file again, the right to write the archive
    s = editApp(s, SFTP_APP, { props: { 'sftp.timeBetweenSizeCheck': '5' } })
    s = transfer(s, { direction: 'upload', host: SFTP_HOST, auth: { user: SUPPLIER_USER, key: SUPPLIER_KEY }, local: STOCK_NAME, remote: `${IN_DIR}/${STOCK_NAME}` }).state
    s = advance(s, 3 * MINUTE)
    s = setServerUser(s, SFTP_HOST, SFTP_USER, { writeDirs: [IN_DIR, ARCHIVE, ERROR_DIR] })
    s = advance(s, 3 * MINUTE)
    // 2. FTP: the passive ports, the transfer mode, the zips again
    s = setServerSettings(s, FTP_HOST, { passive: { open: true } })
    s = advance(s, 6 * MINUTE)
    s = editApp(s, POS_APP, { props: { 'ftp.transferMode': 'BINARY' } })
    for (const [name] of POS_ZIPS) s = transfer(s, { direction: 'upload', host: FTP_HOST, auth: { user: POS_VENDOR, password: 'lab-pos-till', port: 21, transferMode: 'BINARY', passive: true }, local: name, remote: `/export/outbox/${name}` }).state
    s = advance(s, 6 * MINUTE)
    // 3. the scanner share: a SAS that can write, the pick list, the recount of a bin
    const share = createSas(s, FILES_ACCOUNT, { name: 'scanner-files app', services: 'f', box: SHARE, perms: 'rcwl', expires: s.clock + 30 * DAY, key: 'key1' })
    s = editApp(share.state, SCAN_APP, { secrets: { 'share.sas': share.token } })
    s = runNow(s, SCAN_APP, 'picks-flow')
    s = advance(s, 3 * MINUTE)
    s = putFile(s, SHARE_TARGET, 'scans/scan-DUB1-HS07-0625-fixed.csv', 'bin,sku,counted\nA-01-03,H-100,12\nC-07-02,H-300,9\nB-03-05,H-200,7\n', { owner: 'you' })
    s = advance(s, 3 * MINUTE)
    // 4. the export: a SAS in a new version of the secret, the run by hand, the time zone
    const exp = createSas(s, BLOB_ACCOUNT, { name: 'customer-export app', services: 'b', box: CONTAINER, perms: 'cw', expires: s.clock + 30 * DAY, key: 'key1' })
    s = addSecretVersion(exp.state, VAULT, SAS_SECRET, `?${exp.token}`, { contentType: 'SAS token' })
    s = runNow(s, EXPORT_APP, EXPORT_FLOW)
    s = setSchedule(s, EXPORT_APP, EXPORT_FLOW, { tz: 'UTC' })
    // 5. the vault: the access policy, the first run, the pinned version
    s = setVaultAccess(s, VAULT, HISTORY_APP, ['get'])
    s = runNow(s, HISTORY_APP, 'history-sync-flow')
    s = withoutKey(s, HISTORY_APP, 'kv.secret.version')
    s = runNow(s, HISTORY_APP, 'history-sync-flow')
    // 6. mail: STARTTLS, the folder Processed, the size limit
    s = editApp(s, MAIL_APP, { props: { 'smtp.starttls': 'true' } })
    s = advance(s, 4 * MINUTE)
    s = webAddFolder(s, BOX, 'Processed')
    s = advance(s, 3 * MINUTE)
    s = setMailServer(s, { maxInbound: 30 * MB })
    s = advance(s, 25 * MINUTE)
    // 8. the paused schedule
    s = setSchedule(s, DW_APP, DW_FLOW, { enabled: true })
    s = advance(s, 16 * MINUTE)
    // 7. Splunk: the new token in three apps, an order, the index of the log4j2.xml, one order by its ID
    s = viewHec(s)
    s = runSearch(s, 'index=_internal sourcetype=splunkd HttpInputDataHandler', '60m')
    for (const name of LOGGED) s = editApp(s, name, { secrets: { 'splunk.hec.token': hecValue(s) } })
    s = checkout(s, 'g20-first-order')
    s = advance(s, 2 * MINUTE)
    s = runSearch(s, 'index=mule', '15m')
    s = STUDIO.solve(s)
    s = change(s, NOTIFY, { log4j: GOOD_LOG4J, disableChLogs: true })
    s = checkout(s, 'g20-traced-order')
    s = advance(s, 2 * MINUTE)
    s = addAlert(s, { name: 'HEC refusals', search: 'index=_internal sourcetype=splunkd HttpInputDataHandler', every: 5, window: 5, threshold: 0, to: OPS }).state
    s = runSearch(s, 'index=mule correlationId=g20-traced-order', '15m')
    s = advance(s, 6 * MINUTE)
    s = toReview(s, CHANGE).state
    return lighten(closeTicket(s, CHANGE, 'Successful with issues', 'Ten causes: a half read stock file and a lost right on the archive, closed passive ports and the ASCII mode, a SAS without write and a bad scan row, an ended SAS and a wrong time zone, a removed access policy and a pinned version, STARTTLS off, a deleted folder Processed, a size limit, a rotated HEC token and a wrong index, a paused schedule. Each fixed with the smallest change and proved. Prevention: reviewed settings, a smoke test through the real path, an alert on the result.').state)
  },
  answers: ANSWERS,
}

export const LABS = [lab]
