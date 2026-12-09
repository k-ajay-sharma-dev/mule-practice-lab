// Chapters 9 and 10 of go-live part 20: the logs that stopped (a rotated HEC token, then a log4j2.xml with another index) and the
// snapshot job that was paused. The logs of three apps and the schedule of a System API are the evidence.
import { ask, sawLogs } from '../../platform-kit.js'
import { DW_APP, DW_FLOW, HEC_TOKEN, LOGGED, NOTIFY, WEB, WEB_CLIENT } from './base.js'
import { dwEnabled, dwRan, log4jFixed, refusalAlert, seen, STUDIO, tokenFixed, traced } from './checks.js'

export const splunk = [
  {
    title: 'Search Splunk for the newest events',
    how: 'Splunk from the console menu, Search. Run index=mule with the time picker on Last 24 hours. Note the time of the newest event and which apps wrote it. Operations says nothing came in after 03:00.',
    done: (s) => seen(s, 'splunk:search'),
  },
  {
    title: 'Ask Splunk what it refuses',
    how: `Splunk, Settings, Data inputs, HTTP Event Collector: read the token ${HEC_TOKEN}. Then search index=_internal sourcetype=splunkd HttpInputDataHandler over Last 60 minutes: each refused request names a reason and a reply code.`,
    done: (s) => seen(s, 'splunk:hec') && seen(s, 'splunk:internal'),
  },
  ask(
    'What the refusal says',
    `Splunk answers the three apps with parsing_err="Invalid token", reply=4. The index mule is enabled, HEC is on, and the token ${HEC_TOKEN} is enabled. What is the cause?`,
    [
      'The index mule is disabled: that would give Incorrect index, reply 7',
      'HEC is switched off globally: the connection would be refused before any answer',
      `The token ${HEC_TOKEN} got a new value at 03:00, and the apps still send the old one. Splunk finds no token with that value, so it refuses every request, and the apps work as before`,
      'The token is disabled: that would give Token disabled, reply 1',
    ],
    2,
    'Each answer of HEC has its own code. Invalid token, reply 4, means that no token has the value that came in the header. The page of the tokens shows the new value, and the Security team wrote the time of the change. Runtime Manager still shows the logs, because the CloudHub appender does not depend on Splunk.',
  ),
  {
    title: 'Give the three apps the new token',
    how: `Runtime Manager, one app after the other: ${LOGGED.join(', ')}. Settings, Properties: the protected property splunk.hec.token gets the value of ${HEC_TOKEN} from the page of the tokens in Splunk (type it again, the value is hidden). Apply Changes. The emergency change covers the three apps.`,
    done: tokenFixed,
  },
  {
    title: 'Send an order and look again',
    how: `API client, Production, ${WEB}, Send as ${WEB_CLIENT}, POST /checkout with the body below. Move the clock 2 minutes. In Splunk search index=mule over Last 15 minutes: which apps send events now? Then search index=_internal HttpInputDataHandler again and read the reply code.`,
    code: '{"orderId":"O-7752","cartId":"K-61","customerId":"C-7","payment":"card","lines":[{"sku":"H-100","qty":1}]}',
    done: (s) => tokenFixed(s) && (s.lastCalls ?? []).some((c) => c.app === WEB && c.env === 'Production' && c.method === 'POST' && /checkout/.test(c.path) && c.status === 201) && seen(s, 'splunk:search'),
  },
  ask(
    'Why one app is still silent',
    `${WEB} and orders-prc-api send events again, but ${NOTIFY} does not, and HEC now answers it with Incorrect index, reply 7. The token is the same for all three. What does this tell you?`,
    [
      `The token of ${NOTIFY} is wrong again`,
      'Splunk is slow and drops the events of one app',
      `The log4j2.xml of ${NOTIFY} names an index that the token does not allow: the query string of its Http appender has another index, which came with the release of 05:10. The token passes, the index check refuses`,
      'The Async buffer of the app is full',
    ],
    2,
    'The reply code changed from 4 to 7, so the token check passes and the index check fails. A token lists the indexes it may write, and the url of the appender can override the default index, so a file with another index is refused. A full buffer drops events without any answer of HEC.',
  ),
  { ...STUDIO.steps[0].step },
  {
    title: 'Put the corrected file into Production',
    how: `Splunk, In the Mule app, ${NOTIFY} in Production: Insert template with the index mule (it has the Async wrapper and the CLOUDHUB appender), keep Disable CloudHub logs ticked, Redeploy. It is the same file that the project holds now.`,
    done: log4jFixed,
  },
  {
    title: 'Follow one order by its correlation ID',
    how: `API client, Production, ${WEB}, Send as ${WEB_CLIENT}, POST /checkout again and note the X-Correlation-ID of the answer. Move the clock 2 minutes. Splunk, Search: index=mule correlationId=<the ID>, Last 15 minutes. The events of ${LOGGED.join(', ')} carry the same ID.`,
    done: traced,
  },
  {
    title: 'Alert on refusals of Splunk',
    how: 'Splunk, Alerts, New Alert: search index=_internal sourcetype=splunkd HttpInputDataHandler, run every 5 minutes over the last 5 minutes, trigger when the number of results is greater than 0, send to ops@brightmart.example. Save. The refusals ran for hours because only a search of a person showed them.',
    done: refusalAlert,
  },
  ask(
    'Rotating a token that many apps hold',
    'Security rotates the HEC token on a plan. Three apps had the old value, and one file had another index. How is a token rotated without a gap in the logs?',
    [
      'Never rotate tokens, a token has no expiry',
      'Keep the token in each log4j2.xml, so a rotation is one release of the file',
      'Disable the old token at the moment the new one is made, so no app can send with it',
      'Announce the rotation, create the new token and let both work for a window, move every app by its protected property, and disable the old one after Splunk shows no request with it. Keep the index in the template of the project and alert on refusals',
    ],
    3,
    'Two tokens for a window give every app time to change, and a protected property changes without a new build. A token in a file travels with the jar and cannot be changed per environment. Disabling the old one at once is what stopped the logs here. The alert on refusals is the net under a plan that goes wrong.',
  ),
]

export const scheduler = [
  {
    title: 'Look at the schedules of the snapshot app',
    how: `Runtime Manager, Applications, ${DW_APP}, Schedules. Read the column for enabled, and the time of the last run. The application itself is Running.`,
    done: (s) => seen(s, `schedules:${DW_APP}`),
  },
  { ...sawLogs(DW_APP), how: `Runtime Manager, Applications, ${DW_APP}, Logs. Look for an error or a warning of the last days.` },
  ask(
    'No error and no data',
    `${DW_APP} is Running, its log has no error and no alert fired, and the stock levels in Snowflake are from Thursday. What explains it?`,
    [
      'The app crashed and restarts in a loop',
      'Snowflake refuses the login, which would log an error each run',
      'The cron expression is wrong, which would show in the schedule',
      `The schedule of ${DW_FLOW} is switched off: no run starts, so there is nothing to log and nothing to count as an error. Running only says that the replica is up`,
    ],
    3,
    'A paused schedule is silent by design. An error alert counts failed runs, and a run that never starts is not a failed run. The schedule page shows enabled No and the last run of Thursday, and the log has no line after it.',
  ),
  {
    title: 'Switch the schedule on again',
    how: `Runtime Manager, ${DW_APP}, Schedules, ${DW_FLOW}: select it and switch it on, or edit it and tick Enabled. Keep the interval of 15 minutes.`,
    done: dwEnabled,
  },
  {
    title: 'See the snapshot load',
    how: `Move the clock 16 minutes. The log of ${DW_APP} loads the stock snapshot, and the schedule page shows a last run of today with the result OK.`,
    done: dwRan,
  },
  ask(
    'Catching a silent stop',
    'A paused schedule gave no error for five days. What would have told a person on the first day?',
    [
      'An alert on the error count of the app',
      'A check on the result: an alert when the data has not changed for twice its interval, for example a watchdog that looks at the last load time in Snowflake. A pause also needs an owner and an end date in the change that paused it',
      'More replicas for the app',
      'A longer retention of the logs',
    ],
    1,
    'An error alert watches for failures, and nothing fails when nothing runs. An alert on the freshness of the data, or on the missing heartbeat, watches the result, and a pause with an owner and an end date turns a forgotten switch into a task.',
  ),
]
