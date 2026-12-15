export default {
  "id": "jv-043",
  "category": "java",
  "title": "Fewest meeting rooms",
  "level": "INTERMEDIATE",
  "tags": [
    "Heaps"
  ],
  "estMinutes": 20,
  "description": "Each meeting is {start, end}. How many rooms are needed at the busiest moment?\n\nExample: [[0,30],[5,10],[15,20]] → 2\n\nWrite the code in the editor. It sits inside a class that already has `import java.util.*`.",
  "starterCode": "static int roomsNeeded(int[][] meetings) {\n    // your code\n    return 0;\n}",
  "sample": {
    "name": "Sample",
    "run": "System.out.println(roomsNeeded(new int[][] {{0, 30}, {5, 10}, {15, 20}}));",
    "expected": "2\n"
  },
  "tests": [
    {
      "name": "Another case",
      "run": "System.out.println(roomsNeeded(new int[][] {{7, 10}, {2, 4}}));",
      "expected": "1\n"
    },
    {
      "name": "Edge case",
      "run": "System.out.println(roomsNeeded(new int[][] {{1, 5}, {2, 6}, {3, 7}}));",
      "expected": "3\n"
    }
  ],
  "hints": [
    "Which room becomes free first?",
    "Sort by start; keep the end times in a min-heap and reuse the room that ends first if it is free."
  ],
  "solution": "static int roomsNeeded(int[][] meetings) {\n    Arrays.sort(meetings, (x, y) -> Integer.compare(x[0], y[0]));\n    PriorityQueue<Integer> ends = new PriorityQueue<>();\n    for (int[] m : meetings) {\n        if (!ends.isEmpty() && ends.peek() <= m[0]) ends.poll();\n        ends.add(m[1]);\n    }\n    return ends.size();\n}",
  "explanation": "Sort by start; keep the end times in a min-heap and reuse the room that ends first if it is free.\n\n**Time** O(n log n), **space** O(n)."
}
