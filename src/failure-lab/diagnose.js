// The first question of a failure: what is the root cause? The right answer is the opening sentence of the failure's own
// cause. The wrong answers are the causes of other failures of the same system, so each one is a real way this kind of
// system breaks and only the evidence tells which one this is. The order is fixed by the failure id, so a restart shows
// the same question. Pure, so scripts/check-failure-sim.js can test it.

export const hashOf = (text) => {
  let h = 2166136261
  for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 16777619)
  return h >>> 0
}

// The opening of a text: whole sentences until it is at least 110 characters long, cut at 240. Every option is cut the
// same way, so the length of an option does not tell which one is right.
export function firstSentence(text) {
  const parts = String(text).trim().split(/(?<=[.!?])\s+/)
  let s = parts[0] ?? ''
  for (let i = 1; s.length < 110 && i < parts.length; i++) s = `${s} ${parts[i]}`
  return s.length > 240 ? `${s.slice(0, 237)}...` : s
}

export const WRONG_CAUSES = 3

export function diagnosis(sys, f) {
  const own = firstSentence(f.cause)
  const others = sys.failures
    .filter((x) => x.id !== f.id)
    .map((x) => ({ text: firstSentence(x.cause), key: hashOf(`${f.id}|${x.id}`) }))
    .filter((x, i, all) => x.text !== own && all.findIndex((y) => y.text === x.text) === i)
    .sort((a, b) => a.key - b.key)
    .slice(0, WRONG_CAUSES)
    .map((x) => x.text)
  const right = hashOf(f.id) % (others.length + 1)
  const options = [...others.slice(0, right), own, ...others.slice(right)]
  return { question: 'Read the console, the counters and the evidence. What is the root cause?', options, right }
}
