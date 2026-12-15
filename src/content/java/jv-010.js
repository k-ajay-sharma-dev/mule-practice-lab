export default {
  "id": "jv-010",
  "category": "java",
  "title": "Smallest truck that delivers in time",
  "level": "INTERMEDIATE",
  "tags": [
    "Binary search"
  ],
  "estMinutes": 20,
  "description": "Parcels are loaded in order. Find the smallest truck capacity that ships all of them within the given number of days.\n\nExample: weights [1..10], days = 5 → 15\n\nWrite the code in the editor. It sits inside a class that already has `import java.util.*`.",
  "starterCode": "static int smallestCapacity(int[] weights, int days) {\n    // your code\n    return 0;\n}",
  "sample": {
    "name": "Sample",
    "run": "System.out.println(smallestCapacity(new int[] {1, 2, 3, 4, 5, 6, 7, 8, 9, 10}, 5));",
    "expected": "15\n"
  },
  "tests": [
    {
      "name": "One day",
      "run": "System.out.println(smallestCapacity(new int[] {3, 2, 2}, 1));",
      "expected": "7\n"
    },
    {
      "name": "A day each",
      "run": "System.out.println(smallestCapacity(new int[] {3, 2, 4}, 3));",
      "expected": "4\n"
    }
  ],
  "hints": [
    "If a capacity works, every bigger one works too. What can you search then?",
    "Binary search on the answer: between the heaviest parcel and the total weight, test a capacity by counting the days it needs."
  ],
  "solution": "static int smallestCapacity(int[] weights, int days) {\n    int lo = 0, hi = 0;\n    for (int w : weights) {\n        lo = Math.max(lo, w);\n        hi += w;\n    }\n    while (lo < hi) {\n        int cap = lo + (hi - lo) / 2, need = 1, load = 0;\n        for (int w : weights) {\n            if (load + w > cap) {\n                need++;\n                load = 0;\n            }\n            load += w;\n        }\n        if (need <= days) hi = cap;\n        else lo = cap + 1;\n    }\n    return lo;\n}",
  "explanation": "Binary search on the answer: between the heaviest parcel and the total weight, test a capacity by counting the days it needs.\n\n**Time** O(n log sum), **space** O(1)."
}
