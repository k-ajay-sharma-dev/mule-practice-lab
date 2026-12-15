export default {
  "id": "jv-030",
  "category": "java",
  "title": "Parts that add up to k",
  "level": "INTERMEDIATE",
  "tags": [
    "Arrays and hashing"
  ],
  "estMinutes": 20,
  "description": "How many continuous parts of the array have the sum k?\n\nExample: [1,1,1], k = 2 → 2\n\nWrite the code in the editor. It sits inside a class that already has `import java.util.*`.",
  "starterCode": "static int subarraySum(int[] nums, int k) {\n    // your code\n    return 0;\n}",
  "sample": {
    "name": "Sample",
    "run": "System.out.println(subarraySum(new int[] {1, 1, 1}, 2));",
    "expected": "2\n"
  },
  "tests": [
    {
      "name": "Another case",
      "run": "System.out.println(subarraySum(new int[] {1, -1, 0}, 0));",
      "expected": "3\n"
    },
    {
      "name": "Edge case",
      "run": "System.out.println(subarraySum(new int[] {3}, 4));",
      "expected": "0\n"
    }
  ],
  "hints": [
    "A part is the difference of two running totals.",
    "Keep how often each running total was seen; every earlier total of sum minus k ends one part here."
  ],
  "solution": "static int subarraySum(int[] nums, int k) {\n    Map<Integer, Integer> seen = new HashMap<>();\n    seen.put(0, 1);\n    int sum = 0, found = 0;\n    for (int n : nums) {\n        sum += n;\n        found += seen.getOrDefault(sum - k, 0);\n        seen.merge(sum, 1, Integer::sum);\n    }\n    return found;\n}",
  "explanation": "Keep how often each running total was seen; every earlier total of sum minus k ends one part here.\n\n**Time** O(n), **space** O(n)."
}
