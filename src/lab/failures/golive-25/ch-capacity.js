// Chapter 2 of go-live part 33: the peak of the flash sale on availability-prc-api (one replica of 0.1 vCore answers with 503)
// and the plan that the planner makes, which stays Pending because Production has no vCores left. Chained: the first fix shows
// the second cause.
import { ask, sawLogs } from '../../platform-kit.js'
import { AVAIL, ORD_PRC, RETURNS, STOREOPS } from './base.js'
import { PEAK } from './pkgs.js'
import { availConfig, availProved, availRunning, deployAlert, latched, loadFailed, loadPassed, oversizedSeen, roomMade, seen } from './checks.js'

export const capacity = [
  {
    title: 'Read the dashboard of availability-prc-api',
    how: `Monitoring, Built-in dashboards, ${AVAIL}. Time range: last hour. Read the response codes, the response time and the CPU: since 09:00 most answers are 503, the ones that succeed take seconds, and the CPU of the replica is at 100 percent.`,
    done: (s) => seen(s, `dash:${AVAIL}`),
  },
  sawLogs(AVAIL),
  ask(
    'Read the 503',
    `The log of ${AVAIL} says: Flow is unable to accept new events at this time. Error type MULE:FLOW_BACK_PRESSURE, 1 replica of 0.1 vCores at 100 percent CPU, about 90 percent of the requests of this minute got 503. What happens here?`,
    [
      'The flow of the app has a bug that the flash sale found, so the fix is a new release of the code with a corrected mapping',
      'The inventory System API behind it is down, and the app answers 503 for every request while it waits for the answer',
      'The replica takes the requests that its CPU can serve and refuses the rest with backpressure. The traffic of the sale is far above the capacity of one replica of 0.1 vCore, so the app needs more capacity, not a different flow',
      'The ingress of the shared space limits every app to 100 requests a minute, and the sale passed the limit of the space',
    ],
    2,
    'Backpressure is the runtime saying that its CPU is used up: it queues what it can and refuses the rest, and the answers that succeed get slow before the refusals start. A bug would show the same error at a low load, and a downstream that is down would show a connectivity error, not FLOW_BACK_PRESSURE.',
  ),
  ask(
    'Slow before refused',
    'On the dashboard the response time of the answers that succeed grew from about 100 ms to several seconds before most requests turned into 503. Why does the time grow first?',
    [
      'The network between the web shop and the app got slower at 09:00, and the refusals came when the connections ran out',
      'The database of the inventory answers slower under the load, and every replica waits for it for the same time',
      'The garbage collector of the JVM pauses longer as the sale goes on, and the pauses end the connections that wait',
      'The requests queue for the CPU as the load nears the capacity of the replica, so each one waits longer. Above the capacity the listener refuses what it cannot queue. A rising p95 is the early warning of a missing capacity, and the 503 are the late one',
    ],
    3,
    'The queue for the CPU grows fast near the capacity, so the response time is the first number to move and the share of 503 the last. An alert on the response time or the CPU of every API finds the shortage before the customers get refused, and a downstream or network cause would not make the refusals say backpressure.',
  ),
  {
    title: 'Open the capacity planner',
    how: `Capacity planner from the menu under Lab tools. Choose ${AVAIL}. The planner fills the cost of a request (36 ms of CPU, 6 KB) from the app. Set Expected requests a minute at peak to ${PEAK}.`,
    done: (s) => Boolean(s.seen.capacity),
  },
  {
    title: 'Load test the size of today',
    how: `In the planner click Run load test with ${PEAK} requests a minute. It sends the peak for 10 lab minutes. Read the result: the replica cannot take it, a share of the requests is rejected with 503 and the p95 is far above a second.`,
    done: loadFailed,
  },
  ask(
    'Which plan fits',
    `The planner lists the options for ${PEAK} requests a minute. 2 replicas of 0.5 vCore show peak CPU of 70 percent and N+1 No. 8 replicas of 0.2 vCore show a p95 of 700 ms. 4 replicas of 0.5 vCore (2 vCores) show peak CPU of 50 percent, N+1 Yes and a p95 of 260 ms. Which plan do you choose, and why?`,
    [
      '2 replicas of 0.5 vCore, because it is the cheapest that has CPU close to the target, and a replica that fails will be replaced quickly by the platform',
      '1 replica of 4 vCores, because one big replica needs no round robin, and every request has all the CPU of the app',
      '8 replicas of 0.2 vCore, because it costs the least of the plans that survive the loss of one replica, and a p95 of 700 ms is fine for an availability check',
      '4 replicas of 0.5 vCore: peak CPU under 70 percent, and with one replica down the other three still carry the peak without rejects and under 90 percent CPU, at a price of 2 vCores',
    ],
    3,
    'A plan is chosen by the three numbers of the planner: peak CPU under 70 percent, N+1 (the loss of one replica leaves enough), and the response time. One big replica has no N+1, and 2 replicas of 0.5 reach 70 percent CPU with no room for a failure. Many small replicas have a high p95 because each one has little CPU for a request.',
  ),
  {
    title: 'Apply the plan',
    how: `In the planner pick the row 4 replicas of 0.5 vCores (Fits, N+1 Yes) and click Apply to app. The same is Runtime Manager, Production, ${AVAIL}, Settings, Runtime: Replica size 0.5 vCores, Replica Count 4, Apply Changes. It goes through the change of the day, as a rolling update.`,
    done: availConfig,
  },
  {
    title: 'Read why the plan waits',
    how: `Runtime Manager, Production, ${AVAIL}, Dashboard. The status is Pending and the note says Not enough vCores, with what the other apps of Production use. The list of Applications shows the vCores of Production in use, and Configuration history shows the new config with the result Pending. The old replica goes on serving.`,
    done: (s) => seen(s, `replicas:${AVAIL}`) && (latched(s, 'pending') || availRunning(s)),
  },
  ask(
    'What Pending means',
    `${AVAIL} is Pending: Not enough vCores. This configuration needs 2 vCores (4 x 0.5). The other applications of Production use 9.8 of the 11 vCores allocated to it, so 1.2 are left. What is going on, and what does the old replica do?`,
    [
      'The deployment is queued behind the other deployments of the platform and starts in its turn, in a few minutes, with no change on your side',
      'The new configuration needs 2 vCores, and Production has only 1.2 for this app. It waits, and the old replica of 0.1 vCore goes on serving the sale, still overloaded, until vCores come free and the new replicas start by themselves',
      'The change window has ended, so the platform holds the deployment until the next window opens tomorrow',
      'The platform stopped the old replica to free its vCores and waits for the new ones, so the app has no replica and answers 503 to everybody',
    ],
    1,
    'An environment spends the vCores that were allocated to it, and a deployment that needs more than what is left waits as Pending. The configuration that runs keeps serving, which is why the sale sees no change at all. Nothing in the queue or the window explains a message that names vCores.',
  ),
  {
    title: 'Read the vCores of the subscription',
    how: 'Access Management from the console menu, Subscription. Read the subscription (18 vCores in all), the allocation of Production and of Sandbox, and what each one uses and has available.',
    done: (s) => Boolean(s.seen['access:subscription']),
  },
  ask(
    'Where to find the vCores',
    'Production has 1.1 vCores free of 11, and the plan needs 1.9 more. Which move comes first?',
    [
      'Stop a few apps of Production that the sale does not need, such as the export apps, so their vCores come free until the sale is over',
      'Ask for more vCores in the subscription, since the allocation of Production is the problem and a larger allocation is the only change that costs nothing in the apps',
      'Find the apps whose replicas are larger than their load needs, such as the leftovers of a load test, and shrink them. Moving vCores from Sandbox is possible only for what Sandbox does not use, and buying more is a decision with a price',
      'Scale the other apps of Production to 0.1 vCore and one replica, so that every app has the same small size and the rest goes to the availability API',
    ],
    2,
    'The vCores are a budget and the first source is waste: replicas that were scaled for a test and never scaled back. The subscription is a fixed total, so vCores for Production come out of Sandbox, and only the part that Sandbox does not use. Stopping live apps trades one outage for another, and shrinking every app blindly breaks the ones that carry load.',
  ),
  {
    title: 'Find the oversized apps',
    how: `Runtime Manager, Production, open ${ORD_PRC}, ${RETURNS} and ${STOREOPS}, Dashboard. Compare the size in the Replicas table (0.5 vCores each, 4, 3 and 2 replicas) with the CPU of the replicas, which is a few percent. They keep the sizes of the load test of last Monday.`,
    done: oversizedSeen,
  },
  {
    title: 'Make room for the plan',
    how: `Shrink what carries no load: for example ${ORD_PRC}, Settings, Runtime: Replica Count 2 and Replica size 0.2 vCores, Apply Changes, frees 1.6 vCores. Or take vCores from Sandbox: Access Management, Subscription, change the allocation and Save allocation (Sandbox cannot go below what it uses). Do not stop or delete an app. Move the clock 1 minute: the plan starts by itself.`,
    done: roomMade,
  },
  {
    title: 'Prove the plan with a load test',
    how: `Capacity planner, ${AVAIL}, ${PEAK} requests a minute, Run load test again. The result for the new configuration needs 0 rejected and a p95 under 500 ms.`,
    done: loadPassed,
  },
  {
    title: 'Watch the answers of the sale',
    how: `Move the clock 5 minutes. Monitoring, Built-in dashboards, ${AVAIL}: the answers of the sale are 200, the response time is far below a second and the CPU of the replicas is under 70 percent.`,
    done: availProved,
  },
  ask(
    'Sizes that are looked at',
    'The vCores of the leftovers were found by hand while the sale was running. Which routine keeps the sizes honest?',
    [
      'A rule that no app may use more than 0.5 vCore in Production, so that a leftover can never become large enough to matter',
      'A yearly review of the invoice of the subscription by finance, since the number of vCores in use is on the invoice',
      'A scale back step in every load test plan, a review of the sizes against 14 days of CPU and heap before each sale, and a single owner of the allocation of each environment',
      'Moving every load test to Production, where the vCores are meant to be spent, so that Sandbox keeps room for the release candidates',
    ],
    2,
    'A size is a decision that needs a date to be looked at again: after a test, before a sale and after a release. Real CPU and heap of two weeks say what an app needs. A fixed cap breaks the apps that need more, and an invoice shows the total but not the apps.',
  ),
  {
    title: 'Alert on deployments that wait',
    how: 'Runtime Manager, Alerts, the + button. Name: Deployment failed or pending. Applications: All applications, Condition: Deployment failure, Recipients: ops@brightmart.example. Submit. A deployment that stays Pending for lack of vCores sends this mail too, so the next one is read in the minute it happens.',
    done: deployAlert,
  },
]
