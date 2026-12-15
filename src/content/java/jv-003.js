export default {
  "id": "jv-003",
  "category": "java",
  "title": "Is it a palindrome?",
  "level": "BEGINNER",
  "tags": [
    "Two pointers"
  ],
  "estMinutes": 10,
  "description": "Ignoring case and everything that is not a letter or digit, does the text read the same both ways?\n\nExample: \"A man, a plan, a canal: Panama\" → true\n\nWrite the code in the editor. It sits inside a class that already has `import java.util.*`.",
  "starterCode": "static boolean isPalindrome(String s) {\n    // your code\n    return false;\n}",
  "sample": {
    "name": "Sample",
    "run": "System.out.println(isPalindrome(\"A man, a plan, a canal: Panama\"));",
    "expected": "true\n"
  },
  "tests": [
    {
      "name": "Not one",
      "run": "System.out.println(isPalindrome(\"race a car\"));",
      "expected": "false\n"
    },
    {
      "name": "Only signs",
      "run": "System.out.println(isPalindrome(\" .,\"));",
      "expected": "true\n"
    }
  ],
  "hints": [
    "Compare from both ends and move inwards.",
    "One pointer at each end. Skip characters that do not count, compare the rest, stop at the first difference."
  ],
  "solution": "static boolean isPalindrome(String s) {\n    int i = 0, j = s.length() - 1;\n    while (i < j) {\n        if (!Character.isLetterOrDigit(s.charAt(i))) i++;\n        else if (!Character.isLetterOrDigit(s.charAt(j))) j--;\n        else if (Character.toLowerCase(s.charAt(i++)) != Character.toLowerCase(s.charAt(j--))) return false;\n    }\n    return true;\n}",
  "explanation": "One pointer at each end. Skip characters that do not count, compare the rest, stop at the first difference.\n\n**Time** O(n), **space** O(1)."
}
