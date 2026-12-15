export default {
  "id": "jv-006",
  "category": "java",
  "title": "Largest sum of k numbers in a row",
  "level": "BEGINNER",
  "tags": [
    "Sliding window"
  ],
  "estMinutes": 10,
  "description": "Return the largest sum of k neighbouring numbers.\n\nExample: [2, 1, 5, 1, 3, 2], k = 3 → 9\n\nWrite the code in the editor. It sits inside a class that already has `import java.util.*`.",
  "starterCode": "static int maxWindow(int[] a, int k) {\n    // your code\n    return 0;\n}",
  "sample": {
    "name": "Sample",
    "run": "System.out.println(maxWindow(new int[] {2, 1, 5, 1, 3, 2}, 3));",
    "expected": "9\n"
  },
  "tests": [
    {
      "name": "All negative",
      "run": "System.out.println(maxWindow(new int[] {-5, -2, -8}, 2));",
      "expected": "-7\n"
    },
    {
      "name": "Whole array",
      "run": "System.out.println(maxWindow(new int[] {1, 2, 3}, 3));",
      "expected": "6\n"
    }
  ],
  "hints": [
    "Do not add the k numbers again for every position.",
    "Add the first k. Then slide: add the number that comes in, subtract the one that leaves."
  ],
  "solution": "static int maxWindow(int[] a, int k) {\n    int sum = 0;\n    for (int i = 0; i < k; i++) sum += a[i];\n    int best = sum;\n    for (int i = k; i < a.length; i++) {\n        sum += a[i] - a[i - k];\n        best = Math.max(best, sum);\n    }\n    return best;\n}",
  "explanation": "Add the first k. Then slide: add the number that comes in, subtract the one that leaves.\n\n**Time** O(n), **space** O(1)."
}
