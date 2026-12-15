export default {
  "id": "jv-019",
  "category": "java",
  "title": "Merge overlapping time slots",
  "level": "INTERMEDIATE",
  "tags": [
    "Sorting and intervals"
  ],
  "estMinutes": 20,
  "description": "Merge all slots that overlap.\n\nExample: [[1,3],[2,6],[8,10]] → [[1,6],[8,10]]\n\nWrite the code in the editor. It sits inside a class that already has `import java.util.*`.",
  "starterCode": "static int[][] merge(int[][] slots) {\n    // your code\n    return slots;\n}",
  "sample": {
    "name": "Sample",
    "run": "System.out.println(Arrays.deepToString(merge(new int[][] {{8, 10}, {1, 3}, {2, 6}})));",
    "expected": "[[1, 6], [8, 10]]\n"
  },
  "tests": [
    {
      "name": "Touching",
      "run": "System.out.println(Arrays.deepToString(merge(new int[][] {{1, 4}, {4, 5}})));",
      "expected": "[[1, 5]]\n"
    },
    {
      "name": "Inside",
      "run": "System.out.println(Arrays.deepToString(merge(new int[][] {{1, 10}, {2, 3}})));",
      "expected": "[[1, 10]]\n"
    }
  ],
  "hints": [
    "In which order should you look at them?",
    "Sort by start. A slot either extends the last merged one or begins a new one."
  ],
  "solution": "static int[][] merge(int[][] slots) {\n    Arrays.sort(slots, (a, b) -> Integer.compare(a[0], b[0]));\n    List<int[]> out = new ArrayList<>();\n    for (int[] s : slots) {\n        int[] last = out.isEmpty() ? null : out.get(out.size() - 1);\n        if (last != null && s[0] <= last[1]) last[1] = Math.max(last[1], s[1]);\n        else out.add(new int[] { s[0], s[1] });\n    }\n    return out.toArray(new int[0][]);\n}",
  "explanation": "Sort by start. A slot either extends the last merged one or begins a new one.\n\n**Time** O(n log n), **space** O(n)."
}
