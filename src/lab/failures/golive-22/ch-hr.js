// Chapters 1 and 2 of go-live part 22: Workday (the password of the integration user, then a security change nobody activated)
// and ServiceNow (a rate limit rule, then a field ACL). System API symptoms, causes in the system behind them.
import { ask, sawLogs } from '../../platform-kit.js'
import { SN, SN_ALERT, SN_USER, WD, WD_GROUP, WD_ISU, WD_TOUCHED } from './base.js'
import { aclFixed, alertProved, alertsFlow, contactActive, exempt, passwordReset, rateFixed, rejectedGone, routed, secretStored, seen, signedOn, touched } from './checks.js'

export const reports = [
  { title: 'Read the reports of the morning', how: 'Open the Inbox from the menu under Lab tools. Seven reports came in since 06:05, one for each chapter of this lab. The emergency change CHG0041252 covers the apps.', done: (s) => seen(s, 'inbox') },
]

export const workday = [
  { ...sawLogs(WD), title: `Read the log of ${WD}`, how: `Runtime Manager, Production, ${WD}, Logs. Every run of worker-feed-flow since 06:15 ends with HTTP:UNAUTHORIZED on the call of the report INT_Worker_Feed as ${WD_ISU}.` },
  {
    title: 'Find the reason in Workday',
    how: `Workday from the console menu, Signons. Every web service signon of ${WD_ISU} since 06:15 failed with a reason of its own, which the app never sees. Then Integration system users: when was the password of this user set?`,
    done: (s) => seen(s, 'wd:signons') && seen(s, 'wd:isu'),
  },
  ask(
    'Why the password expired today',
    `The reason of the signons is Password Expired. The password of ${WD_ISU} was set 92 days ago and nobody changed it. Why did the feed work until this morning?`,
    [
      `${WD_ISU} was locked after too many failed signons`,
      'The tenant expires passwords after 90 days, and the user was on the list of system users exempt from expiry until a clean-up of that list took it off. The expiry date had passed long ago, so the first signon after the clean-up failed. Workday answers every failed web service logon the same way, so the app only saw unauthorized',
      'Workday retired the report INT_Worker_Feed this morning',
      'The web service of Workday needs a new tenant name',
    ],
    1,
    'An integration system user is a machine account, but it follows the password rules of the tenant unless it is exempt. The exempt list is a quiet protection: remove a name from it and the clock of the old password starts to count at once.',
  ),
  {
    title: 'Set a new password',
    how: `Workday, Integration system users, ${WD_ISU}, Edit. Enter a new password of at least 8 characters. Leave Require New Password at Next Sign In unticked: an integration user cannot change its own password, so with it ticked every call fails again. OK.`,
    done: passwordReset,
  },
  {
    title: 'Exempt the user from expiry again',
    how: `Workday, Password rules. Under System Users exempt from password expiration tick ${WD_ISU}, the way ISU_BRIGHTMART_HCM is, and Save.`,
    done: exempt,
  },
  {
    title: 'Give the app the new password',
    how: `Runtime Manager, Production, ${WD}, Settings, Properties. The protected property workday.password gets the new password. Apply Changes. The change CHG0041252 covers this app.`,
    done: secretStored,
  },
  {
    title: 'See the feed sign on',
    how: 'Move the clock 16 minutes. Workday, Signons: the newest signon of the feed user succeeded. The log of the app is not green yet: a second problem shows behind the first one.',
    done: signedOn,
  },
  ask(
    'Why the Email is empty',
    `The log of ${WD} now says that 3 workers have no Email and were not sent. In Workday the same workers have a work email. The report INT_Worker_Feed has the field Email. What is the cause?`,
    [
      'The three workers have no email in Workday, so the app is right to reject them',
      'The report INT_Worker_Feed lost the field Email',
      `${WD_ISU} may not read the domain Person Data: Work Contact Information. The field comes back empty, without an error, because the security change that gives its group Get on that domain was saved but never activated`,
      'The password of the feed user is stored with a trailing space',
    ],
    2,
    'Workday hides a field the user may not see and does not say so. A change of a domain security policy waits in a list until someone runs Activate Pending Security Policy Changes. The rows were rejected on the app side, which is the right thing to do with a worker the hub cannot create.',
  ),
  {
    title: 'See the pending change',
    how: `Workday, Security groups, ${WD_GROUP}. The domain Person Data: Work Contact Information has no permission, and the pending changes list holds a change that gives Get on it, saved and never activated.`,
    done: (s) => seen(s, 'wd:groups'),
  },
  {
    title: 'Activate the pending change',
    how: 'Workday, Security groups, Activate Pending Security Policy Changes. Enter a comment, for example the number of the change CHG0041252, and Activate. The group then has Get on Work Contact Information and the pending list is empty.',
    done: contactActive,
  },
  {
    title: 'Send the three rejected workers again',
    how: `The feed sends only the workers changed since its last good run, so the three rejected ones will not come again by themselves. Workday, Workers, ${WD_TOUCHED.join(', ')} (the log names them): Contact tab, enter the same work email again and Submit.`,
    done: touched,
  },
  {
    title: 'See the feed run clean',
    how: `Move the clock 16 minutes. The log of ${WD} reads a delta of 3 workers sent to the identity hub and none rejected.`,
    done: rejectedGone,
  },
  ask(
    'Keeping a machine account from expiring',
    'What keeps the next integration user from stopping the feed without warning?',
    [
      'Let every password expire every 90 days, a failure is the best reminder',
      'Give integration users a UI session so that a person can reset the password',
      'Exempt integration users from expiry, rotate each password on a plan in one change (the new value in Workday and in the protected property), and keep a list of pending security changes that someone owns and activates',
      'Share one password among all integration users so there is only one to keep',
    ],
    2,
    'A UI session turns a machine account into a person account. The safe pattern is the opposite: no expiry, no UI, a planned rotation, and an alert on Message Error Count of the feed, which here fired at 06:15 and was not read.',
  ),
]

export const servicenow = [
  { ...sawLogs(SN), title: `Read the log of ${SN}`, how: `Runtime Manager, Production, ${SN}, Logs. Since about 07:55 every alert ends with HTTP:TOO_MANY_REQUESTS on the call to /api/now/table/incident: Rate limit exceeded (429).` },
  {
    title: 'See the calls of the user in ServiceNow',
    how: `ServiceNow from the console menu, System Logs, Transactions (REST). The calls of ${SN_USER} turn from 200 to 429 within the same hour. System Log, All has the line Rate limit exceeded and the name of a rule.`,
    done: (s) => seen(s, 'snow:tx'),
  },
  {
    title: 'Read the rule',
    how: 'System Web Services, Rate Limit Rules. The rule Protect the instance applies to All users and allows 40 requests per hour. It was saved at 07:15.',
    done: (s) => seen(s, 'snow:rate'),
  },
  ask(
    'Why the alerts are refused',
    `${SN} sends two Table API calls for each alert, a GET to find the open incident and a PATCH or POST. The monitoring sends about 25 alerts an hour. The log says 429 for the rule Protect the instance. What do you conclude?`,
    [
      'ServiceNow is down and answers 429 to say so',
      `The password of ${SN_USER} is wrong`,
      'The rule of 07:15 lets every user make 40 Table API calls an hour. The bridge needs about 50, so it uses the 40 before the hour is over and every call after it is refused until the next hour. The user and the instance are fine',
      'The bridge must send fewer fields in each call',
    ],
    2,
    'A 429 is an answer from a healthy server that counts. The headers X-RateLimit-Limit and Retry-After say how much and for how long. A limit for all users is sized for people, and an integration that repeats an alert every few minutes is not a person.',
  ),
  ask(
    'What to change',
    `The rule protects the instance and applies to all users. ${SN_USER} needs room for about 50 calls an hour, plus some margin. What is the right change?`,
    [
      'Raise the rule for all users to 5000 an hour',
      'Switch the rule off',
      'Ask the monitoring team to send no alerts',
      `Add a rule for the user ${SN_USER} with a limit that covers its load, for example 300 an hour, and keep the rule for all users. A rule for a user wins over the rule for all users, so only this integration gets room`,
    ],
    3,
    'Raising or removing the shared rule gives every user and every script the same room, which is what the rule was made against. A rule per integration user is the smallest change, and it is a number that someone can explain from the load.',
  ),
  {
    title: 'Give the bridge a limit of its own',
    how: `System Web Services, Rate Limit Rules, New. Name Warehouse alert bridge, Apply to User, User ${SN_USER}, Request limit per hour 300 (100 is the least that works), Active ticked. Save. Leave the rule for all users as it is.`,
    done: rateFixed,
  },
  {
    title: 'See the alerts flow',
    how: `Move the clock 4 minutes. The log of ${SN} has no 429 any more and Transactions (REST) show 200 and 201 for ${SN_USER}.`,
    done: alertsFlow,
  },
  {
    title: 'Find the incidents with no team',
    how: `ServiceNow, Incident, All. Add the conditions Assignment group is empty and Created by ${SN_USER}, and Run. The incidents since 06:15 have a Configuration item and a description, but no Assignment group, although the bridge sends one.`,
    done: (s) => seen(s, 'snow:list:incident'),
  },
  {
    title: 'Find the ACL',
    how: 'System Security, Access Control (ACL). Filter on incident.assignment_group. Two ACLs, create and write, ask for the role itil. Read their description and the time of the change in System Log, All.',
    done: (s) => seen(s, 'snow:acl'),
  },
  ask(
    'Why the group is empty and the answer is 201',
    `${SN_USER} has the roles snc_platform_rest_api_access and sn_incident_write. The bridge sends assignment_group in every create. ServiceNow answers 201 and the incident has no group. What is the cause?`,
    [
      'The group Warehouse Systems was deleted',
      'The bridge does not send the field',
      'ServiceNow needs sysparm_display_value true to take a group',
      `The field ACLs created at 06:10 by the change SEC-0731 let only itil set incident.assignment_group. ${SN_USER} has no itil, so ServiceNow ignores the value on create and on update, quietly, and still answers 201`,
    ],
    3,
    'ACLs of ServiceNow filter without an error: a field the user may not write is left out of the insert. Test an integration as its own user, not as an admin that passes every ACL.',
  ),
  {
    title: 'Let the integration role set the group, and nothing more',
    how: `In both ACLs add the role sn_incident_write, which ${SN_USER} has, and press Add. Do not give the user itil or admin.`,
    done: aclFixed,
  },
  {
    title: 'Route the incidents of the morning',
    how: 'Incident list with Assignment group is empty and Created by svc_wms_alerts. Set Assignment group to Warehouse Systems for the warehouse alerts and to Network for the uplink alert, then Update (Update selected does several at once).',
    done: routed,
  },
  {
    title: 'Send a new alert end to end',
    how: `API client, Production, ${SN}, POST /alerts with the body below and no client. The answer is 201 and a new incident of Warehouse Systems appears with Assignment group set.`,
    code: SN_ALERT.replace('dock_door', 'dock_door_7'),
    done: alertProved,
  },
  ask(
    'The repeats and the quota',
    'The monitoring sends the same open alert again every few minutes, and each repeat costs two calls. What is a sound design for the sender and for the quota?',
    [
      'Send an alert when it opens and when it clears, or at most every 10 minutes while it stays open. Size the limit of the integration user from the real load with margin, and alert on 429 answers of the bridge so that a limit is found in minutes',
      'Send each alert 10 times so that one of them gets through',
      'Remove the correlation id so every alert opens its own incident',
      'Give the integration user the admin role, which no rule limits',
    ],
    0,
    'A repeat should be rare and cheap. The bridge already turns a repeat into a work note, which is the right behaviour, but the number of calls is the sender\'s to control. A user without a limit is a risk, not a fix.',
  ),
]
