export default {
  "id": "jv-116",
  "category": "java",
  "exercise": "written",
  "title": "System design: Unique ids across many servers",
  "level": "ADVANCED",
  "tags": [
    "System design"
  ],
  "estMinutes": 30,
  "description": "Every server must create ids that never clash and sort roughly by time.\n\n**Ask first**\n\n- How many ids a second?\n- Must they be numbers?\n- May there be gaps?\n\n**The numbers**\n\n- 10 000 ids a second on each of 100 servers.\n\n**How to answer**\n\n- Ask what it must do, and what it need not do.\n- Put numbers on it: requests a second, data a year, reads against writes.\n- Draw the API and the data you store.\n- Draw the simplest design that works, then find what breaks first.\n- Fix that: cache, queue, copies, partitions. Say what each one costs.\n- Say how it fails, how you notice and how it recovers.",
  "keyPoints": [
    "Build a 64 bit number: time in milliseconds, then the server number, then a counter within the millisecond.",
    "Give each server its number when it starts.",
    "When the counter is full, wait for the next millisecond."
  ],
  "solution": "**A design**\n\n- Build a 64 bit number: time in milliseconds, then the server number, then a counter within the millisecond.\n- Give each server its number when it starts.\n- When the counter is full, wait for the next millisecond.\n\n**Trade-offs**\n\n- A database sequence is simple and a single point every server waits for.\n- Random UUIDs need no coordination and do not sort by time.",
  "followUps": [
    {
      "q": "The clock of a server goes backwards: what then?",
      "a": "Refuse to make ids until the clock passes the last used time, and raise an alert."
    },
    {
      "q": "Can someone guess the next id?",
      "a": "Yes, more or less: do not use such ids as secrets; check permission on every access."
    }
  ]
}
