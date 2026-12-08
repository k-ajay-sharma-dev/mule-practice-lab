import { Component } from 'react'

// Keeps a crash of one product screen inside that screen: the menu, the steps and the lab stay, and the error is shown
// so that it can be reported. The key is the product, so picking another one in the menu starts clean.
export default class PageGuard extends Component {
  state = { error: null, copied: false }

  static getDerivedStateFromError(error) {
    return { error }
  }

  componentDidCatch(error) {
    console.error(error)
  }

  copy = () => {
    const { error } = this.state
    const text = `Platform Lab screen "${this.props.name}" failed\n${error?.stack ?? error}`
    navigator.clipboard?.writeText(text).then(() => this.setState({ copied: true }), () => {})
  }

  render() {
    const { error, copied } = this.state
    if (!error) return this.props.children
    const message = String(error?.message ?? error)
    // a screen is downloaded when first opened, and a new deploy replaces the files an open tab asks for
    const old = /dynamically imported module|module script failed|Failed to fetch|preload/i.test(message)
    return (
      <main className="pc-main">
        <h2>{old ? 'A newer version of the site is out' : `${this.props.name} could not be drawn`}</h2>
        <p>{old ? 'Reload to get it. Your lab is saved.' : 'Your lab is saved. Pick another screen from the menu, or copy the error and report it.'}</p>
        <pre className="pc-pre">{message}</pre>
        <p>
          <button type="button" className="pc-link" onClick={() => location.reload()}>Reload</button>{' '}
          <button type="button" className="pc-link" onClick={this.copy}>{copied ? 'Copied' : 'Copy the error'}</button>
        </p>
      </main>
    )
  }
}
