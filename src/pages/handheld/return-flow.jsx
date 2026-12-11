// Return to supplier on the handheld (src/lab/brightmart-supplier-returns.js): scan the purchase order the goods came
// with and the article, key in the quantity. Surplus goods go from stock, damaged goods from blocked stock (F3 blocks
// them first). Each confirmation is posted in SAP (movement 344 or 122).
import { useState } from 'react'
import { blockStock, postSupplierReturn, returnableLines, returnablePos } from '../../lab/brightmart-supplier-returns.js'
import { Empty, Field, Keys, Scan, Title } from './parts.jsx'
import * as T from './tasks.js'

export function ReturnFlow({ state, run, say, user, back }) {
  const [poId, setPoId] = useState(null)
  const [sku, setSku] = useState(null)
  const [from, setFrom] = useState('unrestricted')
  const pos = returnablePos(state)
  const lines = poId ? returnableLines(state, poId).filter((l) => l.left > 0) : []
  const line = lines.find((l) => l.sku === sku)

  if (!poId || !lines.length)
    return (
      <>
        <Title step={`${pos.length} purchase orders`}>Return to supplier</Title>
        {pos.length ? (
          <Scan
            key="po"
            label="Scan purchase order"
            hints={pos.slice(0, 3)}
            expected={pos[0]}
            onScan={(v) => {
              const id = pos.find((p) => T.same(v, p))
              if (!id) return say('error', `Nothing can be returned on ${T.norm(v) || '(empty)'}.`)
              setPoId(id)
              setSku(null)
              say('ok', `Purchase order ${id}.`)
            }}
          />
        ) : (
          <Empty>Nothing to return: receive goods against a purchase order first.</Empty>
        )}
        <Keys keys={[{ k: 'Esc', label: 'Menu', run: back }]} />
      </>
    )

  if (!line)
    return (
      <>
        <Title step={poId}>Return to supplier</Title>
        <Scan
          key="item"
          label="Scan item"
          hints={lines.map((l) => l.sku)}
          expected={lines[0].sku}
          onScan={(v) => {
            const l = lines.find((x) => T.same(v, x.sku))
            if (!l) return say('error', `${T.norm(v) || '(empty)'} is not on ${poId}, or was returned already.`)
            setSku(l.sku)
            setFrom(l.blocked > 0 ? 'blocked' : 'unrestricted')
            say('ok', `${l.sku} confirmed.`)
          }}
        />
        <Keys keys={[{ k: 'Esc', label: 'Back', run: () => setPoId(null) }]} />
      </>
    )

  const blocked = from === 'blocked'
  const have = blocked ? line.blocked : line.free
  const post = (v) => {
    const r = run(postSupplierReturn, { poId, from, reason: blocked ? 'DAMAGED' : 'SURPLUS', lines: [{ sku: line.sku, qty: v }], by: user.name })
    if (!r.ok) return say('error', r.message)
    say('done', r.message)
    setSku(null)
    setPoId(null)
  }
  const block = () => {
    const r = run(blockStock, { sku: line.sku, qty: 1, reason: 'Damaged, found on the floor', by: user.name })
    if (!r.ok) return say('error', r.message)
    setFrom('blocked')
    say('warn', r.message)
  }
  return (
    <>
      <Title step={poId}>Return to supplier</Title>
      <Field name="Item">
        {line.sku} <small>{line.name}</small>
      </Field>
      <Field name="From" tone={blocked ? 'warn' : undefined}>{blocked ? 'Blocked stock (damaged)' : 'Stock (surplus)'}</Field>
      <Field name="In that stock">{have}</Field>
      <Field name="Can return">{line.left}</Field>
      <Scan
        key={`qty-${from}`}
        numeric
        label="Key in quantity to return"
        hints={[...new Set([1, Math.min(have, line.left)])].filter((n) => n > 0).map(String)}
        onScan={post}
      />
      <Keys
        keys={[
          { k: 'F2', label: blocked ? 'From stock' : 'From blocked', run: () => setFrom(blocked ? 'unrestricted' : 'blocked') },
          { k: 'F3', label: 'Block 1', run: block, tone: 'warn' },
          { k: 'Esc', label: 'Back', run: () => setSku(null) },
        ]}
      />
      <p className="hh-who">Operator {user.user}</p>
    </>
  )
}
