export default {
  "id": "jv-040",
  "category": "java",
  "title": "The smallest value of a turned array",
  "level": "INTERMEDIATE",
  "tags": [
    "Binary search"
  ],
  "estMinutes": 20,
  "description": "A sorted array without repeats was turned. Return its smallest value in O(log n).\n\nExample: [3,4,5,1,2] → 1\n\nWrite the code in the editor. It sits inside a class that already has `import java.util.*`.",
  "starterCode": "static int smallest(int[] a) {\n    // your code\n    return 0;\n}",
  "sample": {
    "name": "Sample",
    "run": "System.out.println(smallest(new int[] {3, 4, 5, 1, 2}));",
    "expected": "1\n"
  },
  "tests": [
    {
      "name": "Another case",
      "run": "System.out.println(smallest(new int[] {1, 2, 3}));",
      "expected": "1\n"
    },
    {
      "name": "Edge case",
      "run": "System.out.println(smallest(new int[] {2, 1}));",
      "expected": "1\n"
    }
  ],
  "hints": [
    "Compare the middle with the right end.",
    "If the middle is bigger than the right end, the smallest is right of it, else it is here or left."
  ],
  "solution": "static int smallest(int[] a) {\n    int lo = 0, hi = a.length - 1;\n    while (lo < hi) {\n        int mid = (lo + hi) / 2;\n        if (a[mid] > a[hi]) lo = mid + 1;\n        else hi = mid;\n    }\n    return a[lo];\n}",
  "explanation": "If the middle is bigger than the right end, the smallest is right of it, else it is here or left.\n\n**Time** O(log n), **space** O(1)."
}
