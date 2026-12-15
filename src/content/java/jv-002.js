export default {
  "id": "jv-002",
  "category": "java",
  "title": "Group anagrams",
  "level": "INTERMEDIATE",
  "tags": [
    "Arrays and hashing"
  ],
  "estMinutes": 20,
  "description": "Group the words that are made of the same letters.\n\nExample: [\"eat\",\"tea\",\"tan\",\"ate\",\"nat\",\"bat\"] → [[eat,tea,ate],[tan,nat],[bat]]\n\nWrite the code in the editor. It sits inside a class that already has `import java.util.*`.",
  "starterCode": "static List<List<String>> groupAnagrams(String[] words) {\n    // groups in the order their first word appears\n    return new ArrayList<>();\n}",
  "sample": {
    "name": "Sample",
    "run": "System.out.println(groupAnagrams(new String[] {\"eat\", \"tea\", \"tan\", \"ate\", \"nat\", \"bat\"}));",
    "expected": "[[eat, tea, ate], [tan, nat], [bat]]\n"
  },
  "tests": [
    {
      "name": "One word",
      "run": "System.out.println(groupAnagrams(new String[] {\"a\"}));",
      "expected": "[[a]]\n"
    },
    {
      "name": "No words",
      "run": "System.out.println(groupAnagrams(new String[] {}));",
      "expected": "[]\n"
    }
  ],
  "hints": [
    "What is the same for every word of one group?",
    "The letters in sorted order are the key of the group. Put each word in the list of its key."
  ],
  "solution": "static List<List<String>> groupAnagrams(String[] words) {\n    Map<String, List<String>> groups = new LinkedHashMap<>();\n    for (String w : words) {\n        char[] letters = w.toCharArray();\n        Arrays.sort(letters);\n        groups.computeIfAbsent(new String(letters), k -> new ArrayList<>()).add(w);\n    }\n    return new ArrayList<>(groups.values());\n}",
  "explanation": "The letters in sorted order are the key of the group. Put each word in the list of its key.\n\n**Time** O(n · k log k), **space** O(n · k)."
}
