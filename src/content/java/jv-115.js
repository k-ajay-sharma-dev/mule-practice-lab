export default {
  "id": "jv-115",
  "category": "java",
  "exercise": "written",
  "title": "System design: Taking payments",
  "level": "ADVANCED",
  "tags": [
    "System design"
  ],
  "estMinutes": 30,
  "description": "Charge customers through an outside payment provider, correctly even when things fail.\n\n**Ask first**\n\n- Card, wallet or both?\n- Is capture immediate or later?\n- Which records must be kept for audit?\n\n**The numbers**\n\n- 100 payments a second; correctness matters far more than speed.\n\n**How to answer**\n\n- Ask what it must do, and what it need not do.\n- Put numbers on it: requests a second, data a year, reads against writes.\n- Draw the API and the data you store.\n- Draw the simplest design that works, then find what breaks first.\n- Fix that: cache, queue, copies, partitions. Say what each one costs.\n- Say how it fails, how you notice and how it recovers.",
  "keyPoints": [
    "Never store card numbers: the provider gives a token.",
    "Each payment has an idempotency key that is sent to the provider.",
    "Keep a state for every payment: created, authorised, captured, refunded, failed.",
    "Take the result from the answer and from the webhook, whichever comes first.",
    "Compare your records with the provider report every day."
  ],
  "solution": "**A design**\n\n- Never store card numbers: the provider gives a token.\n- Each payment has an idempotency key that is sent to the provider.\n- Keep a state for every payment: created, authorised, captured, refunded, failed.\n- Take the result from the answer and from the webhook, whichever comes first.\n- Compare your records with the provider report every day.\n\n**Trade-offs**\n\n- Retrying without a key can charge twice.\n- Capturing on shipment is fairer and the authorisation may expire.",
  "followUps": [
    {
      "q": "The call to the provider times out: did it charge?",
      "a": "You do not know. Ask for the status by the idempotency key, or retry with the same key; never send a new one."
    },
    {
      "q": "How do you keep money records trustworthy?",
      "a": "Write entries that are only added, never changed, and balance them as in bookkeeping."
    }
  ]
}
