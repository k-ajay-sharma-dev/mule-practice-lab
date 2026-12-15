export default {
  "id": "jv-051",
  "category": "java",
  "title": "Well formed bracket strings",
  "level": "INTERMEDIATE",
  "tags": [
    "Backtracking"
  ],
  "estMinutes": 20,
  "description": "Return every correct string of n pairs of round brackets, \"(\" tried before \")\".\n\nExample: n = 2 → [(()), ()()]\n\nWrite the code in the editor. It sits inside a class that already has `import java.util.*`.",
  "starterCode": "static List<String> brackets(int n) {\n    // your code\n    return new ArrayList<>();\n}",
  "sample": {
    "name": "Sample",
    "run": "System.out.println(brackets(2));",
    "expected": "[(()), ()()]\n"
  },
  "tests": [
    {
      "name": "Another case",
      "run": "System.out.println(brackets(3));",
      "expected": "[((())), (()()), (())(), ()(()), ()()()]\n"
    },
    {
      "name": "Edge case",
      "run": "System.out.println(brackets(1));",
      "expected": "[()]\n"
    }
  ],
  "hints": [
    "When may you close a bracket?",
    "Add \"(\" while some are left, add \")\" only while more are open than closed."
  ],
  "solution": "static List<String> brackets(int n) {\n    List<String> out = new ArrayList<>();\n    grow(\"\", 0, 0, n, out);\n    return out;\n}\n\nstatic void grow(String s, int open, int closed, int n, List<String> out) {\n    if (s.length() == 2 * n) {\n        out.add(s);\n        return;\n    }\n    if (open < n) grow(s + \"(\", open + 1, closed, n, out);\n    if (closed < open) grow(s + \")\", open, closed + 1, n, out);\n}",
  "explanation": "Add \"(\" while some are left, add \")\" only while more are open than closed.\n\n**Time** O(4ⁿ / √n), **space** O(n)."
}
