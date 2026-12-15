export default {
  "id": "jv-013",
  "category": "java",
  "title": "How deep is the tree?",
  "level": "BEGINNER",
  "tags": [
    "Trees"
  ],
  "estMinutes": 10,
  "description": "Return the number of nodes on the longest path from the root to a leaf.\n\nExample: root with a child that has a child → 3\n\nWrite the code in the editor. It sits inside a class that already has `import java.util.*`.",
  "starterCode": "record Tree(int val, Tree left, Tree right) {}\n\nstatic int depth(Tree t) {\n    // your code\n    return 0;\n}",
  "sample": {
    "name": "Sample",
    "run": "System.out.println(depth(new Tree(1, new Tree(2, new Tree(3, null, null), null), null)));",
    "expected": "3\n"
  },
  "tests": [
    {
      "name": "Empty",
      "run": "System.out.println(depth(null));",
      "expected": "0\n"
    },
    {
      "name": "Both sides",
      "run": "System.out.println(depth(new Tree(1, new Tree(2, null, null), new Tree(3, null, new Tree(4, null, null)))));",
      "expected": "3\n"
    }
  ],
  "hints": [
    "The depth of a tree comes from the depth of its two sides.",
    "Recursion: an empty tree has depth 0, any other one more than its deeper side."
  ],
  "solution": "record Tree(int val, Tree left, Tree right) {}\n\nstatic int depth(Tree t) {\n    return t == null ? 0 : 1 + Math.max(depth(t.left()), depth(t.right()));\n}",
  "explanation": "Recursion: an empty tree has depth 0, any other one more than its deeper side.\n\n**Time** O(n), **space** O(height)."
}
