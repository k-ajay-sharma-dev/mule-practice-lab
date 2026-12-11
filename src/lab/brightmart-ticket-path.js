// The guided path over the support tickets (brightmart-break.js): groups by skill, easiest first, and easiest first
// inside a group. Each entry is [ticket id, what you practise]; the line must not give the cause away.
export const TICKET_PATH = [
  {
    skill: 'Trace a failed call',
    tickets: [
      ['stock-app-stopped', 'Follow a failed call down the layers to the last app it reached.'],
      ['web-rate-limit', 'Tell where a call was refused from its status code.'],
      ['phone-contract', 'Compare a channel that works with one that does not.'],
      ['slow-orders', 'Read the timings of a trace to see who gives up first.'],
    ],
  },
  {
    skill: 'Credentials and configuration',
    tickets: [
      ['payment-key', 'Use the logs to learn what an outside provider answers.'],
      ['bad-release', 'Link a failure to a recent change and undo it safely.'],
      ['client-secret-expired', 'Find which caller is refused, one layer down, and why.'],
      ['pim-token-rotated', 'Take a provider rotation from the key vault to every app that needs it.'],
    ],
  },
  {
    skill: 'Business rules and data',
    tickets: [
      ['psp-declines', 'Tell a technical error from a business "no".'],
      ['order-on-hold', 'Follow one record across systems to where it stopped.'],
      ['promo-overrides-price', 'Check a price against the rules that calculate it.'],
      ['sap-bad-count', 'Trace a wrong figure back to the system of record.'],
    ],
  },
  {
    skill: 'Security and customer care',
    tickets: [
      ['case-unassigned', 'Take a customer case from owner to resolution within its SLA.'],
      ['password-guessing', 'Investigate a security incident in the logs and contain it.'],
    ],
  },
  {
    skill: 'Queues, streams and recovery',
    tickets: [
      ['consumer-stopped', 'Diagnose work that happens later, from a queue.'],
      ['till-offline', 'Restore a store-and-forward flow and clear its backlog.'],
      ['no-order-mails', 'Find a side effect that failed quietly and deliver what was kept.'],
      ['kafka-sink-poison', 'Read consumer lag and offsets to unblock a stream.'],
      ['retention-lost-orders', 'Recover missing records without the original messages.'],
    ],
  },
]

// the ticket ids in path order
export const PATH_IDS = TICKET_PATH.flatMap((g) => g.tickets.map(([id]) => id))
