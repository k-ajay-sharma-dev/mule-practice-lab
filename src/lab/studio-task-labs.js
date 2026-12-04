// Guided labs of the group "Anypoint Studio". Each one takes a flow problem of the Flow Design track and makes it a lab:
// the console has an empty Studio project, the team's request is the brief of the problem, and the learner builds the flow
// in Studio. The model answer of the problem (its reference flow, written as Mule XML) is the task: Studio lists its
// components and ticks each one when the project has it. Then the learner commits the project, which builds its jar.
import { toXml } from '../flow/xml.js'
import { commitStudio } from './github.js'
import { markStudioTask, newPlatform } from './platform.js'
import fl151 from '../content/flows/fl-151.js'
import fl163 from '../content/flows/fl-163.js'
import fl200 from '../content/flows/fl-200.js'
import fl058 from '../content/flows/fl-058.js'
import fl081 from '../content/flows/fl-081.js'
import fl259 from '../content/flows/fl-259.js'
import fl057 from '../content/flows/fl-057.js'
import fl039 from '../content/flows/fl-039.js'
import fl016 from '../content/flows/fl-016.js'
import fl079 from '../content/flows/fl-079.js'
import fl148 from '../content/flows/fl-148.js'
import fl170 from '../content/flows/fl-170.js'

// easy first, on the topics of the interviews: queues, Azure Blob, SFTP and FTP, SQL Server, Oracle, email, batch, large files
const PROBLEMS = [fl151, fl163, fl200, fl058, fl081, fl259, fl057, fl039, fl016, fl079, fl148, fl170]

const EMPTY = (name) => `<?xml version="1.0" encoding="UTF-8"?>
<mule xmlns="http://www.mulesoft.org/schema/mule/core"
      xmlns:doc="http://www.mulesoft.org/schema/mule/documentation">

</mule>
`
const POM = (name) => `<project>\n  <modelVersion>4.0.0</modelVersion>\n  <groupId>com.brightmart</groupId>\n  <artifactId>${name}</artifactId>\n  <version>1.0.0</version>\n  <packaging>mule-application</packaging>\n</project>\n`

const projectOf = (name) => ({
  name,
  assetId: name,
  version: '1.0.0',
  raml: '',
  autodiscovery: null,
  jar: null,
  files: {
    [`src/main/mule/${name}.xml`]: EMPTY(name),
    'src/main/resources/config.yaml': 'http:\n  port: "8081"\n',
    'pom.xml': POM(name),
    'mule-artifact.json': '{\n  "minMuleVersion": "4.6.0"\n}\n',
  },
})

const labOf = (p) => {
  const name = `${p.id}-integration`
  const project = (s) => s.studio.find((x) => x.name === name)
  return {
    id: `p-studio-${p.id}`,
    group: 'Anypoint Studio',
    title: `Studio: ${p.title}`,
    minutes: p.estMinutes ?? 20,
    scenario: `The team asks for this integration: ${p.title}. Anypoint Studio has an empty Mule project, ${name}. You build the flow in it from the brief in the Task tab, then commit the project.`,
    start: () => newPlatform({ studio: [projectOf(name)], studioTasks: { [name]: { xml: toXml(p.referenceFlow), brief: p.description.trim() } } }),
    steps: [
      {
        title: 'Build the flow in Anypoint Studio',
        how: `Open Anypoint Studio from the console menu, under Lab tools. The project ${name} is open. The Task tab under the editor has the request of the team and lists the components of the flow. Build it on the canvas (drag from the Mule Palette) or in Configuration XML, with the connector configurations the components need, and set each one from the brief. Each line of the list ticks when the project has that component. Show the model answer opens the finished flow as a new file when you are stuck. It does not count for the task.`,
        done: (s) => Boolean(project(s)?.taskDone),
      },
      {
        title: 'Commit the project',
        how: `Project menu, Team, Commit and Push. The release pipeline builds the jar of ${name}, and the project shows it.`,
        done: (s) => Boolean(project(s)?.jar),
      },
    ],
    why: 'The flow is the part of an integration that Studio builds: a source, the steps that change the data, the connector that sends it on, and an error handler for the failure the brief describes. The commit gives the pipeline a project to build the jar from.',
    solve: (s0) => commitStudio(markStudioTask(s0, name), name),
    docs: 'https://docs.mulesoft.com/studio/latest/',
  }
}

export const STUDIO_LABS = PROBLEMS.map(labOf)
export const STUDIO_LAB_IDS = STUDIO_LABS.map((l) => l.id)
