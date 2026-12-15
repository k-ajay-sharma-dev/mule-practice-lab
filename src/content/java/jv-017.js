export default {
  "id": "jv-017",
  "category": "java",
  "title": "In which order can the services start?",
  "level": "INTERMEDIATE",
  "tags": [
    "Graphs"
  ],
  "estMinutes": 20,
  "description": "Service b needs service a to run first. Return an order that starts all n services, or an empty list when they depend on each other in a circle.\n\nExample: n = 3, needs: 1 needs 0, 2 needs 1 → [0, 1, 2]\n\nWrite the code in the editor. It sits inside a class that already has `import java.util.*`.",
  "starterCode": "static List<Integer> startOrder(int n, int[][] needs) {\n    // needs[i] = {service, what it needs}. Start the lowest number first when you have a choice of the first ones.\n    return new ArrayList<>();\n}",
  "sample": {
    "name": "Sample",
    "run": "System.out.println(startOrder(3, new int[][] {{1, 0}, {2, 1}}));",
    "expected": "[0, 1, 2]\n"
  },
  "tests": [
    {
      "name": "Circle",
      "run": "System.out.println(startOrder(2, new int[][] {{1, 0}, {0, 1}}));",
      "expected": "[]\n"
    },
    {
      "name": "No needs",
      "run": "System.out.println(startOrder(3, new int[][] {}));",
      "expected": "[0, 1, 2]\n"
    }
  ],
  "hints": [
    "Start the ones that need nothing. What becomes free after that?",
    "Topological sort: count the dependencies of each service, start those with none, lower the count of the ones that waited for them."
  ],
  "solution": "static List<Integer> startOrder(int n, int[][] needs) {\n    List<List<Integer>> unlocks = new ArrayList<>();\n    for (int i = 0; i < n; i++) unlocks.add(new ArrayList<>());\n    int[] waiting = new int[n];\n    for (int[] d : needs) {\n        unlocks.get(d[1]).add(d[0]);\n        waiting[d[0]]++;\n    }\n    Queue<Integer> ready = new ArrayDeque<>();\n    for (int i = 0; i < n; i++)\n        if (waiting[i] == 0) ready.add(i);\n    List<Integer> order = new ArrayList<>();\n    while (!ready.isEmpty()) {\n        int s = ready.remove();\n        order.add(s);\n        for (int next : unlocks.get(s))\n            if (--waiting[next] == 0) ready.add(next);\n    }\n    return order.size() == n ? order : List.of();\n}",
  "explanation": "Topological sort: count the dependencies of each service, start those with none, lower the count of the ones that waited for them.\n\n**Time** O(services + dependencies), **space** O(services + dependencies)."
}
