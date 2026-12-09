// Studio for go-live parts 3, 4 and 5 (messaging, files, business systems): the shared kit of part-03.js, part-04.js and
// part-05.js. Each part has three small Studio projects, one for each step. A project is one app of the day, with a main
// Mule file that holds a stub flow and a config.yaml that holds a fault (a password in plain text, or settings missing).
// The Task tab lists what the learner must put in: the connector configuration in Global Elements, the properties of the
// component in its Properties view, and the property names that the console step of the same day sets in Runtime Manager.
// The task is the kind of a fix task (a list of checks on the files, see studio-fix.js), with its own title and texts.
//
// Each step ends with Project, Team, Commit and Push: the pipeline builds the jar of the app (version 1.0.0, the file the next console step
// deploys: jarsOf lists it once). Studio opens the first project whose task is not done and committed (StudioInConsole.jsx),
// so the learner meets the three projects in the order of the steps.
import { wrapMule } from '../../../studio/lab-task.js'
import { loosened } from '../../loosen.js'
import { commitStudio } from '../../github.js'
import { markStudioTask, saveStudioFiles } from '../../platform.js'
export { chk } from '../../studio-project/kit.js'

// the regular expression of a placeholder, `ph('kafka.groupId')` -> \$\{kafka\.groupId\}
export const ph = (name) => String.raw`\$\{${name.replace(/\./g, '\\.')}\}`
// a tag with attributes in any order: at('kafka:consumer-config', { groupId: ph('kafka.groupId') })
export const at = (tag, attrs) => `<${tag}` + Object.entries(attrs).map(([k, v]) => `(?=[^>]*\\s${k}="${v}")`).join('')
// a yaml file that has all these keys
export const keys = (...k) => `^${k.map((x) => `(?=.*\\b${x}:)`).join('')}`

const POM = (name) => `<project>\n  <modelVersion>4.0.0</modelVersion>\n  <groupId>com.brightmart</groupId>\n  <artifactId>${name}</artifactId>\n  <version>1.0.0</version>\n  <packaging>mule-application</packaging>\n</project>\n`
const YAML = 'src/main/resources/config.yaml'
const FOOT = '\n\nCreate each configuration in Global Elements and set each component in its Properties view. Settings the forms have no field for are typed in the Configuration XML tab. config.yaml is a text file: open it from the Package Explorer. A value that differs from one environment to the next is a ${property}: the console step of the day gives it its value when the app is deployed.'

// the spec of a part: see index.js. `projects`: [{ app, after, title, about, taskTitle, brief, starter, yaml, checks, fixed: { xml, yaml } }]
//   `@{` stands for the placeholder opener ${ in the XML and the yaml
export function studioPart(projects) {
  const main = (p) => `src/main/mule/${p.app}.xml`
  const open = (s) => s.replaceAll('@{', '${')
  const filesOf = (p) => ({
    [main(p)]: wrapMule(open(p.starter)),
    [YAML]: open(p.yaml),
    'pom.xml': POM(p.app),
    'mule-artifact.json': '{\n  "minMuleVersion": "4.6.0"\n}\n',
  })
  const done = (p) => (s) => {
    const x = s.studio?.find((y) => y.name === p.app)
    return Boolean(x?.taskDone && x.jar)
  }
  return {
    start(state) {
      const s = state
      s.studio = [...(s.studio ?? []), ...projects.map((p) => ({ name: p.app, assetId: p.app, version: '1.0.0', raml: '', autodiscovery: null, jar: null, pkg: p.app, files: filesOf(p) }))]
      s.studioTasks = { ...s.studioTasks }
      for (const p of projects) {
        s.studioTasks[p.app] = {
          title: p.taskTitle,
          hints: true,
          brief: open(`${p.brief}${FOOT}`),
          checks: loosened(p.checks),
          fixed: '',
          fixedFiles: { [main(p)]: wrapMule(open(p.fixed.xml)), [YAML]: open(p.fixed.yaml) },
          doneText: 'Every line is done. The task is done.',
          countText: 'lines done',
        }
      }
      return s
    },
    steps: projects.map((p) => ({
      after: p.after,
      step: {
        title: p.title,
        how: `Open Anypoint Studio from the console menu and do the task of ${p.app} in its Task tab, then Project, Team, Commit and Push. ${p.about}`,
        done: done(p),
      },
    })),
    solve(state) {
      let s = state
      for (const p of projects) s = commitStudio(markStudioTask(saveStudioFiles(s, p.app, { ...filesOf(p), [main(p)]: wrapMule(open(p.fixed.xml)), [YAML]: open(p.fixed.yaml) }), p.app), p.app)
      return s
    },
  }
}
