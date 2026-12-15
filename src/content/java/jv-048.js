export default {
  "id": "jv-048",
  "category": "java",
  "title": "Can the text be split into words?",
  "level": "INTERMEDIATE",
  "tags": [
    "Dynamic programming"
  ],
  "estMinutes": 20,
  "description": "Can s be cut into words that are all in the list? A word may be used more than once.\n\nExample: \"applepenapple\", [apple, pen] → true\n\nWrite the code in the editor. It sits inside a class that already has `import java.util.*`.",
  "starterCode": "static boolean canSplit(String s, String[] words) {\n    // your code\n    return false;\n}",
  "sample": {
    "name": "Sample",
    "run": "System.out.println(canSplit(\"applepenapple\", new String[] {\"apple\", \"pen\"}));",
    "expected": "true\n"
  },
  "tests": [
    {
      "name": "Another case",
      "run": "System.out.println(canSplit(\"catsandog\", new String[] {\"cats\", \"dog\", \"sand\", \"and\", \"cat\"}));",
      "expected": "false\n"
    },
    {
      "name": "Edge case",
      "run": "System.out.println(canSplit(\"\", new String[] {\"a\"}));",
      "expected": "true\n"
    }
  ],
  "hints": [
    "Which beginnings of the text can be split?",
    "can[i] is true when some word ends at i and can[i - its length] is true."
  ],
  "solution": "static boolean canSplit(String s, String[] words) {\n    boolean[] can = new boolean[s.length() + 1];\n    can[0] = true;\n    for (int i = 1; i <= s.length(); i++)\n        for (String w : words)\n            if (i >= w.length() && can[i - w.length()] && s.substring(i - w.length(), i).equals(w)) can[i] = true;\n    return can[s.length()];\n}",
  "explanation": "can[i] is true when some word ends at i and can[i - its length] is true.\n\n**Time** O(n × words), **space** O(n)."
}
