export default {
  "id": "jv-008",
  "category": "java",
  "title": "Days until it gets warmer",
  "level": "INTERMEDIATE",
  "tags": [
    "Stack and queue"
  ],
  "estMinutes": 20,
  "description": "For each day, how many days until a warmer temperature? 0 if never.\n\nExample: [73,74,75,71,69,72,76,73] → [1,1,4,2,1,1,0,0]\n\nWrite the code in the editor. It sits inside a class that already has `import java.util.*`.",
  "starterCode": "static int[] warmer(int[] t) {\n    // your code\n    return new int[t.length];\n}",
  "sample": {
    "name": "Sample",
    "run": "System.out.println(Arrays.toString(warmer(new int[] {73, 74, 75, 71, 69, 72, 76, 73})));",
    "expected": "[1, 1, 4, 2, 1, 1, 0, 0]\n"
  },
  "tests": [
    {
      "name": "Falling",
      "run": "System.out.println(Arrays.toString(warmer(new int[] {30, 20, 10})));",
      "expected": "[0, 0, 0]\n"
    },
    {
      "name": "Equal days",
      "run": "System.out.println(Arrays.toString(warmer(new int[] {50, 50, 51})));",
      "expected": "[2, 1, 0]\n"
    }
  ],
  "hints": [
    "Keep the days that still wait for a warmer one. Which of them does a new day answer?",
    "A stack of indexes with falling temperatures. A warmer day pops every colder day and writes the distance."
  ],
  "solution": "static int[] warmer(int[] t) {\n    int[] days = new int[t.length];\n    Deque<Integer> waiting = new ArrayDeque<>();\n    for (int i = 0; i < t.length; i++) {\n        while (!waiting.isEmpty() && t[waiting.peek()] < t[i]) {\n            int j = waiting.pop();\n            days[j] = i - j;\n        }\n        waiting.push(i);\n    }\n    return days;\n}",
  "explanation": "A stack of indexes with falling temperatures. A warmer day pops every colder day and writes the distance.\n\n**Time** O(n), **space** O(n)."
}
