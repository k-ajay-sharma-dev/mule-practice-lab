// The body of a mail as the customer's mail program shows it. A Brightmart mail is drawn as a branded transactional
// e-mail (header, headline, the mail's own paragraphs, the order lines, buttons back to the shop, footer); any other
// mail as its plain text. The parts come from readMail (transactional.js).
import { PRODUCTS } from '../../lab/brightmart-shop.js'
import { Logo, ProductArt, STORE } from '../brightmart/shop-parts.jsx'
import { euro, sender } from './transactional.js'

const productNamed = (name) => PRODUCTS.find((p) => p.name === name || p.name.replace(/^Brightmart /, '') === name) ?? null

const GLYPHS = {
  bag: <path d="M6 8h12l-1 12H7zM9 8V6a3 3 0 0 1 6 0v2" />,
  truck: <path d="M3 6h11v10H3zM14 10h4l3 3v3h-7M7 19a2 2 0 1 0 0-.01M17 19a2 2 0 1 0 0-.01" />,
  store: <path d="M4 10h16M5 10l1-5h12l1 5M5 10v10h14V10M10 20v-5h4v5" />,
  cancel: <path d="M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18zM9 9l6 6M15 9l-6 6" />,
  swap: <path d="M4 8h13l-3-3M20 16H7l3 3" />,
  refund: <path d="M4 12a8 8 0 1 0 2.3-5.7M4 4v4h4M12 8v8M9.5 10.5c0-1 1-1.5 2.5-1.5s2.5.6 2.5 1.6c0 2.4-5 1.3-5 3.8 0 1 1 1.6 2.5 1.6s2.5-.5 2.5-1.5" />,
  return: <path d="M9 14 4 9l5-5M4 9h11a5 5 0 0 1 0 10h-3" />,
  star: <path d="m12 3 2.7 5.6 6.1.9-4.4 4.3 1 6.1L12 17l-5.4 2.9 1-6.1-4.4-4.3 6.1-.9z" />,
  hello: <path d="M7 11V6a1.5 1.5 0 0 1 3 0v5M10 10V4.5a1.5 1.5 0 0 1 3 0V10M13 10V5.5a1.5 1.5 0 0 1 3 0V12M16 9.5a1.5 1.5 0 0 1 3 0V14a7 7 0 0 1-12.5 4.3L4 14.5a1.5 1.5 0 0 1 2.3-2L7 13" />,
  mail: <path d="M3 6h18v12H3zM3 7l9 6 9-6" />,
}
const Glyph = ({ name }) => (
  <svg className="bme-glyph" viewBox="0 0 24 24" aria-hidden="true" focusable="false" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round">
    {GLYPHS[name] ?? GLYPHS.mail}
  </svg>
)

// links of a mail open in a tab of their own, as a mail program does
const out = { target: '_blank', rel: 'noopener noreferrer' }

function OrderTable({ mail }) {
  return (
    <table className="bme-table">
      <caption>
        <span>Order summary</span>
        {mail.orderId && <span className="bme-ref">{mail.orderId}</span>}
      </caption>
      <thead>
        <tr>
          <th scope="col">Item</th>
          <th scope="col" className="bme-num">
            Qty
          </th>
          <th scope="col" className="bme-num">
            Price
          </th>
        </tr>
      </thead>
      <tbody>
        {mail.items.map((it, i) => {
          const product = productNamed(it.name)
          return (
            <tr key={i}>
              <td>
                <span className="bme-item">
                  {product ? <ProductArt product={product} className="bme-art" decorative /> : <span className="bme-art bme-art-none" aria-hidden="true" />}
                  <span>
                    <span className="bme-item-name">{it.name.replace(/^Brightmart /, '')}</span>
                    {product?.unit && <span className="bme-item-unit">{product.unit}</span>}
                  </span>
                </span>
              </td>
              <td className="bme-num">{it.qty}</td>
              <td className="bme-num">{euro(it.amount)}</td>
            </tr>
          )
        })}
      </tbody>
      {mail.total != null && (
        <tfoot>
          <tr>
            <th scope="row" colSpan={2}>
              Total <span className="bme-vat">incl. VAT</span>
            </th>
            <td className="bme-num">{euro(mail.total)}</td>
          </tr>
        </tfoot>
      )}
    </table>
  )
}

function Facts({ mail }) {
  const facts = [
    mail.orderId && ['Order number', mail.orderId],
    mail.trackingId && ['Tracking number', mail.trackingId],
    mail.returnId && ['Return', mail.returnId],
    mail.refundId && ['Refund', mail.refundId],
    mail.amount != null && ['Amount', euro(mail.amount)],
  ].filter(Boolean)
  if (!facts.length) return null
  return (
    <dl className="bme-facts">
      {facts.map(([k, v]) => (
        <div key={k}>
          <dt>{k}</dt>
          <dd>{v}</dd>
        </div>
      ))}
    </dl>
  )
}

export default function BrandedMail({ entry }) {
  const { mail, message } = entry
  if (!mail.brand) return <div className="wm-plain">{message.text || '(This message has no text.)'}</div>
  return (
    <div className="bme" data-tone={mail.tone}>
      <div className="bme-preheader" aria-hidden="true">
        {mail.preview}
      </div>
      <div className="bme-frame">
        <header className="bme-head">
          <a href="#/shop" {...out} className="bme-brand" aria-label="Brightmart">
            <Logo className="bme-logo" />
            <span>brightmart</span>
          </a>
          <a href="#/shop/account" {...out} className="bme-head-link">
            My account
          </a>
        </header>
        <div className="bme-hero">
          <span className="bme-badge">
            <Glyph name={mail.icon} />
          </span>
          <p className="bme-eyebrow">{mail.eyebrow}</p>
          {/* h3: the page has the h1 and the subject of the mail is the h2 */}
          <h3 className="bme-title">{mail.headline}</h3>
        </div>
        <div className="bme-body">
          {mail.greeting && <p className="bme-greeting">{mail.greeting}</p>}
          {mail.paragraphs.map((p, i) => (
            <p key={i} className="bme-p">
              {p.split('\n').map((line, k) => (
                <span key={k} className="bme-line">
                  {line}
                </span>
              ))}
            </p>
          ))}
          {mail.kind === 'pickup' && (
            <div className="bme-store">
              <b>{STORE.name}</b>
              <span>Click and collect desk, by the main entrance · {STORE.hours}</span>
              <span>Bring this e-mail or your order number {mail.orderId ?? ''}.</span>
            </div>
          )}
          <Facts mail={mail} />
          {mail.items.length > 0 && <OrderTable mail={mail} />}
          {mail.actions.length > 0 && (
            <div className="bme-actions">
              {mail.actions.map((a) => (
                <a key={a.href} href={a.href} {...out} className={a.primary ? 'bme-btn bme-btn-primary' : 'bme-btn'}>
                  {a.label}
                </a>
              ))}
            </div>
          )}
          {mail.signoff && (
            <p className="bme-signoff">
              Kind regards,
              <br />
              {mail.signoff === 'Brightmart' ? 'Your Brightmart team' : mail.signoff}
            </p>
          )}
        </div>
        <div className="bme-perks">
          <span>Free delivery over €40</span>
          <span>Click and collect in 2 hours</span>
          <span>30 day returns</span>
        </div>
        <footer className="bme-foot">
          <nav aria-label="Your Brightmart account">
            <a href="#/shop/account/orders" {...out}>
              Orders
            </a>
            <a href="#/shop/account/returns" {...out}>
              Returns
            </a>
            <a href="#/shop/account/details" {...out}>
              Account details
            </a>
          </nav>
          {/^service@/.test(sender(message.from).address) ? <p>This e-mail comes from Brightmart Customer Service. Questions about your case? Just reply to it and keep the case number in the subject.</p> : <p>This is a service e-mail about your Brightmart account. Replies to this address are not read: for help, open your account in the shop.</p>}
          <p>Brightmart Retail · Quay Street 12 · Harborview</p>
        </footer>
      </div>
    </div>
  )
}
