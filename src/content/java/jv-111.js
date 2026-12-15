export default {
  "id": "jv-111",
  "category": "java",
  "exercise": "written",
  "title": "System design: Search suggestions while typing",
  "level": "ADVANCED",
  "tags": [
    "System design"
  ],
  "estMinutes": 30,
  "description": "Show the most popular completions for what the user has typed.\n\n**Ask first**\n\n- How many suggestions?\n- How quickly must popularity change?\n- Per language or per user?\n\n**The numbers**\n\n- 50 000 requests a second, an answer within 100 ms.\n\n**How to answer**\n\n- Ask what it must do, and what it need not do.\n- Put numbers on it: requests a second, data a year, reads against writes.\n- Draw the API and the data you store.\n- Draw the simplest design that works, then find what breaks first.\n- Fix that: cache, queue, copies, partitions. Say what each one costs.\n- Say how it fails, how you notice and how it recovers.",
  "keyPoints": [
    "Count searches from the logs in batches.",
    "Build a prefix tree where each node stores its top suggestions.",
    "Keep the tree in memory, split by the first letters, with several copies.",
    "Cache the answers of the short, common prefixes in the browser and at the edge."
  ],
  "solution": "**A design**\n\n- Count searches from the logs in batches.\n- Build a prefix tree where each node stores its top suggestions.\n- Keep the tree in memory, split by the first letters, with several copies.\n- Cache the answers of the short, common prefixes in the browser and at the edge.\n\n**Trade-offs**\n\n- Storing the top results in each node uses memory and makes reading fast.\n- Rebuilding every hour is simple; updating on every search is fresh and much harder.",
  "followUps": [
    {
      "q": "A word suddenly becomes popular: how soon is it shown?",
      "a": "Add a small real-time count of the last minutes and merge it with the batch result."
    },
    {
      "q": "How do you keep harmful words out?",
      "a": "Filter the list when it is built, and keep a block list that is applied when answering."
    }
  ]
}
