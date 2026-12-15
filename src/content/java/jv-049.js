export default {
  "id": "jv-049",
  "category": "java",
  "title": "Fewest edits between two words",
  "level": "ADVANCED",
  "tags": [
    "Dynamic programming"
  ],
  "estMinutes": 30,
  "description": "An edit inserts, removes or replaces one character. Return the fewest edits that turn a into b.\n\nExample: \"horse\", \"ros\" → 3\n\nWrite the code in the editor. It sits inside a class that already has `import java.util.*`.",
  "starterCode": "static int edits(String a, String b) {\n    // your code\n    return 0;\n}",
  "sample": {
    "name": "Sample",
    "run": "System.out.println(edits(\"horse\", \"ros\"));",
    "expected": "3\n"
  },
  "tests": [
    {
      "name": "Another case",
      "run": "System.out.println(edits(\"intention\", \"execution\"));",
      "expected": "5\n"
    },
    {
      "name": "Edge case",
      "run": "System.out.println(edits(\"\", \"abc\"));",
      "expected": "3\n"
    }
  ],
  "hints": [
    "Look at the last characters of two beginnings.",
    "A table over both words: equal characters cost nothing, else one more than the best of insert, remove and replace."
  ],
  "solution": "static int edits(String a, String b) {\n    int[][] t = new int[a.length() + 1][b.length() + 1];\n    for (int i = 0; i <= a.length(); i++) t[i][0] = i;\n    for (int j = 0; j <= b.length(); j++) t[0][j] = j;\n    for (int i = 1; i <= a.length(); i++)\n        for (int j = 1; j <= b.length(); j++)\n            t[i][j] = a.charAt(i - 1) == b.charAt(j - 1) ? t[i - 1][j - 1] : 1 + Math.min(t[i - 1][j - 1], Math.min(t[i - 1][j], t[i][j - 1]));\n    return t[a.length()][b.length()];\n}",
  "explanation": "A table over both words: equal characters cost nothing, else one more than the best of insert, remove and replace.\n\n**Time** O(n × m), **space** O(n × m)."
}
