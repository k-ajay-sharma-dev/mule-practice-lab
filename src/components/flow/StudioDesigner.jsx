// The canvas of a flow design problem: Anypoint Studio. The problem page keeps its scenario, checks, test runs, hints and
// model answer; Studio is where the flow is built. Its files are read back as one design, which is what the page checks,
// runs and saves, so everything the page did with the old canvas works on what is built in Studio.
//
//   design     the design to open with (when there are no saved files)
//   files      the Studio files saved with the problem, so global files and the XML layout come back as they were left
//   onChange   (design, files) when the learner changes something; leave it out for the model answer, which saves nothing
//   taskPanel  { node, focus }: an Anypoint Task view under the editor, brought forward when it appears or focus changes
import { useMemo, useRef } from 'react'
import { fromXml } from '../../flow/import.js'
import { countComponents } from '../../flow/model.js'
import { toXml } from '../../flow/xml.js'
import { projectDesign } from '../../studio/run.js'
import StudioPage from '../../studio/StudioPage.jsx'
import './studio-designer.css'

const slug = (s) => String(s).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 40) || 'flow'
const EMPTY = '<?xml version="1.0" encoding="UTF-8"?>\n<mule xmlns="http://www.mulesoft.org/schema/mule/core">\n</mule>\n'

function startProject(problem, design, saved) {
  const name = slug(problem.title ?? problem.id)
  const main = `src/main/mule/${name}.xml`
  const yaml = Object.entries(problem.simulation?.properties ?? {}).map(([k, v]) => `${k}: "${v}"`).join('\n')
  const files = saved ?? {
    [main]: countComponents(design) ? toXml(design, { comment: false }) : EMPTY,
    'src/main/resources/config.yaml': yaml ? `${yaml}\n` : '',
    'pom.xml': `<project>\n  <modelVersion>4.0.0</modelVersion>\n  <groupId>com.brightmart</groupId>\n  <artifactId>${name}</artifactId>\n  <version>1.0.0-SNAPSHOT</version>\n  <packaging>mule-application</packaging>\n</project>\n`,
  }
  const open = files[main] !== undefined ? main : Object.keys(files).find((p) => /^src\/main\/mule\/.+\.xml$/.test(p))
  return { project: { name, files }, open, explorer: false }
}

// every Mule file as one design, or null while one of them cannot be read (XML half typed): the last good design stays
function designFrom(files) {
  let broken = false
  const design = projectDesign(files, (path) => {
    const text = files[path]
    if (!/<(flow|sub-flow|error-handler)[\s>]/.test(text) && /<\/mule>|<mule[^>]*\/>/.test(text)) return { design: { flows: [] } }
    try {
      return { design: fromXml(text, { includeErrorHandlers: true }).design }
    } catch {
      broken = true
      return { design: null }
    }
  })
  return broken ? null : design
}

export default function StudioDesigner({ problem, design, files, onChange, toolbar = null, taskPanel = null }) {
  // what Studio opens with is fixed for the life of this screen: the parent gives it a new key to start again
  // the model answer is there to be read, so it has no palette taking the little room it gets
  const [start] = useMemo(() => [{ ...startProject(problem, design, files), ...(!onChange && { palette: false }) }], []) // eslint-disable-line react-hooks/exhaustive-deps
  const changed = useRef(onChange)
  changed.current = onChange
  const last = useRef(JSON.stringify(start.project.files))
  const host = useMemo(
    () => ({
      scenario: problem.simulation ?? null,
      onFiles(next) {
        const text = JSON.stringify(next)
        if (text === last.current) return
        last.current = text
        const built = designFrom(next)
        if (built) changed.current?.(built, next)
      },
    }),
    [problem],
  )
  return (
    <div className="studio-designer">
      {toolbar && <div className="studio-designer-bar">{toolbar}</div>}
      <div className="studio-designer-body">
        <StudioPage host={host} start={start} embedded taskPanel={taskPanel} />
      </div>
    </div>
  )
}
