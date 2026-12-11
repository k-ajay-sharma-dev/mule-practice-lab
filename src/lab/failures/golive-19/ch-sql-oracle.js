// Chapters 1 to 3 of go-live part 27: the order history on SQL Server (a password that was rotated in the vault only), and the
// carrier events on Oracle (a user that a forgotten copy of the app locks, then a reporting session that holds a row while the
// pool of the app has no query timeout). Evidence is in the logs of the apps, the Key Vault, and the Oracle console.
import { ask, sawLogs } from '../../platform-kit.js'
import { CE, LEGACY, ORA, ORA_USER, OH, SECRET, VAULT } from './base.js'
import { accountBack, blockerGone, carrierProved, historyFixed, historyProved, hung, legacyStopped, seen, timeoutBack, unlocked } from './checks.js'

export const sql = [
  sawLogs(OH),
  ask(
    'What the log of the history sync says',
    `Every five minutes the log of ${OH} reads the secret ${SECRET} from the vault without a problem, and then says: Login failed for user svc_order_history. What does this tell you?`,
    [
      'The Key Vault refused the app, so it never reached the database',
      'The vault answered and gave a password, and SQL Server does not accept it: the password the app sends and the password of the login are not the same since the night',
      'SQL Server is down and must be restarted',
      'The app registration lost its client secret',
    ],
    1,
    'A refused vault gives 401 or 403 before any database call, and a database that is down gives a connection error. Login failed is an answer of SQL Server: it is up, it looked at the password and said no.',
  ),
  {
    title: 'Read the versions of the secret',
    how: `Azure Key Vault from the console menu, ${VAULT}, Secrets, ${SECRET}. Read the versions: who created each one and when, and which one is current. The Activity log of the vault shows the reads of the app.`,
    done: (s) => seen(s, `vault:${VAULT}`),
  },
  ask(
    'The fastest safe way back',
    `The current version was written at 02:00 by secrets-rotation-job. The database team says that the step of the job that changes the password of svc_order_history in SQL Server did not run, so the login still has the password of the first version. The app reads the current version on each run. What gets the order history running again with no change in the database?`,
    [
      'Disable the new version in the vault, so the app falls back to the old one',
      'Restart the app, so that it reads the secret again',
      'Pin the app to the earlier version with kv.secret.version, so it reads the password that the login has, and finish the rotation with the database team afterwards',
      'Delete the secret and create it again with the new password',
    ],
    2,
    'A get never looks back to an older version: a disabled current version answers 403 and the run stops. A restart changes nothing, the app reads the vault on each run anyway. Deleting loses the history of the secret. A pinned version is read exactly as it is, and the rotation can be completed on both sides in a calm hour.',
  ),
  {
    title: 'Pin the app to the earlier version',
    how: `Runtime Manager, Production, ${OH}, Settings, Properties: add kv.secret.version with the id of the first version of the secret (copy it from the vault page). Apply Changes. The emergency change CHG0041301 covers this app.`,
    done: historyFixed,
  },
  {
    title: 'See the next run copy the orders',
    how: `Move the clock 6 minutes. The log of ${OH} reads the pinned version and says: Copied new orders into the order history. The next run of the schedule is five minutes after the start of the app.`,
    done: historyProved,
  },
  ask(
    'Rotating without a gap',
    'The vault and the database were changed by two steps of one job, and one of them failed. How should a rotation be built, so that a half done step does not stop the app?',
    [
      'Rotate less often, once a year',
      'Put the password into a property of the app, so that the vault is no longer needed',
      'Let the app try the login ten times before it gives up',
      'Two logins that take turns: the new password goes to the second login first, the app reads the new secret, and the old login is closed only after the first successful run. An alert on the first failed run of the app shows a broken step in minutes',
    ],
    3,
    'A single login has one password, so any gap between the two steps is an outage. With two logins both passwords work during the change. A property with the password removes the vault and its audit, and retries repeat the same wrong password.',
  ),
]

export const oracle = [
  sawLogs(CE),
  ask(
    'What a locked account tells you',
    `The log of ${CE} says ORA-28000: the account is locked, for every call. The password of ${ORA_USER} was not changed this week. What does a locked account mean in Oracle?`,
    [
      'The password in the app is wrong, so the app needs a new one',
      'The user was dropped by a DBA',
      'The database locked the user after repeated failed logins, so something presents a wrong password for it, and that is not always the app that now suffers',
      'The tablespace of the user is full',
    ],
    2,
    'A dropped user gives ORA-01017, a full tablespace gives ORA-01653 on an insert. The profile APP_USERS locks an account after 10 failed logins in a row, and Oracle refuses a locked account before it looks at the password, so the good app is shut out too.',
  ),
  {
    title: 'Find who tried the wrong password',
    how: `Databases from the console menu, ${ORA}, Users: ${ORA_USER} is LOCKED with 10 failed logins, and the Alert log under the grid names the client of each ORA-01017. Then open the logs of the app that the alert log names.`,
    done: (s) => seen(s, `logs:${LEGACY}`),
  },
  ask(
    'Why unlocking is not enough',
    `${LEGACY} is a copy of the carrier app with the old password. The patch window started it at 05:20 and it calls the database 6 times a minute. Nobody uses it, the carrier desk moved to ${CE} two years ago. You unlock ${ORA_USER} now and do nothing else. What happens?`,
    [
      'The account stays open, because unlocking clears the cause',
      'The copy fails 10 times in two minutes and locks the account again, so the copy has to be stopped first',
      'Oracle ignores the wrong password of an app that has run before',
      'The copy takes the new password from the vault',
    ],
    1,
    'Unlock clears the counter, not the cause. The copy still sends the old password, so the counter is 10 again within two minutes. Stop what is wrong, then unlock.',
  ),
  {
    title: 'Stop the forgotten copy',
    how: `Runtime Manager, Production, ${LEGACY}, Stop. Nobody owns it and no flow depends on it, so stopping is safe. The emergency change covers this app.`,
    done: legacyStopped,
  },
  {
    title: `Unlock ${ORA_USER}`,
    how: `Databases, ${ORA}, SQL Worksheet. Type the statement below and Run Script. Users shows ${ORA_USER} as OPEN with 0 failed logins.`,
    code: `ALTER USER ${ORA_USER} ACCOUNT UNLOCK;`,
    done: unlocked,
  },
  {
    title: 'See an event stored again',
    how: `Move the clock 2 minutes. The log of ${CE} inserts and commits an event of shipment 500102 again, and the log of the stopped copy stays quiet. Watch the other calls too.`,
    done: accountBack,
  },
]

export const pool = [
  {
    title: 'Read the pool and the sessions',
    how: `Move the clock 4 minutes. Databases, ${ORA}, Mule Database config: the pool of ${CE}. Then Sessions (v$session): read the status of the sessions of ${ORA_USER} and the column that says what each one waits for.`,
    done: (s) => seen(s, `db-activity:${ORA}`) && (hung(s) || blockerGone(s)),
  },
  ask(
    'Why the free shipment fails too',
    'Only shipment 500103 has a locked row. After some minutes the events of shipment 500102 fail as well, with: An attempt by a client to checkout a Connection has timed out. Why?',
    [
      'The row of shipment 500102 is locked too',
      'Oracle allows only 5 sessions per user',
      'The pool of 5 is too small and has to be 50',
      'Each call for shipment 500103 waits for the lock with no end, because the query timeout is 0, and keeps its connection. After 5 of them the pool is full, so every other call waits for a connection and gives up after maxWait',
    ],
    3,
    'The sessions list shows locks on one row only, so no other row is involved. The limit of 5 is the size of the pool of this app, and a larger pool only fills later. What turned a lock on one row into an outage for the whole app is the call that never ends.',
  ),
  {
    title: 'Release the row',
    how: `Sessions (v$session): the head blocker is MULE_REPORT from BI-GW-02, program Power BI Gateway, with an open transaction on a shipment row. The BI team says that its refresh can run again. Kill that session (right click, Kill Session). The waiting calls go on at once.`,
    done: blockerGone,
  },
  {
    title: 'Give every call a time limit again',
    how: `Runtime Manager, Production, ${CE}, the history of its deployments: last week's hotfix set db.queryTimeout to 0. Then Settings, Properties: db.queryTimeout 5. Apply Changes.`,
    done: timeoutBack,
  },
  {
    title: 'Prove the carrier events',
    how: `Move the clock 3 minutes. Every POST /tracking-events of the last 2 minutes answers 201, for shipment 500103 as well as for 500102, and the pool of ${CE} shows no waiting session.`,
    done: carrierProved,
  },
  ask(
    'A report that holds a row',
    'A reporting tool kept one transaction open for a long time and a whole System API stopped. Which two measures protect the operational app next time?',
    [
      'More connections in the pool of the app, and a faster CPU for the database',
      'Never allow reports to read data',
      'Reports run on a copy or a snapshot with their own user, limited by a profile (idle time and call limits), and every call of an operational app has a query timeout shorter than the timeout of its caller',
      'Restart the app every hour',
    ],
    2,
    'A bigger pool only needs more blocked calls to fill. A query timeout makes the call fail fast and free its connection, and a separate reader keeps long work away from the rows that the business writes.',
  ),
]
