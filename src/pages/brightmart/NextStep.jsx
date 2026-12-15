// The practice guide on an order of the shop and the phone: who does the next thing, in which app and with which
// account. It only reads the shared practice state.
import { useOpenConsole } from '../anypoint/OpenConsole.jsx'
import { nextPracticeStep } from '../../lab/brightmart-guide.js'

export default function NextStep({ order, className }) {
  const [state] = useOpenConsole()
  const step = nextPracticeStep(state, order)
  if (!step) return null
  return (
    <aside className={className} aria-label="Practice guide">
      <p>
        <strong>Practice next: {step.title}</strong>
      </p>
      <p>
        {step.text} Sign in as <code>{step.user}</code> with the practice password shown on the sign-in page.
      </p>
      <p>
        <a href={step.href} target="_blank" rel="noreferrer">
          Open {step.app} ↗
        </a>
      </p>
    </aside>
  )
}
