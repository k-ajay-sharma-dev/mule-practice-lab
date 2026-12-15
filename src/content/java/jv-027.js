export default {
  "id": "jv-027",
  "category": "java",
  "title": "First letter that appears once",
  "level": "BEGINNER",
  "tags": [
    "Arrays and hashing"
  ],
  "estMinutes": 10,
  "description": "Return the index of the first character that appears only once, or -1.\n\nExample: \"swiss\" → 1 (w)\n\nWrite the code in the editor. It sits inside a class that already has `import java.util.*`.",
  "starterCode": "static int firstUnique(String s) {\n    // your code\n    return 0;\n}",
  "sample": {
    "name": "Sample",
    "run": "System.out.println(firstUnique(\"swiss\"));",
    "expected": "1\n"
  },
  "tests": [
    {
      "name": "Another case",
      "run": "System.out.println(firstUnique(\"aabb\"));",
      "expected": "-1\n"
    },
    {
      "name": "Edge case",
      "run": "System.out.println(firstUnique(\"z\"));",
      "expected": "0\n"
    }
  ],
  "hints": [
    "Two passes are fine.",
    "Count every character, then walk the text again and take the first with count 1."
  ],
  "solution": "static int firstUnique(String s) {\n    Map<Character, Integer> count = new HashMap<>();\n    for (char c : s.toCharArray()) count.merge(c, 1, Integer::sum);\n    for (int i = 0; i < s.length(); i++)\n        if (count.get(s.charAt(i)) == 1) return i;\n    return -1;\n}",
  "explanation": "Count every character, then walk the text again and take the first with count 1.\n\n**Time** O(n), **space** O(k)."
}
