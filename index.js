/**
 * Source Asia Backend Assignment
 * ================================
 * Part 1: Rate-limited API  → POST /request, GET /stats
 * Part 2: Product Catalog   → POST /products, GET /products, GET /products/:id, POST /products/:id/media
 *
 * Run: node index.js
 * Port: 3000 (override with PORT env var)
 */

const express = require("express");
const { tryRequest, getStats } = require("./src/rateLimiter");
const {
  createProduct,
  listProducts,
  getProduct,
  addMedia,
  seedData,
} = require("./src/catalog");

const app = express();
const PORT = process.env.PORT || 3000;

// Parse JSON bodies. If body is invalid JSON → Express returns 400 automatically.
app.use(express.json());

// ─────────────────────────────────────────────────────────────────────────────
// PART 1 — Rate-Limited API
// ─────────────────────────────────────────────────────────────────────────────

/**
 * POST /request
 *
 * Body: { "user_id": "string", "payload": <any JSON> }
 * Success: 201 Created  (we chose 201 to signal "resource/request was accepted")
 * Rate limited: 429 Too Many Requests
 * Bad input: 400 Bad Request
 */
app.post("/request", (req, res) => {
  const body = req.body;

  // Validate: must be an object (not array, null, etc.)
  if (!body || typeof body !== "object" || Array.isArray(body)) {
    return res.status(400).json({ error: "Request body must be a JSON object" });
  }

  const { user_id, payload } = body;

  // Validate user_id
  if (user_id === undefined || user_id === null) {
    return res.status(400).json({ error: "user_id is required" });
  }
  if (typeof user_id !== "string" || user_id.trim() === "") {
    return res.status(400).json({ error: "user_id must be a non-empty string" });
  }

  // Validate payload (required, but can be any JSON value including 0, false, "")
  if (payload === undefined) {
    return res.status(400).json({ error: "payload is required" });
  }

  // Try to accept the request through the rate limiter
  const result = tryRequest(user_id.trim());

  if (!result.accepted) {
    const retryAfterSeconds = Math.ceil(result.retryAfterMs / 1000);
    return res
      .status(429)
      .set("Retry-After", String(retryAfterSeconds))
      .json({
        error: "Rate limit exceeded",
        message: `You have exceeded 5 requests per minute. Please try again in ${retryAfterSeconds} second(s).`,
        retry_after_seconds: retryAfterSeconds,
      });
  }

  // Accepted!
  return res.status(201).json({
    status: "accepted",
    user_id: user_id.trim(),
    message: "Your request was accepted successfully.",
    timestamp: new Date().toISOString(),
  });
});

/**
 * GET /stats
 *
 * Returns per-user stats:
 *   - accepted_in_current_window: how many requests accepted in the last 60s
 *   - rejected_total: cumulative rejections since server started
 */
app.get("/stats", (req, res) => {
  const stats = getStats();

  return res.status(200).json({
    stats,
    note: "accepted_in_current_window is for the rolling 60-second window. rejected_total is cumulative since server start.",
  });
});

// ─────────────────────────────────────────────────────────────────────────────
// PART 2 — Product Catalog
// ─────────────────────────────────────────────────────────────────────────────

/**
 * POST /products
 * Create a new product with optional media URLs.
 */
app.post("/products", (req, res) => {
  const body = req.body;

  if (!body || typeof body !== "object" || Array.isArray(body)) {
    return res.status(400).json({ error: "Request body must be a JSON object" });
  }

  const result = createProduct(body);

  if (result.error) {
    return res.status(result.status).json({ error: result.error });
  }

  return res.status(201).json({ product: result.product });
});

/**
 * GET /products
 * List products (paginated). Does NOT return full URL arrays — only counts + thumbnail.
 *
 * Query params:
 *   limit  (default: 20, max: 100)
 *   offset (default: 0)
 */
app.get("/products", (req, res) => {
  const { limit, offset } = req.query;
  const result = listProducts({ limit, offset });
  return res.status(200).json(result);
});

/**
 * GET /products/:id
 * Get a single product with FULL image_urls and video_urls arrays.
 */
app.get("/products/:id", (req, res) => {
  const result = getProduct(req.params.id);

  if (result.error) {
    return res.status(result.status).json({ error: result.error });
  }

  return res.status(200).json({ product: result.product });
});

/**
 * POST /products/:id/media
 * Append more media URLs to an existing product.
 *
 * Body: { "image_urls": [...], "video_urls": [...] }
 * At least one must be provided and non-empty.
 */
app.post("/products/:id/media", (req, res) => {
  const body = req.body;

  if (!body || typeof body !== "object" || Array.isArray(body)) {
    return res.status(400).json({ error: "Request body must be a JSON object" });
  }

  const result = addMedia(req.params.id, {
    image_urls: body.image_urls || [],
    video_urls: body.video_urls || [],
  });

  if (result.error) {
    return res.status(result.status).json({ error: result.error });
  }

  return res.status(200).json({ product: result.product });
});

// ─────────────────────────────────────────────────────────────────────────────
// 404 catch-all for unknown routes
// ─────────────────────────────────────────────────────────────────────────────
app.use((req, res) => {
  res.status(404).json({ error: `Route ${req.method} ${req.path} not found` });
});

// ─────────────────────────────────────────────────────────────────────────────
// Start server
// ─────────────────────────────────────────────────────────────────────────────
app.listen(PORT, () => {
  console.log(`\n🚀 Server running at http://localhost:${PORT}`);
  console.log(`\nPart 1 endpoints:`);
  console.log(`  POST http://localhost:${PORT}/request`);
  console.log(`  GET  http://localhost:${PORT}/stats`);
  console.log(`\nPart 2 endpoints:`);
  console.log(`  POST http://localhost:${PORT}/products`);
  console.log(`  GET  http://localhost:${PORT}/products`);
  console.log(`  GET  http://localhost:${PORT}/products/:id`);
  console.log(`  POST http://localhost:${PORT}/products/:id/media`);

  // Seed some demo products so you can test GET /products right away
  seedData();
});
