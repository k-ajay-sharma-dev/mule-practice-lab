export default {
  "id": "jv-053",
  "category": "java",
  "title": "Shortest way through a maze",
  "level": "INTERMEDIATE",
  "tags": [
    "Graphs"
  ],
  "estMinutes": 20,
  "description": "In the grid 0 is free and 1 is a wall. Return the fewest steps from the top left to the bottom right (up, down, left, right), or -1.\n\nExample: [[0,0],[1,0]] → 2\n\nWrite the code in the editor. It sits inside a class that already has `import java.util.*`.",
  "starterCode": "static int steps(int[][] grid) {\n    // your code\n    return 0;\n}",
  "sample": {
    "name": "Sample",
    "run": "System.out.println(steps(new int[][] {{0, 0}, {1, 0}}));",
    "expected": "2\n"
  },
  "tests": [
    {
      "name": "Another case",
      "run": "System.out.println(steps(new int[][] {{0, 1}, {1, 0}}));",
      "expected": "-1\n"
    },
    {
      "name": "Edge case",
      "run": "System.out.println(steps(new int[][] {{0, 0, 0}, {1, 1, 0}, {0, 0, 0}}));",
      "expected": "4\n"
    }
  ],
  "hints": [
    "Which search finds the shortest way first?",
    "Breadth first search: cells are reached in order of their distance."
  ],
  "solution": "static int steps(int[][] grid) {\n    int rows = grid.length, cols = grid[0].length;\n    if (grid[0][0] == 1) return -1;\n    int[][] moves = {{1, 0}, {-1, 0}, {0, 1}, {0, -1}};\n    Deque<int[]> queue = new ArrayDeque<>();\n    queue.add(new int[] {0, 0, 0});\n    grid[0][0] = 1;\n    while (!queue.isEmpty()) {\n        int[] at = queue.poll();\n        if (at[0] == rows - 1 && at[1] == cols - 1) return at[2];\n        for (int[] m : moves) {\n            int r = at[0] + m[0], c = at[1] + m[1];\n            if (r >= 0 && c >= 0 && r < rows && c < cols && grid[r][c] == 0) {\n                grid[r][c] = 1;\n                queue.add(new int[] {r, c, at[2] + 1});\n            }\n        }\n    }\n    return -1;\n}",
  "explanation": "Breadth first search: cells are reached in order of their distance.\n\n**Time** O(rows × cols), **space** O(rows × cols)."
}
