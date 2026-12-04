// The project tasks of the Studio labs. A build task used to be one flow with a list of components. Here it is a project the
// way a team has it: several Mule files (global configuration, the flows of the integration, sub-flows both share, the
// error handling), several flows, the failure scenarios (what each error does), and the properties file.
//
// One entry for each lab, in a file of ./studio-project/. The key is the id of the lab, or 'lab-id/studio-project-name' when
// the lab has several Studio projects (the API-led build lab has ten):
//   'p-setup-sftp': {
//     brief:      the text of the Task tab: what the integration does and what the project must hold (not the code),
//     checks:     [chk(group, label, { in?, flow?, has?, not? })]: each is ticked when the files of the project match,
//     fixedFiles: { path: text }: the model answer (every file of the project that the learner writes), shown on request,
//   }
// The lab keeps its own Studio step and its own `solve`: the upgrade below only replaces the old one-flow task.
import { PROJECT as led } from './studio-project/led.js'
import { PROJECT as ledBuild } from './studio-project/led-build.js'
import { PROJECT as setupFiles } from './studio-project/setup-files.js'
import { PROJECT as setupMessaging } from './studio-project/setup-messaging.js'
import { PROJECT as setupSaas } from './studio-project/setup-saas.js'
import { PROJECT as e2eA } from './studio-project/e2e-a.js'
import { PROJECT as e2eB } from './studio-project/e2e-b.js'
import { PROJECT as flows } from './studio-project/flows.js'

export const PROJECTS = { ...led, ...ledBuild, ...setupFiles, ...setupMessaging, ...setupSaas, ...e2eA, ...e2eB, ...flows }

export function upgradeStudioTasks(lab) {
  if (!Object.keys(PROJECTS).some((k) => k === lab.id || k.startsWith(`${lab.id}/`))) return lab
  return {
    ...lab,
    start() {
      const s = lab.start()
      const tasks = {}
      for (const [key, task] of Object.entries(s.studioTasks ?? {})) {
        const p = task.checks ? null : (PROJECTS[`${lab.id}/${key}`] ?? PROJECTS[lab.id])
        tasks[key] = p ? { build: true, brief: p.brief, checks: p.checks, fixed: '', fixedFiles: p.fixedFiles } : task
      }
      s.studioTasks = tasks
      return s
    },
  }
}
