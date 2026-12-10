// Chapter 4 of go-live part 25: the same cause in Sandbox. The release candidate of QA is sized like the test plan (2 replicas of
// 1 vCore) and waits as Pending: each environment spends the vCores of its own allocation, and what Production has left is of
// no help. If the learner moved vCores from Sandbox to Production in chapter 2, the candidate has even less room.
import { ask } from '../../platform-kit.js'
import { RETURNS } from './base.js'
import { rcRunning, rcWaited, seen } from './checks.js'

export const sandbox = [
  {
    title: 'Open the release candidate in Sandbox',
    how: `Runtime Manager, change the environment at the top of the side menu from Production to Sandbox, then ${RETURNS}, Dashboard. The status is Pending: Not enough vCores, and the note says what the other applications of Sandbox use.`,
    done: (s) => seen(s, `replicas:${RETURNS}`) && rcWaited(s),
  },
  ask(
    'Pending in a half empty Sandbox',
    'The QA team says that Sandbox looks half empty, and the release candidate of 2 replicas of 1 vCore is still Pending. Production has 1 or 2 vCores to spare after the sale fix. Why does that not help?',
    [
      'The vCores of Production and Sandbox are one pool, and the pool is used up, so a deployment of any environment waits for the whole pool',
      'A release candidate needs the approval of the change board before it may start, and the note about vCores is only a wrong message of the console',
      'Each environment spends its own allocation. The note names what the other apps of Sandbox use and what is left of the allocation of Sandbox for this app: less than the 2 vCores that the candidate needs. What is left in Production cannot be used in Sandbox',
      'Sandbox apps are limited to 0.5 vCore each by the platform, and the candidate is above the limit of an environment that is not Production',
    ],
    2,
    'The allocation is a budget per environment. The numbers in the note are the proof: what the other apps use, what is left of the allocation, and the 2 vCores that the candidate wants. The subscription can move vCores between environments, but only what the giving environment does not use, and a move for the sale makes the room of Sandbox smaller.',
  ),
  {
    title: 'Size the candidate for Sandbox',
    how: `Runtime Manager, Sandbox, ${RETURNS}, Settings, Runtime: a size that fits in what Sandbox has left, for example Replica Count 2 and Replica size 0.5 vCores (1 vCore in all), Apply Changes. A functional regression run does not need the size of Production. Do not stop or delete other apps. The candidate starts and its status is Running.`,
    done: rcRunning,
  },
  ask(
    'The size of a test copy',
    'What is the right size for a release candidate in Sandbox?',
    [
      'The same as Production, so that the test shows exactly what Production will do, whatever the size of the environment',
      'The smallest size that runs the regression tests, and the size of Production only in a performance test with its own planned budget, because Sandbox is for correctness and a load test needs a load plan',
      'Always 0.1 vCore and one replica, since a test copy is never allowed to use more than the default size',
      'No size at all: the release candidate is tested in Production behind a feature flag, where vCores are plentiful',
    ],
    1,
    'A functional test shows what the code does, not how fast. Size the copy for that, and give a performance test its own run with a budget, a date and a scale back. A rule of one size breaks the tests that need more, and a test in Production puts the customers in the test.',
  ),
]
