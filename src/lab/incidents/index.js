// What each system adds to the generated incident labs (lab/incident.js). One file per system, named like the system in
// failure-lab/systems. A file exports up to four objects, each keyed by failure id and each may be empty:
//
//   QUICK[id]     the action for tonight (the right option of failure.quick), done in the real console. The lab then asks
//                 which action to take and has a step "Do it in <where>". Without an entry the action is a button in the
//                 Incident panel of Runtime Manager.
//   FIX[id]       a permanent fix that is a setting of a system and not code. It replaces the Studio, commit and
//                 redeploy steps with "Fix the cause in <where>"; the application recovers once done() is true.
//   SECOND[id]    the change for the second problem, done in a real console or in Studio (see ./second.js). The lab then
//                 asks which change to make and has a step "Do it in <where>", in place of the buttons of the Incident panel.
//   OVERRIDES[id] (lab, { sys, f }) => lab, to change anything else of one lab: steps, mail, start state, solve.
//                 Steps are { title, how, done(state) } or ask(...); after adding or removing a question, rebuild
//                 lab.answers as { stepIndex: rightOption }.
//
// An action (QUICK, FIX and SECOND) is:
//   { where,                 the console, as in the product menu ('Kafka', 'Databases', 'Runtime Manager', ...)
//     how(f),                the text of the step
//     seed(state, f),        optional: changes the new lab state in place, so the console shows the problem
//     done(state, f),        true once the learner did it; must be false for the seeded state
//     solve(state, f),       -> the state after doing it, with the same functions the console calls
//     stops,                 only for a restart: the lab notes the stop, so that a start after it counts
//     keeps(files),          QUICK only: true when these Studio files are the action for tonight, so their jar runs as before
//     built(files) }         SECOND in Studio only: true when the files hold the change, so their jar is the second version
// An app of the lab is state.apps.find((a) => a.incident === f.id). Ready made actions are in ./kit.js.
//
// Check with: node scripts/check-incident-labs.js <systemId>
import * as sftp from './sftp.js'
import * as ftp from './ftp.js'
import * as blob from './blob.js'
import * as fileshare from './fileshare.js'
import * as anypointmq from './anypointmq.js'
import * as activemq from './activemq.js'
import * as servicebus from './servicebus.js'
import * as kafka from './kafka.js'
import * as sqlserver from './sqlserver.js'
import * as oracle from './oracle.js'
import * as batch from './batch.js'
import * as email from './email.js'
import * as http from './http.js'
import * as salesforce from './salesforce.js'

const ALL = [sftp, ftp, blob, fileshare, anypointmq, activemq, servicebus, kafka, sqlserver, oracle, batch, email, http, salesforce]
const merged = (key) => Object.assign({}, ...ALL.map((s) => s[key]))

export const QUICK = merged('QUICK')
export const FIX = merged('FIX')
export const OVERRIDES = merged('OVERRIDES')
export const SECOND = merged('SECOND')
