export default {
  "id": "jv-050",
  "category": "java",
  "title": "All orders of the numbers",
  "level": "INTERMEDIATE",
  "tags": [
    "Backtracking"
  ],
  "estMinutes": 20,
  "description": "Return every order of the numbers. Try them in the order they are given.\n\nExample: [1,2,3] → 6 lists\n\nWrite the code in the editor. It sits inside a class that already has `import java.util.*`.",
  "starterCode": "static List<List<Integer>> orders(int[] nums) {\n    // your code\n    return new ArrayList<>();\n}",
  "sample": {
    "name": "Sample",
    "run": "System.out.println(orders(new int[] {1, 2, 3}));",
    "expected": "[[1, 2, 3], [1, 3, 2], [2, 1, 3], [2, 3, 1], [3, 1, 2], [3, 2, 1]]\n"
  },
  "tests": [
    {
      "name": "Another case",
      "run": "System.out.println(orders(new int[] {7}));",
      "expected": "[[7]]\n"
    }
  ],
  "hints": [
    "Choose the first place, then the rest.",
    "Pick each unused number in turn, go deeper, take it back."
  ],
  "solution": "static List<List<Integer>> orders(int[] nums) {\n    List<List<Integer>> out = new ArrayList<>();\n    build(nums, new boolean[nums.length], new ArrayList<>(), out);\n    return out;\n}\n\nstatic void build(int[] nums, boolean[] used, List<Integer> now, List<List<Integer>> out) {\n    if (now.size() == nums.length) {\n        out.add(new ArrayList<>(now));\n        return;\n    }\n    for (int i = 0; i < nums.length; i++) {\n        if (used[i]) continue;\n        used[i] = true;\n        now.add(nums[i]);\n        build(nums, used, now, out);\n        now.remove(now.size() - 1);\n        used[i] = false;\n    }\n}",
  "explanation": "Pick each unused number in turn, go deeper, take it back.\n\n**Time** O(n × n!), **space** O(n)."
}
