export default {
  "id": "jv-052",
  "category": "java",
  "title": "Is there a way between two services?",
  "level": "INTERMEDIATE",
  "tags": [
    "Graphs"
  ],
  "estMinutes": 20,
  "description": "There are n services and two-way links. Return true when you can get from a to b.\n\nExample: 3 services, links 0-1, 1-2, from 0 to 2 → true\n\nWrite the code in the editor. It sits inside a class that already has `import java.util.*`.",
  "starterCode": "static boolean connected(int n, int[][] links, int a, int b) {\n    // your code\n    return false;\n}",
  "sample": {
    "name": "Sample",
    "run": "System.out.println(connected(3, new int[][] {{0, 1}, {1, 2}}, 0, 2));",
    "expected": "true\n"
  },
  "tests": [
    {
      "name": "Another case",
      "run": "System.out.println(connected(4, new int[][] {{0, 1}, {2, 3}}, 0, 3));",
      "expected": "false\n"
    },
    {
      "name": "Edge case",
      "run": "System.out.println(connected(1, new int[][] {}, 0, 0));",
      "expected": "true\n"
    }
  ],
  "hints": [
    "Do not visit a service twice.",
    "Breadth first search from a over the neighbours."
  ],
  "solution": "static boolean connected(int n, int[][] links, int a, int b) {\n    List<List<Integer>> next = new ArrayList<>();\n    for (int i = 0; i < n; i++) next.add(new ArrayList<>());\n    for (int[] l : links) {\n        next.get(l[0]).add(l[1]);\n        next.get(l[1]).add(l[0]);\n    }\n    boolean[] seen = new boolean[n];\n    Deque<Integer> queue = new ArrayDeque<>();\n    queue.add(a);\n    seen[a] = true;\n    while (!queue.isEmpty()) {\n        int s = queue.poll();\n        if (s == b) return true;\n        for (int x : next.get(s))\n            if (!seen[x]) {\n                seen[x] = true;\n                queue.add(x);\n            }\n    }\n    return false;\n}",
  "explanation": "Breadth first search from a over the neighbours.\n\n**Time** O(n + links), **space** O(n + links)."
}
