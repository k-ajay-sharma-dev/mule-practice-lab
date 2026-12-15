export default {
  "id": "jv-109",
  "category": "java",
  "exercise": "written",
  "title": "System design: A chat service",
  "level": "ADVANCED",
  "tags": [
    "System design"
  ],
  "estMinutes": 30,
  "description": "One-to-one and group messages between users on phones and browsers.\n\n**Ask first**\n\n- How large may a group be?\n- Must messages be kept, and for how long?\n- Do we show delivered and read marks?\n\n**The numbers**\n\n- 10 million users online at once, 100 000 messages a second.\n- 1 KB a message is about 8 TB a day.\n\n**How to answer**\n\n- Ask what it must do, and what it need not do.\n- Put numbers on it: requests a second, data a year, reads against writes.\n- Draw the API and the data you store.\n- Draw the simplest design that works, then find what breaks first.\n- Fix that: cache, queue, copies, partitions. Say what each one costs.\n- Say how it fails, how you notice and how it recovers.",
  "keyPoints": [
    "Clients keep a connection open (WebSocket) to a gateway server.",
    "A directory records which gateway holds which user.",
    "A message is stored first, keyed by conversation, then pushed to the receiver gateway.",
    "Each conversation numbers its messages, so clients order them and ask for what they missed.",
    "Offline users get a push notification and fetch on reconnect."
  ],
  "solution": "**A design**\n\n- Clients keep a connection open (WebSocket) to a gateway server.\n- A directory records which gateway holds which user.\n- A message is stored first, keyed by conversation, then pushed to the receiver gateway.\n- Each conversation numbers its messages, so clients order them and ask for what they missed.\n- Offline users get a push notification and fetch on reconnect.\n\n**Trade-offs**\n\n- Storing before sending adds a little delay and loses nothing.\n- For big groups, writing one copy per member is costly: keep one copy and let members read it.",
  "followUps": [
    {
      "q": "A gateway server dies: what do its users see?",
      "a": "Their connections drop, they reconnect to another gateway and ask for every message after the last number they have."
    },
    {
      "q": "How do you avoid a message appearing twice?",
      "a": "The client gives each message an id; the server and the other client drop an id they have seen."
    }
  ]
}
