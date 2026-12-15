export default {
  "id": "jv-015",
  "category": "java",
  "title": "Read a tree level by level",
  "level": "INTERMEDIATE",
  "tags": [
    "Trees"
  ],
  "estMinutes": 20,
  "description": "Return the values of each level as its own list.\n\nExample: root 1 with children 2 and 3 → [[1],[2,3]]\n\nWrite the code in the editor. It sits inside a class that already has `import java.util.*`.",
  "starterCode": "record Tree(int val, Tree left, Tree right) {}\n\nstatic List<List<Integer>> levels(Tree root) {\n    // your code\n    return new ArrayList<>();\n}",
  "sample": {
    "name": "Sample",
    "run": "System.out.println(levels(new Tree(1, new Tree(2, null, null), new Tree(3, null, null))));",
    "expected": "[[1], [2, 3]]\n"
  },
  "tests": [
    {
      "name": "Empty",
      "run": "System.out.println(levels(null));",
      "expected": "[]\n"
    },
    {
      "name": "Uneven",
      "run": "System.out.println(levels(new Tree(1, null, new Tree(3, new Tree(4, null, null), null))));",
      "expected": "[[1], [3], [4]]\n"
    }
  ],
  "hints": [
    "Which structure gives you things in the order they arrived?",
    "Breadth first with a queue. The size of the queue at the start of a round is the number of nodes on that level."
  ],
  "solution": "record Tree(int val, Tree left, Tree right) {}\n\nstatic List<List<Integer>> levels(Tree root) {\n    List<List<Integer>> out = new ArrayList<>();\n    Queue<Tree> queue = new ArrayDeque<>();\n    if (root != null) queue.add(root);\n    while (!queue.isEmpty()) {\n        List<Integer> level = new ArrayList<>();\n        for (int n = queue.size(); n > 0; n--) {\n            Tree t = queue.remove();\n            level.add(t.val());\n            if (t.left() != null) queue.add(t.left());\n            if (t.right() != null) queue.add(t.right());\n        }\n        out.add(level);\n    }\n    return out;\n}",
  "explanation": "Breadth first with a queue. The size of the queue at the start of a round is the number of nodes on that level.\n\n**Time** O(n), **space** O(width)."
}
