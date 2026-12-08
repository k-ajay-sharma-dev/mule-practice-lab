// Properties fields and global element forms, one file for each connector family, so that families can be worked on side by
// side. A family file only declares. catalog.js, xml.js, import.js and editor/global-types.js do the rest: a field shows in
// the Properties view, is written to the XML, is read back, and what it does not name stays as typed.
//
// A family file exports by default an object with any of:
//
//   fields:       { 'db-select': [field] }      more settings of a component of the catalog
//   components:   { 'sb-complete': { label, group, kind: 'processor' | 'source', element: 'ns:name', configRef?, glyph?,
//                   fields: [field], summary? } }   a component the palette did not have (its element must be one that no
//                   other component writes; a scope or router needs xml.js and import.js as well)
//   hooks:        { 'db-select': { write(xml, config) -> xml, read(element, config) } }   what a field cannot say
//   globalFields: { 'db:config': [field] }      more settings on the form of a global type of editor/global-types.js
//   globals:      [{ element: 'os:object-store', label: 'Object store', module: 'ObjectStore', name: 'Object_store',
//                   fields: [field] }]          a global element that had no form (the Name field is added for it)
//
// A field is { key, label, at, options?, blank?, help?, cdata?, advanced?, show? }:
//   key    its name in the settings: not one the component already has
//   label  as Anypoint Studio names it
//   at     where it stands in the element (see ../xml-put.js): '@attr', 'child@attr', 'a/b@attr' or 'child' for its text.
//          Only for what xml.js does not write already.
//   options  a list makes a drop-down. Put '' first (shown as `blank`) so that nothing is written until a value is chosen.
//   show(config)  hides the field until another setting asks for it (a hidden field of a component is not written)
//   item   on a global element form only: `at` is a list element and the value is one `item` child for each key=value
//          pair ('a=1; b=2'), or, with single: 'value', one child with that attribute for each entry ('a:9092, b:9092')
// Every field starts empty and an empty field writes nothing.
// Check with: node scripts/check-families.js, and node scripts/audit-studio-properties.js --family <name>
import core from './core.js'
import web from './web.js'
import database from './database.js'
import files from './files.js'
import messaging from './messaging.js'
import systems from './systems.js'

export const FAMILIES = [core, web, database, files, messaging, systems]

// a field of a family as the Properties view takes it
export const familyField = (f) => ({ type: f.options ? 'select' : f.cdata ? 'textarea' : 'text', default: '', required: false, advanced: false, studio: true, ...f })

export function addFamilies(components) {
  const add = (type, fields) => {
    const def = components[type]
    if (!def) throw new Error(`A family has fields for an unknown component: ${type}`)
    for (const f of fields) {
      if (['displayName', 'configRef', 'notes', ...def.fields.map((x) => x.key)].includes(f.key)) throw new Error(`${type} already has the setting ${f.key}`)
      def.fields.push(familyField(f))
    }
  }
  for (const family of FAMILIES) {
    for (const [type, def] of Object.entries(family.components ?? {})) {
      if (components[type]) throw new Error(`A family adds a component that exists: ${type}`)
      components[type] = { glyph: '◆', summary: () => '', ...def, fields: (def.fields ?? []).map(familyField) }
    }
  }
  for (const family of FAMILIES) {
    for (const [type, fields] of Object.entries(family.fields ?? {})) add(type, fields)
    for (const [type, hooks] of Object.entries(family.hooks ?? {})) components[type].hooks = hooks
  }
}
