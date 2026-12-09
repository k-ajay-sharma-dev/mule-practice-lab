// Chapters 2 and 3 of go-live part 18: the profile screen of the mobile app (a Sandbox address in Production) and the
// quota of a partner (a contract tier). Experience API symptoms, System API and policy causes.
import { ask, sawLogs } from '../../platform-kit.js'
import { LOY, LOY_KEY, LOY_PRD, LOY_SANDBOX, MOBILE, MOBILE_CLIENT, PARTNER, PARTNER_CLIENT } from './base.js'
import { answered, contractOf, loyaltyFixed, partnerApi, partnerProved, profileProved, seen, tierFixed } from './checks.js'

export const profile = [
  {
    title: 'See the profile screen fail yourself',
    how: `API client, Production, ${MOBILE}, Send as ${MOBILE_CLIENT}, GET /me/C-7. The answer is 502 and has an X-Correlation-ID.`,
    done: (s) => answered(s, MOBILE, 502, 'GET', /^\/me\//),
  },
  {
    title: 'Follow the call in the Visualizer',
    how: `Visualizer, Production. Select ${MOBILE} and follow the links down: customers-prc-api joins two System APIs. One of the links is red.`,
    done: (s) => seen(s, 'visualizer'),
  },
  sawLogs(LOY),
  ask(
    'Why loyalty-sys-api fails',
    `The error block of ${LOY} says: HTTP request to '${LOY_SANDBOX}' failed: Connection refused. The Salesforce side of the profile (customers-sys-api) answers 200. What is wrong?`,
    [
      'The loyalty platform of Production is down',
      `The app calls the address of the test platform. A property of Production holds the Sandbox value, so the call never reaches the live loyalty platform, which is up. The fault is in the setting, not in the platform`,
      'customers-prc-api waits too short a time',
      `${MOBILE_CLIENT} has no contract on the Process API`,
    ],
    1,
    'The host in the error is the evidence: loyalty-test is the Sandbox name. A system that is down would show its own host. Compare what the Production app holds with what Sandbox holds and with the address in the mail or the runbook of the platform.',
  ),
  {
    title: `Compare ${LOY} with its Sandbox twin`,
    how: `Runtime Manager, Production, ${LOY}, Settings, Properties: ${LOY_KEY}. Then the same app in Sandbox. Open the history of the Production app: who changed the property and when.`,
    done: (s) => seen(s, `history:${LOY}`),
  },
  {
    title: 'Put the address of Production back',
    how: `Runtime Manager, Production, ${LOY}, Settings, Properties: ${LOY_KEY} ${LOY_PRD}. Apply Changes.`,
    done: loyaltyFixed,
  },
  {
    title: 'Open the profile screen again',
    how: `Move the clock 2 minutes. API client, ${MOBILE}, Send as ${MOBILE_CLIENT}, GET /me/C-7: 200 with the tier and the points.`,
    done: profileProved,
  },
  ask(
    'Keeping a Sandbox value out of Production',
    'The address was typed into Production by hand during the night. What stops this from happening again?',
    [
      'A warning in the wiki that nobody may type into Production',
      'One property file per environment in Git, deployed only by the pipeline through the change gate, and a check in the pipeline that no Production file names a test host. Hand edits in Runtime Manager are for emergencies and are written back to Git',
      'Use the same address in all environments',
      'Remove the Sandbox environment',
    ],
    1,
    'People make mistakes at night, so the process must catch them: values per environment live in Git, the pipeline deploys them, and a check fails on a test host in a Production file.',
  ),
]

const apiId = (s) => partnerApi(s)?.id
export const partner = [
  {
    title: `Open the API instance of ${PARTNER}`,
    how: `API Manager, Production, ${PARTNER}. Read its policies and its SLA tiers: Gold 120, Silver 30 and Bronze 3 requests a minute.`,
    done: (s) => Boolean(apiId(s)) && seen(s, `api:${apiId(s)}`),
  },
  {
    title: `Read the answers of ${PARTNER}`,
    how: `Monitoring, Built-in dashboards, the API ${PARTNER} of Production. Look at the status codes: 429 next to 200, and which client the 429 belongs to.`,
    done: (s) => Boolean(apiId(s)) && seen(s, `dash:${apiId(s)}`),
  },
  ask(
    'Who is limited',
    `${PARTNER} answers 429 to ${PARTNER_CLIENT} and 200 to its other callers. The policy is Rate limiting SLA based, and the contract of ${PARTNER_CLIENT} is on a tier. What do you conclude?`,
    [
      'The policy is wrong for everybody',
      `The policy works as set. ${PARTNER_CLIENT} runs about 8 requests a minute, and its contract is on Bronze with 3 a minute since the renewal on Monday, so about 5 of 8 are refused. The cause is the tier of the contract`,
      'The backend of the partner API is slow',
      `${PARTNER_CLIENT} is under attack and must be blocked`,
    ],
    1,
    'A 429 from an SLA policy means the contract used its tier. It is the same policy for all callers, the tier is the difference. The mail of the partner says nothing changed on their side: what changed is the contract.',
  ),
  ask(
    'What to change',
    `Gold allows 120 a minute, Silver 30, Bronze 3. ${PARTNER_CLIENT} needs about 8 a minute and the tier before the renewal was Gold. What is the right change?`,
    [
      `Raise the Bronze tier to 120 a minute for all clients`,
      `Move the contract of ${PARTNER_CLIENT} back to Gold. A tier is an agreement with one client, and Gold needs the approval of the API owner, which is why the change is done on its contract and nowhere else`,
      'Remove the Rate limiting SLA based policy',
      'Tell the partner to send fewer requests',
    ],
    1,
    'Changing the shared tier would give every Bronze client 120 a minute, and removing the policy would take away the protection of the backend. The fix is as small as the cause: one contract.',
  ),
  {
    title: `Move ${PARTNER_CLIENT} to Gold`,
    how: `API Manager, Production, ${PARTNER}, Client Applications, ${PARTNER_CLIENT}: change the tier to Gold. The contract must be Approved at the end.`,
    done: (s) => Boolean(contractOf(s)) && tierFixed(s),
  },
  {
    title: 'See the quota errors stop',
    how: `Move the clock 3 minutes. Monitoring, Built-in dashboards, the API ${PARTNER}: the requests of ${PARTNER_CLIENT} are answered 200 and the last minutes show no 429.`,
    done: partnerProved,
  },
  ask(
    'Not finding out from the partner',
    'The partner wrote to you first. What would have told you before?',
    [
      'Nothing, partners always report first',
      'An alert on the share of 429 answers per client application, and a review of the tiers of the contracts against the real traffic when a contract is renewed',
      'An alert on the CPU of the gateway',
      'A daily mail with the number of all requests',
    ],
    1,
    'A client that gets refused is a customer who is down. Measure refusals per client, and compare the tier with the traffic whenever a contract changes.',
  ),
]
