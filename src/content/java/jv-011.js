export default {
  "id": "jv-011",
  "category": "java",
  "title": "Reverse a linked list",
  "level": "BEGINNER",
  "tags": [
    "Linked list"
  ],
  "estMinutes": 10,
  "description": "Reverse the list and return the new head.\n\nExample: 1 → 2 → 3 becomes 3 → 2 → 1\n\nWrite the code in the editor. It sits inside a class that already has `import java.util.*`.",
  "starterCode": "static class Node {\n    int val;\n    Node next;\n    Node(int val, Node next) { this.val = val; this.next = next; }\n}\n\nstatic Node reverse(Node head) {\n    // your code\n    return head;\n}",
  "sample": {
    "name": "Sample",
    "run": "for (Node n = reverse(new Node(1, new Node(2, new Node(3, null)))); n != null; n = n.next) System.out.print(n.val + \" \");",
    "expected": "3 2 1 "
  },
  "tests": [
    {
      "name": "One node",
      "run": "System.out.println(reverse(new Node(7, null)).val);",
      "expected": "7\n"
    },
    {
      "name": "Empty list",
      "run": "System.out.println(reverse(null));",
      "expected": "null\n"
    }
  ],
  "hints": [
    "Before you change a link, remember where it pointed.",
    "Walk the list, pointing each node back at the one before it."
  ],
  "solution": "static class Node {\n    int val;\n    Node next;\n    Node(int val, Node next) { this.val = val; this.next = next; }\n}\n\nstatic Node reverse(Node head) {\n    Node before = null;\n    while (head != null) {\n        Node after = head.next;\n        head.next = before;\n        before = head;\n        head = after;\n    }\n    return before;\n}",
  "explanation": "Walk the list, pointing each node back at the one before it.\n\n**Time** O(n), **space** O(1)."
}
