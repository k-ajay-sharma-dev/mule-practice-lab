export default {
  "id": "jv-024",
  "category": "java",
  "title": "A thread-safe rate limiter",
  "level": "ADVANCED",
  "tags": [
    "Concurrency and design"
  ],
  "estMinutes": 30,
  "description": "Allow each client a number of calls, refilled at a steady rate. Several threads call it at once.\n\nExample: capacity 2, 1 token a second: two calls pass, the third is refused until a second passes\n\nWrite the code in the editor. It sits inside a class that already has `import java.util.*`.",
  "starterCode": "static class RateLimiter {\n    RateLimiter(int capacity, double perSecond) {\n    }\n\n    boolean allow(String client, long nowMillis) {\n        return false;\n    }\n}",
  "sample": {
    "name": "Sample",
    "run": "RateLimiter r = new RateLimiter(2, 1);\nSystem.out.println(r.allow(\"a\", 0) + \" \" + r.allow(\"a\", 0) + \" \" + r.allow(\"a\", 0));\nSystem.out.println(r.allow(\"a\", 1000));\nSystem.out.println(r.allow(\"b\", 0));",
    "expected": "true true false\ntrue\ntrue\n"
  },
  "tests": [
    {
      "name": "Never above the capacity",
      "run": "RateLimiter r = new RateLimiter(1, 1);\nSystem.out.println(r.allow(\"a\", 0));\nSystem.out.println(r.allow(\"a\", 60000) + \" \" + r.allow(\"a\", 60000));",
      "expected": "true\ntrue false\n"
    }
  ],
  "hints": [
    "Do not run a timer. Work out the tokens from the time that has passed when a call comes.",
    "Token bucket: keep the tokens and the last refill time per client. ConcurrentHashMap finds the bucket, synchronized protects it."
  ],
  "solution": "static class RateLimiter {\n    private static class Bucket {\n        double tokens;\n        long last;\n    }\n\n    private final Map<String, Bucket> buckets = new ConcurrentHashMap<>();\n    private final int capacity;\n    private final double perSecond;\n\n    RateLimiter(int capacity, double perSecond) {\n        this.capacity = capacity;\n        this.perSecond = perSecond;\n    }\n\n    boolean allow(String client, long nowMillis) {\n        Bucket b = buckets.computeIfAbsent(client, k -> {\n            Bucket fresh = new Bucket();\n            fresh.tokens = capacity;\n            fresh.last = nowMillis;\n            return fresh;\n        });\n        synchronized (b) {\n            b.tokens = Math.min(capacity, b.tokens + (nowMillis - b.last) / 1000.0 * perSecond);\n            b.last = nowMillis;\n            if (b.tokens < 1) return false;\n            b.tokens--;\n            return true;\n        }\n    }\n}",
  "explanation": "Token bucket: keep the tokens and the last refill time per client. ConcurrentHashMap finds the bucket, synchronized protects it.\n\n**Time** O(1) per call, **space** O(clients)."
}
