// Where each call of a trace starts and how long its bar is, for a flat list of calls with their depth and time (the hops of
// Live trace). A call only knows how long it took, so the calls inside it are laid one after the other in the middle of it,
// and top level calls follow each other. Pure. Returns [{ left, width }] in percent of the whole, one per call.
export function layoutHops(list) {
  const roots = []
  const stack = []
  list.forEach((h, i) => {
    const node = { i, ms: Number.isFinite(h.ms) ? h.ms : null, kids: [] }
    while (stack.length && list[stack[stack.length - 1].i].depth >= h.depth) stack.pop()
    ;(stack.length ? stack[stack.length - 1].kids : roots).push(node)
    stack.push(node)
  })
  const spot = new Array(list.length).fill(null)
  let end = 0
  const place = (n, start) => {
    const ms = n.ms ?? 0
    spot[n.i] = [start, n.ms]
    end = Math.max(end, start + ms)
    const inner = n.kids.reduce((sum, k) => sum + (k.ms ?? 0), 0)
    let next = start + Math.max(0, ms - inner) / 2
    for (const k of n.kids) {
      place(k, next)
      next += k.ms ?? 0
    }
  }
  let cursor = 0
  for (const r of roots) {
    place(r, cursor)
    cursor = end
  }
  const total = Math.max(end, 1)
  return spot.map((s) => (s && s[1] !== null ? { left: Math.min((s[0] / total) * 100, 98), width: Math.max((s[1] / total) * 100, 1.5) } : null))
}
