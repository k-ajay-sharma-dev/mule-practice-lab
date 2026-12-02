// Builds the lab questions for the exam and the mock interview from the live data and checks each one.
// Run: node scripts/check-lab-questions.js
const root = new URL('../src/', import.meta.url).href
const { SYSTEMS } = await import(root + 'failure-lab/systems/index.js')
const { PLATFORM_LABS } = await import(root + 'lab/platform-labs.js')
const fq = await import(root + 'failure-lab/questions.js')
const pq = await import(root + 'lab/platform-questions.js')
const { grade, validateQuestion } = await import(root + 'quiz/quiz.js')
const { chooseQuestions, scoreExam, examSummary } = await import(root + 'quiz/exam.js')
const { pickTalk, validTalk } = await import(root + 'quiz/lab-sources.js')

let errors = 0
const fail = (msg) => (errors++, console.error('FAIL', msg))

function checkExam(name, problems) {
  const ids = new Set()
  let n = 0
  for (const p of problems) {
    if (ids.has(p.id)) fail(`${name}: duplicate id ${p.id}`)
    ids.add(p.id)
    if (!p.title || !p.description || !p.link) fail(`${name}: ${p.id} lacks title, description or link`)
    p.quiz.forEach((q, i) => {
      n++
      const errs = validateQuestion(q)
      if (errs.length) fail(`${name}: ${p.id} q${i}: ${errs.join(', ')}`)
      // the right answer grades right and every other single answer grades wrong
      if (!grade(q, q.answer)) fail(`${name}: ${p.id} q${i}: its own answer is not graded right`)
      if (q.type === 'single') {
        const others = q.options.map((_, k) => k).filter((k) => k !== q.answer)
        if (others.some((k) => grade(q, k))) fail(`${name}: ${p.id} q${i}: a wrong option grades right`)
        if (!others.length) fail(`${name}: ${p.id} q${i}: no wrong options`)
      }
    })
  }
  return n
}

function checkTalk(name, list) {
  const keys = new Set()
  for (const t of list) {
    if (keys.has(t.key)) fail(`${name}: duplicate key ${t.key}`)
    keys.add(t.key)
    if (!t.prompt?.trim() || !t.answer?.trim() || !t.title || !t.area || !t.link) fail(`${name}: ${t.key} incomplete`)
    // a missing value printed as text, alone or after a label; "null" in a sentence (a null key) is fine
    if (/undefined|\[object Object\]|(^|\n|[:=]\s*)null\s*($|\n)/.test(t.prompt + '\n' + t.answer)) fail(`${name}: ${t.key} prints undefined or null`)
  }
  if (validTalk(list).length !== list.length) fail(`${name}: validTalk drops questions`)
  return list.length
}

// the failure lab rule: exactly one right permanent option
for (const s of SYSTEMS) for (const f of s.failures) {
  const ok = f.permanent?.options?.filter((o) => o.ok).length
  if (ok !== 1) fail(`failure ${s.id}/${f.id}: ${ok} right permanent options`)
}

const link = (...a) => '/x?' + a.join('&')
const fExam = fq.failureExamProblems(SYSTEMS, link)
const pExam = pq.platformExamProblems(PLATFORM_LABS, link)
const fTalk = fq.failureTalkQuestions(SYSTEMS, link)
const pTalk = pq.platformTalkQuestions(PLATFORM_LABS, link)
const failures = SYSTEMS.reduce((n, s) => n + s.failures.length, 0)

const fN = checkExam('failure exam', fExam)
const pN = checkExam('platform exam', pExam)
const fT = checkTalk('failure talk', fTalk)
const pT = checkTalk('platform talk', pTalk)

// the exam rules work on lab problems: answering right scores 100%
const items = chooseQuestions([...fExam, ...pExam], 40, new Set())
const all = new Map([...fExam, ...pExam].map((p) => [p.id, p]))
const questionOf = (i) => all.get(i.id).quiz[i.q]
const right = Object.fromEntries(items.map((i) => [`${i.id}:${i.q}`, questionOf(i).answer]))
const sum = examSummary(scoreExam(items, right, questionOf))
if (items.length !== 40 || sum.pct !== 100) fail(`exam rules on lab items: ${items.length} items, ${sum.pct}%`)
const picked = pickTalk([fTalk, pTalk], 5)
if (picked.length !== 5 || new Set(picked.map((t) => t.area)).size !== 2) fail('pickTalk does not take from both labs')

console.log(`Failure Lab: ${SYSTEMS.length} systems, ${failures} failures`)
console.log(`  exam: ${fN} questions over ${fExam.length} failures; mock: ${fT} open questions`)
console.log(`Platform Lab: ${PLATFORM_LABS.length} labs`)
console.log(`  exam: ${pN} questions over ${pExam.length} labs; mock: ${pT} open questions`)
console.log(errors ? `${errors} problems` : 'All lab questions have a right answer and pass the checks')
process.exit(errors ? 1 : 0)
