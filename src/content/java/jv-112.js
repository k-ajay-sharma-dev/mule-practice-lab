export default {
  "id": "jv-112",
  "category": "java",
  "exercise": "written",
  "title": "System design: A video platform",
  "level": "ADVANCED",
  "tags": [
    "System design"
  ],
  "estMinutes": 30,
  "description": "Users upload videos that others watch on many devices.\n\n**Ask first**\n\n- How long may a video be?\n- Which devices and qualities?\n- How soon after upload must it be watchable?\n\n**The numbers**\n\n- 1 000 uploads an hour, millions of viewers: watching is nearly all of the traffic.\n\n**How to answer**\n\n- Ask what it must do, and what it need not do.\n- Put numbers on it: requests a second, data a year, reads against writes.\n- Draw the API and the data you store.\n- Draw the simplest design that works, then find what breaks first.\n- Fix that: cache, queue, copies, partitions. Say what each one costs.\n- Say how it fails, how you notice and how it recovers.",
  "keyPoints": [
    "Upload in parts straight to object storage.",
    "A queue of jobs cuts each video into short segments in several qualities.",
    "Serve the segments from a content delivery network close to the viewer.",
    "The player picks the quality of each segment from the measured speed.",
    "Keep title, owner and status in a database, separate from the video files."
  ],
  "solution": "**A design**\n\n- Upload in parts straight to object storage.\n- A queue of jobs cuts each video into short segments in several qualities.\n- Serve the segments from a content delivery network close to the viewer.\n- The player picks the quality of each segment from the measured speed.\n- Keep title, owner and status in a database, separate from the video files.\n\n**Trade-offs**\n\n- More qualities give smoother playback and cost storage and processing.\n- Processing all qualities at once is faster and more expensive than doing popular ones first.",
  "followUps": [
    {
      "q": "A rarely watched video: keep every quality?",
      "a": "No: keep the original and a low quality, make the others again when somebody asks."
    },
    {
      "q": "How do you count views?",
      "a": "Send view events to a queue and add them up later; an exact live number is not needed."
    }
  ]
}
