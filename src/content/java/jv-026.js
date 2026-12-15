export default {
  "id": "jv-026",
  "category": "java",
  "title": "Are two words anagrams?",
  "level": "BEGINNER",
  "tags": [
    "Arrays and hashing"
  ],
  "estMinutes": 10,
  "description": "Return true when both words use exactly the same letters. The words hold small letters a to z only.\n\nExample: \"listen\", \"silent\" → true\n\nWrite the code in the editor. It sits inside a class that already has `import java.util.*`.",
  "starterCode": "static boolean isAnagram(String s, String t) {\n    // your code\n    return false;\n}",
  "sample": {
    "name": "Sample",
    "run": "System.out.println(isAnagram(\"listen\", \"silent\"));",
    "expected": "true\n"
  },
  "tests": [
    {
      "name": "Another case",
      "run": "System.out.println(isAnagram(\"rat\", \"car\"));",
      "expected": "false\n"
    },
    {
      "name": "Edge case",
      "run": "System.out.println(isAnagram(\"aa\", \"a\"));",
      "expected": "false\n"
    }
  ],
  "hints": [
    "Count, do not sort.",
    "Count the letters of one word up and of the other down; every count ends at zero."
  ],
  "solution": "static boolean isAnagram(String s, String t) {\n    if (s.length() != t.length()) return false;\n    int[] count = new int[26];\n    for (int i = 0; i < s.length(); i++) {\n        count[s.charAt(i) - 'a']++;\n        count[t.charAt(i) - 'a']--;\n    }\n    for (int c : count)\n        if (c != 0) return false;\n    return true;\n}",
  "explanation": "Count the letters of one word up and of the other down; every count ends at zero.\n\n**Time** O(n), **space** O(1)."
}
