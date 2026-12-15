export default {
  "id": "jv-033",
  "category": "java",
  "title": "Rain water between the bars",
  "level": "ADVANCED",
  "tags": [
    "Two pointers"
  ],
  "estMinutes": 30,
  "description": "The numbers are bar heights of width 1. How much rain stays between them?\n\nExample: [0,1,0,2,1,0,1,3,2,1,2,1] → 6\n\nWrite the code in the editor. It sits inside a class that already has `import java.util.*`.",
  "starterCode": "static int trappedWater(int[] h) {\n    // your code\n    return 0;\n}",
  "sample": {
    "name": "Sample",
    "run": "System.out.println(trappedWater(new int[] {0, 1, 0, 2, 1, 0, 1, 3, 2, 1, 2, 1}));",
    "expected": "6\n"
  },
  "tests": [
    {
      "name": "Another case",
      "run": "System.out.println(trappedWater(new int[] {4, 2, 0, 3, 2, 5}));",
      "expected": "9\n"
    },
    {
      "name": "Edge case",
      "run": "System.out.println(trappedWater(new int[] {1, 2, 3}));",
      "expected": "0\n"
    }
  ],
  "hints": [
    "Water over a bar depends on the highest bar on each side.",
    "Move the side with the lower maximum inwards, adding the difference to that maximum."
  ],
  "solution": "static int trappedWater(int[] h) {\n    int i = 0, j = h.length - 1, left = 0, right = 0, water = 0;\n    while (i < j) {\n        if (h[i] < h[j]) {\n            left = Math.max(left, h[i]);\n            water += left - h[i++];\n        } else {\n            right = Math.max(right, h[j]);\n            water += right - h[j--];\n        }\n    }\n    return water;\n}",
  "explanation": "Move the side with the lower maximum inwards, adding the difference to that maximum.\n\n**Time** O(n), **space** O(1)."
}
