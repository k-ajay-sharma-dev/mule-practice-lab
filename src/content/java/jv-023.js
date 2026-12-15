export default {
  "id": "jv-023",
  "category": "java",
  "title": "Every possible selection",
  "level": "INTERMEDIATE",
  "tags": [
    "Backtracking"
  ],
  "estMinutes": 20,
  "description": "Return all subsets of the numbers.\n\nExample: [1,2,3] → 8 subsets\n\nWrite the code in the editor. It sits inside a class that already has `import java.util.*`.",
  "starterCode": "static List<List<Integer>> subsets(int[] a) {\n    // order: first without a number, then with it, from the first number on\n    return new ArrayList<>();\n}",
  "sample": {
    "name": "Sample",
    "run": "System.out.println(subsets(new int[] {1, 2, 3}));",
    "expected": "[[], [3], [2], [2, 3], [1], [1, 3], [1, 2], [1, 2, 3]]\n"
  },
  "tests": [
    {
      "name": "Empty",
      "run": "System.out.println(subsets(new int[] {}));",
      "expected": "[[]]\n"
    }
  ],
  "hints": [
    "For each number there are two choices.",
    "Choose, go deeper, take the choice back. Every path through the choices is one subset."
  ],
  "solution": "static List<List<Integer>> subsets(int[] a) {\n    List<List<Integer>> out = new ArrayList<>();\n    pick(a, 0, new ArrayList<>(), out);\n    return out;\n}\n\nstatic void pick(int[] a, int i, List<Integer> chosen, List<List<Integer>> out) {\n    if (i == a.length) {\n        out.add(new ArrayList<>(chosen));\n        return;\n    }\n    pick(a, i + 1, chosen, out);\n    chosen.add(a[i]);\n    pick(a, i + 1, chosen, out);\n    chosen.remove(chosen.size() - 1);\n}",
  "explanation": "Choose, go deeper, take the choice back. Every path through the choices is one subset.\n\n**Time** O(n × 2ⁿ), **space** O(n) besides the answer."
}
