export default {
  "id": "jv-113",
  "category": "java",
  "exercise": "written",
  "title": "System design: Tracking deliveries on a map",
  "level": "ADVANCED",
  "tags": [
    "System design"
  ],
  "estMinutes": 30,
  "description": "Show customers where their driver is.\n\n**Ask first**\n\n- How often does the phone report?\n- Who may see a position?\n- How long is history kept?\n\n**The numbers**\n\n- 20 000 drivers reporting every 4 seconds is 5 000 updates a second.\n\n**How to answer**\n\n- Ask what it must do, and what it need not do.\n- Put numbers on it: requests a second, data a year, reads against writes.\n- Draw the API and the data you store.\n- Draw the simplest design that works, then find what breaks first.\n- Fix that: cache, queue, copies, partitions. Say what each one costs.\n- Say how it fails, how you notice and how it recovers.",
  "keyPoints": [
    "The driver app sends positions to an ingestion API that puts them on a stream.",
    "Keep only the latest position per driver in a fast store.",
    "Push updates to watching customers over an open connection.",
    "Write the history to cheap storage for reports and disputes.",
    "Find nearby drivers with a grid or geohash index."
  ],
  "solution": "**A design**\n\n- The driver app sends positions to an ingestion API that puts them on a stream.\n- Keep only the latest position per driver in a fast store.\n- Push updates to watching customers over an open connection.\n- Write the history to cheap storage for reports and disputes.\n- Find nearby drivers with a grid or geohash index.\n\n**Trade-offs**\n\n- More frequent reports give a smoother map and drain the battery.\n- The latest position may be slightly old; that is acceptable here.",
  "followUps": [
    {
      "q": "The driver has no signal for five minutes: what do you show?",
      "a": "The last known position with its time, and send the stored points when the phone is back."
    },
    {
      "q": "How do you protect the privacy of drivers?",
      "a": "Show a position only to the customer of the current delivery, only during it, and delete history after a set time."
    }
  ]
}
