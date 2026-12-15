export default {
  "id": "jv-042",
  "category": "java",
  "title": "The kth largest number",
  "level": "INTERMEDIATE",
  "tags": [
    "Heaps"
  ],
  "estMinutes": 20,
  "description": "Return the kth largest value of the array (the 1st is the largest).\n\nExample: [3,2,1,5,6,4], k = 2 → 5\n\nWrite the code in the editor. It sits inside a class that already has `import java.util.*`.",
  "starterCode": "static int kthLargest(int[] nums, int k) {\n    // your code\n    return 0;\n}",
  "sample": {
    "name": "Sample",
    "run": "System.out.println(kthLargest(new int[] {3, 2, 1, 5, 6, 4}, 2));",
    "expected": "5\n"
  },
  "tests": [
    {
      "name": "Another case",
      "run": "System.out.println(kthLargest(new int[] {3, 2, 3, 1, 2, 4, 5, 5, 6}, 4));",
      "expected": "4\n"
    },
    {
      "name": "Edge case",
      "run": "System.out.println(kthLargest(new int[] {1}, 1));",
      "expected": "1\n"
    }
  ],
  "hints": [
    "You only need to keep k numbers.",
    "A min-heap of size k: after all numbers its top is the kth largest."
  ],
  "solution": "static int kthLargest(int[] nums, int k) {\n    PriorityQueue<Integer> heap = new PriorityQueue<>();\n    for (int n : nums) {\n        heap.add(n);\n        if (heap.size() > k) heap.poll();\n    }\n    return heap.peek();\n}",
  "explanation": "A min-heap of size k: after all numbers its top is the kth largest.\n\n**Time** O(n log k), **space** O(k)."
}
