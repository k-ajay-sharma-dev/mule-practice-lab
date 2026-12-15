export default {
  "id": "jv-007",
  "category": "java",
  "title": "Are the brackets balanced?",
  "level": "BEGINNER",
  "tags": [
    "Stack and queue"
  ],
  "estMinutes": 10,
  "description": "Is every bracket closed by the same kind, in the right order?\n\nExample: \"{[()]}\" → true, \"(]\" → false\n\nWrite the code in the editor. It sits inside a class that already has `import java.util.*`.",
  "starterCode": "static boolean balanced(String s) {\n    // your code\n    return false;\n}",
  "sample": {
    "name": "Sample",
    "run": "System.out.println(balanced(\"{[()]}\"));",
    "expected": "true\n"
  },
  "tests": [
    {
      "name": "Wrong kind",
      "run": "System.out.println(balanced(\"(]\"));",
      "expected": "false\n"
    },
    {
      "name": "Left open",
      "run": "System.out.println(balanced(\"((\"));",
      "expected": "false\n"
    },
    {
      "name": "Closes first",
      "run": "System.out.println(balanced(\")(\"));",
      "expected": "false\n"
    }
  ],
  "hints": [
    "The last bracket opened must be the first one closed.",
    "Push the closer you expect when a bracket opens. A closing bracket must equal the top of the stack. The stack ends empty."
  ],
  "solution": "static boolean balanced(String s) {\n    Deque<Character> expect = new ArrayDeque<>();\n    for (char c : s.toCharArray()) {\n        if (c == '(') expect.push(')');\n        else if (c == '[') expect.push(']');\n        else if (c == '{') expect.push('}');\n        else if (expect.isEmpty() || expect.pop() != c) return false;\n    }\n    return expect.isEmpty();\n}",
  "explanation": "Push the closer you expect when a bracket opens. A closing bracket must equal the top of the stack. The stack ends empty.\n\n**Time** O(n), **space** O(n)."
}
