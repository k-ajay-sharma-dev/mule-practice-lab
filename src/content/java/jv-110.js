export default {
  "id": "jv-110",
  "category": "java",
  "exercise": "written",
  "title": "System design: A news feed",
  "level": "ADVANCED",
  "tags": [
    "System design"
  ],
  "estMinutes": 30,
  "description": "Users follow others and see their newest posts in one list.\n\n**Ask first**\n\n- How many follow one account at most?\n- Newest first, or ranked?\n- How fresh must the feed be?\n\n**The numbers**\n\n- 100 million daily users, each opens the feed 10 times: about 12 000 reads a second.\n- Posts are far fewer than reads.\n\n**How to answer**\n\n- Ask what it must do, and what it need not do.\n- Put numbers on it: requests a second, data a year, reads against writes.\n- Draw the API and the data you store.\n- Draw the simplest design that works, then find what breaks first.\n- Fix that: cache, queue, copies, partitions. Say what each one costs.\n- Say how it fails, how you notice and how it recovers.",
  "keyPoints": [
    "Keep posts by author.",
    "On a new post, add its id to the stored feed of each follower (fan-out on write).",
    "For accounts with millions of followers do not fan out: merge their posts when the feed is read.",
    "Keep the newest few hundred ids of a feed in a cache and load the posts by id."
  ],
  "solution": "**A design**\n\n- Keep posts by author.\n- On a new post, add its id to the stored feed of each follower (fan-out on write).\n- For accounts with millions of followers do not fan out: merge their posts when the feed is read.\n- Keep the newest few hundred ids of a feed in a cache and load the posts by id.\n\n**Trade-offs**\n\n- Fan-out on write makes reads cheap and writes heavy.\n- Fan-out on read is the reverse, and slow for people who follow many.",
  "followUps": [
    {
      "q": "A user follows someone new: what happens to the feed?",
      "a": "Merge the newest posts of that account into the stored feed, or let the next read merge them."
    },
    {
      "q": "A post is deleted: how does it leave the feeds?",
      "a": "Keep only ids in feeds and check the post when loading: a deleted one is skipped."
    }
  ]
}
