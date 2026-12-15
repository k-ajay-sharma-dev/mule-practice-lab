export default {
  "id": "jv-117",
  "category": "java",
  "exercise": "written",
  "title": "System design: A job scheduler",
  "level": "ADVANCED",
  "tags": [
    "System design"
  ],
  "estMinutes": 30,
  "description": "Run tasks at a set time or repeatedly, across many workers.\n\n**Ask first**\n\n- How exact must the time be?\n- May a job run twice?\n- How long does a job take?\n\n**The numbers**\n\n- 1 million scheduled jobs, 1 000 starting in the same minute.\n\n**How to answer**\n\n- Ask what it must do, and what it need not do.\n- Put numbers on it: requests a second, data a year, reads against writes.\n- Draw the API and the data you store.\n- Draw the simplest design that works, then find what breaks first.\n- Fix that: cache, queue, copies, partitions. Say what each one costs.\n- Say how it fails, how you notice and how it recovers.",
  "keyPoints": [
    "Store jobs with their next run time.",
    "A scheduler picks the due jobs and puts them on a queue.",
    "Workers take a job with a lease that must be renewed while working.",
    "A lost lease puts the job back.",
    "Record each run and its result."
  ],
  "solution": "**A design**\n\n- Store jobs with their next run time.\n- A scheduler picks the due jobs and puts them on a queue.\n- Workers take a job with a lease that must be renewed while working.\n- A lost lease puts the job back.\n- Record each run and its result.\n\n**Trade-offs**\n\n- At least once is practical: make jobs safe to repeat.\n- One scheduler is simple; several need a lock or partitions.",
  "followUps": [
    {
      "q": "The scheduler was down for an hour: which jobs run?",
      "a": "Decide per job: run the missed one once, run all missed, or skip to the next time."
    },
    {
      "q": "One job takes far longer than usual: what do you do?",
      "a": "Set a time limit, stop it, and let an alert show the runs that exceed it."
    }
  ]
}
