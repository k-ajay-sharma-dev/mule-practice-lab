export default {
  "id": "jv-101",
  "category": "java",
  "exercise": "written",
  "title": "System design: A link shortener",
  "level": "ADVANCED",
  "tags": [
    "System design"
  ],
  "estMinutes": 30,
  "description": "Turn a long address into a short one that redirects.\n\n**Ask first**\n\n- Can people choose their own short name?\n- Do links expire?\n- Do you count clicks?\n\n**The numbers**\n\n- 100 new links a second, 10 000 redirects a second: reads are 100 times the writes.\n- About 3 billion links a year, roughly 1.5 TB at 500 bytes each.\n\n**How to answer**\n\n- Ask what it must do, and what it need not do.\n- Put numbers on it: requests a second, data a year, reads against writes.\n- Draw the API and the data you store.\n- Draw the simplest design that works, then find what breaks first.\n- Fix that: cache, queue, copies, partitions. Say what each one costs.\n- Say how it fails, how you notice and how it recovers.",
  "keyPoints": [
    "API: POST /links returns the code, GET /{code} answers 301 or 302.",
    "The code is a number from a sequence written in base 62; 7 characters are enough for trillions.",
    "Store code → address in a key-value store, partitioned by the code.",
    "Put a cache in front of the store: a few links get most of the clicks.",
    "Send click events to a queue and count them later."
  ],
  "solution": "**A design**\n\n- API: POST /links returns the code, GET /{code} answers 301 or 302.\n- The code is a number from a sequence written in base 62; 7 characters are enough for trillions.\n- Store code → address in a key-value store, partitioned by the code.\n- Put a cache in front of the store: a few links get most of the clicks.\n- Send click events to a queue and count them later.\n\n**Trade-offs**\n\n- 302 lets you count every click, 301 is cached by the browser and saves traffic.\n- A sequence gives short codes that can be guessed; random codes must be checked for clashes.",
  "followUps": [
    {
      "q": "What happens when the cache is emptied?",
      "a": "All reads fall on the store at once. Warm the cache with the busiest links, limit how many misses may load the same key, and size the store to survive it for a while."
    },
    {
      "q": "How do you block links to harmful pages?",
      "a": "Check the address against a list of known bad sites when the link is made, check again in the background, and let users report a link so it can be switched off."
    }
  ]
}
