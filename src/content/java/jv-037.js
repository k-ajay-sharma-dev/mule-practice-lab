export default {
  "id": "jv-037",
  "category": "java",
  "title": "Decode a packed text",
  "level": "INTERMEDIATE",
  "tags": [
    "Stack and queue"
  ],
  "estMinutes": 20,
  "description": "k[text] means text written k times, and they can be inside each other.\n\nExample: \"3[a2[c]]\" → \"accaccacc\"\n\nWrite the code in the editor. It sits inside a class that already has `import java.util.*`.",
  "starterCode": "static String decode(String s) {\n    // your code\n    return \"\";\n}",
  "sample": {
    "name": "Sample",
    "run": "System.out.println(decode(\"3[a2[c]]\"));",
    "expected": "accaccacc\n"
  },
  "tests": [
    {
      "name": "Another case",
      "run": "System.out.println(decode(\"2[ab]c\"));",
      "expected": "ababc\n"
    },
    {
      "name": "Edge case",
      "run": "System.out.println(decode(\"10[z]\"));",
      "expected": "zzzzzzzzzz\n"
    }
  ],
  "hints": [
    "What must you remember when a bracket opens?",
    "On \"[\" push the text built so far and the count; on \"]\" repeat the inner text and put it after the saved one."
  ],
  "solution": "static String decode(String s) {\n    Deque<String> texts = new ArrayDeque<>();\n    Deque<Integer> counts = new ArrayDeque<>();\n    String now = \"\";\n    int k = 0;\n    for (char c : s.toCharArray()) {\n        if (Character.isDigit(c)) k = k * 10 + (c - '0');\n        else if (c == '[') {\n            texts.push(now);\n            counts.push(k);\n            now = \"\";\n            k = 0;\n        } else if (c == ']') now = texts.pop() + now.repeat(counts.pop());\n        else now += c;\n    }\n    return now;\n}",
  "explanation": "On \"[\" push the text built so far and the count; on \"]\" repeat the inner text and put it after the saved one.\n\n**Time** O(length of the answer), **space** O(length of the answer)."
}
