// Questions for the Practice Exam and the Mock Interview, built from the Failure Lab systems. Plain functions over
// SYSTEMS, so they follow every system added to systems/index.js and scripts can check them.

const right = (options) => options.map((o, i) => (o.ok ? i : -1)).filter((i) => i >= 0)

// The notes of the wrong options, so the review says why each one fails.
function why(options) {
  const ok = options.filter((o) => o.ok)
  const wrong = options.filter((o) => !o.ok)
  return [
    ...ok.map((o) => o.note),
    ...(wrong.length ? ['', 'Why not the others:', ...wrong.map((o) => `- **${o.label}**: ${o.note}`)] : []),
  ].join('\n')
}

function choice(prompt, options) {
  const answer = right(options)
  if (!answer.length || options.length < 2) return null
  if (answer.length === 1) return { type: 'single', prompt, options: options.map((o) => o.label), answer: answer[0], explain: why(options), needsScenario: true }
  if (options.length < 3) return null
  return { type: 'multi', prompt, options: options.map((o) => o.label), answer, explain: why(options), needsScenario: true }
}

const failureId = (sys, f) => `fl:${sys.id}/${f.id}`
const scenarioOf = (f) => `${f.story}\n\n**Error:** ${f.error}`

// One exam "problem" per failure: the permanent fix and the first move tonight, each with its options.
export function failureExamProblems(systems, linkOf = () => '/platform-lab?incidents') {
  return systems.flatMap((sys) =>
    sys.failures.map((f) => ({
      id: failureId(sys, f),
      area: 'failure-lab',
      title: `Failure Lab: ${sys.name}, ${f.title}`,
      description: scenarioOf(f),
      link: linkOf(sys.id, f.id),
      quiz: [
        choice(`**${sys.name}: ${f.title}.** ${f.symptom}\n\nWhich change stops this for good?`, f.permanent?.options ?? []),
        choice(`**${sys.name}: ${f.title}.** ${f.symptom}\n\nIt is live tonight. What do you do first to recover?`, f.quick?.options ?? []),
      ].filter(Boolean),
    })),
  ).filter((p) => p.quiz.length)
}

const list = (items) => (items?.length ? items.map((x) => `- ${x}`).join('\n') : '')

// Open questions for the Mock Interview: answer out loud, then compare with the runbook.
export function failureTalkQuestions(systems, linkOf = () => '/platform-lab?incidents') {
  return systems.flatMap((sys) =>
    sys.failures.flatMap((f) => {
      const rb = f.runbook ?? {}
      const base = { area: 'failure-lab', title: `${sys.name}: ${f.title}`, scenario: scenarioOf(f), link: linkOf(sys.id, f.id) }
      const out = []
      if (f.cause && rb.permanent) {
        out.push({
          ...base,
          key: `${failureId(sys, f)}:cause`,
          prompt: `${f.symptom} Explain the cause and how you would fix it for good.`,
          answer: [`**Cause.** ${f.cause}`, `**Fix for good.** ${rb.permanent}`, rb.where?.length ? `**Where.**\n${list(rb.where)}` : ''].filter(Boolean).join('\n\n'),
        })
      }
      if (rb.quick) {
        out.push({
          ...base,
          key: `${failureId(sys, f)}:tonight`,
          prompt: `${f.symptom} It is live tonight. How do you recover first, and what would you add so it does not surprise you again?`,
          answer: [`**Tonight.** ${rb.quick}`, rb.prevent?.length ? `**Next time.**\n${list(rb.prevent)}` : ''].filter(Boolean).join('\n\n'),
        })
      }
      return out
    }),
  )
}
