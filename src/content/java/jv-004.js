export default {
  "id": "jv-004",
  "category": "java",
  "title": "Three numbers that add up to zero",
  "level": "INTERMEDIATE",
  "tags": [
    "Two pointers"
  ],
  "estMinutes": 20,
  "description": "Return every different triple of numbers in the array whose sum is zero.\n\nExample: [-1, 0, 1, 2, -1, -4] → [[-1,-1,2], [-1,0,1]]\n\nWrite the code in the editor. It sits inside a class that already has `import java.util.*`.",
  "starterCode": "static List<List<Integer>> threeSum(int[] nums) {\n    // each triple in rising order, the triples in rising order\n    return new ArrayList<>();\n}",
  "sample": {
    "name": "Sample",
    "run": "System.out.println(threeSum(new int[] {-1, 0, 1, 2, -1, -4}));",
    "expected": "[[-1, -1, 2], [-1, 0, 1]]\n"
  },
  "tests": [
    {
      "name": "All zero",
      "run": "System.out.println(threeSum(new int[] {0, 0, 0, 0}));",
      "expected": "[[0, 0, 0]]\n"
    },
    {
      "name": "No triple",
      "run": "System.out.println(threeSum(new int[] {1, 2, 3}));",
      "expected": "[]\n"
    }
  ],
  "hints": [
    "Sort first. Then fix one number and you are left with a two-number problem.",
    "Sort. For each first number, move two pointers from both sides of the rest: too small moves the left one, too big the right one. Skip equal values so a triple appears once."
  ],
  "solution": "static List<List<Integer>> threeSum(int[] nums) {\n    Arrays.sort(nums);\n    List<List<Integer>> out = new ArrayList<>();\n    for (int i = 0; i < nums.length - 2; i++) {\n        if (i > 0 && nums[i] == nums[i - 1]) continue;\n        int l = i + 1, r = nums.length - 1;\n        while (l < r) {\n            int sum = nums[i] + nums[l] + nums[r];\n            if (sum < 0) l++;\n            else if (sum > 0) r--;\n            else {\n                out.add(List.of(nums[i], nums[l], nums[r]));\n                while (l < r && nums[l] == nums[l + 1]) l++;\n                while (l < r && nums[r] == nums[r - 1]) r--;\n                l++;\n                r--;\n            }\n        }\n    }\n    return out;\n}",
  "explanation": "Sort. For each first number, move two pointers from both sides of the rest: too small moves the left one, too big the right one. Skip equal values so a triple appears once.\n\n**Time** O(n²), **space** O(1) besides the answer."
}
