// Chapters 5 and 6 of go-live part 30: Epic and the HL7 intake at Bayview Health (a stale kid in the release, then a scope that
// the registration lost; duplicate admissions after ACK timeouts) and the proof of delivery bridge on AWS (a policy with a typo).
import { ask, sawLogs } from '../../platform-kit.js'
import { AWS, AWS_BUCKET, AWS_POLICY, AWS_USER, EPIC, EPIC_APP, EPIC_KID, EPIC_OBS, HL7, HL7_IFACE } from './base.js'
import { ackOnReceipt, kidFixed, noMoreCopies, podsArchived, policyFixed, scopeBack, scopeError, seen, STUDIO, syncWorks } from './checks.js'

export const epic = [
  { ...sawLogs(EPIC), title: `Read the log of ${EPIC}`, how: `Runtime Manager, Production, ${EPIC}, Logs. The step Request access token fails with HTTP:BAD_REQUEST, and the body of the token endpoint says invalid_client. The description is empty.` },
  {
    title: 'Read the reason in Epic',
    how: `Epic (FHIR) from the console menu, Token requests. The rows of ${EPIC_APP} for the Production client answer 400 invalid_client. The Reason column is what the Epic team of Bayview sees in its own log, and the app never gets it.`,
    done: (s) => seen(s, 'epic:tokens'),
  },
  ask(
    'What invalid_client says here',
    'The Reason says: No public key with kid brightmart-sync-2026-10 on the app. The key store of Brightmart holds brightmart-sync-2026-11. What is the cause?',
    [
      'The client secret of the app is wrong',
      'The signing key was destroyed in the key store',
      `The release of 06:00 sent a token request whose header names the kid of last month. Epic finds the public key by that kid on the app registration of Bayview, which holds only ${EPIC_KID}, so it cannot verify the signature of the request at all`,
      'The app uses the token endpoint of the non-production system',
    ],
    2,
    'In SMART backend services there is no client secret: the app signs a JWT and Epic checks it with the public key that has the kid of the header. A stale kid is a configuration error, not a key error, and the token endpoint of the other environment is another host in the log.',
  ),
  { ...STUDIO.steps[0].step },
  {
    title: 'Put the kid into Production',
    how: `Runtime Manager, Production, ${EPIC}, Settings, Properties: epic.jwt.kid ${EPIC_KID}, the same as epic.jwt.keyAlias. Apply Changes. The hotfix of Studio is what the pipeline deploys next, this is the same value for the app that runs now.`,
    done: kidFixed,
  },
  {
    title: 'Run the sync once',
    how: `Runtime Manager, ${EPIC}, Schedules, patient-sync-flow, Run. Then Epic (FHIR), Token requests: the request of the Production client no longer fails on the kid. It fails on something else.`,
    done: (s) => kidFixed(s) && (scopeError(s) || scopeBack(s)),
  },
  ask(
    'Why invalid_scope and not 403',
    `The token request now answers 400 invalid_scope: ${EPIC_OBS} is not on the app. ${EPIC} asks for system/Patient.read and ${EPIC_OBS} in epic.scopes. What happened?`,
    [
      `The registration of ${EPIC_APP} at Bayview lost the API Observation (Vital Signs) in their review of 06:20. A token request must not ask for more than the registration allows, so Epic refuses the whole request, and the patients cannot be read either`,
      'The access token expired and must be renewed',
      'Epic does not know vital signs in the Production system',
      'The scope must be written system/Observation.search',
    ],
    0,
    'A 400 invalid_scope is a refusal at the token endpoint, before any FHIR call. A 403 would be a token that is valid but lacks the scope of one resource. The registration, not the code, decides which scopes an app may ask for.',
  ),
  {
    title: 'Ask for the API on the registration',
    how: `Epic (FHIR), Build Apps, ${EPIC_APP}. Under Incoming APIs tick system/Observation.read next to system/Patient.read, and press Save APIs. Do not pick system/*.read.`,
    done: scopeBack,
  },
  {
    title: 'See the care roster come back',
    how: `Move the clock 16 minutes. Token requests shows 200 with kid ${EPIC_KID} and both scopes. The log of ${EPIC} reads the patients and their vital signs, and the Audit log shows 200.`,
    done: syncWorks,
  },
  ask(
    'Least privilege on the registration',
    'To avoid the next refusal a colleague wants system/*.read on the registration and in epic.scopes. What do you answer?',
    [
      'Fine, read access cannot do harm',
      'No. The sync needs Patient and Observation only. A wildcard reads every resource of every patient of the hospital with the same private key, so a leaked key would expose all of it. Ask for each scope the use case needs and let Bayview approve each one, and alert on invalid_client and invalid_scope answers',
      'Yes, but only in Production',
      'No, because a wildcard makes each call slower',
    ],
    1,
    'System scopes are not tied to one patient, so the minimum necessary rule applies to the registration itself. A narrow list is also faster to approve for the customer.',
  ),
]

export const hl7 = [
  {
    title: 'See the copies in the LIS',
    how: 'HL7 interfaces from the console menu, Bayview LIS. In Encounters, many rows are marked Duplicate: a visit number that was opened before, since 06:50.',
    done: (s) => seen(s, 'hl7:lis'),
  },
  {
    title: 'Find a message that Epic sent twice',
    how: 'Message Browser. Set ACK to No ACK in time and open an entry with Try 2 or 3. The first try has the note: ACK came after the timeout and Epic closed the connection.',
    done: (s) => seen(s, 'hl7:retry'),
  },
  {
    title: `Look at the interface ${HL7_IFACE}`,
    how: `Dashboard. Read ACK timeouts and Reconnects of ${HL7_IFACE}, then open it and read its ACK timeout of 30 s. In the log of ${HL7} every try ends with LIS ACK AA.`,
    done: (s) => seen(s, 'hl7:interfaces'),
  },
  ask(
    'Where the copies come from',
    `Epic counts 30 s for each ACK. The index job of the LIS made it take 24 to 46 s from 06:50. ${HL7} is set to hl7.ackMode AFTER_PROCESSING. What made the copies?`,
    [
      'Epic has a bug and sends every message twice',
      'The LIS writes each encounter twice when it is slow',
      `${HL7} ACKs only after the LIS answered. When that took more than 30 s, Epic gave up on the ACK, closed the connection, reconnected and sent the same message again with the same MSH-10. The first try had already reached the LIS, so the second one opened the visit again`,
      'Two replicas of the app each took the message',
    ],
    2,
    'MLLP delivers at least once: a sender that gets no ACK in time cannot know whether the receiver got the message, so it sends it again. The receiver must expect the same message more than once.',
  ),
  ask(
    'What stops the resends',
    `The index job runs again from 10:20 to 10:50. Epic is a partner system with its own 30 s timeout. What do you change in ${HL7}?`,
    [
      'Ask Bayview to raise the ACK timeout of Epic to 600 seconds, and leave the app as it is',
      `Set hl7.ackMode to ON_RECEIPT: the app takes the message, answers AA at once and forwards it to the LIS afterwards, so the answer of Epic does not depend on the speed of the LIS. The app then owns the errors, which Epic will not see`,
      'Stop the interface during the index job',
      'Delete the duplicates every night with a script',
    ],
    1,
    'A change of the partner timeout moves the cliff and is not ours to make. Answering on receipt is the usual cure for a slow receiver, and it moves the duty of keeping and retrying the message to the app.',
  ),
  {
    title: 'Answer on receipt',
    how: `Runtime Manager, Production, ${HL7}, Settings, Properties. Set hl7.ackMode to ON_RECEIPT and Apply Changes. Do this before 10:20, when the index job starts again (a fix made later is proved by the next slow window: the LIS is slow again from 12:20, 14:20 and 16:20 for 30 minutes).`,
    done: ackOnReceipt,
  },
  {
    title: 'Prove it through the next slow window',
    how: `Move the clock 10 minutes at a time until the slow window of the LIS has passed: 10:55 for the window 10:20 to 10:50, or 5 minutes after the end of the next window (12:55, 14:55, 16:55) if your change came after 10:20. In Bayview LIS no new Duplicate row appears from 10:20. In Message Browser the messages of the window have AA at the first try, and the ACK timeouts of ${HL7_IFACE} do not grow.`,
    done: noMoreCopies,
  },
  ask(
    'What ACK on receipt hides',
    `With ACK on receipt, a message that the LIS refuses with AE was already ACKed with AA to Epic. Where does the error show now?`,
    [
      'In the error list of Epic, as for any NACK',
      'The LIS sends a second ACK later',
      'Only in the app: its log and its error store. Epic saw AA and will not show it or send it again, so the app must keep each message until the LIS took it, retry or park the failures, and alert on them, and someone reads the error store every day',
      'Nowhere, because AE cannot follow AA',
    ],
    2,
    'ACK on receipt hands the responsibility from the sender to the receiver. It is fast and fine for a durable hand-over, but the receiver now owns order, retries and errors. The copies that are in the LIS are for the LIS team to merge.',
  ),
]

export const aws = [
  { ...sawLogs(AWS), title: `Read the log of ${AWS}`, how: `Runtime Manager, Production, ${AWS}, Logs. POST /pod fails at Put Object: User ${AWS_USER} is not authorized to perform s3:PutObject on a key under pod/. The health check of the app would fail too.` },
  {
    title: 'Find the denied call in CloudTrail',
    how: `AWS from the console menu, CloudTrail, Event history. Set Lookup attributes to User name and ${AWS_USER}: PutObject, AccessDenied, every few minutes since 06:15. Then look for the change before it: PutUserPolicy at 06:10 by ci-terraform.`,
    done: (s) => seen(s, 'aws:event:AccessDenied'),
  },
  ask(
    'What the message says',
    `The errorMessage says: not authorized to perform s3:PutObject on resource .../pod/2026/11/26/SL-51022.json because no identity-based policy allows the s3:PutObject action. The access key of ${AWS_USER} is Active. What is the cause?`,
    [
      'The bucket policy has an explicit deny',
      'The KMS key of the bucket is disabled',
      'The access key is inactive',
      `The policy ${AWS_POLICY} of the user was written again by Terraform at 06:10, and its statement WritePods now allows the prefix pods/ and not pod/. No allow matches the key of the app, so S3 denies it, and the connection itself is fine`,
    ],
    3,
    'IAM names the kind of policy in the message: an explicit deny points at a bucket or an organization policy, no identity-based policy allows points at the policy of the user, a kms: action points at the key. An inactive key fails earlier, with another code.',
  ),
  {
    title: 'Read the policy',
    how: `IAM, Users, ${AWS_USER}, Permissions, ${AWS_POLICY}. The statement WritePods has the resource arn:aws:s3:::${AWS_BUCKET}/pods/*. The app writes the keys pod/.`,
    done: (s) => seen(s, `aws:iam:user:${AWS_USER}`),
  },
  {
    title: 'Fix the prefix and nothing more',
    how: `Edit the policy ${AWS_POLICY}: WritePods gets the resource arn:aws:s3:::${AWS_BUCKET}/pod/* again. Not the whole bucket and not Resource *. Save changes. The Terraform module of the logistics team must get the same fix.`,
    done: policyFixed,
  },
  {
    title: 'Check it in the policy simulator',
    how: `IAM, Policy simulator, user ${AWS_USER}: s3:PutObject on a key under pod/ is allowed, on another prefix and s3:DeleteObject are denied.`,
    done: (s) => policyFixed(s) && seen(s, 'aws:iam:simulator'),
  },
  {
    title: 'Archive the proofs of delivery',
    how: `Move the clock 8 minutes. POST /pod answers 202 again, S3, ${AWS_BUCKET}, Objects shows the new proofs under pod/ with encryption SSE-KMS, and the events reach the queue.`,
    done: podsArchived,
  },
  ask(
    'Keeping a typo out of a policy',
    'A least privilege rewrite of a policy broke a production feed. What catches it before the change is applied?',
    [
      'A pipeline step that runs the policy simulator for the actions each app needs, such as PutObject on pod/, and fails the Terraform change when one is denied, plus an alert on AccessDenied events of the service user in CloudTrail',
      'Give the service user AdministratorAccess so it cannot be denied',
      'Never change a policy after the first deploy',
      'Ask the carriers to send fewer proofs',
    ],
    0,
    'Least privilege is right, but it must be tested: the same simulator that a person uses in the console can run in the pipeline. An alert on AccessDenied finds a policy mistake in minutes, and the Message Error Count alert of the app had fired at 06:20 already.',
  ),
]
