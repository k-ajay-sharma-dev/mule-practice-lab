// Anypoint Studio inside the troubleshooting labs. The lab has a Studio project that holds the flow with the fault: the
// learner opens it in Studio, finds the cause in the XML and fixes it. The Task tab says what the symptom is and lists what the
// fixed files must look like; each line ticks when the project meets it. The lab's own steps (the properties, the redeploy,
// the proof) stay as they are: this step is the part of the diagnosis that happens in the code.
//
// One entry for each lab, in a file of src/lab/studio-fix/ (one file for each group of labs):
//   'p-lab-id': {
//     after:  the title of the step of the lab after which the Studio step goes,
//     app:    the name of the Studio project (the Mule application of the lab, for example 'order-history-sync'),
//     title:  the title of the new step (default: 'Find the cause in Studio and fix the flow'),
//     how:    what the learner does in this step, in the style of the lab (no code of the fix),
//     brief:  the text of the Task tab: the symptom and what the flow must do after the fix, but not the fix itself,
//     xml:    the Mule XML of the flow with the fault (the elements of the file, without <mule>),
//     fixed:  the same flow, fixed (shown by "Show the model answer"),
//     checks: [{ label, has?, not? }]: the fixed files must match every `has` regular expression and no `not`,
//   }
import { markStudioTask } from './platform.js'
import { insertStep } from './studio-infuse.js'
import { wrapMule } from '../studio/lab-task.js'
import { FIX as jobsApi } from './studio-fix/jobs-api.js'
import { FIX as failures } from './studio-fix/failures.js'
import { FIX as filesDb } from './studio-fix/files-db.js'
import { FIX as messaging } from './studio-fix/messaging.js'
import { FIX as systems } from './studio-fix/systems.js'
import { FIX as cloud } from './studio-fix/cloud.js'

export const STUDIO_FIX = { ...jobsApi, ...failures, ...filesDb, ...messaging, ...systems, ...cloud }

const POM = (name) => `<project>\n  <modelVersion>4.0.0</modelVersion>\n  <groupId>com.brightmart</groupId>\n  <artifactId>${name}</artifactId>\n  <version>1.0.0</version>\n  <packaging>mule-application</packaging>\n</project>\n`

const projectOf = ({ app, xml }) => ({
  name: app,
  assetId: app,
  version: '1.0.0',
  raml: '',
  autodiscovery: null,
  jar: null,
  files: {
    [`src/main/mule/${app}.xml`]: wrapMule(xml),
    'src/main/resources/config.yaml': 'http:\n  port: "8081"\n',
    'pom.xml': POM(app),
    'mule-artifact.json': '{\n  "minMuleVersion": "4.6.0"\n}\n',
  },
})

const stepOf = (cfg) => ({
  title: cfg.title ?? 'Find the cause in Studio and fix the flow',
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
      s.studioTasks = { ...s.studioTasks, [cfg.app]: { brief: cfg.brief, checks: cfg.checks, fixed: cfg.fixed } }
      return s
    },
    solve: (start) => markStudioTask(lab.solve(start), cfg.app),
  }
}
