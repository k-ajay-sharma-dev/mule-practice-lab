// Chapter 4 of go-live part 23: two partners that are refused at the door. The first at the TLS handshake of a listener
// (a trust store that lacks the new root of the partner), the second by an IP allowlist policy of API Manager.
import { ask, sawLogs } from '../../platform-kit.js'
import { NW_IP, NW_RANGE, PARTNER, PARTNER_CLIENT, SUPPLIER, SUPPLIER_CLIENT, TRUST_NEW, TRUST_OLD } from './base.js'
import { listFixed, partnerOpen, policyAlerted, seen, supplierProved, tlsProved, trustFixed } from './checks.js'

export const tls = [
  {
    title: 'Call as Driftwood Cafes',
    how: `API client, Production, ${PARTNER}, GET /catalog/H-100, Send as ${PARTNER_CLIENT}. There is no HTTP answer: the connection ends before HTTP starts, and the client shows status 0.`,
    done: partnerOpen,
  },
  sawLogs(PARTNER),
  ask(
    'Read the handshake error',
    `The WARN line of ${PARTNER} says PKIX path building failed: unable to find valid certification path to requested target. It names the client certificate CN=driftwood-orders and the trust store ${TRUST_OLD}. What does it mean on a listener?`,
    [
      'Driftwood sent no certificate at all, so the listener sees an empty chain and refuses to continue the handshake',
      `Driftwood sent a certificate, but its chain ends in Driftwood Trust Root 2026, which ${TRUST_OLD} does not hold, so the listener cannot build a path to a CA it trusts`,
      'The server certificate of the listener expired, so the partner client ends the handshake before it sends its own certificate',
      'The partner has no client ID and no contract, so the gateway closes the connection before any HTTP answer is sent',
    ],
    1,
    'A listener with a trust store asks the client for a certificate and checks its chain. The old store holds Brightmart Partner CA and the old root of Driftwood. The new certificate hangs under a new root, so it fails. A call that sends no certificate at all would show Empty client certificate chain, and a missing contract would answer 401 over HTTP.',
  ),
  ask(
    'Choose what to trust',
    'Driftwood renewed its certificate and moved to a new root. What goes into the trust store of the listener?',
    [
      'The client certificate CN=driftwood-orders itself, pinned, so only that exact certificate is accepted and nothing wider is trusted',
      'The CA of the partner, Driftwood Trust Root 2026, next to the roots trusted already, so every certificate it issues for Driftwood passes and the next renewal needs no change',
      'Nothing: set the validation to insecure on the listener, so that any certificate passes and the partner stops writing to us',
      'The private key of the partner, which the partner sends in the ticket, so that the listener can check the signature itself',
    ],
    1,
    'A pinned client certificate breaks at each renewal, which is the failure of today. Turning validation off lets any caller in. A private key never leaves its owner. Trusting the CA is the usual choice, and the old root stays until the partner has moved everything off it.',
  ),
  {
    title: 'Give the listener the new trust store',
    how: `Runtime Manager, Production, ${PARTNER}, Settings, Properties: tls.truststore ${TRUST_NEW}, and tls.truststore.password as a protected property (the practice password of the new file is Partners-Lab-27). Apply Changes. A wrong file or password fails the new replica at start, and the rolling update keeps the old configuration.`,
    done: trustFixed,
  },
  {
    title: 'Prove the handshake',
    how: `Move the clock 4 minutes. The traffic of ${PARTNER_CLIENT} is answered 200 again in the Monitoring dashboard of ${PARTNER}, and the WARN lines of the failed handshake stop.`,
    done: tlsProved,
  },
  ask(
    'Certificates that expire',
    'The change came with the renewal of a partner certificate that the team could have known about in advance. Which routine makes it a planned change?',
    [
      'Wait for the partner to complain, since it is the fastest signal and the partner knows its own certificates and their dates best',
      'A register of every certificate and trust store with its expiry date, a monitor that warns 30 days before, and a rule that the partner sends the new chain and the switch date first',
      'A longer validity for every certificate, such as ten years, so that renewals are so rare that nobody has to plan or test them',
      'One shared trust store file for all partners that is never changed, so that no partner ever needs a change of its own on our side',
    ],
    1,
    'Expiry and renewal are known dates. The failures come from handling them as events. A register, a warning and a partner who announces the switch turn the handshake error into a change that is tested in Sandbox before the day. A long validity only moves the same failure to a day that nobody remembers.',
  ),
]

export const allowlist = [
  {
    title: 'Look at the policies of supplier-exp-api',
    how: `API Manager, Production, ${SUPPLIER}, Policies. Open the IP Allowlist (Edit configuration) and read the expression and the list, then cancel. Then read the policy violations in API Summary, Key Metrics, and in the Monitoring dashboard of the API (tab Policies).`,
    done: (s) => (s.apis ?? []).some((a) => a.assetId === SUPPLIER && a.env === 'Production' && seen(s, `api:${a.id}`)),
  },
  ask(
    'Read the violations',
    `The calls of ${SUPPLIER_CLIENT} come from ${NW_IP} and are refused by the policy IP Allowlist with 403. The client ID, the token and the tier of the contract are fine. What does the policy say?`,
    [
      'The JWT of the supplier is invalid or has expired, so the gateway answers 403 for it, and the IP address in the log is only information',
      `The list holds 198.51.100.0/24, the old hosting range of the supplier. The policy compares the remote address ${NW_IP} with it and finds no match: the supplier moved its servers, so the address changed and the list did not`,
      'The supplier used up the rate limit of its tier in the first minutes, so the gateway refuses further calls with 403 until the minute is over',
      'The policy blocks every address outside 10.0.0.0/8, which is the company network, and the supplier was never in it, so it never worked before',
    ],
    1,
    'A policy violation names the policy: the call was stopped at the gateway before it reached the app. A token problem would answer 401, a tier problem 429. 403 from the IP Allowlist means the address is not in the list, and the list shown in the policy is the old range of the supplier.',
  ),
  {
    title: 'Add the new range of the supplier',
    how: `API Manager, ${SUPPLIER}, Policies, IP Allowlist, Edit configuration. Keep the IP expression #[attributes.remoteAddress] and put the new range ${NW_RANGE} from the mail of the supplier into the Allowlist (it may replace the old range). Apply. Add nothing wider than that range: a whole /24 already lets in other tenants of the same hosting, and 0.0.0.0/0 turns the list off.`,
    done: listFixed,
  },
  {
    title: 'Watch the supplier come in',
    how: `Move the clock 5 minutes. The calls of ${SUPPLIER_CLIENT} are answered 200 again, and the violations in API Manager stop.`,
    done: supplierProved,
  },
  ask(
    'The size of the range',
    'The supplier says its new hosting may use any address of 203.0.113.0/24 in the future. What do you put in the list?',
    [
      'The /28 it uses today, and ask the supplier to tell us before it uses another range, with the range written in the contract file',
      '0.0.0.0/0, so that nothing breaks again, because the client ID and the token still prove who the caller is',
      'The whole 203.0.0.0/8, which holds the hosting range and is still much narrower than the whole internet',
      'Remove the policy, because the client ID already identifies the supplier and the list only duplicates it',
    ],
    0,
    'The list is the barrier for an address that is not trusted for another reason. A range wider than the supplier needs lets other tenants of the same hosting call the API. Ask for the range in advance, keep it narrow, and use the change of the contract to update it.',
  ),
  {
    title: 'Alert on policy violations',
    how: `API Manager, ${SUPPLIER}, Alerts, Add alert, then Create Alert: type Policy Violation, policy Any, at least 1 in 1 period of 1 minute, severity Critical, to the supplier owners. The 403 ran for an hour before a mail told us.`,
    done: policyAlerted,
  },
]
