// Chapter 6 of go-live part 29: the stock load into Snowflake is stale. Two causes in a row: a role that lost INSERT on the
// table, then a resource monitor whose quota was cut below what the month had already used. Files pile up in the stage.
import { ask } from '../../platform-kit.js'
import { SNF_APP, SNF_MON, SNF_QUOTA_OK, SNF_ROLE, SNF_STAGE, SNF_TABLE, SNF_WH } from './base.js'
import { insertGranted, prd, quotaFixed, seen, stageClean, stockProved } from './checks.js'

// the log lines can be pushed out of the log by later runs, and with the quota set before the grant the error never shows: both count as seen
const seenAfterGrant = (s) => insertGranted(s) && (quotaFixed(s) || (prd(s, SNF_APP)?.logs ?? []).some((l) => /000630/.test(String(l.text ?? l.message ?? ''))))

export const steps = [
  {
    title: `Read the log of ${SNF_APP}`,
    how: `Runtime Manager, Applications, Production, ${SNF_APP}, Logs. Every run puts its file to the stage and then fails in the next element. Read the error of the newest run.`,
    done: (s) => seen(s, `logs:${SNF_APP}`),
  },
  {
    title: 'Read the Query History',
    how: `Snowflake from the console menu, Query History. Find the failed COPY INTO STOCK_LEVELS of the user MULE_STOCK_PRD. Then find the statement of PRIYA_DATA at 05:37 and read it.`,
    done: (s) => seen(s, 'snf:query-history'),
  },
  ask(
    'What the access control error says',
    `COPY INTO STOCK_LEVELS fails with 003001 (42501): SQL access control error: Insufficient privileges to operate on table STOCK_LEVELS. The PUT to the stage works. The user MULE_STOCK_PRD has the role ${SNF_ROLE}. The Query History has a REVOKE of INSERT on the table from that role, by PRIYA_DATA. What is the cause?`,
    [
      `The warehouse ${SNF_WH} is suspended`,
      'The private key of the user is not valid any more',
      `The role ${SNF_ROLE} lost its INSERT on the table in the clean-up of grants. SELECT and the rights on the stage are still there, which is why the PUT works and only the COPY fails`,
      'The file of the run is not valid CSV',
    ],
    2,
    'A suspended warehouse or a quota gives a different error that names the warehouse. A key that is not valid stops the login, before any PUT. A bad file does not stop a COPY with ON_ERROR = CONTINUE: it rejects rows and reports them. An access control error that names the table, with a REVOKE in the history, is a grant that went.',
  ),
  {
    title: 'Give the role its INSERT back',
    how: `Snowflake, Worksheets, with the role ACCOUNTADMIN: grant INSERT on the table ${SNF_TABLE} to the role ${SNF_ROLE}, and run it. The history then shows the GRANT.`,
    done: insertGranted,
  },
  {
    title: 'Watch the next run',
    how: `Move the clock 16 minutes. The next run of ${SNF_APP} fails again, with another error. Read it in the log: it is not the one of the grant.`,
    done: seenAfterGrant,
  },
  {
    title: 'Read the resource monitor and the warehouse',
    how: `Snowflake, Admin, Cost management, Resource Monitors: Used against Credit Quota of ${SNF_MON}, and the triggers. Then Compute, Warehouses: ${SNF_WH}, its state and its monitor. In the Query History find the ALTER RESOURCE MONITOR of this morning.`,
    done: (s) => seen(s, 'snf:monitors') && seen(s, 'snf:warehouses'),
  },
  ask(
    'Why the warehouse cannot start',
    `The log says 000630: Warehouse ${SNF_WH} cannot be resumed because resource monitor ${SNF_MON} has exceeded its quota. The monitor shows 3.04 of 3 credits used. The ALTER of this morning set CREDIT_QUOTA to 3, after the mail of finance about the cost review. What is the cause?`,
    [
      `${SNF_WH} ran all night without suspending`,
      `The credits of the month were already used when the quota was cut to the 3 credits of the test months. The trigger at 100 percent suspends the warehouse, and a query cannot resume it while the monitor is over its quota`,
      'AUTO_RESUME of the warehouse is off',
      'The role has no USAGE on the warehouse any more',
    ],
    1,
    'The warehouse has AUTO_SUSPEND at 60 seconds and AUTO_RESUME on, and its USAGE grant is there, which the Warehouses page shows. The one thing that blocks a resume with this exact message is a monitor with Used above its Credit Quota. The quota is a budget that somebody must size for the real load.',
  ),
  ask(
    'Which quota fits the load',
    `${SNF_WH} is an X-Small warehouse, 1 credit an hour. ${SNF_APP} loads every 15 minutes, and each load bills at least 60 seconds of warehouse time. Which quota for the month is right?`,
    [
      '3 credits, as finance wrote',
      '10 credits, so that it still looks cheap',
      `About ${SNF_QUOTA_OK} credits: 96 loads a day of one minute each are about 1.6 credits a day, 48 a month, with a notify trigger at 80 percent to warn before the end`,
      'No monitor at all, so that nothing can ever be suspended',
    ],
    2,
    'The usual size of a quota is the cost of the load that is known, with a margin, and a NOTIFY trigger before the SUSPEND one so that a person reads the mail first. A number that the real use already passed stops the load again within the month, and no monitor removes the budget that finance asked for.',
  ),
  {
    title: 'Set the quota the load needs',
    how: `Snowflake, Admin, Cost management, Resource Monitors, ${SNF_MON}, Edit: set the Credit Quota to the number you worked out and Save. The load needs about 48 credits a month, so a quota below that suspends the warehouse again before the month is over. Only ACCOUNTADMIN can change a monitor.`,
    done: quotaFixed,
  },
  ask(
    'Why the rows of the outage are missing',
    `${SNF_APP} loads again, but the stock of the morning is still not in STOCK_LEVELS. The files of the failed runs are in ${SNF_STAGE}. Why are they not loaded?`,
    [
      'Snowflake deleted them when the runs failed',
      'Each run PUTs one new file and copies only that file by name. The files of the failed runs are still in the stage and not in the load metadata, so a COPY of the whole stage loads exactly these files once, and skips the ones that are loaded',
      'They are in Time Travel and must be restored',
      'The next midnight job loads them',
    ],
    1,
    'COPY keeps load metadata per table and file for 64 days. A file that was never loaded is not in it, so reading the stage without a FILES list picks it up and leaves the loaded ones alone, with no FORCE and no duplicates. Time Travel and a midnight job do not exist in this load.',
  ),
  {
    title: 'Load the files that wait in the stage',
    how: `Snowflake, Worksheets, role ACCOUNTADMIN: COPY INTO ${SNF_TABLE} FROM @${SNF_STAGE}. Then open Copy history: the files of the outage are Loaded and no file of the stage is left unloaded.`,
    done: (s) => insertGranted(s) && quotaFixed(s) && stageClean(s),
  },
  {
    title: 'Watch the next scheduled load',
    how: `Move the clock 16 minutes. The log of ${SNF_APP} says LOADED for the newest file, STOCK_LEVELS has a snapshot for every quarter of an hour since 05:45, and the stage has no unloaded file.`,
    done: stockProved,
  },
  ask(
    'Seeing it early',
    'A grant and a quota were changed by other teams and the load failed for three hours before supply planning noticed the dashboard. Which two signals find it in minutes?',
    [
      'The CPU of the warehouse and the size of the stage',
      'An alert on the first failed COPY of the load, and a freshness check on STOCK_LEVELS (the newest SNAPSHOT_AT older than 30 minutes), with the grants and the quotas of the load kept as code that other teams change by review, not by a worksheet',
      'The number of rows of STOCK_LEVELS',
      'The credits used by the warehouse in the last month',
    ],
    1,
    'The alert on the error count exists for this app, but a failed COPY every 15 minutes can be lost in the noise, so the business signal is the age of the data. Rights and quotas are configuration like any other: they should go through a change and not through one worksheet.',
  ),
]
