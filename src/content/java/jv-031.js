export default {
  "id": "jv-031",
  "category": "java",
  "title": "Move the zeros to the end",
  "level": "BEGINNER",
  "tags": [
    "Two pointers"
  ],
  "estMinutes": 10,
  "description": "Move every zero to the end and keep the order of the other numbers. Return the same array.\n\nExample: [0,1,0,3,12] → [1,3,12,0,0]\n\nWrite the code in the editor. It sits inside a class that already has `import java.util.*`.",
  "starterCode": "static int[] moveZeros(int[] nums) {\n    // your code\n    return new int[0];\n}",
  "sample": {
    "name": "Sample",
    "run": "System.out.println(Arrays.toString(moveZeros(new int[] {0, 1, 0, 3, 12})));",
    "expected": "[1, 3, 12, 0, 0]\n"
  },
  "tests": [
    {
      "name": "Another case",
      "run": "System.out.println(Arrays.toString(moveZeros(new int[] {0, 0})));",
      "expected": "[0, 0]\n"
    },
    {
      "name": "Edge case",
      "run": "System.out.println(Arrays.toString(moveZeros(new int[] {4, 5})));",
      "expected": "[4, 5]\n"
    }
  ],
  "hints": [
    "Where should the next non-zero go?",
    "Write each non-zero at the next free place, then fill the rest with zeros."
  ],
  "solution": "static int[] moveZeros(int[] nums) {\n    int at = 0;\n    for (int n : nums)\n        if (n != 0) nums[at++] = n;\n    while (at < nums.length) nums[at++] = 0;\n    return nums;\n}",
  "explanation": "Write each non-zero at the next free place, then fill the rest with zeros.\n\n**Time** O(n), **space** O(1)."
}
