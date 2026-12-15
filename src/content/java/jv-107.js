export default {
  "id": "jv-107",
  "category": "java",
  "exercise": "written",
  "title": "System design: Uploading and processing large files",
  "level": "ADVANCED",
  "tags": [
    "System design"
  ],
  "estMinutes": 30,
  "description": "Users upload files of several GB that are then processed.\n\n**Ask first**\n\n- What is the largest file?\n- Must an upload resume?\n- How soon must the result be ready?\n\n**The numbers**\n\n- 1 000 uploads an hour of 500 MB on average is about 500 GB an hour.\n\n**How to answer**\n\n- Ask what it must do, and what it need not do.\n- Put numbers on it: requests a second, data a year, reads against writes.\n- Draw the API and the data you store.\n- Draw the simplest design that works, then find what breaks first.\n- Fix that: cache, queue, copies, partitions. Say what each one costs.\n- Say how it fails, how you notice and how it recovers.",
  "keyPoints": [
    "The API gives the client a short-lived upload link straight to object storage.",
    "The client uploads in parts and can send a failed part again.",
    "The storage raises an event; workers read the file as a stream, never whole in memory.",
    "Keep a job record with its state, which the client can ask for."
  ],
  "solution": "**A design**\n\n- The API gives the client a short-lived upload link straight to object storage.\n- The client uploads in parts and can send a failed part again.\n- The storage raises an event; workers read the file as a stream, never whole in memory.\n- Keep a job record with its state, which the client can ask for.\n\n**Trade-offs**\n\n- Uploading through your API is simpler to secure and costs you all the bandwidth.\n- Small batches restart cheaply, large ones are faster.",
  "followUps": [
    {
      "q": "A worker dies half way: where does the next one start?",
      "a": "The job record says which parts or rows are done. A new worker takes the job after a timeout and continues from the last saved point."
    },
    {
      "q": "How do you treat a file with one bad row?",
      "a": "Do not fail the whole file: keep the good rows, write the bad ones with the reason to an error file and report the counts."
    }
  ]
}
