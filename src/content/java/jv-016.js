export default {
  "id": "jv-016",
  "category": "java",
  "title": "Count the islands",
  "level": "INTERMEDIATE",
  "tags": [
    "Graphs"
  ],
  "estMinutes": 20,
  "description": "In a grid of land (1) and water (0), count the groups of land connected up, down, left or right.\n\nExample: [[1,1,0],[0,0,0],[0,0,1]] → 2\n\nWrite the code in the editor. It sits inside a class that already has `import java.util.*`.",
  "starterCode": "static int islands(int[][] grid) {\n    // your code\n    return 0;\n}",
  "sample": {
    "name": "Sample",
    "run": "System.out.println(islands(new int[][] {{1, 1, 0}, {0, 0, 0}, {0, 0, 1}}));",
    "expected": "2\n"
  },
  "tests": [
    {
      "name": "Diagonal",
      "run": "System.out.println(islands(new int[][] {{1, 0}, {0, 1}}));",
      "expected": "2\n"
    },
    {
      "name": "All water",
      "run": "System.out.println(islands(new int[][] {{0, 0}}));",
      "expected": "0\n"
    }
  ],
  "hints": [
    "When you find land, how do you make sure you never count that island again?",
    "For each unvisited land cell, count one and flood its whole island with a depth first search."
  ],
  "solution": "static int islands(int[][] grid) {\n    int count = 0;\n    for (int r = 0; r < grid.length; r++)\n        for (int c = 0; c < grid[r].length; c++)\n            if (grid[r][c] == 1) {\n                count++;\n                sink(grid, r, c);\n            }\n    return count;\n}\n\nstatic void sink(int[][] g, int r, int c) {\n    if (r < 0 || c < 0 || r >= g.length || c >= g[r].length || g[r][c] != 1) return;\n    g[r][c] = 0;\n    sink(g, r + 1, c);\n    sink(g, r - 1, c);\n    sink(g, r, c + 1);\n    sink(g, r, c - 1);\n}",
  "explanation": "For each unvisited land cell, count one and flood its whole island with a depth first search.\n\n**Time** O(rows × cols), **space** O(rows × cols)."
}
