export default {
  "id": "jv-047",
  "category": "java",
  "title": "Paths through a grid",
  "level": "INTERMEDIATE",
  "tags": [
    "Dynamic programming"
  ],
  "estMinutes": 20,
  "description": "From the top left to the bottom right of a grid, moving only right or down: how many paths?\n\nExample: 3 rows, 7 columns → 28\n\nWrite the code in the editor. It sits inside a class that already has `import java.util.*`.",
  "starterCode": "static int paths(int rows, int cols) {\n    // your code\n    return 0;\n}",
  "sample": {
    "name": "Sample",
    "run": "System.out.println(paths(3, 7));",
    "expected": "28\n"
  },
  "tests": [
    {
      "name": "Another case",
      "run": "System.out.println(paths(3, 2));",
      "expected": "3\n"
    },
    {
      "name": "Edge case",
      "run": "System.out.println(paths(1, 1));",
      "expected": "1\n"
    }
  ],
  "hints": [
    "How do you arrive at a cell?",
    "Paths to a cell are those from above plus those from the left; one row is enough to keep."
  ],
  "solution": "static int paths(int rows, int cols) {\n    int[] row = new int[cols];\n    Arrays.fill(row, 1);\n    for (int r = 1; r < rows; r++)\n        for (int c = 1; c < cols; c++) row[c] += row[c - 1];\n    return row[cols - 1];\n}",
  "explanation": "Paths to a cell are those from above plus those from the left; one row is enough to keep.\n\n**Time** O(rows × cols), **space** O(cols)."
}
