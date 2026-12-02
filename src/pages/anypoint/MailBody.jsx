// The body of a lab mail, laid out to scan: sections with a heading, one bullet per point, values as code, numbered
// plans as a numbered list. The words are the mail's own (lab/mail-format.js only splits and marks them).
import { formatMail, tokens } from '../../lab/mail-format.js'

const Text = ({ text }) => tokens(text).map((t, i) => (typeof t === 'string' ? t : <code key={i}>{t.code}</code>))

function Item({ it }) {
  return (
    <li>
      <Text text={it.text} />
      {it.sub && (
        <ul>
          {it.sub.map((s, i) => (
            <li key={i}>
              <Text text={s} />
            </li>
          ))}
        </ul>
      )}
    </li>
  )
}

export default function MailBody({ body }) {
  return (
    <div className="mb-body">
      {formatMail(body).map((b, i) => {
        if (b.type === 'p')
          return (
            <p key={i}>
              <Text text={b.text} />
            </p>
          )
        if (b.type === 'lines')
          return (
            <p key={i}>
              {b.lines.map((l, k) => (
                <span key={k} className="mb-line">
                  <Text text={l} />
                </span>
              ))}
            </p>
          )
        if (b.type === 'steps')
          return (
            <ol key={i} className="mb-steps">
              {b.items.map((it, k) => (
                <li key={k}>
                  <b className="mb-n">{it.n}</b>
                  <span>
                    <Text text={it.text} />
                    {it.sub && (
                      <ul>
                        {it.sub.map((s, j) => (
                          <li key={j}>
                            <Text text={s} />
                          </li>
                        ))}
                      </ul>
                    )}
                  </span>
                </li>
              ))}
            </ol>
          )
        return (
          <section key={i} className="mb-section">
            {b.title && (
              <h4>
                <Text text={b.title} />
              </h4>
            )}
            <ul>
              {b.items.map((it, k) => (
                <Item key={k} it={it} />
              ))}
            </ul>
          </section>
        )
      })}
    </div>
  )
}
