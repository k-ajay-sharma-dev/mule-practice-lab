export default {
  "id": "jv-021",
  "category": "java",
  "title": "Fewest coins for an amount",
  "level": "INTERMEDIATE",
  "tags": [
    "Dynamic programming"
  ],
  "estMinutes": 20,
  "description": "Return the smallest number of coins that make the amount, or -1.\n\nExample: coins [1,3,4], amount 6 → 2 (3 + 3)\n\nWrite the code in the editor. It sits inside a class that already has `import java.util.*`.",
  "starterCode": "static int fewestCoins(int[] coins, int amount) {\n    // your code\n    return -1;\n}",
  "sample": {
    "name": "Sample",
    "run": "System.out.println(fewestCoins(new int[] {1, 3, 4}, 6));",
    "expected": "2\n"
  },
  "tests": [
    {
      "name": "Not possible",
      "run": "System.out.println(fewestCoins(new int[] {2}, 3));",
      "expected": "-1\n"
    },
    {
      "name": "Zero",
      "run": "System.out.println(fewestCoins(new int[] {1}, 0));",
      "expected": "0\n"
    }
  ],
  "hints": [
    "Taking the biggest coin first does not always work. Solve every smaller amount first.",
    "best[a] is one more than the best of a minus each coin. Build the table from 1 up to the amount."
  ],
  "solution": "static int fewestCoins(int[] coins, int amount) {\n    int[] best = new int[amount + 1];\n    Arrays.fill(best, amount + 1);\n    best[0] = 0;\n    for (int a = 1; a <= amount; a++)\n        for (int c : coins)\n            if (c <= a) best[a] = Math.min(best[a], best[a - c] + 1);\n    return best[amount] > amount ? -1 : best[amount];\n}",
  "explanation": "best[a] is one more than the best of a minus each coin. Build the table from 1 up to the amount.\n\n**Time** O(amount × coins), **space** O(amount)."
}
