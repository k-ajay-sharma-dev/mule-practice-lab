// Chapter 3 of go-live part 33: the identity provider rotated its signing key at 07:00. mobile-app-exp-api holds one pasted
// public key and rejects the new tokens of the mobile app with 401, while the store tablets still carry tokens of the old key.
import { ask, sawLogs } from '../../platform-kit.js'
import { MOB } from './base.js'
import { JWKS_URL, MOB_CLIENT, NEW_KID, OLD_CLIENT, OLD_KID, FORGED_CLIENT, TABLET_CLIENT } from './pkgs.js'
import { badTokensProved, latched, mobProved, seen, tabletsProved, unauthorizedAlert, jwtFixed } from './checks.js'

export const token = [
  {
    title: 'See the 401s of the mobile API',
    how: `Monitoring, Built-in dashboards, ${MOB}. Time range: last 6 hours. Read the response codes: the answers for the Brightmart app turn to 401 at 07:00 and stay there. Nothing else changed at that time.`,
    done: (s) => seen(s, `dash:${MOB}`),
  },
  sawLogs(MOB),
  {
    title: 'Call the API as the mobile app',
    how: `API client, Production, ${MOB}, GET /me/C-7, Send as ${MOB_CLIENT}. The answer is 401 and the body says Signature was not validated, or is invalid. The log of ${MOB} has the line of this call with the header of the token.`,
    done: (s) => latched(s, 'call401'),
  },
  ask(
    'Read the rejection',
    `The WARN line of ${MOB} says: JWT rejected with 401: Signature was not validated, or is invalid. Token header kid ${NEW_KID}. Key origin Text: kid ${NEW_KID} not found, the one pasted key in jwt.key is kid ${OLD_KID}. What is wrong?`,
    [
      'The token of the app has expired, because the app keeps its token longer than the hour that the provider allows',
      'The app sends no Authorization header, so the check finds no token and answers 401 for the missing one',
      `The token is signed with the new key ${NEW_KID} of the provider, and the app holds one pasted copy of the old key ${OLD_KID}. Key origin Text uses that one key for every token, so no new token can pass`,
      'The app calls the wrong API: its client ID has no contract on mobile-app-exp-api, so the policy of the contract answers 401',
    ],
    2,
    'The line names both keys: the kid of the token and the kid of the pasted key. A missing token answers 400 (Token was not provided), an expired one fails the claims check with its own message, and a client without a contract is refused by the Client ID Enforcement policy before the token is read.',
  ),
  ask(
    'Why the tablets still work',
    `The store tablets (${TABLET_CLIENT}) call the same API and still get 200 at 09:30. Why do they, and what happens at 10:30?`,
    [
      'The tablets use a client secret and no token, so the key rotation does not touch them at any hour',
      `The tablets keep a token for four hours. They got theirs at 06:30, before the rotation, so it is signed with the old key ${OLD_KID}, which the pasted key still verifies. At 10:30 they get a token with the new key and fail too`,
      'The tablets call the API from the company network, which the identity provider never rotates keys for',
      'The tablets are served by another replica that still holds the old key, and it is replaced at 10:30',
    ],
    1,
    'A token issued before the rotation stays valid until its exp, and that hides the problem: a part of the traffic works, and the rest breaks one caller at a time as cached tokens are renewed. The failure of the tablets is only a matter of time.',
  ),
  {
    title: 'Read the keys from the JWKS URL',
    how: `Runtime Manager, Production, ${MOB}, Settings, Properties. Set jwt.keyOrigin to JWKS, jwt.jwksUrl to ${JWKS_URL} and jwt.jwksTtl to 60 minutes (any value from 1 to 1440). jwt.key is not used with JWKS and may go. Apply Changes. On a real gateway the same fields are in the JWT Validation policy of API Manager.`,
    done: jwtFixed,
  },
  {
    title: 'Prove that the app is accepted again',
    how: `Move the clock 10 minutes. Monitoring, Built-in dashboards, ${MOB}: the calls of ${MOB_CLIENT} answer 200 again, and the WARN lines of the rejection stop.`,
    done: mobProved,
  },
  {
    title: 'Prove that bad tokens still fail',
    how: `API client, Production, ${MOB}, GET /me/C-7. Send once as ${OLD_CLIENT}, whose token expired three days ago, and once as ${FORGED_CLIENT}, whose token names the new kid but was signed by another signer. Both must answer 401: the new key source must not open the door to everybody.`,
    done: badTokensProved,
  },
  {
    title: 'Watch the tablets renew their token',
    how: `Move the clock to after 10:31 (about 65 minutes). The tablets renew their token at 10:30, signed with the new key. Monitoring, Built-in dashboards, ${MOB}: the calls of ${TABLET_CLIENT} still answer 200, which the pasted key could not have done.`,
    done: tabletsProved,
  },
  ask(
    'Stop the next rotation from hurting',
    'The provider rotates its key every few months and publishes the new one a day before it signs with it. What keeps the next rotation quiet?',
    [
      'Paste both public keys into jwt.key, so that the app can check a token against the old and the new key at the same time',
      'Keep Key origin JWKS with a caching time to live well below the time between the publication of a key and its first use, check that an expired or wrongly signed token still gets 401, and alert on a rise of 401 answers',
      'Ask the provider for tokens that live a week, so that a rotation is rare and the app has time to change its key',
      'Turn the signature check off during a rotation, and turn it on again when the new key has been pasted',
    ],
    1,
    'With JWKS the app reads the key set and the token names its key in kid, so a published key is used with no change on your side. The cache keeps an old key set for up to the time to live, so the new key has to be published longer ago than that. Long lived tokens and an unchecked signature trade an outage for a security hole.',
  ),
  ask(
    'Where the keys should be checked',
    'In this lab the app checks the token itself with properties named after the JWT Validation policy. On a real platform, where is the better place for the same check, and why?',
    [
      'In every app, as here, because an app that holds its own key is independent of the gateway and of the other apps',
      'In the browser or the mobile app of the caller, which refuses a token that it cannot check before it ever sends it',
      'In the JWT Validation policy of API Manager with the JWKS URL of the provider, applied to every API of the provider: one place to set the URL and the cache time, one place to read the rejections, and an app that never holds a key',
      'In the database of the identity provider, which the apps query for each call, so that no key is ever copied',
    ],
    2,
    'A key that is copied into many configurations is rotated in many places, and one forgotten copy fails the day the provider rotates. A policy on the gateway reads the JWKS URL once for all APIs, shows the rejections in the analytics of API Manager, and keeps the app free of security code.',
  ),
  {
    title: 'Alert on a rise of 401',
    how: `API Manager, Production, ${MOB}, Alerts, Add alert. Name: 401 on the mobile API, Alert type Response Code, tick 401 (500 may stay ticked), Recipients ops@brightmart.example, then confirm the dialog. A 401 is not a server error, so the error count of the app never counted it.`,
    done: unauthorizedAlert,
  },
]
