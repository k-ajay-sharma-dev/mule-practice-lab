export default {
  "id": "jv-014",
  "category": "java",
  "title": "Is it a binary search tree?",
  "level": "INTERMEDIATE",
  "tags": [
    "Trees"
  ],
  "estMinutes": 20,
  "description": "Every value on the left must be smaller, every value on the right bigger, at every level.\n\nExample: 5 with 3 on the left and 7 on the right → true\n\nWrite the code in the editor. It sits inside a class that already has `import java.util.*`.",
  "starterCode": "record Tree(int val, Tree left, Tree right) {}\n\nstatic boolean isSearchTree(Tree t) {\n    // your code\n    return false;\n}",
  "sample": {
    "name": "Sample",
    "run": "System.out.println(isSearchTree(new Tree(5, new Tree(3, null, null), new Tree(7, null, null))));",
    "expected": "true\n"
  },
  "tests": [
    {
      "name": "Deep violation",
      "run": "System.out.println(isSearchTree(new Tree(5, new Tree(3, null, new Tree(6, null, null)), null)));",
      "expected": "false\n"
    },
    {
      "name": "Equal values",
      "run": "System.out.println(isSearchTree(new Tree(2, new Tree(2, null, null), null)));",
      "expected": "false\n"
    },
    {
      "name": "Largest int",
      "run": "System.out.println(isSearchTree(new Tree(Integer.MAX_VALUE, null, null)));",
      "expected": "true\n"
    }
  ],
  "hints": [
    "Comparing a node with its children only is not enough.",
    "Pass down the allowed range. Each node must lie inside it, and narrows it for its children."
  ],
  "solution": "record Tree(int val, Tree left, Tree right) {}\n\nstatic boolean isSearchTree(Tree t) {\n    return within(t, Long.MIN_VALUE, Long.MAX_VALUE);\n}\n\nstatic boolean within(Tree t, long low, long high) {\n    if (t == null) return true;\n    if (t.val() <= low || t.val() >= high) return false;\n    return within(t.left(), low, t.val()) && within(t.right(), t.val(), high);\n}",
  "explanation": "Pass down the allowed range. Each node must lie inside it, and narrows it for its children.\n\n**Time** O(n), **space** O(height)."
}
