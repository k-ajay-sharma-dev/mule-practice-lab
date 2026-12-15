export default {
  "id": "jv-105",
  "category": "java",
  "exercise": "written",
  "title": "System design: A cache in front of a database",
  "level": "ADVANCED",
  "tags": [
    "System design"
  ],
  "estMinutes": 30,
  "description": "Make reads fast and take load off the database.\n\n**Ask first**\n\n- How stale may the data be?\n- How big is the hot part?\n- Who changes the data?\n\n**The numbers**\n\n- A database answers in 10 ms, a memory cache in under 1 ms. With 90 % hits the database sees a tenth of the reads.\n\n**How to answer**\n\n- Ask what it must do, and what it need not do.\n- Put numbers on it: requests a second, data a year, reads against writes.\n- Draw the API and the data you store.\n- Draw the simplest design that works, then find what breaks first.\n- Fix that: cache, queue, copies, partitions. Say what each one costs.\n- Say how it fails, how you notice and how it recovers.",
  "keyPoints": [
    "Cache aside: read the cache, on a miss read the database and fill the cache with a time to live.",
    "On a change, write the database first, then delete the cache entry.",
    "Spread keys over nodes with consistent hashing, so adding a node moves few keys."
  ],
  "solution": "**A design**\n\n- Cache aside: read the cache, on a miss read the database and fill the cache with a time to live.\n- On a change, write the database first, then delete the cache entry.\n- Spread keys over nodes with consistent hashing, so adding a node moves few keys.\n\n**Trade-offs**\n\n- A long time to live means more hits and older data.\n- When a hot key expires, many calls hit the database at once: let only one reload it.",
  "followUps": [
    {
      "q": "How do you cache something that does not exist?",
      "a": "Cache the answer \"not found\" for a short time, so the same missing key does not reach the database again and again."
    },
    {
      "q": "What happens when the cache cluster restarts?",
      "a": "Every read misses. Let one caller per key load it, warm the hot keys first, and make sure the database can take the extra load while the cache fills."
    }
  ]
}
