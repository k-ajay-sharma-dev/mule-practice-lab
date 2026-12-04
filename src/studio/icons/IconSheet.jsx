// Quick visual check of every icon. Not routed.
import { COMPONENTS } from '../../flow/catalog.js'
import { ComponentIcon, MuleBirdIcon, FileIcon, UiIcon, UI_ICON_NAMES } from './StudioIcons.jsx'
import './icons.css'

const FILES = [
  ['project', 'brightmart-orders'],
  ['folder', 'src/main/mule'],
  ['folder', 'src/main/resources'],
  ['folder', 'target'],
  ['file', 'src/main/mule/orders.xml'],
  ['file', 'src/test/munit/orders-test.xml'],
  ['file', 'pom.xml'],
  ['file', 'mule-artifact.json'],
  ['file', 'src/main/resources/data.json'],
  ['file', 'src/main/resources/config.yaml'],
  ['file', 'src/main/resources/config.properties'],
  ['file', 'src/main/resources/dw/map.dwl'],
  ['file', 'src/main/java/App.java'],
  ['file', 'src/main/resources/schema.xml'],
  ['file', 'readme.txt'],
]

export default function IconSheet() {
  return (
    <div className="st-iconsheet">
      <h3>Components (circles at 56 px, 40 px and 16 px)</h3>
      <div className="st-iconsheet-grid">
        {['response'].map((type) => (
          <div className="st-iconsheet-cell" key={type}>
            <ComponentIcon type={type} size={56} />
            <ComponentIcon type={type} size={16} />
            <span>{type}</span>
          </div>
        ))}
        <div className="st-iconsheet-cell">
          <MuleBirdIcon size={40} />
          <MuleBirdIcon size={16} />
          <span>mule bird</span>
        </div>
        {Object.keys(COMPONENTS).map((type) => (
          <div className="st-iconsheet-cell" key={type}>
            <ComponentIcon type={type} size={40} />
            <ComponentIcon type={type} size={16} />
            <span title={type}>{type}</span>
          </div>
        ))}
      </div>
      <h3>Files</h3>
      <div className="st-iconsheet-grid">
        {FILES.map(([kind, path]) => (
          <div className="st-iconsheet-cell" key={kind + path}>
            <FileIcon kind={kind} path={path} size={16} />
            {kind === 'folder' ? <FileIcon kind={kind} path={path} open size={16} /> : null}
            <span>{path}</span>
          </div>
        ))}
      </div>
      <h3>UI</h3>
      <div className="st-iconsheet-grid">
        {[...UI_ICON_NAMES, 'unknown-name'].map((name) => (
          <div className="st-iconsheet-cell" key={name}>
            <UiIcon name={name} />
            <UiIcon name={name} size={24} />
            <span>{name}</span>
          </div>
        ))}
      </div>
    </div>
  )
}
