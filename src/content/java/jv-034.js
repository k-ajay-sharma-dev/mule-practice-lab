export default {
  "id": "jv-034",
  "category": "java",
  "title": "Best day to buy and sell",
  "level": "BEGINNER",
  "tags": [
    "Sliding window"
  ],
  "estMinutes": 10,
  "description": "Buy once and sell later. Return the largest profit, or 0.\n\nExample: [7,1,5,3,6,4] → 5\n\nWrite the code in the editor. It sits inside a class that already has `import java.util.*`.",
  "starterCode": "static int maxProfit(int[] prices) {\n    // your code\n    return 0;\n}",
  "sample": {
    "name": "Sample",
    "run": "System.out.println(maxProfit(new int[] {7, 1, 5, 3, 6, 4}));",
    "expected": "5\n"
  },
  "tests": [
    {
      "name": "Another case",
      "run": "System.out.println(maxProfit(new int[] {7, 6, 4}));",
      "expected": "0\n"
    },
    {
      "name": "Edge case",
      "run": "System.out.println(maxProfit(new int[] {2, 4, 1, 7}));",
      "expected": "6\n"
    }
  ],
  "hints": [
    "Remember the cheapest day so far.",
    "For each price, the best sale today uses the lowest price before it."
  ],
  "solution": "static int maxProfit(int[] prices) {\n    int low = Integer.MAX_VALUE, best = 0;\n    for (int x : prices) {\n        low = Math.min(low, x);\n        best = Math.max(best, x - low);\n    }\n    return best;\n}",
  "explanation": "For each price, the best sale today uses the lowest price before it.\n\n**Time** O(n), **space** O(1)."
}
