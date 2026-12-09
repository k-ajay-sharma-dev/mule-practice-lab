// Chapters 3 to 5 of go-live part 20: the scanner share (a SAS that lost its write right, then a scan file with a bad row),
// the customer export (a SAS that ended, then a job in the wrong time zone) and the order history copy (an access policy that
// is gone, then a pinned version that was disabled). Every cause is a credential or a setting of a system behind a System API.
import { ask, sawLogs } from '../../platform-kit.js'
import { BAD_LINE, BAD_SCAN, BLOB_ACCOUNT, CONTAINER, DB_SECRET, EXPORT_APP, EXPORT_FLOW, FILES_ACCOUNT, GOOD_SCAN, HISTORY_APP, SAS_SECRET, SCAN_APP, SHARE, VAULT, WRONG_TZ } from './base.js'
import { badRejected, copyRuns, disabledSeen, exportFile, exportSas, picksWritten, pinGone, policyFixed, recounted, sasRights, seen, zoneFixed } from './checks.js'

export const scanner = [
  sawLogs(SCAN_APP),
  ask(
    'Which 403 is it',
    `Both flows of ${SCAN_APP} fail with 403 and the code AuthorizationPermissionMismatch: "This request is not authorized to perform this operation using this permission". Before that line the app listed the folder scans and read a scan file without an error. What does this say?`,
    [
      'The SAS ended: AuthenticationFailed would say the signature is not valid in the time frame',
      'The SAS is valid and may list and read, but it has no right for the operation that failed: the write of a file. The firewall and the key are not the problem',
      'The storage firewall blocks the address of the app, which gives AuthorizationFailure',
      'The share is full, which gives a quota error',
    ],
    1,
    'The code tells which check failed. The signature is fine, because list and read worked in the same minute, and the network is open for the same reason. The operations that fail, Create File of the pick list and the copy of a rejected scan to the folder errors, both need the write permission of the SAS.',
  ),
  {
    title: 'Look at the SAS of the share',
    how: `Azure Files from the console menu, ${FILES_ACCOUNT}, Classic file shares and Shared access signature: the list of SAS shows the permissions of each one for the share ${SHARE}. Then read the Activity log: the list and the read of the app succeed, the Create File is refused, and the line of 06:20 names who made the new SAS.`,
    done: (s) => seen(s, `share:${FILES_ACCOUNT}`),
  },
  {
    title: 'Give the app a SAS that can write',
    how: `Azure Files, ${FILES_ACCOUNT}, Shared access signature. Scope: File share ${SHARE}. Permissions Read, Create, Write and List, not Delete. Expiry 30 days. Signing key key1. Generate and copy the token. Then Runtime Manager, ${SCAN_APP}, Settings, Properties: replace the protected property share.sas and Apply Changes.`,
    done: sasRights,
  },
  {
    title: 'Write the pick list again',
    how: `Runtime Manager, ${SCAN_APP}, Schedules, picks-flow, Run. The log shows the pick list written to the share, and Azure Files, ${SHARE}, picks shows a file of today.`,
    done: picksWritten,
  },
  {
    title: 'Read what the scan flow does with the file of HS-07',
    how: `Move the clock 2 minutes and open the log of ${SCAN_APP}. The flow no longer fails, but it rejects ${BAD_SCAN} with a WARN that names a line. Then open the folder errors of the share: the file was copied there, and the folder scans shows ${GOOD_SCAN} booked.`,
    done: badRejected,
  },
  ask(
    'What happened to the counts of aisle C',
    `The WARN says: Rejected ${BAD_SCAN}: line 3 '${BAD_LINE}' has no whole number in counted. The file has three rows, and the handheld HS-03 file of the same minute was booked. What does this mean for the counts?`,
    [
      'The handheld lost all its counts, the file is gone',
      'The app validates a scan file as a whole: one bad row rejects all three rows of HS-07. The file is kept in errors, so someone can recount the bin C-07-02 and send a corrected file. The files of other handhelds are not affected',
      'The SAS is still wrong for the folder errors',
      'The app books the two good rows and drops the bad one, nothing to do',
    ],
    1,
    'The copy to the folder errors worked (the SAS is right now), and the log says the file was rejected, not partly booked. A person has to recount the bin, because "n/a" gives no number to book. The file of HS-03 had no bad row, so it was booked in the same run.',
  ),
  {
    title: 'Send the recount of the bin C-07-02',
    how: `The warehouse counted bin C-07-02 again: 9 units. Azure Files, ${FILES_ACCOUNT}, ${SHARE}, scans, Upload: a new file named scan-DUB1-HS07-0625-fixed.csv with the three rows below. Then move the clock 2 minutes.`,
    code: 'bin,sku,counted\nA-01-03,H-100,12\nC-07-02,H-300,9\nB-03-05,H-200,7\n',
    done: recounted,
  },
  ask(
    'Whole file or row by row',
    'One bad row stopped three good counts of a handheld. How should a flow treat a file with a few bad rows?',
    [
      'Skip the bad rows without a trace, so the good ones are booked and nobody is disturbed',
      'Stop the whole flow until a developer looks at it',
      'Book the good rows, write each bad row with its reason into a rejects file for the owner of the data, and count them in a metric and an alert. Reject the whole file only when the structure is wrong',
      'Replace every bad value by 0',
    ],
    2,
    'A silent skip loses stock counts, a stop blocks every other handheld, and a zero books a count that nobody made. A rejects file with the reason keeps the evidence and lets the good rows through, which is how the customer export of this landscape treats a bad email.',
  ),
]

export const blob = [
  sawLogs(EXPORT_APP),
  ask(
    'Which 403 is it',
    `The log of ${EXPORT_APP} at 07:00 reads the secret from the vault without an error and then fails on Put Blob with 403 AuthenticationFailed: "Signature not valid in the specified time frame", with the expiry and the current time. What does this say?`,
    [
      'The SAS has no write permission: that gives AuthorizationPermissionMismatch',
      'The key vault refused the app: the read of the secret would fail with ForbiddenByPolicy',
      'The firewall of the storage account blocks the app',
      'The SAS that the vault returned is outside its time frame: it ended before the request. The vault, the key and the right of the app are fine',
    ],
    3,
    'The read of the secret is logged as successful, so the vault is not the problem. A firewall gives AuthorizationFailure and a missing right AuthorizationPermissionMismatch. This message compares the signed expiry with the time of the request, and the expiry of 00:00 on 24 November is earlier.',
  ),
  {
    title: 'Look at the SAS and at the secret',
    how: `Azure Blob Storage from the console menu, ${BLOB_ACCOUNT}, Shared access signature: the list shows the state of the SAS of the container ${CONTAINER}. Then Azure Key Vault, ${VAULT}, Secrets, ${SAS_SECRET}: the version the app read and the date it was created.`,
    done: (s) => seen(s, `blob:${BLOB_ACCOUNT}`) && seen(s, `vault:${VAULT}`),
  },
  {
    title: 'Make a new SAS and give it to the app',
    how: `Azure Blob Storage, ${BLOB_ACCOUNT}, Shared access signature. Scope: Container ${CONTAINER}. Permissions Create and Write only. Expiry 30 days. Signing key key1. Generate and copy the SAS token. Then Azure Key Vault, ${VAULT}, Secrets, ${SAS_SECRET}, New Version: the token as the value. Do not change the app: it reads the secret on each run.`,
    done: exportSas,
  },
  {
    title: 'Run the export by hand',
    how: `Runtime Manager, ${EXPORT_APP}, Schedules, ${EXPORT_FLOW}, Run. The log shows the secret read and the customers uploaded, and Azure Blob Storage, ${CONTAINER}, daily shows the file of today.`,
    done: exportFile,
  },
  {
    title: 'Look at when the job runs',
    how: `Runtime Manager, ${EXPORT_APP}, Schedules. Read the cron expression, the time zone, and the time of the last run. Compare it with the 02:00 UTC that Marketing expects, and with the time of the failed run in the log.`,
    done: (s) => seen(s, `schedules:${EXPORT_APP}`),
  },
  ask(
    'Why the job ran at 07:00',
    `The export is meant to run at 02:00 UTC, and the failed run in the log is stamped 07:00. The cron expression is 0 0 2 * * ? and the time zone of the schedule is ${WRONG_TZ}. Why 07:00?`,
    [
      'Runtime Manager starts every cron job five hours after the time in the expression',
      `The expression is read in the zone of the schedule: 02:00 in ${WRONG_TZ} is 07:00 UTC in November. The zone was changed on Monday with the release, and nothing failed, so nobody saw it before the SAS ended`,
      'The job waited for the SAS of the vault to be valid',
      'The cluster started the job late because the node was busy',
    ],
    1,
    'A cron expression has no zone of its own: the zone of the schedule says what 02:00 means. In November New York is 5 hours behind UTC. The same wrong zone has been active since Monday, so the export of last night did not even start at 02:00 UTC, whatever the state of the SAS.',
  ),
  {
    title: 'Put the schedule back to UTC',
    how: `Runtime Manager, ${EXPORT_APP}, Schedules, ${EXPORT_FLOW}: edit the schedule and set the time zone to UTC. Keep the cron expression. Save. The page shows the next run: 02:00 UTC.`,
    done: zoneFixed,
  },
  ask(
    'Not again next quarter',
    'The SAS ended at the date it was made for, and a zone change went unseen. Which measures stop both from costing a morning?',
    [
      'Make the SAS valid for ten years',
      'Give the export a SAS with the right to delete and list everything, so it cannot be refused',
      'Set an expiry date on the secret and alert before it, rotate the SAS on a calendar, keep schedules in UTC in the project and the properties, and add a check of the next run time to the release notes',
      'Run the export by hand every morning',
    ],
    2,
    'An expiry date on the secret lets the vault warn before the day, and a rotation on a calendar turns the end of a SAS into a task. A very long SAS with wide rights is the larger risk if it leaks. A zone belongs to the files of the project, so a change of it shows in the review.',
  ),
]

export const vault = [
  sawLogs(HISTORY_APP),
  {
    title: 'Look at the vault',
    how: `Azure Key Vault from the console menu, ${VAULT}: the Access policies and the Activity log. The log has the lines of 04:00 and the refused SecretGet of ${HISTORY_APP}. Then open the secret ${DB_SECRET} and read its versions.`,
    done: (s) => seen(s, `vault:${VAULT}`),
  },
  ask(
    'What ForbiddenByPolicy says',
    `The log says: Key Vault answered 403 ForbiddenByPolicy: the user, group or application 'appid=${HISTORY_APP}' does not have secrets get permission on key vault. What does this tell you?`,
    [
      'The secret does not exist: that gives 404 SecretNotFound',
      'The firewall of the vault blocks the app: that gives ForbiddenByFirewall',
      `The vault is reachable and the secret exists, but the identity of the app has no get permission: the access policy of ${HISTORY_APP} was removed at 04:00 by a clean-up`,
      'The version of the secret is disabled',
    ],
    2,
    'Each refusal of the vault has its own code. ForbiddenByPolicy names the identity and the missing permission, and the activity log shows the line where the access policy of the app was removed. The app fails closed, so it stops and counts an error, and it does not use an old password.',
  ),
  {
    title: 'Give the app the right to read secrets',
    how: `Azure Key Vault, ${VAULT}, Access policies, Create: Principal ${HISTORY_APP}, Secret permissions Get only, nothing else. Create.`,
    done: policyFixed,
  },
  {
    title: 'Run the copy once',
    how: `Runtime Manager, ${HISTORY_APP}, Schedules, history-sync-flow, Run. The log does not show the copy of the orders yet: read the new error block and the activity log of the vault.`,
    done: disabledSeen,
  },
  ask(
    'Why the vault refuses again',
    `The new error is HTTP:FORBIDDEN again, but the vault now says: Forbidden, Operation get is not allowed on a disabled secret. The URL in the log ends with a version id. What is the cause?`,
    [
      'The access policy needs a few minutes to apply, so run the flow again',
      'The access policy lacks list permission',
      `The app asks for one version by its id (kv.secret.version) since Monday, and the rotation job disabled that old version at 04:00. A get with a version id returns the version that was asked for, so a disabled one is refused`,
      'The password in SQL Server was changed again',
    ],
    2,
    'A get without a version always returns the current version, and a get with a version id returns exactly that one. The history of the app shows kv.secret.version added with the release of Monday, and the vault log shows the line where the rotation job disabled that version. The policy is right now: the error code is no longer ForbiddenByPolicy.',
  ),
  { title: `Read the history of ${HISTORY_APP}`, how: `Runtime Manager, Applications, ${HISTORY_APP}, Settings, the history of its configurations. Find the entry of Monday 16:30 and the property it added.`, done: (s) => seen(s, `history:${HISTORY_APP}`) },
  {
    title: 'Let the app read the current version',
    how: `Runtime Manager, ${HISTORY_APP}, Settings, Properties: remove kv.secret.version. Apply Changes. The app then reads the current version of ${DB_SECRET} on each run.`,
    done: pinGone,
  },
  {
    title: 'See the copy run',
    how: `Schedules, history-sync-flow, Run. The log shows the version that was read, the connection and the copied orders. The alert of the app clears when the clock moves 6 minutes.`,
    done: copyRuns,
  },
  ask(
    'Rotating a secret without an outage',
    'A rotation changed the password and disabled the old version, a clean-up removed a policy. How is a secret rotated so that neither one stops an app?',
    [
      'Pin every app to the version it was tested with, so a rotation never changes what it reads',
      'Keep the access policies out of the clean-up scripts and never rotate',
      'Let the apps read the current version, not a pinned one. Rotate with two logins that are both valid for a window, and disable the old version only after every app reads the new one. Alert on 403 from the vault and put the policy of every app into a list that the clean-up must keep',
      'Store the password in a protected property of each app, so the vault is not needed',
    ],
    2,
    'A pin turns a rotation into an outage on the day the old version is disabled. Two valid credentials for a window give every reader time to switch. The refused reads count as errors, so an alert shows them in the first minute, and a list of the policies that must stay keeps a clean-up from removing the ones that apps need.',
  ),
]
