// The guided lab p-golive-21: Production failures of Salesforce, SAP, EDI and the data platform. See platform-labs.js for the shape of a lab.
//
// It starts from the solved state of part 16 (everything live in Production, built lazily from golive.lab.js) and puts one
// bad morning of the integrations on top of it: nine causes in six chapters, three of them chained behind another one.
import { advance, mark, MINUTE } from '../platform.js'
import { ask, OPS } from '../platform-kit.js'
import { closeTicket, toReview } from '../platform-release.js'
import { addInbound, processIdocs, unlockUser } from '../platform-sap.js'
import { requestResendFailed, requestTest, setEndpoint, setUnitMap } from '../platform-b2b.js'
import { setFieldAccess } from '../platform-salesforce.js'
import { runWorksheet } from '../platform-snowflake.js'
import { LABS as GOLIVE } from './golive.lab.js'
import {
  BAYSIDE, BAYSIDE_FLOW, CHANGE, editApp, inject, NORTHWIND, NW_AS2_NEW, onSap, onSide, SAP_APP, SAP_PARTNER, SAP_PID, SAP_PWD_NEW, SAP_USER, SF_APP, SF_CERT_NEW, SF_FIELD, SF_KEY_PROP, SF_ORG, SF_PERMSET, SNF_APP, SNF_MON, SNF_QUOTA_OK, SNF_ROLE, SNF_STAGE, SNF_TABLE, light,
} from './golive-21/base.js'
import { alertsClear, closed } from './golive-21/checks.js'
import { steps as salesforce } from './golive-21/ch-salesforce.js'
import { invoices, orders } from './golive-21/ch-sap.js'
import { bayside, northwind } from './golive-21/ch-edi.js'
import { steps as snowflake } from './golive-21/ch-snowflake.js'
import { solveStudio, startStudio } from './golive-21/studio.js'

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

const closing = [
  {
    title: 'Let the alerts of the morning clear',
    how: 'Move the clock 20 minutes. Monitoring, Alerts, Production: the alerts of loyalty-crm-sys-api, sap-orders-sys-api, b2b-orders-sys-api and stock-dw-sys-api are OK again.',
    done: alertsClear,
  },
  ask(
    'What the nine causes have in common',
    'Nine causes in one morning: a renewed certificate, a trimmed permission, a rotated password, a transport that took a profile, a typo in a program ID, a unit with no mapping, a new AS2 ID, a revoked grant and a cut quota. What do they have in common, and what finds them early?',
    [
      'They are bugs in the Mule flows, so more MUnit tests would catch them',
      'They are changes of a credential, a right or a setting made in another system or by another team, and each fails far from the change. A test of every integration after each such change, an alert on the business signal of each (a queue, an age, a count of acknowledged against created) and a change process that tells the owner of the integration would have shown each within minutes',
      'They are random, nothing helps',
      'They happen only on Fridays, so freeze the changes on Fridays',
    ],
    1,
    'None of the causes is in the code of a flow. Each is a value that lives in two places, the system and the integration, and changed in one. The defence is the same for all: know who holds each value, test the path after a change, and watch the business effect and not only the error count of the app.',
  ),
  {
    title: 'Close the emergency change with the review',
    how: `Change board, ${CHANGE}, Move to Review. Close code Successful with issues. Close notes: the nine causes, the fix of each, and one prevention for each (at least 60 characters). Close change.`,
    done: closed,
  },
]

const STEPS = [
  { title: 'Read the reports of the morning', how: 'Open the Inbox from the menu under Lab tools. Three notices of the teams of the night came in between 04:40 and 06:00 (SAP Basis, security and finance), the apps sent their alert mails, and six reports came in since 06:15: the loyalty members, the web orders and the invoices of SAP, two partners of the EDI and the stock in Snowflake. Each chapter below takes one.', done: (s) => Boolean(s.seen?.inbox) },
  ...salesforce,
  ...orders,
  ...invoices,
  ...bayside,
  ...northwind,
  ...snowflake,
  ...closing,
]
const ANSWERS = Object.fromEntries(STEPS.map((x, i) => [i, x.right]).filter(([i]) => STEPS[i].ask))

const lab = {
  id: 'p-golive-21',
  group: 'Brightmart go-live',
  title: 'Go-live part 29: Production failures of Salesforce, SAP, EDI and the data platform',
  minutes: 150,
  scenario: `A Friday morning after the go-live. The night work of other teams changed things under the integrations of Brightmart: security renewed certificates and trimmed rights, SAP Basis rotated a password and moved a transport, finance cut a cloud budget, and the partners of the EDI moved their own identity. ${OPS} has six reports and nine causes to find: the loyalty members are not updated in Salesforce, the web orders do not reach SAP, the invoices of SAP do not reach the ledger, Bayside Foods gets a 997 and no order, Northwind Supplies is refused with a 403, and the stock in Snowflake is stale. Find the real cause of each one in the console where its evidence is, fix it with the smallest change, prove it, and say how it is prevented. An emergency change covers the apps. Three of the causes are chained: the first fix shows the second.`,
  start() {
    return startStudio(inject(part16()))
  },
  steps: STEPS,
  why: 'A failure of an integration is read from the system outwards: the log of the System API names the call, and then the evidence is in the console of the system behind it, Login History in Salesforce, SU01 and WE02 and SM58 in SAP, the transmissions of Partner Manager, the Query History and the monitors of Snowflake. Each system tells its cause in its own words: Invalid assertion is a key that does not fit the certificate, status 56 is a missing partner profile, a program that is registered under another name leaves no error in Mule, a 997 A says nothing about the mapping behind it, a 403 without an MDN is an AS2 ID that nobody knows, an access control error and a resource monitor are two different reasons for a failed COPY. Most of them are values that live in two places, and one place changed. The fix is as small as the cause, it is done under a change, it is also made in the project that the next deploy comes from, and it is proved with the run that failed. The prevention is a test after a change and an alert on what the business sees.',
  docs: 'https://docs.mulesoft.com/runtime-manager/monitoring',
  solve(start) {
    const seen = ['inbox', `logs:${SF_APP}`, 'sf:login-history', 'sf:apps', 'sf:permsets', `logs:${SAP_APP}`, 'sap:SU01', 'sap:WE02', 'sap:SM58', 'sap:SM59', 'sap:SMGW', `history:${SAP_APP}`, 'b2b:tracking', 'b2b:raw', 'b2b:partners', `logs:${SNF_APP}`, 'snf:query-history', 'snf:monitors', 'snf:warehouses', 'snf:copy-history']
    let s = seen.reduce((x, k) => mark(x, k), start)
    // Salesforce: the keystore, then the field permission
    s = editApp(s, SF_APP, { props: { [SF_KEY_PROP]: `${SF_CERT_NEW}.jks` } })
    s = advance(s, 6 * MINUTE)
    s = setFieldAccess(s, SF_ORG, 'permset', SF_PERMSET, 'Account', SF_FIELD, 'edit')
    s = advance(s, 6 * MINUTE)
    // SAP: the password and the unlock, then the partner profile and BD87, then the program ID
    s = editApp(s, SAP_APP, { secrets: { 'sap.password': SAP_PWD_NEW } })
    s = onSap(s, (v) => unlockUser(v, SAP_USER))
    s = advance(s, 4 * MINUTE)
    s = mark(s, 'sap:BD87')
    s = onSap(s, (v) => addInbound(v, SAP_PARTNER, { mestyp: 'ORDERS', process: 'ORDE', trigger: 'immediately' }))
    const stuck = s.sides.Production.sap.idocs.filter((d) => d.dir === 'in' && d.status === '56').map((d) => d.docnum)
    s = onSap(s, (v) => processIdocs(v, stuck))
    s = editApp(s, SAP_APP, { props: { 'sap.programId': SAP_PID } })
    s = advance(s, 4 * MINUTE)
    // EDI: the unit, the resend, the AS2 ID and a test 850
    s = onSide(s, (v) => setUnitMap(v, BAYSIDE_FLOW, 'DZ', 'DOZEN'))
    s = onSide(s, (v) => requestResendFailed(v, BAYSIDE))
    s = onSide(s, (v) => setEndpoint(v, NORTHWIND, { as2Id: NW_AS2_NEW }))
    s = onSide(s, (v) => requestTest(v, NORTHWIND))
    s = advance(s, 6 * MINUTE)
    // Snowflake: the grant, the quota, the files of the stage
    s = runWorksheet(s, `GRANT INSERT ON TABLE ${SNF_TABLE} TO ROLE ${SNF_ROLE}`).state
    s = advance(s, 16 * MINUTE)
    s = runWorksheet(s, `ALTER RESOURCE MONITOR ${SNF_MON} SET CREDIT_QUOTA = ${SNF_QUOTA_OK}`).state
    s = runWorksheet(s, `COPY INTO ${SNF_TABLE} FROM @${SNF_STAGE}`).state
    s = advance(s, 16 * MINUTE)
    s = solveStudio(s)
    s = advance(s, 20 * MINUTE)
    s = toReview(s, CHANGE).state
    return light(closeTicket(s, CHANGE, 'Successful with issues', 'Nine causes: the keystore of the renewed certificate, the edit access of the loyalty tier, the new password of MULE_RFC with its lock, the inbound ORDERS profile of BRIGHTWEB, the typo in the program ID, the unit mapping DZ of Bayside, the new AS2 ID of Northwind, the INSERT grant of the stock loader and the credit quota of the stock monitor. Each fixed with the smallest change and proved. Prevention: a test of each integration after a change of another team, an alert on the business signal, and a change process that tells the owner.').state)
  },
  answers: ANSWERS,
}

export const LABS = [lab]
