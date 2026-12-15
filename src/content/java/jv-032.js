export default {
  "id": "jv-032",
  "category": "java",
  "title": "The container that holds most water",
  "level": "INTERMEDIATE",
  "tags": [
    "Two pointers"
  ],
  "estMinutes": 20,
  "description": "Each number is the height of a line. Choose two lines: the water between them is limited by the lower one. Return the most water.\n\nExample: [1,8,6,2,5,4,8,3,7] → 49\n\nWrite the code in the editor. It sits inside a class that already has `import java.util.*`.",
  "starterCode": "static int mostWater(int[] h) {\n    // your code\n    return 0;\n}",
  "sample": {
    "name": "Sample",
    "run": "System.out.println(mostWater(new int[] {1, 8, 6, 2, 5, 4, 8, 3, 7}));",
    "expected": "49\n"
  },
  "tests": [
    {
      "name": "Another case",
      "run": "System.out.println(mostWater(new int[] {1, 1}));",
      "expected": "1\n"
    },
    {
      "name": "Edge case",
      "run": "System.out.println(mostWater(new int[] {4, 3, 2, 1, 4}));",
      "expected": "16\n"
    }
  ],
  "hints": [
    "Start as wide as possible. Which side is worth moving?",
    "Two pointers from both ends; always move the lower side, the higher one cannot gain by moving."
  ],
  "solution": "static int mostWater(int[] h) {\n    int i = 0, j = h.length - 1, best = 0;\n    while (i < j) {\n        best = Math.max(best, (j - i) * Math.min(h[i], h[j]));\n        if (h[i] < h[j]) i++;\n        else j--;\n    }\n    return best;\n}",
  "explanation": "Two pointers from both ends; always move the lower side, the higher one cannot gain by moving.\n\n**Time** O(n), **space** O(1)."
}
