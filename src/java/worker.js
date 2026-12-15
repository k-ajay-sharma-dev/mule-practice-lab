// Runs the learner's Java off the page, so a loop that never ends cannot freeze it.
import { runJava } from './interpreter.js'

self.onmessage = (e) => self.postMessage(runJava(e.data))
