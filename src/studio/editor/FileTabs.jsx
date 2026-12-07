// The tab strip of the open editors (Eclipse editor stack).
import { useEffect, useRef } from 'react'
import * as Icons from '../icons/StudioIcons.jsx'
import { isMuleFile } from '../store.js'
import ViewButton from '../views/ViewButtons.jsx'

const { FileIcon, UiIcon, MuleBirdIcon } = Icons

function TabIcon({ path }) {
  if (isMuleFile(path) && MuleBirdIcon) return <MuleBirdIcon size={16} />
  return <FileIcon path={path} kind="file" size={16} />
}

const baseName = (path) => path.split('/').pop()

export default function FileTabs({ tabs, active, dirty, onActivate, onClose }) {
  const strip = useRef(null)

  useEffect(() => {
    const el = strip.current?.querySelector('[data-active="true"]')
    if (el && el.scrollIntoView) el.scrollIntoView({ block: 'nearest', inline: 'nearest' })
  }, [active, tabs.length])

  const onWheel = (e) => {
    if (strip.current && Math.abs(e.deltaY) > Math.abs(e.deltaX)) strip.current.scrollLeft += e.deltaY
  }

  return (
    <div className="st-ed-tabs" role="tablist" ref={strip} onWheel={onWheel}>
      {tabs.map((path) => {
        const isActive = path === active
        return (
          <div
            key={path}
            role="tab"
            aria-selected={isActive}
            data-active={isActive}
            className={'st-ed-tab' + (isActive ? ' st-ed-tab-active' : '')}
            title={path}
            onClick={() => onActivate(path)}
            onMouseDown={(e) => {
              if (e.button === 1) {
                e.preventDefault()
                onClose(path)
              }
            }}
          >
            <TabIcon path={path} />
            <span className="st-ed-tab-name">{(dirty[path] ? '*' : '') + (isMuleFile(path) ? baseName(path).replace(/\.xml$/, '') : baseName(path))}</span>
            <button
              type="button"
              className="st-ed-tab-close"
              aria-label={'Close ' + baseName(path)}
              title="Close"
              onClick={(e) => {
                e.stopPropagation()
                onClose(path)
              }}
              onMouseDown={(e) => e.stopPropagation()}
            >
              <UiIcon name="close" size={10} />
            </button>
          </div>
        )
      })}
      <span className="st-ed-ctl st-ed-max">
        <ViewButton shape="max" title="Maximize or restore the editor" aria-label="Maximize the editor" />
      </span>
    </div>
  )
}
