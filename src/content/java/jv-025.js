export default {
  "id": "jv-025",
  "category": "java",
  "title": "Does any value appear twice?",
  "level": "BEGINNER",
  "tags": [
    "Arrays and hashing"
  ],
  "estMinutes": 10,
  "description": "Return true when the array holds some value at least twice.\n\nExample: [1, 2, 3, 1] → true\n\nWrite the code in the editor. It sits inside a class that already has `import java.util.*`.",
  "starterCode": "static boolean hasDuplicate(int[] nums) {\n    // your code\n    return false;\n}",
  "sample": {
    "name": "Sample",
    "run": "System.out.println(hasDuplicate(new int[] {1, 2, 3, 1}));",
    "expected": "true\n"
  },
  "tests": [
    {
      "name": "Another case",
      "run": "System.out.println(hasDuplicate(new int[] {1, 2, 3}));",
      "expected": "false\n"
    },
    {
      "name": "Edge case",
      "run": "System.out.println(hasDuplicate(new int[] {}));",
      "expected": "false\n"
    }
  ],
  "hints": [
    "Which collection refuses a value it already has?",
    "Add each value to a set; add returns false for a value that is there."
  ],
  "solution": "static boolean hasDuplicate(int[] nums) {\n    Set<Integer> seen = new HashSet<>();\n    for (int n : nums)\n        if (!seen.add(n)) return true;\n    return false;\n}",
  "explanation": "Add each value to a set; add returns false for a value that is there.\n\n**Time** O(n), **space** O(n)."
}
