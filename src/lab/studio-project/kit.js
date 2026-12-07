// Helpers for the project tasks of the Studio labs (see ../studio-project.js).
import { flowHas, hasFlow } from '../../studio/lab-task.js'

// One line of the task list:
//   chk('Group', 'text the learner reads', { in?, flow?, has?, not? })
// `in`   a part of the path of the file the check reads (default: all Mule files), for example 'global.xml' or 'config.yaml'
// `flow` the name of a flow or sub-flow: `has` and `not` are then looked for only inside that flow
// `has`  a regular expression that must match, `not` one that must not (white space is one space, comments are gone, case is ignored)
// With `flow` and no `has` the line only asks for the flow to exist.
export function chk(group, label, { in: scope, flow, has, not } = {}) {
  const out = { group, label }
  if (scope) out.in = scope
  if (flow) {
    out.flow = flow
    out.has = has ? flowHas(flow, has) : hasFlow(flow)
    if (not) out.not = flowHas(flow, not)
  } else {
    if (has) out.has = has
    if (not) out.not = not
  }
  return out
}
