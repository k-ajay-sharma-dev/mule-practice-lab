// Chapters 5 and 6 of go-live part 31: access and the pipeline (a team that lost a permission, a connected app whose scopes
// were cut), and a bad release that is rolled back.
import { ask, sawLogs } from '../../platform-kit.js'
import { CARR, CHANGE, CICD, CI_PROJECT, INES, SHIP, TRACK_PATH, WEB, WEB_CLIENT } from './base.js'
import { answered, inesCan, inesProved, pipelineGreen, rolledBack, scopesBack, seen, trackingProved } from './checks.js'

export const access = [
  {
    title: 'Find the denied deploy in the audit log',
    how: `Access Management, Audit Logs. Compare the line of ${INES} that was denied at 09:06 with the lines of the day before: a Revoke of the role Runtime Manager Developer from the team Brightmart Integration for Production.`,
    done: (s) => seen(s, 'access:audit'),
  },
  {
    title: 'Read the permissions of Ines',
    how: `Access Management, Users, ${INES}, Permissions. The matrix shows each permission per business group and environment, and where it comes from.`,
    done: (s) => seen(s, 'access:users'),
  },
  ask(
    'Why Sandbox works and Production does not',
    `Ines gets 403 when she deploys ${CARR} to Production and succeeds in Sandbox. She has Runtime Manager Developer in Sandbox from the team Brightmart Integration. What is the cause?`,
    [
      'Production needs a second login with a one time code, and Ines has not done it today, so the console treats her as a reader there',
      'Runtime Manager permissions are given per environment. The review of yesterday removed Runtime Manager Developer for Production from the team and left Viewer, so Ines can look at the apps there and cannot deploy',
      'The business group of Ines is wrong, so her deploys count for another group, whose Production environment she has never been given',
      'The app is locked in Production by the change board, and only the release manager can deploy to it while the lock of the change is on',
    ],
    1,
    'The same user can deploy in Sandbox and only read in Production, which is often what you want. The audit log shows who changed the grant and when, and the permission matrix shows the result. Nothing is wrong with the account or the group of Ines, and a lock would show on the app.',
  ),
  {
    title: 'Give the release team its right back, through the team',
    how: `Access Management, Teams, Brightmart Integration, Permissions: add Manage Applications, Create Applications and Read Applications for business group Ecommerce and environment Production, or the role Runtime Manager Developer for Production. Give nothing to ${INES} herself, and no administrator role.`,
    done: inesCan,
  },
  {
    title: 'Check that Ines can deploy to Production',
    how: `Access Management, Users, ${INES}. Under Check access (lab tool) pick Manage Applications, Ecommerce and Production and press Check access. It answers Allowed, and the audit log has a new line.`,
    done: inesProved,
  },
  ask(
    'A review that does not break a release',
    'The quarterly review was right to look at who can deploy to Production, and the removal still stopped a release. What makes the next review safe?',
    [
      'No review at all, since a permission that was granted once should stay for good, so that no release is ever stopped by a removal',
      'The review lists the teams and the releases they own, checks a removal against the release calendar and the on-call list, runs through a ticket with a way back written in it, and reads the audit log before and after',
      'Give Organization Administrator to the release team, so that no review can ever take a right from it and no release is ever refused',
      'Let each person keep a direct permission as well as the team, so that a change to the team never reaches the person and her deploys go on',
    ],
    1,
    'Least privilege is the goal, and a removal is a change like any other. A review that checks who needs the permission this week, with a way back, finds the unused grants without stopping a release. An administrator role is the opposite of the goal, and direct permissions drift apart from the teams.',
  ),
  // ---- the pipeline
  {
    title: 'Read the failed run of the pipeline',
    how: `Access Management, CI pipeline (lab tool). Open the last run of the release workflow of ${CI_PROJECT}: it gets a token, and the deploy step ends with 403 Forbidden. Read the line of the error and the call it names.`,
    done: (s) => seen(s, 'access:ci'),
  },
  ask(
    'What the 403 of the deploy says',
    `The run logs in with the connected app ${CICD} and gets an access token, and then the deploy to Production answers 403 Forbidden on POST .../deployments. What does this tell you?`,
    [
      'The secret of the connected app is wrong, so the token is refused, and the deploy step of the pipeline reports the refusal as 403',
      'The login worked, because the run holds a token. A scope for deploying to Production was taken from the app, and a wrong secret would stop at the token request with 401',
      'The token endpoint of Anypoint is down, so the run goes on with an old token from its cache that no longer allows deployments',
      'The workflow file of GitHub changed in the night, so the run calls another environment than before and is not allowed there',
    ],
    1,
    '401 means the identity is not accepted, 403 means it is known and not allowed. The run shows both steps, so the first line that fails tells you which one it is. Compare the scopes of the connected app with what the pipeline needs.',
  ),
  {
    title: 'Compare the scopes with the audit log',
    how: `Access Management, Connected Apps, ${CICD}, Scopes. Compare them with the Audit Logs: a clean-up at 08:40 took Runtime Manager: Manage Applications for Production from the app. Sandbox and the rest are still there.`,
    done: (s) => seen(s, 'access:connected-apps') && seen(s, 'access:audit'),
  },
  {
    title: 'Give the connected app its scope back',
    how: `Access Management, Connected Apps, ${CICD}, Add Scopes: Runtime Manager: Manage Applications for business group Ecommerce, environment Production. Add nothing else: no Organization Administrator, no other business group.`,
    done: scopesBack,
  },
  {
    title: 'Run the pipeline again',
    how: 'CI pipeline (lab tool), Run pipeline. The log shows the token request, the deploy to Sandbox and to Production in Ecommerce, then BUILD SUCCESS.',
    done: pipelineGreen,
  },
  ask(
    'Scopes of a pipeline',
    'The scopes were cut by a clean-up of unused permissions of connected apps. How do you protect a pipeline from the next clean-up?',
    [
      'Give the connected app every scope of every business group, so that a clean-up cannot cut anything the pipeline needs in the future',
      'Keep what each pipeline needs in a file, review a clean-up against it, and run the pipeline on a schedule to a test target, so a missing scope turns a run red before a release',
      'Use the login of a person for the pipeline, which has all the rights of that person and cannot be cleaned up like a scope of an app',
      'Stop all clean-ups of connected apps for good, because a removed scope is always an outage for somebody and never a gain',
    ],
    1,
    'A pipeline that only runs at release time finds a broken permission on the worst day. A scheduled run to a test target, and a file that says what each app needs, turn the clean-up into a reviewed change. The answer is least privilege with a test, not more privilege, and a person login leaves with the person.',
  ),
]

export const release = [
  {
    title: 'See the tracking fail yourself',
    how: `API client, Production, ${WEB}, GET ${TRACK_PATH}, Send as ${WEB_CLIENT}. The answer is 502. Note the X-Correlation-ID of the answer.`,
    done: (s) => answered(s, WEB, 502, 'GET', /\/tracking$/),
  },
  sawLogs(SHIP),
  {
    title: 'Read the history of shipments-prc-api',
    how: `Runtime Manager, Production, ${SHIP}, Configuration history. Compare the file of Config 1 with the file of Config 2: 1.5.2 and 1.6.0. The errors in Monitoring start at the minute of 1.6.0.`,
    done: (s) => seen(s, `history:${SHIP}`),
  },
  ask(
    'What the new release broke',
    `The error block of ${SHIP} says Cannot coerce Null (null) to String while evaluating payload.carrier.trackingNumber, and says that carriers-sys-api answered 200 with the field trackingId. Which part is wrong?`,
    [
      'carriers-sys-api, because it answers 200 with a field called trackingId, which is a different name than the contract of the Process API says',
      `Release 1.6.0 of ${SHIP}: it reads a field that the carriers System API never sent, so every call that reaches the mapping fails, while the System API did its work and answered 200`,
      `${WEB}, because it shows the error to the customer and so it is the app that fails the tracking page`,
      'The network between the two apps, because a call that fails at the mapping looks like a call that was cut',
    ],
    1,
    'A version change breaks a consumer when the contract between the layers moved on one side only. The error sits in the mapping of the new version, the lines before it show the calls that worked, and the older version read trackingId. The Experience API only passes the error on, and a network cut would show a connectivity error, not a coercion.',
  ),
  ask(
    'Roll back or fix forward',
    'The fix is a one word change in the mapping, and it needs a build, a review and a release window. It is 09:30 and the tracking page is down for every customer. What do you do first?',
    [
      'Edit the DataWeave in Production by hand, since a one word change is the quickest way to stop the damage',
      'Go back to 1.5.2 with the configuration history of Runtime Manager, then fix the mapping in the repository and release it the normal way',
      'Scale the app to 3 replicas, so that at least one replica may answer the tracking calls correctly',
      'Delete the app and deploy it again, because a new deployment starts every replica with a clean state',
    ],
    1,
    'When a release breaks Production the first goal is to stop the damage, with the smallest and best known move. The history of Runtime Manager deploys an earlier file with its own properties as a new configuration. Fix forward when the fix is small and already tested. A hand edit in Production is neither, and more replicas run the same mapping.',
  ),
  {
    title: 'Roll back to the release that worked',
    how: `Runtime Manager, Production, ${SHIP}, Configuration history: in the row of Config 1 (1.5.2) press Deploy. It becomes a new configuration with the file and the properties of config 1. The emergency change ${CHANGE} covers the app. The rolling update keeps the old replica serving until the new one is ready.`,
    done: rolledBack,
  },
  {
    title: 'Check the tracking again',
    how: `Move the clock 4 minutes. The traffic of the web shop is answered 200 again, and the API client, ${WEB}, GET ${TRACK_PATH}, Send as ${WEB_CLIENT} gives the tracking of the parcel. The alert of ${SHIP} clears.`,
    done: trackingProved,
  },
  ask(
    'A release that can be tried first',
    'The release had passed its tests, and still broke a route that only the consumers use. Which way of releasing shows the break before every customer sees it?',
    [
      'A rolling update of all replicas at once, then watching the error rate of the dashboard for an hour and going back if it climbs',
      'A canary or blue/green release: the new version takes a small share or runs next to the old one, a contract test of the consumers and the error rate decide, and the way back is a switch',
      'A longer test period in Sandbox with the same data as Production, and no further checks there, since a test that passed proves the release',
      'Release only on Friday evening, when few customers are on the site and the team is still at work, so that a failure costs less',
    ],
    1,
    'A consumer test and a small first share catch what a unit test cannot see: what the others read from the answer. Blue/green and canary keep the old version warm, so the way back is a switch, and a contract test fails the build when a field that a consumer reads moves. A quiet hour reduces the cost of a failure, it does not find it.',
  ),
]
