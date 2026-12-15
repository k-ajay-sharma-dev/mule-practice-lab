export default {
  "id": "jv-029",
  "category": "java",
  "title": "Longest run of consecutive numbers",
  "level": "INTERMEDIATE",
  "tags": [
    "Arrays and hashing"
  ],
  "estMinutes": 20,
  "description": "Return the length of the longest run of consecutive values, in any order in the array. Aim for O(n).\n\nExample: [100,4,200,1,3,2] → 4\n\nWrite the code in the editor. It sits inside a class that already has `import java.util.*`.",
  "starterCode": "static int longestRun(int[] nums) {\n    // your code\n    return 0;\n}",
  "sample": {
    "name": "Sample",
    "run": "System.out.println(longestRun(new int[] {100, 4, 200, 1, 3, 2}));",
    "expected": "4\n"
  },
  "tests": [
    {
      "name": "Another case",
      "run": "System.out.println(longestRun(new int[] {}));",
      "expected": "0\n"
    },
    {
      "name": "Edge case",
      "run": "System.out.println(longestRun(new int[] {5, 5, 6}));",
      "expected": "2\n"
    }
  ],
  "hints": [
    "Only start counting at a number that has no number just below it.",
    "Put all in a set. From each start of a run, count upwards."
  ],
  "solution": "static int longestRun(int[] nums) {\n    Set<Integer> all = new HashSet<>();\n    for (int n : nums) all.add(n);\n    int best = 0;\n    for (int n : all) {\n        if (all.contains(n - 1)) continue;\n        int len = 1;\n        while (all.contains(n + len)) len++;\n        best = Math.max(best, len);\n    }\n    return best;\n}",
  "explanation": "Put all in a set. From each start of a run, count upwards.\n\n**Time** O(n), **space** O(n)."
}
