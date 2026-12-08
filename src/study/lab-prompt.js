// The prompt Copy for AI puts on the clipboard in the Platform Lab: the scenario, where the learner stands, and the
// files of the Studio project that matter. The right option of a question is never marked.
export const LAB_KINDS = [
  {
    key: 'hint',
    label: 'Give me a hint',
    about: 'The next step, without the answer',
    ask: 'Give me one hint for my next step. Do not give the full solution. Say where to click or what to look at, then ask me one question that leads me on.',
  },
  {
    key: 'stuck',
    label: 'I am stuck',
    about: 'Why this step is not ticked yet',
    ask: 'I did something and the step is not marked as done, or I cannot see how to do it. Compare my work with the step and tell me what is missing or in the wrong place, in simple words.',
  },
  {
    key: 'explain',
    label: 'Explain the problem',
    about: 'What happened and why, in plain words',
    ask: 'Explain this production problem in plain words: what happens, why it can happen in MuleSoft, and which idea an interviewer would test with it. Do not do the steps for me.',
  },
  { key: 'context', label: 'Only the lab and my work', about: 'Type your own request after it', ask: null },
]

const intro = 'I am practising MuleSoft in a simulator that imitates Anypoint Platform and Anypoint Studio. '
const ask = (kind) => LAB_KINDS.find((k) => k.key === kind)?.ask
const fenced = (path, text) => `### ${path}\n\`\`\`\n${String(text).trim().slice(0, 12000)}\n\`\`\``
const join = (kind, parts) => [intro + (ask(kind) ?? ''), ...parts].filter(Boolean).join('\n\n').trim()

// the files of the lab's Studio projects that the learner has changed
function changedFiles(before, after) {
  const start = new Map((before ?? []).flatMap((p) => Object.entries(p.files ?? {}).map(([path, text]) => [`${p.name}/${path}`, text])))
  return (after ?? []).flatMap((p) => Object.entries(p.files ?? {}).map(([path, text]) => [`${p.name}/${path}`, text])).filter(([path, text]) => start.get(path) !== text)
}

// the step panel: { lab, done: [bool], answers, state }
export function labPrompt({ lab, done, answers, state }, kind) {
  const current = done.indexOf(false)
  const steps = lab.steps.map((s, i) => `${i + 1}. [${done[i] ? 'done' : i === current ? 'current' : 'to do'}] ${s.title}`).join('\n')
  const step = lab.steps[current]
  let now = ''
  if (step?.ask) now = [`## The current question\n${step.ask}`, ...step.options.map((o, i) => `- ${o}${answers[current] === i ? ' (my choice)' : ''}`)].join('\n')
  else if (step) now = [`## The current step\n${step.title}\n${step.how ?? ''}`, step.code ? `\`\`\`\n${step.code}\n\`\`\`` : ''].filter(Boolean).join('\n')
  const files = changedFiles(lab.start().studio, state.studio).slice(0, 4)
  return join(kind, [`## Lab: ${lab.title}\n${lab.scenario}`, `## Steps\n${steps}`, now, files.length ? ['## Files I changed', ...files.map(([p, t]) => fenced(p, t))].join('\n\n') : ''])
}

// the Anypoint Task view in Studio: { title, happened, goal, rows, files: [[path, text]] }
export function taskPrompt({ title, happened, goal, rows, files }, kind) {
  const changes = rows.map((r, i) => `${i + 1}. [${r.done ? 'done' : 'not done'}] ${r.say ?? `${r.move ? 'Move' : r.put ? (r.find ? 'Change' : 'Add') : 'Remove'} ${r.component}`} in ${r.path}`).join('\n')
  return join(kind, [`## Task: ${title}\nWhat happened: ${happened}\nWhat I have to do: ${goal}`, changes ? `## Changes\n${changes}` : '', ['## My files now', ...files.map(([p, t]) => fenced(p, t))].join('\n\n')])
}

// the task view of the other labs in Studio: { title, brief, results: [{ label, pass }], files, active }
export function buildTaskPrompt({ title, brief, results, files, active }, kind) {
  const parts = results.map((r, i) => `${i + 1}. [${r.pass ? 'done' : 'not done'}] ${r.label}`).join('\n')
  // the file on screen first, then the other Mule files and settings of the project
  const own = Object.keys(files).filter((p) => p.startsWith('src/main/'))
  const paths = [...new Set([active, ...own])].filter((p) => files[p] !== undefined).slice(0, 5)
  return join(kind, [`## Task: ${title}\n${brief ?? ''}`, `## What has to be there\n${parts}`, ['## My files now', ...paths.map((p) => fenced(p, files[p]))].join('\n\n')])
}
