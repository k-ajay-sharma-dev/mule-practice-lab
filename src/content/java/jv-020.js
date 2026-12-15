export default {
  "id": "jv-020",
  "category": "java",
  "title": "Ways to climb the stairs",
  "level": "BEGINNER",
  "tags": [
    "Dynamic programming"
  ],
  "estMinutes": 10,
  "description": "You climb one or two steps at a time. In how many ways can you reach step n?\n\nExample: n = 4 → 5\n\nWrite the code in the editor. It sits inside a class that already has `import java.util.*`.",
  "starterCode": "static int ways(int n) {\n    // your code\n    return 0;\n}",
  "sample": {
    "name": "Sample",
    "run": "System.out.println(ways(4));",
    "expected": "5\n"
  },
  "tests": [
    {
      "name": "One step",
      "run": "System.out.println(ways(1));",
      "expected": "1\n"
    },
    {
      "name": "Forty",
      "run": "System.out.println(ways(40));",
      "expected": "165580141\n"
    }
  ],
  "hints": [
    "What was your last move when you arrived at step n?",
    "You came from step n-1 or n-2, so the answers add up. Only the last two need to be kept."
  ],
  "solution": "static int ways(int n) {\n    int one = 1, two = 1;\n    for (int i = 2; i <= n; i++) {\n        int next = one + two;\n        two = one;\n        one = next;\n    }\n    return one;\n}",
  "explanation": "You came from step n-1 or n-2, so the answers add up. Only the last two need to be kept.\n\n**Time** O(n), **space** O(1)."
}
