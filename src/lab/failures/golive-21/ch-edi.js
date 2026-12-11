// Chapters 4 and 5 of go-live part 29: the EDI of two partners. Bayside Foods gets a 997 A and no order (a unit that Partner
// Manager cannot map), and Northwind Supplies is refused with HTTP 403 (a new AS2 ID).
import { ask } from '../../platform-kit.js'
import { B2B_APP, BAYSIDE_FLOW, NW_AS2_NEW, NW_AS2_OLD } from './base.js'
import { as2Fixed, baysideProved, northwindProved, seen, unitMapped } from './checks.js'

export const bayside = [
  {
    title: 'Open the transmissions of Bayside Foods',
    how: 'Partner Manager from the console menu, Activity, Transmissions. Pick Bayside Foods in Partner. Compare the status of the 850s of this morning (BF-10811 and the ones after it) with the status of the 997s that went back for each of them.',
    done: (s) => seen(s, 'b2b:tracking'),
  },
  {
    title: 'Read one failed 850',
    how: 'Open one of the failed 850s of Bayside Foods: read its history from Received to Failed, and its tab Raw EDI. Find the PO1 segment of the first line and read PO103.',
    done: (s) => seen(s, 'b2b:raw'),
  },
  ask(
    'Why an accepted order is lost',
    `The 850 BF-10811 is Failed with: Mapping of PO1 line 1: the Order API has no unit for the X12 code "DZ". The unit mapping of the flow has EA, CA, PK. Bayside has a 997 with AK9 A for it. What is going on?`,
    [
      'The X12 is broken and Bayside must fix it',
      `The X12 is valid and was accepted: DZ is a code of element 355 and it is in the allowed codes of Bayside. But the unit mapping of the flow has no entry for DZ, so Partner Manager cannot make the order JSON for ${B2B_APP}. The 997 was sent before the mapping, so the partner believes the order is in`,
      `${B2B_APP} is stopped`,
      'The AS2 certificate of Bayside has expired',
    ],
    1,
    'A 997 speaks about syntax only, and it goes out before the mapping to the target. The note of the transmission says that the validation passed (997 A) and that the mapping failed. A stopped order API would show a delivery that is queued and not a mapping error, and an expired certificate shows in the MDN, before any of this.',
  ),
  ask(
    'Which unit for a dozen',
    'The order API accepts the units EACH, CASE, BOX, PACK, DOZEN and PALLET. Bayside orders 6 DZ of oat bars, which the item master counts in dozens. Which mapping keeps the quantity right?',
    [
      'DZ to EACH, so the order shows 6 pieces',
      'DZ to DOZEN, so 6 dozen stay 6 dozen',
      'DZ to CASE, because a dozen is a small case',
      'No mapping, ask Bayside to send EA with 72',
    ],
    1,
    'A unit mapping translates the code and must not change what the number means. EACH would make 6 dozen into 6 pieces, and the order would be 66 pieces short. The order API has DOZEN, so the mapping is one to one.',
  ),
  {
    title: 'Map the unit DZ',
    how: 'Partner Manager, Message Flows, Bayside 850 to B2B orders System API: under Unit mapping put DZ in X12 code, pick the unit in Order API unit and press Add mapping.',
    done: unitMapped,
  },
  {
    title: 'Get the lost orders again',
    how: `Activity, Transmissions, pick Bayside Foods in Partner and press Request resend of all failed. Move the clock 5 minutes: Bayside sends each PO again, and the log of ${B2B_APP} shows an order created for each, with its lines in dozens.`,
    done: baysideProved,
  },
  ask(
    'Two lists that must change together',
    `Somebody added DZ to the allowed codes of Bayside last week and did not touch the unit mapping of ${BAYSIDE_FLOW}. How is the next half-done change avoided?`,
    [
      'Remove the list of allowed codes, so that every code is accepted',
      'One change that adds a code also adds its mapping in every inbound flow of the partner, a sample 850 with the new code is sent before it goes live, and a check compares the number of 997 A that went out with the number of orders that were created',
      'Turn off the 997, so that the partner does not believe an order is in',
      'Map every X12 code to EACH as a default',
    ],
    1,
    'The code list belongs to validation and the mapping belongs to delivery, so each can pass without the other. A test document that uses the new code, and a count of acknowledged against created, show the gap at once. Defaults and a missing 997 only move the problem.',
  ),
]

export const northwind = [
  {
    title: 'Find the 850 of Northwind',
    how: 'Partner Manager, Activity, Transmissions: search for NW-52010. It is there twice, from two attempts, and in neither is there a 997 or an MDN. Open one and read its history.',
    done: (s) => seen(s, 'b2b:tracking'),
  },
  {
    title: 'Read the partner and its AS2 endpoint',
    how: 'Partners, Northwind Supplies: read the Identifiers (the X12-ISA qualifier and ID, and the AS2 ID) and the AS2 endpoint section with the Partner AS2 identifier, the URL and the two certificates.',
    done: (s) => seen(s, 'b2b:partners'),
  },
  ask(
    'Why Brightmart answers 403',
    `The 850 NW-52010 is Failed: AS2: no trading partner has the AS2 identifier ${NW_AS2_NEW}. The message was refused with HTTP 403 and no MDN. The certificate and the ISA ID are the ones Northwind always used. What is the cause?`,
    [
      'The signing certificate of Northwind has expired',
      `Partner Manager finds the partner by the AS2-From header of the message. Northwind now sends ${NW_AS2_NEW}, the endpoint of Northwind still says ${NW_AS2_OLD}, so no partner matches and the message is refused before any certificate or X12 check`,
      'The ISA ID of Northwind changed, so ISA06 does not match',
      'The inbound flow of Northwind is not deployed',
    ],
    1,
    'The AS2 server looks the partner up first. A wrong signing certificate gives a negative MDN that says authentication failed, a wrong ISA ID gives a message that the identifiers do not belong to the partner, and a missing flow gives No inbound message flow. Only an unknown AS2 ID gives a 403 with no MDN at all.',
  ),
  {
    title: 'Give the endpoint the new AS2 ID',
    how: `Partners, Northwind Supplies, AS2 endpoint: change Partner AS2 identifier to the one of the message and press Save endpoint. Leave the URL and the certificates as they are.`,
    done: as2Fixed,
  },
  {
    title: 'Ask Northwind for a test 850',
    how: `On the partner page of Northwind Supplies press Request test 850, then move the clock 5 minutes. In Activity, Transmissions the new NW-52010 is Acknowledged with a 997 A, and the MDN is positive.`,
    done: northwindProved,
  },
  ask(
    'A partner changes its identity',
    'Northwind told the Brightmart EDI team of the new provider a week ago, but nobody changed the endpoint. How is the next change of an identity handled?',
    [
      'Accept any AS2 ID that comes in with a valid certificate',
      'The notice of the partner becomes a change with a date: the new AS2 ID is added before the cut-over and tested with a test 850 in advance, and the refused messages of the AS2 server are alerted, so that Brightmart sees an HTTP 403 before the partner does',
      'Ask the partner to use the old ID for ever',
      'Turn off the check of the AS2 ID',
    ],
    1,
    'The AS2 ID is the identity of the sender, so the check must stay. What can change is the process: a dated change, a test before the cut-over, and a signal on refused messages, which only the receiving side can see.',
  ),
]
