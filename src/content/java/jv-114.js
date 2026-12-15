export default {
  "id": "jv-114",
  "category": "java",
  "exercise": "written",
  "title": "System design: A flash sale with little stock",
  "level": "ADVANCED",
  "tags": [
    "System design"
  ],
  "estMinutes": 30,
  "description": "Sell 1 000 items to 500 000 people who arrive at once, without overselling.\n\n**Ask first**\n\n- One item per person?\n- May we show a waiting room?\n- How long is a reservation held?\n\n**The numbers**\n\n- 500 000 requests in the first seconds, only 1 000 can win.\n\n**How to answer**\n\n- Ask what it must do, and what it need not do.\n- Put numbers on it: requests a second, data a year, reads against writes.\n- Draw the API and the data you store.\n- Draw the simplest design that works, then find what breaks first.\n- Fix that: cache, queue, copies, partitions. Say what each one costs.\n- Say how it fails, how you notice and how it recovers.",
  "keyPoints": [
    "Serve the page from a content delivery network.",
    "Let requests into a queue or waiting room at a rate the system can take.",
    "Reserve with one atomic decrement of the stock count in memory; at zero, answer sold out at once.",
    "A winner gets a reservation that expires; payment turns it into an order.",
    "Release expired reservations back to the count."
  ],
  "solution": "**A design**\n\n- Serve the page from a content delivery network.\n- Let requests into a queue or waiting room at a rate the system can take.\n- Reserve with one atomic decrement of the stock count in memory; at zero, answer sold out at once.\n- A winner gets a reservation that expires; payment turns it into an order.\n- Release expired reservations back to the count.\n\n**Trade-offs**\n\n- An in-memory counter is fast and needs a way to rebuild it after a crash.\n- A queue is fair and makes people wait.",
  "followUps": [
    {
      "q": "How do you stop bots?",
      "a": "Limit per account and address, require signing in before the sale and check unusual patterns."
    },
    {
      "q": "The payment provider is slow: what happens?",
      "a": "The reservation stays with a time limit, and the order is confirmed when the answer comes."
    }
  ]
}
