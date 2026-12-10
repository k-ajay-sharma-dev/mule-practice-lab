// The browsing pages of the web shop: the home page, a department or a search (the product list with its filters), and
// one article. The catalogue is known to the shop; opening an article asks the product API for its name, price and stock.
import { createContext, useContext, useState } from 'react'
import { DEPARTMENTS, departmentOf, fulfilmentOf, PRODUCTS } from '../../lab/brightmart-shop.js'
import { A, departmentProducts, DepartmentArt, Icon, livePromos, matches, MAX_QTY, money, ProductArt, short, shown, stockNote, storage, STORE, unitPrice, wayIcon, waysFor } from './shop-parts.jsx'

// what every page of the shop reads: { answers, stock, cart, onQty, onAdd, fulfilment, setFulfilment, go }
export const ShopContext = createContext(null)
export const useShopData = () => useContext(ShopContext)

export function Price({ product, size = 'md' }) {
  const per = unitPrice(product.unit, product.price)
  return (
    <div className={`ws-price is-${size}`}>
      <span className={product.listPrice ? 'ws-price-now is-sale' : 'ws-price-now'}>
        {product.listPrice && <span className="ws-sr">Now </span>}
        {money(product.price)}
      </span>
      {product.listPrice && <s className="ws-price-was"><span className="ws-sr">was </span>{money(product.listPrice)}</s>}
      {per && <span className="ws-price-unit">{per}</span>}
    </div>
  )
}

export function Stepper({ qty, name, onQty, max = MAX_QTY, size = 'md' }) {
  return (
    <div className={`ws-stepper is-${size}`} role="group" aria-label={`Quantity of ${name}`}>
      <button type="button" onClick={() => onQty(qty - 1)} aria-label={qty <= 1 ? `Remove ${name}` : `One less ${name}`}><Icon name="minus" /></button>
      <output aria-live="polite">{qty}</output>
      <button type="button" onClick={() => onQty(qty + 1)} disabled={qty >= Math.min(max, MAX_QTY)} aria-label={`One more ${name}`}><Icon name="plus" /></button>
    </div>
  )
}

// a product in a list or a rail
export function ProductCard({ sku, priority }) {
  const { answers, stock, sor, cart, onQty, onAdd, fulfilment } = useShopData()
  const p = shown(sku, answers, stock, sor)
  const inCart = cart.find((x) => x.sku === sku)?.qty ?? 0
  const name = short(p.name)
  const way = waysFor(p, answers[sku]).find((w) => w.id === fulfilment)
  const note = stockNote(p.left)
  return (
    <article className="ws-card-p" aria-labelledby={`p-${sku}`}>
      <A to={{ name: 'product', id: sku }} className="ws-card-p-media" tabIndex={-1} aria-hidden="true">
        <ProductArt product={p} decorative />
        {p.listPrice && <span className="ws-flag is-sale">Price drop</span>}
        {!p.listPrice && priority && <span className="ws-flag">{priority}</span>}
      </A>
      <div className="ws-card-p-body">
        <Price product={p} />
        <h3 className="ws-card-p-name" id={`p-${sku}`}><A to={{ name: 'product', id: sku }}>{name}</A></h3>
        <p className="ws-card-p-size">{p.unit}</p>
        <p className={`ws-avail is-${way.ok ? note.tone : 'bad'}`}>
          <Icon name={wayIcon(fulfilment)} />
          <span>{way.ok ? (note.tone === 'warn' ? note.text : fulfilmentOf(fulfilment).name) : way.note}</span>
        </p>
      </div>
      <div className="ws-card-p-buy">
        {inCart ? (
          <Stepper qty={inCart} name={name} onQty={(n) => onQty(sku, n)} max={p.left} size="sm" />
        ) : (
          <button type="button" className="ws-btn is-primary is-block" onClick={() => onAdd(sku, 1)} disabled={p.left <= 0}>
            {p.left <= 0 ? 'Out of stock' : <><Icon name="plus" />Add<span className="ws-sr"> {name} to cart</span></>}
          </button>
        )}
      </div>
    </article>
  )
}

export function Rail({ title, skus, more, label }) {
  if (!skus.length) return null
  return (
    <section className="ws-rail-wrap" aria-label={label ?? title}>
      <div className="ws-section-head">
        <h2 className="ws-h2">{title}</h2>
        {more && <A to={more} className="ws-link">See all<Icon name="chevron" /></A>}
      </div>
      <div className="ws-rail" tabIndex={0} role="region" aria-label={`${title}, scrolls sideways`}>
        {skus.map((sku) => <ProductCard key={sku} sku={sku} />)}
      </div>
    </section>
  )
}

// ---------- the home page ----------

export function Home({ orders }) {
  const { stock, sor, go } = useShopData()
  const fresh = [...departmentProducts('fruit-veg'), ...departmentProducts('bakery')].map((p) => p.sku)
  const again = [...new Set([...orders].reverse().flatMap((o) => o.items.map((i) => i.sku)))].filter((sku) => PRODUCTS.some((p) => p.sku === sku)).slice(0, 10)
  const low = PRODUCTS.filter((p) => (stock?.[p.sku] ?? p.stock) > 0 && (stock?.[p.sku] ?? p.stock) <= 8).map((p) => p.sku)
  return (
    <div className="ws-home">
      <h1 className="ws-sr" tabIndex={-1}>Brightmart groceries online</h1>
      <section className="ws-hero" aria-label="This week at Brightmart">
        <div className="ws-hero-main">
          <p className="ws-eyebrow">Order by 10pm, pick up tomorrow</p>
          <h2 className="ws-hero-title">Your weekly shop, ready when you are</h2>
          <p>Home delivery from {money(3.5)}, free over {money(30)}. Store pickup and curbside are always free at {STORE.short}.</p>
          <div className="ws-hero-cta">
            <button type="button" className="ws-btn is-accent is-lg" onClick={() => go({ name: 'department', id: 'fruit-veg' })}>Shop fresh produce</button>
            <button type="button" className="ws-btn is-ghost-light is-lg" onClick={() => go({ name: 'department', id: 'pantry' })}>Stock the cupboard</button>
          </div>
        </div>
        <div className="ws-hero-art" aria-hidden="true">
          {['H-400', 'H-200', 'H-100', 'H-401'].map((sku) => <ProductArt key={sku} product={shown(sku, {}, {}, sor)} decorative />)}
        </div>
      </section>

      <section className="ws-offers" aria-label="Offers">
        {livePromos(sor).map((promo) => (
          <div key={promo.code} className="ws-offer">
            <Icon name="tag" />
            <div>
              <strong>{promo.text}</strong>
              <span>Use code <code>{promo.code}</code> at checkout</span>
            </div>
          </div>
        ))}
        <div className="ws-offer">
          <Icon name="car" />
          <div>
            <strong>Curbside pickup</strong>
            <span>Park, check in, we bring it to your car</span>
          </div>
        </div>
      </section>

      <section aria-labelledby="ws-depts-title">
        <div className="ws-section-head"><h2 className="ws-h2" id="ws-depts-title">Shop by department</h2></div>
        <ul className="ws-dept-grid">
          {DEPARTMENTS.map((d) => (
            <li key={d.id}>
              <A className="ws-dept-tile" to={{ name: 'department', id: d.id }}>
                <DepartmentArt id={d.id} />
                <span>{d.name}</span>
              </A>
            </li>
          ))}
        </ul>
      </section>

      {again.length > 0 && <Rail title="Buy it again" skus={again} more={{ name: 'orders' }} />}
      <Rail title="Fresh this week" skus={fresh} more={{ name: 'department', id: 'fruit-veg' }} />
      {low.length > 0 && <Rail title="Selling fast" skus={low} />}
      <Rail title="Cupboard staples" skus={departmentProducts('pantry').map((p) => p.sku)} more={{ name: 'department', id: 'pantry' }} />
      <Rail title="Around the home" skus={[...departmentProducts('household'), ...departmentProducts('care')].map((p) => p.sku)} more={{ name: 'department', id: 'household' }} />
    </div>
  )
}

// ---------- the product list: a department or a search ----------

const SORTS = [
  ['relevance', 'Best match', () => 0],
  ['price-asc', 'Price: low to high', (a, b) => a.price - b.price],
  ['price-desc', 'Price: high to low', (a, b) => b.price - a.price],
  ['name', 'Name: A to Z', (a, b) => short(a.name).localeCompare(short(b.name))],
]
const PRICES = [['u1', 'Under €1', (p) => p.price < 1], ['1-2', '€1 to €2', (p) => p.price >= 1 && p.price < 2], ['2-4', '€2 to €4', (p) => p.price >= 2 && p.price < 4], ['4+', '€4 and over', (p) => p.price >= 4]]
const NONE = { dept: [], diet: [], avail: [], store: [], price: [] }

// The facets: each group is [key, title, options], an option is [value, label, test]
function facetsFor(list) {
  const depts = DEPARTMENTS.filter((d) => list.some((p) => p.department === d.id)).map((d) => [d.id, d.name, (p) => p.department === d.id])
  return [
    ...(depts.length > 1 ? [['dept', 'Department', depts]] : []),
    ['avail', 'Availability', [['stock', 'In stock', (p) => p.left > 0], ['parcel', 'Can go by parcel', (p) => !p.chilled]]],
    ['diet', 'Dietary', [['vegan', 'Vegan', (p) => p.tags.includes('Vegan')]]],
    ['store', 'Storage', ['Cupboard', 'Chilled', 'Frozen'].map((s) => [s, s, (p) => storage(p) === s])],
    ['price', 'Price', PRICES],
  ]
}
// a product passes a group when no option is ticked, or when it matches one of the ticked options
const passes = (p, facets, picked, skip) => facets.every(([key, , options]) => key === skip || !picked[key].length || options.some(([value, , test]) => picked[key].includes(value) && test(p)))

export function Listing({ department, query }) {
  const { answers, stock, sor, go } = useShopData()
  const [picked, setPicked] = useState(NONE)
  const [sort, setSort] = useState('relevance')
  const [sheet, setSheet] = useState(false)
  const dept = departmentOf(department)
  const base = (dept ? departmentProducts(dept.id) : matches(query ?? '', answers, sor)).map((p) => shown(p.sku, answers, stock, sor))
  const facets = facetsFor(base)
  const list = base.filter((p) => passes(p, facets, picked)).sort(SORTS.find(([k]) => k === sort)[2])
  const chips = facets.flatMap(([key, , options]) => options.filter(([value]) => picked[key].includes(value)).map(([value, label]) => ({ key, value, label })))
  const toggle = (key, value) => setPicked((x) => ({ ...x, [key]: x[key].includes(value) ? x[key].filter((v) => v !== value) : [...x[key], value] }))
  const heading = dept ? dept.name : query ? `Results for “${query}”` : 'Search'

  return (
    <div className="ws-plp">
      <header className="ws-plp-head">
        <h1 className="ws-h1" tabIndex={-1}>{heading}</h1>
        <p className="ws-muted">{dept ? dept.blurb : base.length ? `${base.length} products match your search` : 'Try another word, or browse a department'}</p>
      </header>

      {base.length === 0 ? (
        <div className="ws-empty">
          <Icon name="search" />
          <h2 className="ws-h3">{query ? `We couldn’t find anything for “${query}”` : 'What are you looking for?'}</h2>
          <p>Check the spelling, use fewer words, or try one of these departments.</p>
          <ul className="ws-chip-row">
            {DEPARTMENTS.map((d) => <li key={d.id}><A className="ws-chip" to={{ name: 'department', id: d.id }}>{d.name}</A></li>)}
          </ul>
        </div>
      ) : (
        <div className="ws-plp-body">
          <aside className={`ws-facets${sheet ? ' is-open' : ''}`} aria-label="Filters">
            <div className="ws-facets-head">
              <h2 className="ws-h3">Filter</h2>
              <button type="button" className="ws-iconbtn ws-only-narrow" onClick={() => setSheet(false)} aria-label="Close filters"><Icon name="close" /></button>
            </div>
            {facets.map(([key, title, options]) => (
              <fieldset key={key} className="ws-facet">
                <legend>{title}</legend>
                {options.map(([value, label, test]) => {
                  const count = base.filter((p) => passes(p, facets, picked, key) && test(p)).length
                  return (
                    <label key={value} className={`ws-check${count ? '' : ' is-empty'}`}>
                      <input type="checkbox" checked={picked[key].includes(value)} onChange={() => toggle(key, value)} disabled={!count && !picked[key].includes(value)} />
                      <span>{label}</span>
                      <span className="ws-count-muted" aria-label={`${count} products`}>{count}</span>
                    </label>
                  )
                })}
              </fieldset>
            ))}
            <div className="ws-facets-foot ws-only-narrow">
              <button type="button" className="ws-btn is-secondary" onClick={() => setPicked(NONE)}>Clear all</button>
              <button type="button" className="ws-btn is-primary" onClick={() => setSheet(false)}>Show {list.length} results</button>
            </div>
          </aside>

          <section className="ws-results" aria-label="Products">
            <div className="ws-toolbar">
              <p className="ws-result-count" role="status">
                <strong>{list.length}</strong> {list.length === 1 ? 'result' : 'results'}{list.length !== base.length && <> of {base.length}</>}
              </p>
              <button type="button" className="ws-btn is-secondary is-sm ws-only-narrow" onClick={() => setSheet(true)} aria-expanded={sheet}>
                <Icon name="filter" />Filter{chips.length > 0 && ` (${chips.length})`}
              </button>
              <label className="ws-sort">
                <span>Sort by</span>
                <select value={sort} onChange={(e) => setSort(e.target.value)}>
                  {SORTS.map(([key, label]) => <option key={key} value={key}>{label}</option>)}
                </select>
              </label>
            </div>
            {chips.length > 0 && (
              <ul className="ws-applied" aria-label="Applied filters">
                {chips.map((c) => (
                  <li key={`${c.key}-${c.value}`}>
                    <button type="button" className="ws-chip is-on" onClick={() => toggle(c.key, c.value)}>{c.label}<Icon name="close" /><span className="ws-sr"> remove filter</span></button>
                  </li>
                ))}
                <li><button type="button" className="ws-link" onClick={() => setPicked(NONE)}>Clear all</button></li>
              </ul>
            )}
            {list.length ? (
              <div className="ws-grid">
                {list.map((p) => <ProductCard key={p.sku} sku={p.sku} />)}
              </div>
            ) : (
              <div className="ws-empty">
                <Icon name="filter" />
                <h2 className="ws-h3">No products match these filters</h2>
                <button type="button" className="ws-btn is-primary" onClick={() => setPicked(NONE)}>Clear all filters</button>
              </div>
            )}
          </section>
        </div>
      )}
      {!dept && base.length === 0 && <p className="ws-muted ws-center"><button type="button" className="ws-link" onClick={() => go({ name: 'home' })}>Back to the home page</button></p>}
    </div>
  )
}

// ---------- one article ----------

const VIEWS = [['front', 'Front of pack'], ['close', 'Label up close'], ['back', 'Back of pack']]

export function DetailSkeleton() {
  return (
    <div className="ws-pdp" role="status" aria-label="Loading the product">
      <div className="ws-bone is-media" />
      <div className="ws-stack">
        <div className="ws-bone is-title" />
        <div className="ws-bone is-line" />
        <div className="ws-bone is-price" />
        <div className="ws-bone is-block" />
        <div className="ws-bone is-block" />
        <div className="ws-bone is-button" />
      </div>
    </div>
  )
}

// answer: what the product API returned for it
export function Detail({ sku }) {
  const { answers, stock, sor, cart, onAdd, onQty, fulfilment, setFulfilment } = useShopData()
  const [view, setView] = useState('front')
  const [qty, setQty] = useState(1)
  const p = shown(sku, answers, stock, sor)
  const answer = answers[sku]
  const ways = waysFor(p, answer)
  const chosen = ways.find((w) => w.id === fulfilment)
  const inCart = cart.find((x) => x.sku === sku)?.qty ?? 0
  const note = stockNote(p.left)
  const name = short(p.name)
  const related = departmentProducts(p.department).filter((x) => x.sku !== sku).map((x) => x.sku)
  const specs = [['Brand', 'Brightmart'], ['Size', p.unit], ['Department', p.category], ['Storage', p.storage], ['Origin', p.origin], ['Allergens', p.allergens], ['Dietary', p.tags.join(', ') || 'Not marked'], ['Item number', p.sku]]
  return (
    <>
      <div className="ws-pdp">
        <div className="ws-gallery">
          <div className="ws-gallery-main">
            <ProductArt product={p} view={view} />
            {p.listPrice && <span className="ws-flag is-sale">Price drop</span>}
          </div>
          <div className="ws-thumbs" role="group" aria-label="Product images">
            {VIEWS.map(([key, label]) => (
              <button key={key} type="button" className="ws-thumb" aria-pressed={view === key} aria-label={label} onClick={() => setView(key)}>
                <ProductArt product={p} view={key} decorative />
              </button>
            ))}
          </div>
        </div>

        <div className="ws-buybox">
          <p className="ws-eyebrow"><A to={{ name: 'department', id: p.department }}>{p.category}</A></p>
          <h1 className="ws-h1" tabIndex={-1}>{name}</h1>
          <p className="ws-muted">{p.unit} · Item {p.sku}</p>
          <ul className="ws-tags" aria-label="Product features">
            {p.tags.map((t) => <li key={t}><Icon name="leaf" />{t}</li>)}
            {p.chilled && <li><Icon name="snow" />{storage(p)}</li>}
          </ul>
          <Price product={p} size="lg" />
          {!answer && <p className="ws-hint"><Icon name="info" />Price and availability could not be refreshed; showing the last known values.</p>}
          <p className="ws-lede">{p.about}</p>

          <fieldset className="ws-ways">
            <legend>How would you like it?</legend>
            {ways.map((w) => (
              <label key={w.id} className={`ws-way${fulfilment === w.id ? ' is-on' : ''}${w.ok ? '' : ' is-off'}`}>
                <input type="radio" name={`way-${sku}`} checked={fulfilment === w.id} onChange={() => setFulfilment(w.id)} />
                <Icon name={wayIcon(w.id)} />
                <span className="ws-way-text">
                  <strong>{w.name}</strong>
                  <span>{w.note}</span>
                </span>
                <span className={`ws-way-state is-${w.ok ? 'ok' : 'bad'}`}>{w.ok ? 'Available' : 'Unavailable'}</span>
              </label>
            ))}
          </fieldset>

          <p className={`ws-stock is-${note.tone}`}><span className="ws-dot" aria-hidden="true" />{note.text}{p.left > 0 && note.tone === 'ok' && ` for ${fulfilmentOf(fulfilment).name.toLowerCase()}`}</p>
          <div className="ws-buy-row">
            <Stepper qty={qty} name={name} onQty={(n) => setQty(Math.max(1, n))} max={Math.max(1, p.left - inCart)} />
            <button type="button" className="ws-btn is-primary is-lg is-grow" disabled={!chosen.ok || p.left - inCart <= 0} onClick={() => { onAdd(sku, qty); setQty(1) }}>
              <Icon name="cart" />{p.left <= 0 ? 'Out of stock' : !chosen.ok ? `Not available for ${fulfilmentOf(fulfilment).name.toLowerCase()}` : 'Add to cart'}
            </button>
          </div>
          {inCart > 0 && (
            <p className="ws-incart" role="status">
              <Icon name="check" />{inCart} in your cart · <button type="button" className="ws-link" onClick={() => onQty(sku, 0)}>Remove</button>
            </p>
          )}
          <ul className="ws-assure">
            <li><Icon name="return" />Not happy? Return it after delivery for a full refund</li>
            <li><Icon name="store" />{p.storeShelf} on the shelf at {STORE.name} today</li>
          </ul>
        </div>
      </div>

      <div className="ws-pdp-info">
        <section aria-labelledby="ws-about">
          <h2 className="ws-h2" id="ws-about">About this product</h2>
          <p>{p.about}</p>
          <h3 className="ws-h4">Storage and use</h3>
          <p>{p.storage}</p>
          <h3 className="ws-h4">Allergy information</h3>
          <p>{p.allergens === 'None to declare' ? 'No allergens to declare.' : <>Contains: <strong>{p.allergens}</strong></>}</p>
        </section>
        <section aria-labelledby="ws-specs">
          <h2 className="ws-h2" id="ws-specs">Specifications</h2>
          <table className="ws-specs">
            <tbody>
              {specs.map(([k, v]) => <tr key={k}><th scope="row">{k}</th><td>{v}</td></tr>)}
            </tbody>
          </table>
        </section>
      </div>
      <Rail title={`More in ${p.category}`} skus={related} more={{ name: 'department', id: p.department }} />
    </>
  )
}
