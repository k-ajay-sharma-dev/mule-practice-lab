export default {
  "id": "jv-054",
  "category": "java",
  "title": "The number that appears once",
  "level": "BEGINNER",
  "tags": [
    "Numbers and bits"
  ],
  "estMinutes": 10,
  "description": "Every number appears twice except one. Find it without extra memory.\n\nExample: [4,1,2,1,2] → 4\n\nWrite the code in the editor. It sits inside a class that already has `import java.util.*`.",
  "starterCode": "static int single(int[] nums) {\n    // your code\n    return 0;\n}",
  "sample": {
    "name": "Sample",
    "run": "System.out.println(single(new int[] {4, 1, 2, 1, 2}));",
    "expected": "4\n"
  },
  "tests": [
    {
      "name": "Another case",
      "run": "System.out.println(single(new int[] {2, 2, 1}));",
      "expected": "1\n"
    },
    {
      "name": "Edge case",
      "run": "System.out.println(single(new int[] {-7}));",
      "expected": "-7\n"
    }
  ],
  "hints": [
    "What is x XOR x?",
    "XOR all numbers: pairs cancel and the single one stays."
  ],
  "solution": "static int single(int[] nums) {\n    int x = 0;\n    for (int n : nums) x ^= n;\n    return x;\n}",
  "explanation": "XOR all numbers: pairs cancel and the single one stays.\n\n**Time** O(n), **space** O(1)."
}
