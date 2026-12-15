export default {
  "id": "jv-106",
  "category": "java",
  "exercise": "written",
  "title": "System design: Reliable messages between services",
  "level": "ADVANCED",
  "tags": [
    "System design"
  ],
  "estMinutes": 30,
  "description": "Services talk through a broker and nothing gets lost.\n\n**Ask first**\n\n- Must the order be kept?\n- How long may a message wait?\n- Who reads it: one service or many?\n\n**The numbers**\n\n- 5 000 messages a second, kept for 7 days.\n\n**How to answer**\n\n- Ask what it must do, and what it need not do.\n- Put numbers on it: requests a second, data a year, reads against writes.\n- Draw the API and the data you store.\n- Draw the simplest design that works, then find what breaks first.\n- Fix that: cache, queue, copies, partitions. Say what each one costs.\n- Say how it fails, how you notice and how it recovers.",
  "keyPoints": [
    "A queue when one consumer does the job; a topic with consumer groups when many need the same event.",
    "Partition by a key, such as the order id: order is kept per key, work is spread over keys.",
    "Acknowledge after the work is done, and make the work idempotent.",
    "Watch the consumer lag and the dead letter queue."
  ],
  "solution": "**A design**\n\n- A queue when one consumer does the job; a topic with consumer groups when many need the same event.\n- Partition by a key, such as the order id: order is kept per key, work is spread over keys.\n- Acknowledge after the work is done, and make the work idempotent.\n- Watch the consumer lag and the dead letter queue.\n\n**Trade-offs**\n\n- More partitions give more parallel work, but order only holds inside one.\n- Auto-acknowledge is faster and loses messages when a consumer crashes.",
  "followUps": [
    {
      "q": "How do you replay yesterday?",
      "a": "Keep the messages long enough, then move the offset of a consumer group back to that time. The consumer must cope with seeing a message twice."
    },
    {
      "q": "One bad message is retried forever: what stops it?",
      "a": "A limit on attempts: after it, the message goes to the dead letter queue with the error, and someone is told."
    }
  ]
}
