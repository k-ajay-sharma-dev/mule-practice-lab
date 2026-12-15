export default {
  "id": "jv-022",
  "category": "java",
  "title": "Longest common subsequence",
  "level": "INTERMEDIATE",
  "tags": [
    "Dynamic programming"
  ],
  "estMinutes": 20,
  "description": "Length of the longest sequence of characters that appears in both texts in the same order.\n\nExample: \"abcde\", \"ace\" → 3\n\nWrite the code in the editor. It sits inside a class that already has `import java.util.*`.",
  "starterCode": "static int common(String a, String b) {\n    // your code\n    return 0;\n}",
  "sample": {
    "name": "Sample",
    "run": "System.out.println(common(\"abcde\", \"ace\"));",
    "expected": "3\n"
  },
  "tests": [
    {
      "name": "Nothing shared",
      "run": "System.out.println(common(\"abc\", \"def\"));",
      "expected": "0\n"
    },
    {
      "name": "Same text",
      "run": "System.out.println(common(\"mule\", \"mule\"));",
      "expected": "4\n"
    }
  ],
  "hints": [
    "Compare the last characters of two prefixes. What if they are equal, and what if not?",
    "A table over both prefixes: equal characters add one to the diagonal, else take the better of dropping one character."
  ],
  "solution": "static int common(String a, String b) {\n    int[][] t = new int[a.length() + 1][b.length() + 1];\n    for (int i = 1; i <= a.length(); i++)\n        for (int j = 1; j <= b.length(); j++)\n            t[i][j] = a.charAt(i - 1) == b.charAt(j - 1) ? t[i - 1][j - 1] + 1 : Math.max(t[i - 1][j], t[i][j - 1]);\n    return t[a.length()][b.length()];\n}",
  "explanation": "A table over both prefixes: equal characters add one to the diagonal, else take the better of dropping one character.\n\n**Time** O(n × m), **space** O(n × m)."
}
