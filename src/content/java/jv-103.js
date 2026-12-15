export default {
  "id": "jv-103",
  "category": "java",
  "exercise": "written",
  "title": "System design: Order processing for a shop",
  "level": "ADVANCED",
  "tags": [
    "System design"
  ],
  "estMinutes": 30,
  "description": "Take an order, reserve stock, take payment and ship it, without losing or doubling anything.\n\n**Ask first**\n\n- What if payment is slow or down?\n- Can two people buy the last item?\n- What may happen after the customer has the answer?\n\n**The numbers**\n\n- 20 orders a second at peak, ten times that on a sale day.\n\n**How to answer**\n\n- Ask what it must do, and what it need not do.\n- Put numbers on it: requests a second, data a year, reads against writes.\n- Draw the API and the data you store.\n- Draw the simplest design that works, then find what breaks first.\n- Fix that: cache, queue, copies, partitions. Say what each one costs.\n- Say how it fails, how you notice and how it recovers.",
  "keyPoints": [
    "The checkout does only what the customer must wait for: reserve stock, authorise the card, save the order.",
    "It then publishes order.placed; warehouse, mail, reporting and CRM consume it in their own time.",
    "Write the order and the event in one transaction (outbox), so an event is never lost.",
    "Every call that changes something carries an idempotency key: a retry has no second effect.",
    "If a later step fails, undo the earlier ones with compensating actions (saga)."
  ],
  "solution": "**A design**\n\n- The checkout does only what the customer must wait for: reserve stock, authorise the card, save the order.\n- It then publishes order.placed; warehouse, mail, reporting and CRM consume it in their own time.\n- Write the order and the event in one transaction (outbox), so an event is never lost.\n- Every call that changes something carries an idempotency key: a retry has no second effect.\n- If a later step fails, undo the earlier ones with compensating actions (saga).\n\n**Trade-offs**\n\n- One transaction across all systems is not possible; accept that they agree a moment later.\n- Reserving at checkout prevents overselling but holds stock for carts that are abandoned.",
  "followUps": [
    {
      "q": "How do you find orders stuck between two steps?",
      "a": "Give each order a state and a time. A job lists the ones that stayed too long in a state, then retries the step or compensates; an alert shows how many there are."
    },
    {
      "q": "A consumer was down for an hour: what happens?",
      "a": "The messages wait on the queue or topic. When it starts again it works through them; the work must be idempotent, and the backlog must be watched so it catches up."
    }
  ]
}
