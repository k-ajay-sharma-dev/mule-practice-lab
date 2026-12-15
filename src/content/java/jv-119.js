export default {
  "id": "jv-119",
  "category": "java",
  "exercise": "written",
  "title": "System design: Logs and metrics for many services",
  "level": "ADVANCED",
  "tags": [
    "System design"
  ],
  "estMinutes": 30,
  "description": "Collect them, search them and raise alerts.\n\n**Ask first**\n\n- How long are they kept?\n- How fast must a new line be searchable?\n- Who may see what?\n\n**The numbers**\n\n- 500 services, 200 000 log lines a second, about 5 TB a day.\n\n**How to answer**\n\n- Ask what it must do, and what it need not do.\n- Put numbers on it: requests a second, data a year, reads against writes.\n- Draw the API and the data you store.\n- Draw the simplest design that works, then find what breaks first.\n- Fix that: cache, queue, copies, partitions. Say what each one costs.\n- Say how it fails, how you notice and how it recovers.",
  "keyPoints": [
    "An agent on each server ships lines in batches.",
    "A stream buffers them so a slow store loses nothing.",
    "Index recent data for search and move older data to cheap storage.",
    "Metrics are numbers over time: keep them in a time series store and roll old ones up.",
    "Alerts evaluate rules on the metrics and notify with a link to the logs."
  ],
  "solution": "**A design**\n\n- An agent on each server ships lines in batches.\n- A stream buffers them so a slow store loses nothing.\n- Index recent data for search and move older data to cheap storage.\n- Metrics are numbers over time: keep them in a time series store and roll old ones up.\n- Alerts evaluate rules on the metrics and notify with a link to the logs.\n\n**Trade-offs**\n\n- Indexing everything is easy to search and very costly.\n- Sampling saves money and may miss the one line you need.",
  "followUps": [
    {
      "q": "The log store is down: what happens to the services?",
      "a": "Nothing: agents and the stream hold the lines; the service must never wait for logging."
    },
    {
      "q": "How do you find one request across services?",
      "a": "Every service logs the same correlation id and passes it on."
    }
  ]
}
