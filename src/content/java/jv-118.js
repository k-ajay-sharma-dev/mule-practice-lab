export default {
  "id": "jv-118",
  "category": "java",
  "exercise": "written",
  "title": "System design: A web crawler",
  "level": "ADVANCED",
  "tags": [
    "System design"
  ],
  "estMinutes": 30,
  "description": "Visit pages, store them and follow their links.\n\n**Ask first**\n\n- Which sites, how often?\n- Text only or files too?\n- What must be respected (robots rules)?\n\n**The numbers**\n\n- 1 billion pages a month is about 400 a second.\n\n**How to answer**\n\n- Ask what it must do, and what it need not do.\n- Put numbers on it: requests a second, data a year, reads against writes.\n- Draw the API and the data you store.\n- Draw the simplest design that works, then find what breaks first.\n- Fix that: cache, queue, copies, partitions. Say what each one costs.\n- Say how it fails, how you notice and how it recovers.",
  "keyPoints": [
    "A queue of addresses, split by host so one site is not hit too fast.",
    "Workers fetch, store the page and extract links.",
    "A set of seen addresses and page fingerprints drops duplicates.",
    "Obey robots.txt and keep a delay per host."
  ],
  "solution": "**A design**\n\n- A queue of addresses, split by host so one site is not hit too fast.\n- Workers fetch, store the page and extract links.\n- A set of seen addresses and page fingerprints drops duplicates.\n- Obey robots.txt and keep a delay per host.\n\n**Trade-offs**\n\n- A Bloom filter for seen addresses is small and sometimes skips a new one.\n- Revisiting often keeps data fresh and costs bandwidth.",
  "followUps": [
    {
      "q": "How do you avoid a trap with endless links?",
      "a": "Limit depth and pages per site, and skip addresses that only differ by counters."
    },
    {
      "q": "Which pages do you visit again first?",
      "a": "Those that changed often before and those that matter most."
    }
  ]
}
