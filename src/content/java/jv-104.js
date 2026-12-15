export default {
  "id": "jv-104",
  "category": "java",
  "exercise": "written",
  "title": "System design: A notification service",
  "level": "ADVANCED",
  "tags": [
    "System design"
  ],
  "estMinutes": 30,
  "description": "Send mail, SMS and push messages for many applications.\n\n**Ask first**\n\n- Which channels?\n- May a message arrive twice?\n- Do users choose what they receive?\n\n**The numbers**\n\n- 10 million messages a day, with bursts of 1 000 a second.\n\n**How to answer**\n\n- Ask what it must do, and what it need not do.\n- Put numbers on it: requests a second, data a year, reads against writes.\n- Draw the API and the data you store.\n- Draw the simplest design that works, then find what breaks first.\n- Fix that: cache, queue, copies, partitions. Say what each one costs.\n- Say how it fails, how you notice and how it recovers.",
  "keyPoints": [
    "One API accepts the request and puts it on a queue, one queue per channel.",
    "Workers take messages, apply the user preferences and templates, and call the provider.",
    "Retry with a growing delay; after several failures move the message to a dead letter queue.",
    "Keep a record of what was sent, keyed by a message id, to drop duplicates."
  ],
  "solution": "**A design**\n\n- One API accepts the request and puts it on a queue, one queue per channel.\n- Workers take messages, apply the user preferences and templates, and call the provider.\n- Retry with a growing delay; after several failures move the message to a dead letter queue.\n- Keep a record of what was sent, keyed by a message id, to drop duplicates.\n\n**Trade-offs**\n\n- At least once delivery is achievable, exactly once is not: make the sender idempotent.\n- One queue for everything lets a slow SMS provider delay mail.",
  "followUps": [
    {
      "q": "How do you send an urgent message ahead of a campaign?",
      "a": "Give it its own queue with its own workers, so a campaign of millions cannot delay a password reset."
    },
    {
      "q": "The provider is down for a day: what do you do?",
      "a": "Retry with growing delays, stop calling for a while with a circuit breaker, keep messages in the queue, and use a second provider if the message cannot wait."
    }
  ]
}
