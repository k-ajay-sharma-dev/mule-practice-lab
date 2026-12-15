export default {
  "id": "jv-012",
  "category": "java",
  "title": "A cache that drops the least recently used",
  "level": "INTERMEDIATE",
  "tags": [
    "Linked list"
  ],
  "estMinutes": 20,
  "description": "Build a cache with a fixed size. get and put run in constant time; when it is full, the entry used longest ago goes.\n\nExample: size 2: put 1, put 2, get 1, put 3 → key 2 is dropped\n\nWrite the code in the editor. It sits inside a class that already has `import java.util.*`.",
  "starterCode": "static class LruCache {\n    LruCache(int size) {\n    }\n\n    // -1 when the key is not there\n    int get(int key) {\n        return -1;\n    }\n\n    void put(int key, int value) {\n    }\n}",
  "sample": {
    "name": "Sample",
    "run": "LruCache c = new LruCache(2);\nc.put(1, 1);\nc.put(2, 2);\nSystem.out.println(c.get(1));\nc.put(3, 3);\nSystem.out.println(c.get(2));\nSystem.out.println(c.get(3));",
    "expected": "1\n-1\n3\n"
  },
  "tests": [
    {
      "name": "Overwrite",
      "run": "LruCache c = new LruCache(2);\nc.put(1, 1);\nc.put(2, 2);\nc.put(1, 10);\nc.put(3, 3);\nSystem.out.println(c.get(1) + \" \" + c.get(2) + \" \" + c.get(3));",
      "expected": "10 -1 3\n"
    }
  ],
  "hints": [
    "You need a fast lookup and an order of use. Java has a class that keeps both.",
    "A hash map finds the entry, a doubly linked list keeps the order. LinkedHashMap with access order does this; in an interview, say how you would build it yourself."
  ],
  "solution": "static class LruCache {\n    private final Map<Integer, Integer> map = new LinkedHashMap<>();\n    private final int size;\n\n    LruCache(int size) { this.size = size; }\n\n    int get(int key) {\n        Integer v = map.remove(key);\n        if (v == null) return -1;\n        map.put(key, v); // used now: back to the end\n        return v;\n    }\n\n    void put(int key, int value) {\n        map.remove(key);\n        map.put(key, value);\n        if (map.size() > size) map.remove(new ArrayList<>(map.keySet()).get(0));\n    }\n}",
  "explanation": "A hash map finds the entry, a doubly linked list keeps the order. LinkedHashMap with access order does this; in an interview, say how you would build it yourself.\n\n**Time** O(1) per call, **space** O(size)."
}
