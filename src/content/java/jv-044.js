export default {
  "id": "jv-044",
  "category": "java",
  "title": "Largest sum of a continuous part",
  "level": "BEGINNER",
  "tags": [
    "Dynamic programming"
  ],
  "estMinutes": 10,
  "description": "Return the largest sum of a continuous, non-empty part of the array.\n\nExample: [-2,1,-3,4,-1,2,1,-5,4] → 6\n\nWrite the code in the editor. It sits inside a class that already has `import java.util.*`.",
  "starterCode": "static int largestPart(int[] nums) {\n    // your code\n    return 0;\n}",
  "sample": {
    "name": "Sample",
    "run": "System.out.println(largestPart(new int[] {-2, 1, -3, 4, -1, 2, 1, -5, 4}));",
    "expected": "6\n"
  },
  "tests": [
    {
      "name": "Another case",
      "run": "System.out.println(largestPart(new int[] {-3, -1, -2}));",
      "expected": "-1\n"
    },
    {
      "name": "Edge case",
      "run": "System.out.println(largestPart(new int[] {5, 4, -1}));",
      "expected": "9\n"
    }
  ],
  "hints": [
    "When is it better to start again?",
    "At each number either extend the part before or start here (Kadane)."
  ],
  "solution": "static int largestPart(int[] nums) {\n    int here = nums[0], best = nums[0];\n    for (int i = 1; i < nums.length; i++) {\n        here = Math.max(nums[i], here + nums[i]);\n        best = Math.max(best, here);\n    }\n    return best;\n}",
  "explanation": "At each number either extend the part before or start here (Kadane).\n\n**Time** O(n), **space** O(1)."
}
