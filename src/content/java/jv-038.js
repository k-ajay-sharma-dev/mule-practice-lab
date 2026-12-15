export default {
  "id": "jv-038",
  "category": "java",
  "title": "Where should the value go?",
  "level": "BEGINNER",
  "tags": [
    "Binary search"
  ],
  "estMinutes": 10,
  "description": "The array is sorted without repeats. Return the index of the target, or where it would be inserted.\n\nExample: [1,3,5,6], 2 → 1\n\nWrite the code in the editor. It sits inside a class that already has `import java.util.*`.",
  "starterCode": "static int insertPosition(int[] a, int target) {\n    // your code\n    return 0;\n}",
  "sample": {
    "name": "Sample",
    "run": "System.out.println(insertPosition(new int[] {1, 3, 5, 6}, 2));",
    "expected": "1\n"
  },
  "tests": [
    {
      "name": "Another case",
      "run": "System.out.println(insertPosition(new int[] {1, 3, 5, 6}, 7));",
      "expected": "4\n"
    },
    {
      "name": "Edge case",
      "run": "System.out.println(insertPosition(new int[] {1, 3, 5, 6}, 5));",
      "expected": "2\n"
    }
  ],
  "hints": [
    "What does low point at when the search ends?",
    "A normal binary search: when the value is missing, low ends at its place."
  ],
  "solution": "static int insertPosition(int[] a, int target) {\n    int lo = 0, hi = a.length;\n    while (lo < hi) {\n        int mid = lo + (hi - lo) / 2;\n        if (a[mid] < target) lo = mid + 1;\n        else hi = mid;\n    }\n    return lo;\n}",
  "explanation": "A normal binary search: when the value is missing, low ends at its place.\n\n**Time** O(log n), **space** O(1)."
}
