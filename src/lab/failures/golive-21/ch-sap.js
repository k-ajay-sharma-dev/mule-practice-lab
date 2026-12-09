// Chapters 2 and 3 of go-live part 21: the web orders do not reach SAP (a locked RFC user, then a partner profile that went
// with a transport) and the invoices of SAP do not reach Mule (a program ID with a typo, silent in the app).
import { ask } from '../../platform-kit.js'
import { SAP_APP, SAP_DEST, SAP_PARTNER, SAP_PID, SAP_PID_BAD, SAP_USER } from './base.js'
import { answered, invoicesProved, ordersProved, pidFixed, profileFixed, rfcPasswordFixed, rfcUnlocked, seen, stuckOrders } from './checks.js'
import { studioStep } from './studio.js'

export const orders = [
  {
    title: `Read the log of ${SAP_APP}`,
    how: `Runtime Manager, Applications, Production, ${SAP_APP}, Logs. Every POST /orders of the web shop ends in an error: read the lines of the last half hour, from the first one to the newest.`,
    done: (s) => seen(s, `logs:${SAP_APP}`),
  },
  {
    title: `Read ${SAP_USER} in SU01`,
    how: `SAP from the console menu, command field SU01. Read Failed logons and State of ${SAP_USER}, then the mail of SAP Basis in the Inbox.`,
    done: (s) => seen(s, 'sap:SU01') && seen(s, 'inbox'),
  },
  ask(
    'Why the RFC user is locked',
    `The log says Name or password is incorrect (repeat logon) five times, and then User is locked. SU01 shows ${SAP_USER} as Locked after failed logons. The mail of SAP Basis says that the password was rotated at 04:40. What happened?`,
    [
      'Somebody outside Brightmart tried passwords against the user',
      `The password was rotated in SAP, but ${SAP_APP} still holds the old one. Each POST /orders logged on with it, SAP counted five failed logons and locked the user. Unlocking alone would let the app lock it again within five minutes`,
      'The user type System expired',
      'The gateway of SAP is down',
    ],
    1,
    'The failed logons come once a minute from the same app and stop at five, the limit of failed logons of the system. An attacker would not wait for the clock of a web shop, a gateway that is down gives a communication error and not a logon failure, and a System user does not expire. The cause is a secret that changed in one place only.',
  ),
  {
    title: `Put the new password into ${SAP_APP}`,
    how: `Runtime Manager, Applications, Production, ${SAP_APP}, Settings, Properties. The protected property sap.password gets the new password from the mail of SAP Basis (type it again, the value is hidden). Apply Changes.`,
    done: rfcPasswordFixed,
  },
  {
    title: `Unlock ${SAP_USER}`,
    how: `SAP, SU01: the Unlock button in the row of ${SAP_USER}. Do it after the app has the new password, otherwise the next order locks the user again.`,
    done: (s) => rfcPasswordFixed(s) && rfcUnlocked(s),
  },
  {
    title: 'Watch an order go to SAP',
    how: 'Move the clock 3 minutes. The log of the app says ORDERS05 sent with a tRFC TID, the API answers 202, and SU01 shows 0 failed logons for the user.',
    done: (s) => rfcPasswordFixed(s) && rfcUnlocked(s) && answered(s, 202),
  },
  {
    title: 'Find the web orders in WE02',
    how: `SAP, command field WE02, Inbound IDocs of the partner ${SAP_PARTNER}. The orders of the last minutes are there, but not in the status of a posted order. Open one and read its status records.`,
    done: (s) => seen(s, 'sap:WE02') && rfcUnlocked(s),
  },
  ask(
    'What the status of the IDocs says',
    `The new web orders reach SAP: the API answers 202 and the tRFC call is executed. In WE02 each IDoc is in status 56, and the last status record says: Partner profile not available. Partner ${SAP_PARTNER} type LS, message type ORDERS. The mail of SAP Basis speaks of transport HRPK900412 with the partner profiles. What is the cause?`,
    [
      'The sales area of the customer is missing, which gives a status 51 with the sales area in its message',
      `The inbound parameter ORDERS of the partner profile ${SAP_PARTNER} is gone since the transport. SAP stops the IDoc at the profile check, before any application posts it, and Mule sees a success because the tRFC call only brings the IDoc into the system`,
      `${SAP_USER} lacks the authorization for IDOC_INBOUND_ASYNCHRONOUS`,
      'The material of the order is locked by another user',
    ],
    1,
    'Status 51 is an application error and comes after the profile check passed. A missing authorization would stop the RFC call itself, and a locked material also gives a 51 with the material in its text. Status 56 means no inbound parameter for the partner and the message type, which is what a transport of partner profiles can remove.',
  ),
  {
    title: 'Add the inbound parameter again',
    how: `SAP, WE20, partner ${SAP_PARTNER}, Inbound parameters: add the message type ORDERS with the process code ORDE, processing Trigger immediately. Press Add inbound parameter.`,
    done: profileFixed,
  },
  {
    title: 'Process the stuck IDocs in BD87',
    how: 'SAP, BD87: tick the node of status 56 of the inbound IDocs and press Process. Each IDoc goes to 62 and 53 and its status record names the sales order. Then move the clock 3 minutes: the new orders post at once.',
    done: (s) => seen(s, 'sap:BD87') && ordersProved(s) && stuckOrders(s).length === 0,
  },
  ask(
    'Keeping a rotation and a transport from stopping orders',
    'The password and the profile were both changed by the night work of SAP Basis, and the Mule team learned of them from the web shop. What prevents the next one?',
    [
      'Ask Basis not to rotate passwords any more',
      `A rotation is a change of the integration: its ticket names the Mule apps that hold the password, the new value goes into the vault and the app in one window, and after a transport of profiles someone sends a test IDoc from WE19 and reads its status. An alert on SAP:CONNECTIVITY errors of ${SAP_APP} shows the rest in minutes`,
      `Change ${SAP_USER} to a Dialog user, so that it never locks`,
      'Raise the limit of failed logons so that the user does not lock',
    ],
    1,
    'A secret that lives in two places is changed in both or the integration stops. A transport can take interface settings with it, so the interface is tested after it. A Dialog user and a high limit of failed logons only hide the lock, and they weaken the system for anybody who guesses.',
  ),
]

export const invoices = [
  {
    title: 'Look at the queue of SAP',
    how: `SAP, SM58 (Transactional RFC): the LUWs of the destination ${SAP_DEST} wait with a status and a number of tries. Read both, and find the age of the oldest one.`,
    done: (s) => seen(s, 'sap:SM58'),
  },
  {
    title: 'Read the destination and the gateway',
    how: `SAP, SM59: the destination ${SAP_DEST}, its Program ID and gateway. Then SMGW, Logged on clients: compare the program IDs that are registered with the one of the destination.`,
    done: (s) => seen(s, 'sap:SM59') && seen(s, 'sap:SMGW'),
  },
  {
    title: `Read the history of ${SAP_APP}`,
    how: `Runtime Manager, Applications, Production, ${SAP_APP}, Configuration history in the left menu (one line for each Apply Changes). Compare the property sap.programId of the entry before 05:10 with the one of 05:10.`,
    done: (s) => seen(s, `history:${SAP_APP}`),
  },
  ask(
    'Why nothing is wrong in the Mule app',
    `${SAP_APP} has no error in its log and its listener ran every minute, but SM58 holds the invoices with program ${SAP_PID} not registered. SMGW lists two program IDs: ${SAP_PID} as Not registered, and ${SAP_PID_BAD} as Registered by ${SAP_APP}. What is the cause?`,
    [
      'The gateway of SAP is down',
      `The listener registers ${SAP_PID_BAD}, one letter short of the program ID of the destination in SM59. SAP calls ${SAP_PID}, finds nobody and queues the LUW, while the app is registered quite happily under a name that nobody calls`,
      'The number of connections of the listener is 0',
      `${SAP_USER} is locked`,
    ],
    1,
    'A registered server program is found by name only. A gateway that is down shows no registered program at all, a connection count of 0 is not a setting the listener can have, and the locked user stops sending orders but not the registration of a listener. A silent mismatch is the typical failure of this kind: no error on the Mule side, only a queue on the SAP side.',
  ),
  studioStep(SAP_APP),
  {
    title: 'Put the right program ID into Production',
    how: `Runtime Manager, Applications, Production, ${SAP_APP}, Settings, Properties: sap.programId gets the program ID of the destination. Apply Changes.`,
    done: pidFixed,
  },
  {
    title: 'See the invoices arrive',
    how: `Move the clock 2 minutes. SM58 has no LUW for ${SAP_DEST} any more, SMGW shows ${SAP_PID} as Registered, and the log of the app reads the INVOIC02 invoices that waited.`,
    done: invoicesProved,
  },
  ask(
    'Finding a silent queue',
    'The app showed no error and its alert stayed OK for three hours. Which signal would have found the problem in minutes?',
    [
      `The alert on the Message Error Count of ${SAP_APP}, which was set`,
      'A check on the SAP side: the number of LUWs in SM58 for the destination above 0 for ten minutes, or the age of the oldest one, and the program ID kept in one property per environment that the pipeline compares with the destination in SM59',
      'More replicas of the app',
      'A longer connection timeout in the SAP config',
    ],
    1,
    'The failure is a queue that grows on the other side, so the alert has to watch that side. The error count of the app cannot go up because the app does nothing wrong. Replicas and timeouts do not change a name that does not match.',
  ),
]
