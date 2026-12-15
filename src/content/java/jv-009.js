export default {
  "id": "jv-009",
  "category": "java",
  "title": "Find a value in a sorted array",
  "level": "BEGINNER",
  "tags": [
    "Binary search"
  ],
  "estMinutes": 10,
  "description": "Return the index of the target, or -1.\n\nExample: [-1,0,3,5,9,12], target = 9 → 4\n\nWrite the code in the editor. It sits inside a class that already has `import java.util.*`.",
  "starterCode": "static int search(int[] a, int target) {\n    // your code\n    return -1;\n}",
  "sample": {
    "name": "Sample",
    "run": "System.out.println(search(new int[] {-1, 0, 3, 5, 9, 12}, 9));",
    "expected": "4\n"
  },
  "tests": [
    {
      "name": "Missing",
      "run": "System.out.println(search(new int[] {1}, 2));",
      "expected": "-1\n"
    },
    {
      "name": "First and last",
      "run": "System.out.println(search(new int[] {2, 4, 6}, 2));\nSystem.out.println(search(new int[] {2, 4, 6}, 6));",
      "expected": "0\n2\n"
    }
  ],
  "hints": [
    "Each comparison should throw away half of what is left.",
    "Keep low and high. Look at the middle and keep the half that can hold the target. low + (high - low) / 2 cannot overflow."
  ],
  "solution": "static int search(int[] a, int target) {\n    int lo = 0, hi = a.length - 1;\n    while (lo <= hi) {\n        int mid = lo + (hi - lo) / 2;\n        if (a[mid] == target) return mid;\n        if (a[mid] < target) lo = mid + 1;\n        else hi = mid - 1;\n    }\n    return -1;\n}",
  "explanation": "Keep low and high. Look at the middle and keep the half that can hold the target. low + (high - low) / 2 cannot overflow.\n\n**Time** O(log n), **space** O(1)."
}
