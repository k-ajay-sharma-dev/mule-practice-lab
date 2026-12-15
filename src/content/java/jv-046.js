export default {
  "id": "jv-046",
  "category": "java",
  "title": "Longest rising subsequence",
  "level": "INTERMEDIATE",
  "tags": [
    "Dynamic programming"
  ],
  "estMinutes": 20,
  "description": "Return the length of the longest strictly rising sequence you can pick, keeping the order.\n\nExample: [10,9,2,5,3,7,101,18] → 4\n\nWrite the code in the editor. It sits inside a class that already has `import java.util.*`.",
  "starterCode": "static int longestRising(int[] nums) {\n    // your code\n    return 0;\n}",
  "sample": {
    "name": "Sample",
    "run": "System.out.println(longestRising(new int[] {10, 9, 2, 5, 3, 7, 101, 18}));",
    "expected": "4\n"
  },
  "tests": [
    {
      "name": "Another case",
      "run": "System.out.println(longestRising(new int[] {7, 7, 7}));",
      "expected": "1\n"
    },
    {
      "name": "Edge case",
      "run": "System.out.println(longestRising(new int[] {0, 1, 0, 3, 2, 3}));",
      "expected": "4\n"
    }
  ],
  "hints": [
    "What is the smallest possible last value of a rising sequence of each length?",
    "Keep those smallest tails sorted; each number replaces the first tail not below it, or extends the list."
  ],
  "solution": "static int longestRising(int[] nums) {\n    int[] tails = new int[nums.length];\n    int size = 0;\n    for (int n : nums) {\n        int lo = 0, hi = size;\n        while (lo < hi) {\n            int mid = (lo + hi) / 2;\n            if (tails[mid] < n) lo = mid + 1;\n            else hi = mid;\n        }\n        tails[lo] = n;\n        if (lo == size) size++;\n    }\n    return size;\n}",
  "explanation": "Keep those smallest tails sorted; each number replaces the first tail not below it, or extends the list.\n\n**Time** O(n log n), **space** O(n)."
}
