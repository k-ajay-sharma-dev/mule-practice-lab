// The Java Lab's runner on the page side. Nothing leaves the browser.
const TIMEOUT = 8000

// the learner's code sits inside one class, with a main that runs one test
export const programOf = (code, test) => `import java.util.*;\nimport java.util.concurrent.*;\n\npublic class Main {\n${code}\n\npublic static void main(String[] args) {\n${test}\n}\n}\n`

// the lines the program adds above the learner's first line
export const LINES_ABOVE = 4

const inEditorLines = (error) => error?.replace(/\(line (\d+)\)/, (m, n) => (n > LINES_ABOVE ? `(line ${n - LINES_ABOVE})` : ''))

export function runProgram(code, test) {
  return new Promise((resolve) => {
    const worker = new Worker(new URL('./worker.js', import.meta.url), { type: 'module' })
    const done = (result) => {
      clearTimeout(timer)
      worker.terminate()
      resolve({ ...result, error: inEditorLines(result.error) })
    }
    const timer = setTimeout(() => done({ ok: false, output: '', error: 'Stopped: the program ran for too long.' }), TIMEOUT)
    worker.onmessage = (e) => done(e.data)
    worker.onerror = () => done({ ok: false, output: '', error: 'The runner could not start. Reload the page and try again.' })
    worker.postMessage(programOf(code, test))
  })
}

export const sameOutput = (a, b) => String(a).trim() === String(b).trim()
