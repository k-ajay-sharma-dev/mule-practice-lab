import { WRITEUP_PASS } from '../../store/lab-writeups.js'

const pct = (r) => `${Math.round(r * 100)}%`
const avg = (xs) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : null)

// Per group, from the stores in this browser only: solved labs (pl.lab.solved, passed in), drills (pl.lab.drills),
// write-ups (pl.lab.writeups) and mystery incidents (pl.lab.mystery).
export function groupStats(sections, solved, { drills, writeups, mysteries }) {
  return sections.map(([name, labs]) => {
    const ids = new Set(labs.map((l) => l.id))
    const runs = drills.history.filter((d) => ids.has(d.id))
    const revealed = mysteries.filter((m) => ids.has(m.id) && m.end === 'revealed')
    const bests = labs.map((l) => drills.best[l.id]).filter(Number.isFinite)
    const covers = labs.map((l) => writeups[l.id]?.best).filter(Number.isFinite)
    const done = labs.filter((l) => solved[l.id]).length
    const hints = runs.reduce((sum, d) => sum + (Number(d.hints) || 0), 0)
    const giveUps = runs.filter((d) => d.gaveUp).length + revealed.length
    const drill = avg(bests)
    const cover = avg(covers)
    // trouble on record: give ups, hints, a low drill score or a thin write-up
    const troubled = giveUps > 0 || hints > 0 || (drill !== null && drill < 70) || (cover !== null && cover < WRITEUP_PASS)
    // higher is weaker: what is left to solve, plus the signs of trouble on what was tried
    const weakness = (1 - done / Math.max(1, labs.length)) * 30 + giveUps * 12 + hints * 3 + (drill === null ? 0 : (100 - drill) * 0.3) + (cover === null ? 0 : (1 - cover) * 20)
    const struggled = new Set([...runs.filter((d) => d.gaveUp).map((d) => d.id), ...revealed.map((m) => m.id)])
    const redo = labs
      .map((l) => {
        if (struggled.has(l.id)) return [l, 'you gave it up']
        if (Number.isFinite(drills.best[l.id]) && drills.best[l.id] < 60) return [l, `drill score ${drills.best[l.id]}`]
        if (solved[l.id] && Number.isFinite(writeups[l.id]?.best) && writeups[l.id].best < WRITEUP_PASS) return [l, `write-up covered ${pct(writeups[l.id].best)}`]
        return null
      })
      .filter(Boolean)
    const fresh = labs.filter((l) => !solved[l.id]).map((l) => [l, 'not solved yet'])
    const noWriteup = labs.filter((l) => solved[l.id] && !writeups[l.id]).map((l) => [l, 'solved, no write-up yet'])
    return { name, total: labs.length, done, hints, giveUps, drill, cover, troubled, weakness, next: [...redo, ...fresh, ...noWriteup].slice(0, 2) }
  })
}
