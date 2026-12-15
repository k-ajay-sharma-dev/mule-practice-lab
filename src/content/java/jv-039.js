export default {
  "id": "jv-039",
  "category": "java",
  "title": "Search a turned sorted array",
  "level": "INTERMEDIATE",
  "tags": [
    "Binary search"
  ],
  "estMinutes": 20,
  "description": "A sorted array without repeats was turned at an unknown place. Return the index of the target or -1, in O(log n).\n\nExample: [4,5,6,7,0,1,2], 0 → 4\n\nWrite the code in the editor. It sits inside a class that already has `import java.util.*`.",
  "starterCode": "static int searchTurned(int[] a, int target) {\n    // your code\n    return 0;\n}",
  "sample": {
    "name": "Sample",
    "run": "System.out.println(searchTurned(new int[] {4, 5, 6, 7, 0, 1, 2}, 0));",
    "expected": "4\n"
  },
  "tests": [
    {
      "name": "Another case",
      "run": "System.out.println(searchTurned(new int[] {4, 5, 6, 7, 0, 1, 2}, 3));",
      "expected": "-1\n"
    },
    {
      "name": "Edge case",
      "run": "System.out.println(searchTurned(new int[] {3, 1}, 1));",
      "expected": "1\n"
    }
  ],
  "hints": [
    "One half of any split is still in order.",
    "Find which half is sorted and check whether the target lies inside it; keep that half or the other."
  ],
  "solution": "static int searchTurned(int[] a, int target) {\n    int lo = 0, hi = a.length - 1;\n    while (lo <= hi) {\n        int mid = (lo + hi) / 2;\n        if (a[mid] == target) return mid;\n        if (a[lo] <= a[mid]) {\n            if (a[lo] <= target && target < a[mid]) hi = mid - 1;\n            else lo = mid + 1;\n        } else {\n            if (a[mid] < target && target <= a[hi]) lo = mid + 1;\n            else hi = mid - 1;\n        }\n    }\n    return -1;\n}",
  "explanation": "Find which half is sorted and check whether the target lies inside it; keep that half or the other.\n\n**Time** O(log n), **space** O(1)."
}
