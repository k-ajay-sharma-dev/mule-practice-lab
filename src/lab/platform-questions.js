// Questions for the Practice Exam and the Mock Interview, built from the guided Platform Labs. Plain functions over
// PLATFORM_LABS, so scripts can check them.
//
// The exam only takes the questions of a lab that stand on their own with the scenario: a "why" question or a
// colleague's proposal. A question that asks what the logs or a screen of the console show needs the console, so it
// stays in the lab.

const STANDS_ALONE = /^(Why\b|A colleague\b|A teammate\b|Someone\b)|\b(colleague|teammate)\b/
const NEEDS_CONSOLE =
  /\b(the logs?|this error|the message|the block|error block|the dashboard|the chart|the graph|you see|shown|on (the )?screen|the list|this mail|the mail|the table|the trace|this log|the output|the result|the screen|the evidence|above|below|the panel|the page|the tab|the status record|part \d+|step \d+)\b/i

export const standsAlone = (step) =>
  Boolean(step.ask) && STANDS_ALONE.test(step.ask) && !NEEDS_CONSOLE.test(step.ask) && Array.isArray(step.options) && Boolean(step.options[step.right])

const labId = (lab) => `pl:${lab.id}`

// One exam "problem" per lab that has such questions.
export function platformExamProblems(labs, linkOf = () => '/platform-lab') {
  return labs
    .map((lab) => ({
      id: labId(lab),
      area: 'platform-lab',
      title: `Platform Lab: ${lab.title}`,
      description: lab.scenario,
      link: linkOf(lab.id),
      quiz: lab.steps.filter(standsAlone).map((s) => ({
        type: 'single',
        prompt: `**${lab.title}.** ${s.ask}`,
        options: s.options,
        answer: s.right,
        explain: s.reason,
        needsScenario: true,
      })),
    }))
    .filter((p) => p.quiz.length)
}

// Open questions for the Mock Interview: the scenario of each lab with its lesson as the model answer, and the
// questions of the lab that stand on their own.
export function platformTalkQuestions(labs, linkOf = () => '/platform-lab') {
  return labs.flatMap((lab) => {
    const base = { area: 'platform-lab', title: lab.title, scenario: lab.scenario, link: linkOf(lab.id) }
    const out = []
    if (lab.why) {
      out.push({
        ...base,
        key: `${labId(lab)}:why`,
        prompt: 'Walk me through how you would handle this, and why.',
        answer: [lab.why, `**The route the lab takes.**\n${lab.steps.map((s, i) => `${i + 1}. ${s.title}`).join('\n')}`].join('\n\n'),
      })
    }
    lab.steps.forEach((s, i) => {
      if (standsAlone(s)) out.push({ ...base, key: `${labId(lab)}:${i}`, prompt: s.ask, answer: [`**${s.options[s.right]}**`, s.reason].filter(Boolean).join('\n\n') })
    })
    return out
  })
}
