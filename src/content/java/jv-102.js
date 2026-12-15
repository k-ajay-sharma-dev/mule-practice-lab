export default {
  "id": "jv-102",
  "category": "java",
  "exercise": "written",
  "title": "System design: A rate limiter for APIs",
  "level": "ADVANCED",
  "tags": [
    "System design"
  ],
  "estMinutes": 30,
  "description": "Allow each client only so many calls in a time, across many servers.\n\n**Ask first**\n\n- Per client, per address or per API?\n- Refuse or delay the call?\n- Is a small overshoot acceptable?\n\n**The numbers**\n\n- 50 000 calls a second, each needs a decision in a millisecond or two.\n\n**How to answer**\n\n- Ask what it must do, and what it need not do.\n- Put numbers on it: requests a second, data a year, reads against writes.\n- Draw the API and the data you store.\n- Draw the simplest design that works, then find what breaks first.\n- Fix that: cache, queue, copies, partitions. Say what each one costs.\n- Say how it fails, how you notice and how it recovers.",
  "keyPoints": [
    "Do it in the gateway, before the call reaches the service.",
    "Keep one token bucket per client in a shared in-memory store.",
    "Change the bucket in one atomic step, so two servers cannot spend the same token.",
    "Answer 429 with a Retry-After header."
  ],
  "solution": "**A design**\n\n- Do it in the gateway, before the call reaches the service.\n- Keep one token bucket per client in a shared in-memory store.\n- Change the bucket in one atomic step, so two servers cannot spend the same token.\n- Answer 429 with a Retry-After header.\n\n**Trade-offs**\n\n- A fixed window is simple but lets a double burst through at the edge; a sliding window or token bucket does not.\n- A shared store is exact but adds a network call; local counters are fast and approximate.\n- If the store is down: let calls through, or refuse them? Decide and say why.",
  "followUps": [
    {
      "q": "How do different plans get different limits?",
      "a": "Keep the limit of a plan with the client record and read it into the gateway, cached for a short time. The bucket is the same; only its size and refill rate differ."
    },
    {
      "q": "How does this compare with an API Manager policy?",
      "a": "An API Manager rate-limiting policy, with or without SLA tiers, is this design ready made. Build your own only for rules it cannot express."
    }
  ]
}
