// Chapters 3 to 5 of go-live part 24: the order history on SQL Server (an archive job that keeps a transaction open while it calls
// another system, then two writers that take two tables in opposite order), and the nightly bulk load of the stock file (one
// block and one transaction for the whole file). Evidence is in Activity Monitor, the system_health deadlock graph, the SQL
// Server error log and the logs of the apps.
import { ask, sawLogs } from '../../platform-kit.js'
import { HELD, OH, SF, SQL } from './base.js'
import { aligned, bulkFixed, commitFirst, fallbackSet, hung, latched, loaded, released, retryFixed, seen, slowAlert } from './checks.js'

export const blocking = [
  sawLogs(OH),
  {
    title: 'Open Activity Monitor',
    how: `Databases from the console menu, ${SQL}, Activity Monitor: Processes. Read the Task State, the Wait Type, Blocked By and Head Blocker of the sessions of ${OH}. Click a row to see its open transaction and the locks it holds.`,
    done: (s) => seen(s, `db-activity:${SQL}`) && (hung(s) || released(s)),
  },
  ask(
    'Find the head blocker',
    `Four sessions of ${OH} are suspended with LCK_M_X, and the pool of 5 connections is full. Blocked By of the four names session 52. Which session is the head blocker, and why?`,
    [
      'Session 56, the one that waits longest',
      'Session 52 of order-history-sys-api: sleeping, one open transaction, nothing in Blocked By, and the waiting sessions name it. It runs no statement, but its locks stay to the end of the transaction',
      'Session 51, the query window of the DBA',
      'No session. The suspended sessions wait for each other, so it is a deadlock',
    ],
    1,
    'Follow Blocked By to the end of the chain: the session at the end waits for nothing itself. A deadlock is a cycle and SQL Server ends it within seconds, while here nothing ends. Session 52 is sleeping, so no statement runs, and the X locks of its UPDATE stay until COMMIT or ROLLBACK.',
  ),
  ask(
    'Why a sleeping session holds locks',
    `The log says that the archive flow marked ${HELD} ARCHIVING and then called the export of the data warehouse, which has not answered. Session 52 is the connection of that flow. Why does the order stay locked?`,
    [
      'SQL Server keeps the locks of every session for 30 minutes',
      'The flow updated the row and then waits for the export inside the same transaction. A lock belongs to the transaction, not to the statement, so the X lock stays until the flow commits, and it cannot commit before the export answers',
      'The pool of the app is too small',
      'The status API takes the lock first and does not let go',
    ],
    1,
    'The UPDATE finished in milliseconds. What keeps the lock is the open transaction, and the transaction is open because the remote call sits inside it. The pool fills afterwards, because each waiting call keeps its connection.',
  ),
  {
    title: 'Kill the head blocker',
    how: `Activity Monitor, Processes: right-click session 52 (order-history-sys-api, the one with the open transaction), Kill Process, Yes. SQL Server rolls its transaction back and the waiting calls go on. This is first aid: the next archive run starts a new transaction in at most 10 minutes.`,
    done: released,
  },
  {
    title: 'Commit before the remote call',
    how: `Runtime Manager, Production, ${OH}, Settings, Properties: tx.remoteCall outside and db.queryTimeout 5 (any value from 1 to 60 seconds). Apply Changes. The flow then commits its two updates and calls the export afterwards, and a statement that meets a lock gives up after 5 seconds and gives its connection back.`,
    done: commitFirst,
  },
  {
    title: 'See the archive run without a lock',
    how: `Move the clock 12 minutes. The log of ${OH} says that the archive committed in a few milliseconds, the status of ${HELD} answers 201 at least once, and Activity Monitor shows no open transaction.`,
    done: (s) => latched(s, 'archive'),
  },
  ask(
    'NOLOCK or a snapshot as the quick fix',
    `A teammate says: the status update waited, so put WITH (NOLOCK) on it, or turn on READ_COMMITTED_SNAPSHOT for the database, and the waiting is over. Is that right for this problem?`,
    [
      'Yes, NOLOCK lets an UPDATE go through a lock',
      'Yes, with a snapshot the update reads the old version of the row and goes on',
      'No. Both change what a reader does. An UPDATE waits for another UPDATE of the same row at every isolation level, so the fix is a short transaction that commits before any remote call',
      'No. Only a larger pool helps, so raise it to 50',
    ],
    2,
    'NOLOCK and READ_COMMITTED_SNAPSHOT are for readers that wait for writers. Here a writer waits for a writer. A larger pool only fills later, because each waiting call still keeps its connection.',
  ),
]

export const deadlock = [
  {
    title: 'Read the deadlock graph',
    how: `Databases, ${SQL}, Management, Extended Events, Sessions, system_health: the deadlocks of the morning. Open the Deadlock tab and read which table each session owns and which one it waits for, then the XML tab. The log of ${OH} shows error 1205 for the same calls.`,
    done: (s) => seen(s, `db-deadlock:${SQL}`) && released(s),
  },
  ask(
    'Read the graph',
    'In the deadlock graph one session of order-history-sys-api owns a key lock on dbo.orders and waits for dbo.order_lines. The other one owns dbo.order_lines and waits for dbo.orders. SQL Server rolled the first back with error 1205. What is the cause?',
    [
      'SQL Server has too few connections',
      'The status API takes dbo.orders and then dbo.order_lines, and the archive flow takes them the other way round. Each holds what the other needs next, so neither can go on until the lock monitor ends one of them',
      'The query timeout is too short',
      'The isolation level READ COMMITTED allows it',
    ],
    1,
    'A deadlock is a cycle of waits with two or more owners. The graph shows the cycle in one picture: owner and waiter of each key. The same order of locks in every flow turns the cycle into a short wait.',
  ),
  {
    title: 'Take the tables in the same order',
    how: `Runtime Manager, Production, ${OH}, Settings, Properties: status.lockOrder is orders-then-lines and archive.lockOrder is lines-then-orders. Make them the same (set archive.lockOrder to orders-then-lines, or both to lines-then-orders). Apply Changes. In a real app you change the order of the two Database operations in the flow.`,
    done: aligned,
  },
  ask(
    'A retry alone',
    'A teammate sets retry.on to 1205 with retry.max 10 and leaves the two lock orders as they are. What happens?',
    [
      'No deadlock happens any more',
      'Most calls succeed after one or two attempts, so the errors go away. The deadlocks go on: each one still rolls a transaction back and waits, and at a busier hour the two writers meet more often',
      'SQL Server stops the retry after the third attempt',
      'Until Successful cannot catch a deadlock victim',
    ],
    1,
    'A deadlock victim is rolled back as a whole, so running it again is safe and usually works once the other writer has committed. It hides a fault of design, though, and it adds load. The order of the locks removes the cause, and the retry covers the rare case that remains.',
  ),
  {
    title: 'Retry only the deadlock victim',
    how: `Runtime Manager, Production, ${OH}, Settings, Properties: retry.on 1205, retry.max 3 (1 to 5), retry.waitMs 500 (at most 2000). Apply Changes. The Until Successful scope repeats only the transaction that SQL Server rolled back, and not a wrong key or a syntax error.`,
    done: retryFixed,
  },
  {
    title: 'Prove a clean run',
    how: `Move the clock 6 minutes. At least 6 status updates after your last change answer 201 for ${HELD}, O-1003 and O-1004, and the log of ${OH} has no deadlock victim and no timeout since then.`,
    done: (s) => latched(s, 'clean'),
  },
  {
    title: `Alert on a slow ${OH}`,
    how: `Monitoring, Alerts, Create Alert in Production: Resource Application, ${OH}, Metric Average Response Time, Above 5000 for 2 minutes, Severity High, to orders-oncall@brightmart.example. The alert on errors stays. A call that waits 30 seconds is slow for half a minute before it becomes an error.`,
    done: slowAlert,
  },
]

export const bulk = [
  sawLogs(SF),
  {
    title: 'Read the schedule and the error log',
    how: `Runtime Manager, Production, ${SF}, Schedules: stock-load-flow, last run at 01:00 and failed. Then Databases, ${SQL}, Security, Users: the SQL Server error log at the bottom of the page shows the autogrow of the log file and the log at 91 percent.`,
    done: (s) => seen(s, `schedules:${SF}`) && seen(s, `db:${SQL}`),
  },
  ask(
    'Why the table is empty',
    `The log of ${SF} says: block 2 of 3, rows 50,001 to 100,000, duplicate key H-2231, and the transaction around the whole file rolled back with 0 of 120,000 rows. The flow emptied dbo.stock_staging first. What happened to the file?`,
    [
      'The load skipped the bad row and loaded the rest',
      'One bad row failed one Bulk insert of 50,000 rows. The transaction around the whole file rolled all three blocks back, and the table that was emptied before the load has no rows',
      'The file on the SFTP server was empty',
      'SQL Server dropped the table when its log was full',
    ],
    1,
    'The error names block 2, not a row. With a transaction around everything, one error undoes everything, and the table was emptied at the start, so the rollback leaves it empty. The file itself was read in full.',
  ),
  ask(
    'Two problems of one big transaction',
    'The load ran as one transaction, in blocks of 50,000 rows. The log file of the database grew by about 10 GB and the table was locked for the whole run. Why does a transaction around the whole file do both?',
    [
      'SQL Server writes each row twice when a transaction is open',
      'The log keeps the changes of an open transaction until it ends, so the log cannot be reused and grows. The locks stay to the end too. A bad row also costs the whole file. One transaction for each block of a few thousand rows bounds all three',
      'A transaction makes the network slower',
      'Only the block size matters. A transaction costs nothing',
    ],
    1,
    'The log is needed to roll the transaction back, so it is not reused before the transaction ends. The size of the transaction is the size of what can be lost, what is locked and what is kept in the log. A block of a few thousand rows keeps all of these small.',
  ),
  {
    title: 'Blocks of a few thousand rows, one transaction each',
    how: `Runtime Manager, Production, ${SF}, Settings, Properties: insert.mode bulk, bulk.size 1000 (500 to 5000 is fine), tx.scope per-block. Apply Changes. In the app a Try scope with transactionalAction ALWAYS_BEGIN sits inside the For Each, around the Bulk insert.`,
    done: bulkFixed,
  },
  {
    title: 'Find the bad row and run again',
    how: `Same app: bulk.fallback row-by-row, Apply Changes. A block that fails is rolled back and its rows are inserted one at a time, so only the bad row is rejected, with its row number. Then Schedules, ${SF}, stock-load-flow, Run, and read the log of the run.`,
    done: (s) => fallbackSet(s) && loaded(s),
  },
  ask(
    'Which row',
    'Read the last run in the log. Which row was rejected, and why?',
    [
      'Row 31,207, a price below zero',
      'Row 71,207, sku H-2231: a second row with the same sku, which breaks the primary key. Everything else, 119,999 rows, is in the table',
      'Row 1, the header',
      'No row. All 120,000 rows were inserted',
    ],
    1,
    'The fallback gives the row number and the sku. The file belongs to the supplier, so the row goes to the owner of the file with the rejects file. The other rows are in the table.',
  ),
  ask(
    'Checks after a load',
    'The nightly load works now. Which checks make sure that the planners are never given an empty table again?',
    [
      'None. The block size is right now',
      'Compare the rows of the file with inserted plus rejected after every run, alert on a failed run, and load into a second table that replaces dbo.stock_staging only after the load has succeeded, so a reader never sees a table that was emptied',
      'Run the load twice, so that one run is a spare',
      'Give the planners the SFTP password so they can read the file',
    ],
    1,
    'A load that empties the table it feeds has a window in which its readers see nothing. A count that must add up, an alert on the run and a swap after success remove the window and show a quiet failure in minutes.',
  ),
]
