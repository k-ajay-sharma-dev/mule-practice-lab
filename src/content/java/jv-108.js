export default {
  "id": "jv-108",
  "category": "java",
  "exercise": "written",
  "title": "System design: APIs for many channels",
  "level": "ADVANCED",
  "tags": [
    "System design"
  ],
  "estMinutes": 30,
  "description": "Web, phone and tills need data from several back-end systems.\n\n**Ask first**\n\n- Do the channels need different shapes of data?\n- Which systems are slow or often down?\n- Who owns each API?\n\n**The numbers**\n\n- 5 channels, 8 systems, 300 calls a second.\n\n**How to answer**\n\n- Ask what it must do, and what it need not do.\n- Put numbers on it: requests a second, data a year, reads against writes.\n- Draw the API and the data you store.\n- Draw the simplest design that works, then find what breaks first.\n- Fix that: cache, queue, copies, partitions. Say what each one costs.\n- Say how it fails, how you notice and how it recovers.",
  "keyPoints": [
    "System APIs hide one system each; Process APIs combine them for a business task; one Experience API per channel shapes the answer.",
    "Each channel has its own client, limits and traces.",
    "Set timeouts and a circuit breaker on every call down, and answer with what you have when a part is optional.",
    "Pass one correlation id through every layer."
  ],
  "solution": "**A design**\n\n- System APIs hide one system each; Process APIs combine them for a business task; one Experience API per channel shapes the answer.\n- Each channel has its own client, limits and traces.\n- Set timeouts and a circuit breaker on every call down, and answer with what you have when a part is optional.\n- Pass one correlation id through every layer.\n\n**Trade-offs**\n\n- Layers give reuse and freedom to change, and add calls and latency.\n- Skipping a layer is faster today and couples the channel to the system.",
  "followUps": [
    {
      "q": "When is a layer not worth it?",
      "a": "When a layer only passes the call on: the same data, one consumer and nothing to reuse. Add it when a second channel or system makes it earn its cost."
    },
    {
      "q": "How do you change a system without the channels noticing?",
      "a": "Keep the System API contract the same and change what is behind it; when the contract must change, publish a new version and keep the old one until it is unused."
    }
  ]
}
