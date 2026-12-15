export default {
  "id": "jv-045",
  "category": "java",
  "title": "Rob houses that are not neighbours",
  "level": "INTERMEDIATE",
  "tags": [
    "Dynamic programming"
  ],
  "estMinutes": 20,
  "description": "Each number is the money in a house. You may not take from two houses next to each other. Return the most you can take.\n\nExample: [2,7,9,3,1] → 12\n\nWrite the code in the editor. It sits inside a class that already has `import java.util.*`.",
  "starterCode": "static int rob(int[] money) {\n    // your code\n    return 0;\n}",
  "sample": {
    "name": "Sample",
    "run": "System.out.println(rob(new int[] {2, 7, 9, 3, 1}));",
    "expected": "12\n"
  },
  "tests": [
    {
      "name": "Another case",
      "run": "System.out.println(rob(new int[] {1, 2, 3, 1}));",
      "expected": "4\n"
    },
    {
      "name": "Edge case",
      "run": "System.out.println(rob(new int[] {}));",
      "expected": "0\n"
    }
  ],
  "hints": [
    "At each house: take it or leave it.",
    "Best up to here is the larger of leaving it, or taking it plus the best two houses back."
  ],
  "solution": "static int rob(int[] money) {\n    int before = 0, best = 0;\n    for (int m : money) {\n        int next = Math.max(best, before + m);\n        before = best;\n        best = next;\n    }\n    return best;\n}",
  "explanation": "Best up to here is the larger of leaving it, or taking it plus the best two houses back.\n\n**Time** O(n), **space** O(1)."
}
