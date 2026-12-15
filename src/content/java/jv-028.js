export default {
  "id": "jv-028",
  "category": "java",
  "title": "Product of everything but itself",
  "level": "INTERMEDIATE",
  "tags": [
    "Arrays and hashing"
  ],
  "estMinutes": 20,
  "description": "For each position return the product of all other numbers, without using division.\n\nExample: [1,2,3,4] → [24,12,8,6]\n\nWrite the code in the editor. It sits inside a class that already has `import java.util.*`.",
  "starterCode": "static int[] productExceptSelf(int[] nums) {\n    // your code\n    return new int[0];\n}",
  "sample": {
    "name": "Sample",
    "run": "System.out.println(Arrays.toString(productExceptSelf(new int[] {1, 2, 3, 4})));",
    "expected": "[24, 12, 8, 6]\n"
  },
  "tests": [
    {
      "name": "Another case",
      "run": "System.out.println(Arrays.toString(productExceptSelf(new int[] {2, 0, 5})));",
      "expected": "[0, 10, 0]\n"
    },
    {
      "name": "Edge case",
      "run": "System.out.println(Arrays.toString(productExceptSelf(new int[] {-1, 4})));",
      "expected": "[4, -1]\n"
    }
  ],
  "hints": [
    "What is left of a position, and what is right of it?",
    "Fill the answer with the product of everything to the left, then walk back multiplying the product of everything to the right."
  ],
  "solution": "static int[] productExceptSelf(int[] nums) {\n    int[] out = new int[nums.length];\n    int left = 1;\n    for (int i = 0; i < nums.length; i++) {\n        out[i] = left;\n        left *= nums[i];\n    }\n    int right = 1;\n    for (int i = nums.length - 1; i >= 0; i--) {\n        out[i] *= right;\n        right *= nums[i];\n    }\n    return out;\n}",
  "explanation": "Fill the answer with the product of everything to the left, then walk back multiplying the product of everything to the right.\n\n**Time** O(n), **space** O(1) besides the answer."
}
