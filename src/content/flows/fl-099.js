import { design, flow, source, step } from '../../flow/dsl.js'

export default {
  id: 'fl-099',
  category: 'flows',
  title: 'Order Sync Heartbeat: Log a Line Every 5 Minutes',
  level: 'BEGINNER',
  tags: ['scheduler', 'logging', 'monitoring', 'retail'],
  estMinutes: 10,
  flowChecks: [
    {
      label: 'A Scheduler starts the flow: Scheduling strategy fixed-frequency, Frequency 5, Time unit MINUTES',
      rule: { type: 'source', component: 'scheduler', where: { strategy: 'fixed-frequency', frequency: 5, timeUnit: 'MINUTES' } },
    },
    {
      label: 'A Set Variable has Name serviceName and Value order-sync',
      rule: { type: 'exists', component: 'set-variable', where: { variableName: 'serviceName', value: 'order-sync' } },
    },
    { label: 'A Transform Message or Set Payload builds the heartbeat message before a Logger', rule: { type: 'before', first: ['transform', 'set-payload'], then: 'logger' } },
    {
      label: 'That Transform Message or Set Payload uses vars.serviceName, the text ALIVE and now()',
      rule: {
        type: 'any',
        rules: [
          {
            type: 'all',
            rules: [
              { type: 'exists', component: 'transform', where: { script: 'vars.serviceName' } },
              { type: 'exists', component: 'transform', where: { script: 'ALIVE' } },
              { type: 'exists', component: 'transform', where: { script: 'now()' } },
            ],
          },
          {
            type: 'all',
            rules: [
              { type: 'exists', component: 'set-payload', where: { value: 'vars.serviceName' } },
              { type: 'exists', component: 'set-payload', where: { value: 'ALIVE' } },
              { type: 'exists', component: 'set-payload', where: { value: 'now()' } },
            ],
          },
        ],
      },
    },
    {
      label: 'A Logger has Level INFO and its Message includes payload, so the built message is logged',
      rule: { type: 'exists', component: 'logger', where: { level: 'INFO', message: 'payload' } },
    },
  ],
  simulation: {
    tests: [
      {
        name: 'The Scheduler fires and a heartbeat is logged',
        about: 'One run of the Scheduler writes an INFO line with the service name and the status ALIVE.',
        trigger: { schedule: {} },
        expect: { noError: true, logs: [{ level: 'INFO', has: 'order-sync' }, { level: 'INFO', has: 'ALIVE' }] },
      },
    ],
  },
  referenceFlow: design(
    flow('order-sync-heartbeat', source('scheduler', { strategy: 'fixed-frequency', frequency: 5, timeUnit: 'MINUTES' }), [
      step('set-variable', { variableName: 'serviceName', value: 'order-sync' }),
      step('transform', {
        script: '%dw 2.0\noutput application/json\n---\n{ service: vars.serviceName, status: "ALIVE", time: now() }',
      }),
      step('logger', { level: 'INFO', message: '#[payload]' }),
    ]),
  ),
  description: `
A retailer runs an application called \`order-sync\`. Last month it stopped without anyone noticing for two hours.

The operations team now wants a **heartbeat**: a small log line written on a regular schedule. If the lines stop appearing, the team knows something is wrong.

A **Scheduler** is the component that starts a flow on a timer. No outside system has to call it.

**Requirements**
- Run every 5 minutes. Use a fixed frequency of \`5\` with the time unit \`MINUTES\`.
- Keep the service name \`order-sync\` in a variable called \`serviceName\`.
- Build a small JSON message with the service name, the status \`ALIVE\` and the current time.
- Write that message to the log at INFO level.

**Design the flow.**
`,
  answerTemplate: `## Trigger

## Building the heartbeat message

## Logging

## How the team uses it
`,
  keyPoints: [
    'A Scheduler is the right source because nothing calls this flow from outside.',
    'Fixed frequency suits "every 5 minutes". A cron expression suits a specific time of day.',
    'A Scheduler brings no business data, so the flow builds its own message.',
    'Transform Message builds the JSON, reading vars.serviceName and calling now() for the time.',
    'The value of a heartbeat is its absence: a missing line is the signal that something stopped.',
  ],
  solution: `
1. **Scheduler**, strategy \`fixed-frequency\`, frequency \`5\`, time unit \`MINUTES\`.
2. **Set Variable** \`serviceName\` with the value \`order-sync\`.
3. **Transform Message** with this script:

\`\`\`
%dw 2.0
output application/json
---
{ service: vars.serviceName, status: "ALIVE", time: now() }
\`\`\`

4. **Logger** at INFO level with the message \`#[payload]\`.

The flow has no response step, because no caller is waiting for an answer. The log line is the whole result.
`,
  followUps: [
    {
      q: 'When would you use a cron expression instead of a fixed frequency?',
      a: 'When the run must happen at a specific time or on specific days, for example 02:00 every weekday. A heartbeat only needs a steady rhythm, so fixed frequency fits.',
    },
    {
      q: 'The application runs on a cluster of several Mule instances. How many heartbeats do you see every 5 minutes?',
      a: 'One. In a cluster the Scheduler runs only on the primary node. On CloudHub 1.0 with several workers, each trigger runs on one worker, though not always the same one.',
    },
    {
      q: 'Who notices when the heartbeat stops?',
      a: 'Nobody, unless something watches the log. A monitoring tool needs an alert that fires when no heartbeat line has arrived for a set time.',
    },
  ],
}
