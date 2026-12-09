// Anypoint Studio inside the troubleshooting labs. The lab has a Studio project that holds the flow with the fault: the
// learner opens it in Studio, finds the cause in the XML and fixes it. The Task tab says what the symptom is and lists what the
// fixed files must look like; each line ticks when the project meets it. The lab's own steps (the properties, the redeploy,
// the proof) stay as they are: this step is the part of the diagnosis that happens in the code.
//
// One entry for each lab, in a file of src/lab/studio-fix/ (one file for each group of labs):
//   'p-lab-id': {
//     after:  the title of the step of the lab after which the Studio step goes,
//     app:    the name of the Studio project (the Mule application of the lab, for example 'order-history-sys-api'),
//     title:  the title of the new step (default: 'Find the cause in Studio and fix the flow'),
//     how:    what the learner does in this step, in the style of the lab (no code of the fix),
//     brief:  the text of the Task tab: the symptom and what the flow must do after the fix, but not the fix itself,
//     xml:    the Mule XML of the flow with the fault (the elements of the file, without <mule>); none when the fault is in a file
//             of the project that is not a flow,
//     files:  { path: text } the other files of the project with the fault (config.yaml, log4j2.xml, pom.xml), optional,
//     fixedFiles: { path: text } the same files, fixed (shown by "Show the model answer"), optional,
//     fixed:  the same flow, fixed (shown by "Show the model answer"),
//     checks: [{ label, has?, not?, in? }]: the fixed files must match every `has` regular expression and no `not`; `in` names
//             the file (a part of its path, for example 'config.yaml') the check reads, the Mule files when it is not given,
//   }
import { markStudioTask } from './platform.js'
import { insertStep } from './studio-infuse.js'
import { wrapMule } from '../studio/lab-task.js'
import { runnable } from './studio-project.js'
import { loosened } from './loosen.js'
import { FIX as jobsApi } from './studio-fix/jobs-api.js'
import { FIX as failures } from './studio-fix/failures.js'
import { FIX as filesDb } from './studio-fix/files-db.js'
import { FIX as messaging } from './studio-fix/messaging.js'
import { FIX as systems } from './studio-fix/systems.js'
import { FIX as cloud } from './studio-fix/cloud.js'
import { FIX as setupFiles } from './studio-fix/setup-files.js'
import { FIX as setupMessaging } from './studio-fix/setup-messaging.js'
import { FIX as setupSystems } from './studio-fix/setup-systems.js'
import { FIX as led } from './studio-fix/led.js'
import { FIX as ledMore } from './studio-fix/led-more.js'
import { FIX as moreJobs } from './studio-fix/more-jobs.js'
import { FIX as moreMessaging } from './studio-fix/more-messaging.js'
import { FIX as moreSystems } from './studio-fix/more-systems.js'
import { FIX as configOps } from './studio-fix/config-ops.js'
import { FIX as configSecurity } from './studio-fix/config-security.js'
import { FIX as configConnectors } from './studio-fix/config-connectors.js'

const WRITTEN = { ...jobsApi, ...failures, ...filesDb, ...messaging, ...systems, ...cloud, ...setupFiles, ...setupMessaging, ...setupSystems, ...led, ...ledMore, ...moreJobs, ...moreMessaging, ...moreSystems, ...configOps, ...configSecurity, ...configConnectors }

// where the change is made: the canvas keeps what it has no field for, but cannot edit it
const WHERE = 'Make your change in the Configuration XML tab under the editor. The canvas has fields for only some settings; it keeps the others as they are.'

const readyToCheck = (cfg) => cfg.checks
  ? { ...cfg, brief: `${cfg.brief}\n\n${WHERE}`, checks: loosened(cfg.checks) }
  : cfg

export const STUDIO_FIX = Object.fromEntries(Object.entries(WRITTEN).map(([id, cfg]) => [id, readyToCheck(cfg)]))

const POM = (name) => `<project>\n  <modelVersion>4.0.0</modelVersion>\n  <groupId>com.brightmart</groupId>\n  <artifactId>${name}</artifactId>\n  <version>1.0.0</version>\n  <packaging>mule-application</packaging>\n</project>\n`

const EMPTY = '<?xml version="1.0" encoding="UTF-8"?>\n<mule xmlns="http://www.mulesoft.org/schema/mule/core"\n      xmlns:doc="http://www.mulesoft.org/schema/mule/documentation">\n\n</mule>\n'

// An entry with `checks` is a fix task (the project holds the fault). An entry without `checks` is a build task (a setup lab):
// the project is empty and `xml` is the model answer, the flow the team writes. Studio lists its components and ticks each one.
export const isBuild = (cfg) => !cfg.checks

const projectOf = (cfg) => ({
  name: cfg.app,
  assetId: cfg.app,
  version: '1.0.0',
  raml: '',
  autodiscovery: null,
  jar: null,
  files: {
    [`src/main/mule/${cfg.app}.xml`]: isBuild(cfg) || !cfg.xml ? EMPTY : wrapMule(cfg.xml),
    'src/main/resources/config.yaml': 'http:\n  port: "8081"\n',
    'pom.xml': POM(cfg.app),
    'mule-artifact.json': '{\n  "minMuleVersion": "4.6.0"\n}\n',
    ...cfg.files,
  },
})

const stepOf = (cfg) => ({
  title: cfg.title ?? (isBuild(cfg) ? 'Build the flow in Studio' : 'Find the cause in Studio and fix the flow'),
  how: cfg.how,
  done: (s) => Boolean(s.studio?.find((p) => p.name === cfg.app)?.taskDone),
})

export function infuseStudioFix(lab) {
  const cfg = STUDIO_FIX[lab.id]
  if (!cfg) return lab
  const { steps, answers } = insertStep(lab, cfg.after, stepOf(cfg))
  return {
    ...lab,
    steps,
    ...(answers && { answers }),
    start() {
      const s = lab.start()
      s.studio = [...(s.studio ?? []).filter((p) => p.name !== cfg.app), projectOf(cfg)]
      s.studioTasks = { ...s.studioTasks, [cfg.app]: isBuild(cfg) ? { brief: cfg.brief, xml: cfg.xml } : { brief: cfg.brief, checks: cfg.checks, fixed: cfg.fixed ?? '', fixedFiles: cfg.fixedFiles, ...(cfg.build && { build: true }), ...runnable(cfg) } }
      return s
    },
    solve: (start) => markStudioTask(lab.solve(start), cfg.app),
  }
}