export default {
  "id": "jv-005",
  "category": "java",
  "title": "Longest part without a repeated letter",
  "level": "INTERMEDIATE",
  "tags": [
    "Sliding window"
  ],
  "estMinutes": 20,
  "description": "Return the length of the longest substring in which no character appears twice.\n\nExample: \"abcabcbb\" → 3 (\"abc\")\n\nWrite the code in the editor. It sits inside a class that already has `import java.util.*`.",
  "starterCode": "static int longestUnique(String s) {\n    // your code\n    return 0;\n}",
  "sample": {
    "name": "Sample",
    "run": "System.out.println(longestUnique(\"abcabcbb\"));",
    "expected": "3\n"
  },
  "tests": [
    {
      "name": "Jump back",
      "run": "System.out.println(longestUnique(\"abba\"));",
      "expected": "2\n"
    },
    {
      "name": "Empty",
      "run": "System.out.println(longestUnique(\"\"));",
      "expected": "0\n"
    }
  ],
  "hints": [
    "Keep a window that is always valid. What must happen when a repeated character enters it?",
    "Remember where each character was last seen. When it repeats inside the window, move the start just past the earlier one."
  ],
  "solution": "static int longestUnique(String s) {\n    Map<Character, Integer> last = new HashMap<>();\n    int best = 0, start = 0;\n    for (int i = 0; i < s.length(); i++) {\n        Integer seen = last.put(s.charAt(i), i);\n        if (seen != null && seen >= start) start = seen + 1;\n        best = Math.max(best, i - start + 1);\n    }\n    return best;\n}",
  "explanation": "Remember where each character was last seen. When it repeats inside the window, move the start just past the earlier one.\n\n**Time** O(n), **space** O(k) for k different characters."
}
