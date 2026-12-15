export default {
  "id": "jv-001",
  "category": "java",
  "title": "Two numbers that add up to a target",
  "level": "BEGINNER",
  "tags": [
    "Arrays and hashing"
  ],
  "estMinutes": 10,
  "description": "Return the indexes of the two numbers in the array that add up to the target. There is exactly one answer.\n\nExample: nums = [2, 7, 11, 15], target = 9 → [0, 1]\n\nWrite the code in the editor. It sits inside a class that already has `import java.util.*`.",
  "starterCode": "static int[] twoSum(int[] nums, int target) {\n    // your code\n    return new int[0];\n}",
  "sample": {
    "name": "Sample",
    "run": "System.out.println(Arrays.toString(twoSum(new int[] {2, 7, 11, 15}, 9)));",
    "expected": "[0, 1]\n"
  },
  "tests": [
    {
      "name": "Same value twice",
      "run": "System.out.println(Arrays.toString(twoSum(new int[] {3, 3}, 6)));",
      "expected": "[0, 1]\n"
    },
    {
      "name": "Negative numbers",
      "run": "System.out.println(Arrays.toString(twoSum(new int[] {-4, 8, 1, -6}, -10)));",
      "expected": "[0, 3]\n"
    }
  ],
  "hints": [
    "For each number you know which other number you need. How can you look it up fast?",
    "Keep a map from value to index. For each number, check whether target minus the number is already in the map, then store it."
  ],
  "solution": "static int[] twoSum(int[] nums, int target) {\n    Map<Integer, Integer> seen = new HashMap<>();\n    for (int i = 0; i < nums.length; i++) {\n        Integer j = seen.get(target - nums[i]);\n        if (j != null) return new int[] { j, i };\n        seen.put(nums[i], i);\n    }\n    return new int[0];\n}",
  "explanation": "Keep a map from value to index. For each number, check whether target minus the number is already in the map, then store it.\n\n**Time** O(n), **space** O(n)."
}
