export default {
  "id": "jv-036",
  "category": "java",
  "title": "Work out a reverse Polish expression",
  "level": "INTERMEDIATE",
  "tags": [
    "Stack and queue"
  ],
  "estMinutes": 20,
  "description": "The tokens are numbers and + - * /. Each sign works on the two numbers before it. Division cuts towards zero.\n\nExample: [\"2\",\"1\",\"+\",\"3\",\"*\"] → 9\n\nWrite the code in the editor. It sits inside a class that already has `import java.util.*`.",
  "starterCode": "static int evaluate(String[] tokens) {\n    // your code\n    return 0;\n}",
  "sample": {
    "name": "Sample",
    "run": "System.out.println(evaluate(new String[] {\"2\", \"1\", \"+\", \"3\", \"*\"}));",
    "expected": "9\n"
  },
  "tests": [
    {
      "name": "Another case",
      "run": "System.out.println(evaluate(new String[] {\"4\", \"13\", \"5\", \"/\", \"+\"}));",
      "expected": "6\n"
    },
    {
      "name": "Edge case",
      "run": "System.out.println(evaluate(new String[] {\"10\", \"3\", \"-\"}));",
      "expected": "7\n"
    }
  ],
  "hints": [
    "Keep the numbers that still wait.",
    "Push numbers; a sign pops two, works them out and pushes the result."
  ],
  "solution": "static int evaluate(String[] tokens) {\n    Deque<Integer> stack = new ArrayDeque<>();\n    for (String t : tokens) {\n        if (t.equals(\"+\") || t.equals(\"-\") || t.equals(\"*\") || t.equals(\"/\")) {\n            int b = stack.pop(), x = stack.pop();\n            stack.push(switch (t) {\n                case \"+\" -> x + b;\n                case \"-\" -> x - b;\n                case \"*\" -> x * b;\n                default -> x / b;\n            });\n        } else stack.push(Integer.parseInt(t));\n    }\n    return stack.pop();\n}",
  "explanation": "Push numbers; a sign pops two, works them out and pushes the result.\n\n**Time** O(n), **space** O(n)."
}
