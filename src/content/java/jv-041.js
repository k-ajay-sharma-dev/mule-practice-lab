export default {
  "id": "jv-041",
  "category": "java",
  "title": "Can one person attend every meeting?",
  "level": "BEGINNER",
  "tags": [
    "Sorting and intervals"
  ],
  "estMinutes": 10,
  "description": "Each meeting is {start, end}. Return true when no two overlap. A meeting may start when another ends.\n\nExample: [[0,30],[5,10]] → false\n\nWrite the code in the editor. It sits inside a class that already has `import java.util.*`.",
  "starterCode": "static boolean canAttendAll(int[][] meetings) {\n    // your code\n    return false;\n}",
  "sample": {
    "name": "Sample",
    "run": "System.out.println(canAttendAll(new int[][] {{0, 30}, {5, 10}}));",
    "expected": "false\n"
  },
  "tests": [
    {
      "name": "Another case",
      "run": "System.out.println(canAttendAll(new int[][] {{5, 8}, {8, 9}}));",
      "expected": "true\n"
    },
    {
      "name": "Edge case",
      "run": "System.out.println(canAttendAll(new int[][] {}));",
      "expected": "true\n"
    }
  ],
  "hints": [
    "Sort first.",
    "Sort by start and compare each meeting with the one before."
  ],
  "solution": "static boolean canAttendAll(int[][] meetings) {\n    Arrays.sort(meetings, (x, y) -> Integer.compare(x[0], y[0]));\n    for (int i = 1; i < meetings.length; i++)\n        if (meetings[i][0] < meetings[i - 1][1]) return false;\n    return true;\n}",
  "explanation": "Sort by start and compare each meeting with the one before.\n\n**Time** O(n log n), **space** O(1)."
}
