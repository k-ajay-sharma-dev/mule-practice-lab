// Production incidents of the email failures: what is done in the consoles. The contract is in ./index.js.
import { restart, stop } from './kit.js'

export const QUICK = {
  'email-imap-dead-socket': restart(),
  'email-alert-flood': stop(),
}

export const FIX = {}

export const OVERRIDES = {}
