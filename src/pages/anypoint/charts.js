import { DAY, dateText, timeText } from '../../lab/platform.js'

export const COLORS = { blue: '#0176d3', teal: '#0b827c', violet: '#7f56d9', green: '#2e844a', amber: '#b86e00', red: '#ba0517' }

// A measured value is never perfectly flat. Adds a small, repeatable wobble to a chart point: the same series and time
// always give the same number. Only for drawing: alerts and lab checks read the exact value.
export function lively(value, key, t, spread = 3) {
  if (!value) return value
  let h = Math.floor(t / 60000)
  for (const c of key) h = (h * 31 + c.charCodeAt(0)) >>> 0
  const noise = ((Math.imul(h ^ (h >>> 13), 1274126177) >>> 0) % 1000) / 1000 - 0.5
  const next = Math.round((value + (noise + Math.sin(t / 1500000 + key.length) / 2) * spread) * 10) / 10
  // never moves a point across the 85% line the pages mark in red
  return value < 85 ? Math.min(84.9, Math.max(1, next)) : Math.min(100, Math.max(85, next))
}

// Cuts the time before `end` into equal pieces, each [from, to], with the label of its end
export function bucketsOf(end, range, count) {
  const size = range / count
  const ranges = Array.from({ length: count }, (_, i) => [end - range + i * size, end - range + (i + 1) * size])
  return { ranges, labels: ranges.map(([, to]) => (range > DAY ? `${dateText(to).slice(5)} ${timeText(to).slice(0, 5)}` : timeText(to).slice(0, 5))) }
}
