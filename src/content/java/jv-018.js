export default {
  "id": "jv-018",
  "category": "java",
  "title": "The k most frequent words",
  "level": "INTERMEDIATE",
  "tags": [
    "Heaps"
  ],
  "estMinutes": 20,
  "description": "Return the k words that appear most often. Equal counts come in alphabetical order.\n\nExample: [\"a\",\"b\",\"a\",\"c\",\"b\",\"a\"], k = 2 → [a, b]\n\nWrite the code in the editor. It sits inside a class that already has `import java.util.*`.",
  "starterCode": "static List<String> topWords(String[] words, int k) {\n    // your code\n    return new ArrayList<>();\n}",
  "sample": {
    "name": "Sample",
    "run": "System.out.println(topWords(new String[] {\"a\", \"b\", \"a\", \"c\", \"b\", \"a\"}, 2));",
    "expected": "[a, b]\n"
  },
  "tests": [
    {
      "name": "Tie by alphabet",
      "run": "System.out.println(topWords(new String[] {\"d\", \"c\", \"b\"}, 2));",
      "expected": "[b, c]\n"
    }
  ],
  "hints": [
    "You only need k of them, not the whole list sorted.",
    "Count with a map, then keep a min-heap of size k: the weakest word sits on top and is thrown out first."
  ],
  "solution": "static List<String> topWords(String[] words, int k) {\n    Map<String, Integer> count = new HashMap<>();\n    for (String w : words) count.merge(w, 1, Integer::sum);\n    PriorityQueue<String> heap = new PriorityQueue<>((a, b) ->\n        count.get(a).equals(count.get(b)) ? b.compareTo(a) : count.get(a) - count.get(b));\n    for (String w : count.keySet()) {\n        heap.add(w);\n        if (heap.size() > k) heap.remove();\n    }\n    LinkedList<String> out = new LinkedList<>();\n    while (!heap.isEmpty()) out.addFirst(heap.remove());\n    return out;\n}",
  "explanation": "Count with a map, then keep a min-heap of size k: the weakest word sits on top and is thrown out first.\n\n**Time** O(n log k), **space** O(n)."
}
