export default {
  "id": "jv-035",
  "category": "java",
  "title": "Shortest part with a large enough sum",
  "level": "INTERMEDIATE",
  "tags": [
    "Sliding window"
  ],
  "estMinutes": 20,
  "description": "All numbers are positive. Return the length of the shortest part whose sum is at least target, or 0.\n\nExample: target 7, [2,3,1,2,4,3] → 2\n\nWrite the code in the editor. It sits inside a class that already has `import java.util.*`.",
  "starterCode": "static int shortestAtLeast(int target, int[] nums) {\n    // your code\n    return 0;\n}",
  "sample": {
    "name": "Sample",
    "run": "System.out.println(shortestAtLeast(7, new int[] {2, 3, 1, 2, 4, 3}));",
    "expected": "2\n"
  },
  "tests": [
    {
      "name": "Another case",
      "run": "System.out.println(shortestAtLeast(4, new int[] {1, 4, 4}));",
      "expected": "1\n"
    },
    {
      "name": "Edge case",
      "run": "System.out.println(shortestAtLeast(11, new int[] {1, 1, 1}));",
      "expected": "0\n"
    }
  ],
  "hints": [
    "Grow on the right, shrink on the left.",
    "Add on the right; while the sum is enough, record the length and drop from the left."
  ],
  "solution": "static int shortestAtLeast(int target, int[] nums) {\n    int start = 0, sum = 0, best = Integer.MAX_VALUE;\n    for (int end = 0; end < nums.length; end++) {\n        sum += nums[end];\n        while (sum >= target) {\n            best = Math.min(best, end - start + 1);\n            sum -= nums[start++];\n        }\n    }\n    return best == Integer.MAX_VALUE ? 0 : best;\n}",
  "explanation": "Add on the right; while the sum is enough, record the length and drop from the left.\n\n**Time** O(n), **space** O(1)."
}
