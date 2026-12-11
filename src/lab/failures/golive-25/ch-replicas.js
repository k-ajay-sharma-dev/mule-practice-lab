// Chapter 1 of go-live part 33: the replicas of orders-sys-api. The app runs on three replicas and shows Running. One replica
// is in CrashLoopBackOff (the pools of the replicas need more connections than the login allows). The fix of the pools shows
// the second cause: a replica sits on a node whose DNS resolver is down.
import { ask, sawLogs } from '../../platform-kit.js'
import { BAD_NODE, ORD_SYS } from './base.js'
import { badNodeSeen, errorAlert, latched, nodeFixed, ordersProved, ordersReady, poolFixed, replicaAlert, seen } from './checks.js'

const DB = 'the orders database'

export const replicas = [
  {
    title: 'Open the replicas of orders-sys-api',
    how: `Runtime Manager, Production, ${ORD_SYS}, Dashboard. The heading of the Replicas table says how many replicas are ready. Read the columns Status, Ready, Restarts, Node and Requests of each replica.`,
    done: (s) => seen(s, `replicas:${ORD_SYS}`),
  },
  sawLogs(ORD_SYS),
  ask(
    'Running, and not ready',
    `Runtime Manager shows ${ORD_SYS} as Running with 3 replicas. In the table two replicas are Running with Ready 1/1, and the third is CrashLoopBackOff with Ready 0/1 and a restart count in the eighties. What does that mean for the app?`,
    [
      'Nothing for the customers: CrashLoopBackOff is the normal state of a spare replica, and the app is Running as long as one replica answers',
      'The app answers with the two replicas that are ready, the ingress sends nothing to the third one, so it has two thirds of the capacity it was sized for, and the status Running hides it',
      'The whole app is down: CrashLoopBackOff of one replica stops the ingress, so every request gets 503 until the replica is ready',
      'The rolling update of the night is still going on: the restarts are the platform replacing old replicas one by one, and it ends by itself',
    ],
    1,
    'Running is the status of the deployment, not of every replica. A replica that is not ready gets no traffic, and a CrashLoopBackOff replica is started again and fails again, with a longer pause each time. The restart count and the Ready column are the evidence. A rolling update would show new and old replicas, not one replica that keeps failing.',
  ),
  ask(
    'Why the third replica cannot start',
    `The log of the third replica says: HikariPool-1 failed at start: Could not connect because the maximum number of '50' user connections has already been reached (SQL Server error 17809). The app has the property db.pool.max 20. What is the cause?`,
    [
      'The password of the database user is wrong on the third replica, so the login is refused and the pool cannot be created',
      'The third replica runs out of heap while it fills its pool, the container is killed, and the platform starts it again',
      'Each replica opens its own pool of 20 connections to the same login. Two replicas hold 40, the third needs 20 more and the login allows 50 in all',
      `${DB} is down at night, and the third replica is the only one that tried to connect while it was down`,
    ],
    2,
    'The error names the limit: 17809 is reached when the connections of a login are used up. A wrong password would be Login failed (18456), a full heap would be OutOfMemoryError or OOMKilled, and a database that is down would time out for every replica. A pool is per replica, so the connections of an app are the pool times the replicas, and the scale-out of the night multiplied them by three.',
  ),
  {
    title: 'Restart the app to see if it helps',
    how: `Runtime Manager, Production, ${ORD_SYS}, Restart (button at the top). Move the clock 6 minutes and open the Dashboard again: the third replica is still CrashLoopBackOff and the restarts go on counting. A restart starts the same replicas with the same properties.`,
    done: (s) => latched(s, 'restarted'),
  },
  ask(
    'Why the restart did not help',
    'After the restart the third replica is still in CrashLoopBackOff. Why does a restart not fix it?',
    [
      'Restart in Runtime Manager only restarts the first replica, so the third one is never touched',
      'A restart takes the platform about an hour to finish, so the replica has not had its turn yet',
      'The restart starts the same replicas with the same configuration. The pools are still 20 each, the login still allows 50 and the third replica finds no connections again',
      'The platform blocks a restart while a replica is in CrashLoopBackOff, so the button does nothing',
    ],
    2,
    'A restart changes nothing about the cause. The properties, the size and the number of replicas are the same, so each replica opens its pool again and the third one fails the same way. The cause is a setting, and a setting is changed with Apply Changes.',
  ),
  {
    title: 'Size the pools for the replicas',
    how: `Runtime Manager, Production, ${ORD_SYS}, Settings, Properties: db.pool.max to 10 (any value from 5 up that keeps the replicas times the pool under 50 works). Keep Replica Count at 3: the sale needs the capacity of three. Apply Changes.`,
    done: poolFixed,
  },
  ask(
    'Which pool size is right',
    'Three replicas with a pool of 16 use 48 of the 50 connections. Why is a pool of 10 the safer choice for a rolling update of this app?',
    [
      'A smaller pool answers faster, because fewer connections mean less work for the database for each request',
      'A pool of 10 is the default of the driver, and a default can never run out of connections',
      'The connections do not matter: the login allows 50 for each replica, so the number only changes how long a request waits',
      'During a rolling update the new replicas start while the old ones still run, so for a while there are more replicas than three. With 16 each, a fourth replica needs 16 more than the login has left, and the update fails the way the scale-out did',
    ],
    3,
    'The connections that an app can hold are the pool times the replicas that exist at that moment, and during an update that is more than the number you set. Leave room for one extra replica and for the other users of the login, and set an alert on the connection count of the database.',
  ),
  {
    title: 'Read the replicas again',
    how: `Runtime Manager, ${ORD_SYS}, Dashboard. The table now says 3 of 3 ready, every replica is Running with Ready 1/1, and the new replicas start with 0 restarts.`,
    done: ordersReady,
  },
  {
    title: 'Watch the requests of the replicas',
    how: `Move the clock 4 minutes. Monitoring, Built-in dashboards, ${ORD_SYS}: the chart of the response codes shows a few 502 answers, and all three replicas are ready. Then open the Logs of ${ORD_SYS} and search for UnknownHost: one replica writes the errors.`,
    done: badNodeSeen,
  },
  ask(
    'Why one replica in three fails',
    `One replica answers 502 for its share of the requests. Its log says UnknownHostException for oms.brightmart.lab and names its node, ${BAD_NODE}. The other two replicas resolve the same name. What is the cause?`,
    [
      'The property of the OMS host is wrong, and only the replicas that started first read the old value of it',
      'The OMS server is overloaded, and a third of the requests of any replica run into its limit',
      'The login of the database is used up again, because the new pool of 10 is still too large for the connections that are left',
      'The replica was placed on a node whose DNS resolver does not answer. The name resolves on the other nodes, so only this replica fails, and a restart keeps the replica on the same node',
    ],
    3,
    'A failure of one replica out of three, with the same app, the same properties and the same name that resolves elsewhere, points to the place where that replica runs: here a node with a broken resolver. A wrong property would fail every replica, and an overloaded OMS would not name a host that cannot be resolved. The Node column and the replica in the log line tie the error to the node.',
  ),
  {
    title: 'Start new replicas on new nodes',
    how: `Runtime Manager, ${ORD_SYS}, Settings: change nothing and press Apply Changes. A new configuration starts new replicas with new names, and the platform places them on nodes again. A restart, or a change of the Replica Count only, keeps the replica and its node.`,
    done: (s) => poolFixed(s) && nodeFixed(s) && latched(s, 'badNode'),
  },
  {
    title: 'Prove that all three replicas answer',
    how: `Move the clock 6 minutes. Dashboard of ${ORD_SYS}: three replicas Running and ready, each one with Requests above 0, and the dashboard of Monitoring shows no new 502.`,
    done: ordersProved,
  },
  ask(
    'Seeing it before the sale does',
    'Nobody was told about a replica in CrashLoopBackOff for seven hours, and the 502 answers of the second cause were found by a load test. Which alerts find both within minutes?',
    [
      'A CPU alert on every app at 90 percent, because a replica that does not start keeps its CPU at 100 percent until it is ready',
      'An alert on Deployment success for every app, because a deployment that leaves a replica not ready never sends the mail of success',
      'The condition Replica not ready in Runtime Manager for all apps of Production, and a Monitoring alert on Message Error Count of the app, since a 502 is a failed message',
      'A weekly look at the Runtime Manager list by the team lead, since the status column shows a replica that has failed',
    ],
    2,
    'The status Running does not say anything about each replica, and a replica that is not ready adds no errors and no CPU. The condition Replica not ready watches the one fact that is missing, and the error count of the app finds the replica that answers with 5xx. A weekly look at a column that says Running finds nothing.',
  ),
  {
    title: 'Alert on replicas that are not ready',
    how: 'Runtime Manager, Alerts, the + button (Create a new alert). Name: Replica not ready. Applications: All applications, Condition: Replica not ready, Recipients: ops@brightmart.example. Submit. The alert is active in Production.',
    done: replicaAlert,
  },
  {
    title: 'Alert on the errors of orders-sys-api',
    how: `Monitoring, Alerts, Create Alert. Resource Type Application, Resource Name ${ORD_SYS}, Metric Message Error Count, Threshold Above 0 for the last 1 consecutive minutes, Recipients ops@brightmart.example. Create Alert. Environment: Production.`,
    done: errorAlert,
  },
]
