export default {
  "id": "jv-120",
  "category": "java",
  "exercise": "written",
  "title": "System design: A distributed key-value store",
  "level": "ADVANCED",
  "tags": [
    "System design"
  ],
  "estMinutes": 30,
  "description": "Store values by key on many machines and survive failures.\n\n**Ask first**\n\n- How large are values?\n- Must a read see the latest write?\n- How much may be lost?\n\n**The numbers**\n\n- 10 TB of data, 100 000 operations a second.\n\n**How to answer**\n\n- Ask what it must do, and what it need not do.\n- Put numbers on it: requests a second, data a year, reads against writes.\n- Draw the API and the data you store.\n- Draw the simplest design that works, then find what breaks first.\n- Fix that: cache, queue, copies, partitions. Say what each one costs.\n- Say how it fails, how you notice and how it recovers.",
  "keyPoints": [
    "Spread keys with consistent hashing.",
    "Keep each key on three nodes.",
    "A write succeeds after a number of copies confirm it; a read asks a number of copies.",
    "Choose the numbers so read and write sets overlap when you need the latest value.",
    "Repair copies that fell behind in the background."
  ],
  "solution": "**A design**\n\n- Spread keys with consistent hashing.\n- Keep each key on three nodes.\n- A write succeeds after a number of copies confirm it; a read asks a number of copies.\n- Choose the numbers so read and write sets overlap when you need the latest value.\n- Repair copies that fell behind in the background.\n\n**Trade-offs**\n\n- Waiting for more copies is safer and slower.\n- When the network splits you must choose between refusing writes and accepting different values.",
  "followUps": [
    {
      "q": "A node comes back after an hour: how does it catch up?",
      "a": "Others keep the writes meant for it and hand them over, and a background comparison finds the rest."
    },
    {
      "q": "Two clients write the same key at once: who wins?",
      "a": "Decide: the latest time, or keep both versions and let the reader merge them."
    }
  ]
}
