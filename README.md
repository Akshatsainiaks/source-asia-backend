# Source Asia Backend Assignment

A Node.js HTTP service covering both required parts:

- **Part 1** — Rate-limited request API
- **Part 2** — Product catalog with media (images & videos)

> **AI tools used:** Claude (Anthropic) was used to assist with structuring the code and README. All logic, decisions, and explanations are my own.

---

## How to Run

### Requirements
- Node.js v18+ (tested on v22)
- npm

### Install & Start

```bash
npm install
node index.js
```

Server starts at **http://localhost:3000**

To use a different port:
```bash
PORT=8080 node index.js
```

On startup, 3 sample products are seeded automatically so you can test `GET /products` right away.

---

## Part 1 — Rate-Limited API

### Endpoints

---

#### `POST /request`

Accepts a user request. Limited to **5 requests per user per rolling 60-second window**.

**Request body:**
```json
{
  "user_id": "alice",
  "payload": { "any": "json value here" }
}
```

**Success — 201 Created:**
```json
{
  "status": "accepted",
  "user_id": "alice",
  "message": "Your request was accepted successfully.",
  "timestamp": "2025-01-15T10:30:00.000Z"
}
```

> **Why 201?** We chose `201 Created` because the request was accepted and registered — it creates a new entry in the user's rate-limit window. `200 OK` would also be acceptable; we document this choice here.

**Rate limit hit — 429 Too Many Requests:**
```json
{
  "error": "Rate limit exceeded",
  "message": "You have exceeded 5 requests per minute. Please try again in 58 second(s).",
  "retry_after_seconds": 58
}
```
Also sends the `Retry-After` header.

**Bad input — 400 Bad Request:**
```json
{ "error": "user_id is required" }
```

---

#### `GET /stats`

Returns statistics for all users seen so far.

**Response:**
```json
{
  "stats": {
    "alice": {
      "accepted_in_current_window": 3,
      "rejected_total": 2
    },
    "bob": {
      "accepted_in_current_window": 5,
      "rejected_total": 0
    }
  },
  "note": "accepted_in_current_window is for the rolling 60-second window. rejected_total is cumulative since server start."
}
```

**Schema explanation:**
| Field | Meaning |
|---|---|
| `accepted_in_current_window` | Requests accepted within the last 60 seconds (per user) |
| `rejected_total` | Cumulative count of rejected requests since server started (NOT per window) |

> **Why cumulative for rejected?** A per-window rejected count resets every minute, which hides abuse patterns. Cumulative is more useful for monitoring — you can always see total pressure on the rate limiter.

---

### Rate Limiting Design

**Approach used: Rolling 1-minute window**

Each user has an array of timestamps of their accepted requests. On every new request:

1. Timestamps older than 60 seconds are removed (they've "expired")
2. If the array length is ≥ 5 → reject with 429
3. Otherwise → add the current timestamp → accept

**Why rolling instead of fixed window?**
Fixed windows have an edge case: a user can make 5 requests at 0:59 and 5 more at 1:01, getting 10 requests in 2 seconds. Rolling windows prevent this.

**Concurrency safety:** Node.js is single-threaded. All JavaScript execution is synchronous within a single event loop tick, so there are no race conditions when multiple concurrent HTTP requests read/write the same in-memory objects. This is fundamentally safe — no mutex or lock is needed.

---

### Test with curl — Part 1

```bash
# Make 6 requests as alice — first 5 succeed, 6th is rejected
for i in 1 2 3 4 5 6; do
  echo "Request $i:"
  curl -s -X POST http://localhost:3000/request \
    -H "Content-Type: application/json" \
    -d '{"user_id": "alice", "payload": {"item": '$i'}}' | python3 -m json.tool
  echo ""
done

# Check stats
curl -s http://localhost:3000/stats | python3 -m json.tool

# Bad input examples
curl -s -X POST http://localhost:3000/request \
  -H "Content-Type: application/json" \
  -d '{"payload": "no user_id here"}'

curl -s -X POST http://localhost:3000/request \
  -H "Content-Type: application/json" \
  -d '{"user_id": "", "payload": "empty user_id"}'
```

---

### Production Limitations — Part 1

| Limitation | Explanation |
|---|---|
| **Single instance only** | Rate limit state lives in memory. If you run 2 instances of this server, a user could send 5 requests to instance A and 5 to instance B — 10 total, bypassing the limit. |
| **Restart loses state** | All timestamps and rejected counts reset when the server restarts. |
| **Memory grows with users** | Each new user_id adds an entry. No eviction policy — a flood of unique user IDs would grow memory indefinitely. |
| **Multi-instance fix** | Use Redis with atomic operations (e.g. `INCR` + `EXPIRE`, or a sorted set with timestamps). This gives all instances a shared counter. |

---

## Part 2 — Product Catalog

### Endpoints

---

#### `POST /products`

Create a new product.

**Request body:**
```json
{
  "name": "Wireless Headphones Pro",
  "sku": "WHP-001",
  "image_urls": [
    "https://cdn.example.com/products/whp-001/front.jpg",
    "https://cdn.example.com/products/whp-001/side.jpg"
  ],
  "video_urls": [
    "https://cdn.example.com/products/whp-001/demo.mp4"
  ]
}
```

- `name` and `sku` are required, non-empty strings
- `image_urls` and `video_urls` are optional arrays (default: empty)

**Success — 201 Created:**
```json
{
  "product": {
    "id": "000001",
    "name": "Wireless Headphones Pro",
    "sku": "WHP-001",
    "image_count": 2,
    "video_count": 1,
    "thumbnail_url": "https://cdn.example.com/products/whp-001/front.jpg",
    "created_at": "2025-01-15T10:30:00.000Z",
    "image_urls": ["https://cdn.example.com/products/whp-001/front.jpg", "..."],
    "video_urls": ["https://cdn.example.com/products/whp-001/demo.mp4"]
  }
}
```

**Duplicate SKU — 409 Conflict:**
```json
{ "error": "SKU \"WHP-001\" already exists" }
```

> **Why 409 and not 400?** `409 Conflict` is the standard HTTP code for "the request is valid but conflicts with current server state." The input is fine — the problem is the duplicate. `400` would imply the request itself is malformed.

**Validation error — 400 Bad Request:**
```json
{ "error": "Invalid URL in image_urls: \"not-a-url\" (must be http/https, max 2048 chars)" }
```

---

#### `GET /products`

List products for a grid/index page. **Does not include full URL arrays** — only counts and a thumbnail.

**Query parameters:**
| Param | Default | Max | Description |
|---|---|---|---|
| `limit` | 20 | 100 | Number of products per page |
| `offset` | 0 | — | Skip this many products |

**Response:**
```json
{
  "items": [
    {
      "id": "000001",
      "name": "Wireless Headphones Pro",
      "sku": "WHP-001",
      "image_count": 2,
      "video_count": 1,
      "thumbnail_url": "https://cdn.example.com/products/whp-001/front.jpg",
      "created_at": "2025-01-15T10:30:00.000Z"
    }
  ],
  "pagination": {
    "total": 150,
    "limit": 20,
    "offset": 0,
    "has_more": true
  }
}
```

Notice: **no `image_urls` or `video_urls`** in list items — this is intentional (see Data Model section below).

---

#### `GET /products/:id`

Get a single product with all media.

**Success — 200 OK:**
```json
{
  "product": {
    "id": "000001",
    "name": "Wireless Headphones Pro",
    "sku": "WHP-001",
    "image_count": 2,
    "video_count": 1,
    "thumbnail_url": "https://cdn.example.com/products/whp-001/front.jpg",
    "created_at": "2025-01-15T10:30:00.000Z",
    "image_urls": [
      "https://cdn.example.com/products/whp-001/front.jpg",
      "https://cdn.example.com/products/whp-001/side.jpg"
    ],
    "video_urls": [
      "https://cdn.example.com/products/whp-001/demo.mp4"
    ]
  }
}
```

**Not found — 404:**
```json
{ "error": "Product with id \"999\" not found" }
```

---

#### `POST /products/:id/media`

Append more URLs to an existing product.

**Request body:**
```json
{
  "image_urls": ["https://cdn.example.com/products/whp-001/back.jpg"],
  "video_urls": []
}
```

At least one of `image_urls` or `video_urls` must be present and non-empty.

**Success — 200 OK:** Returns the updated full product (same shape as GET /products/:id).

---

### Validation Rules

| Rule | Detail |
|---|---|
| Required fields | `name` and `sku` must be non-empty strings |
| URL format | Must start with `http://` or `https://`. Must be a valid URL. |
| URL max length | 2048 characters (same as browser address bar limit) |
| Max URLs per request | 20 per array (`image_urls` or `video_urls`) |
| Unique SKU | Rejected with 409 on create if SKU already exists |

---

### Data Model & Performance Design

This is the most important design decision in Part 2.

**The problem:** With 1,000 products × 10 images each = 10,000 URLs stored. `GET /products?limit=20` should only return 20 products' worth of data — not all 10,000 URLs.

**Our solution: Two separate in-memory stores**

```
productsMap  (used by list queries)
  {
    "000001": {
      id, name, sku,
      image_count: 10,   ← just a number
      video_count: 2,    ← just a number
      thumbnail_url: "https://...",   ← just the first image
      created_at: "..."
    }
  }

mediaMap  (used ONLY by detail queries)
  {
    "000001": {
      image_urls: ["url1", "url2", ..., "url10"],
      video_urls: ["vid1", "vid2"]
    }
  }
```

**List query:** reads only from `productsMap` → always small, regardless of how many URLs are stored.

**Detail query:** reads from both `productsMap` + `mediaMap` → gets full data for one product.

This separation means `GET /products?limit=20` with 1,000 products and 10,000 URLs stored will only serialize 20 summary objects — never touching the URL arrays.

---

### What Would Change with PostgreSQL + CDN

| Concern | In-memory (now) | PostgreSQL + CDN (production) |
|---|---|---|
| Products table | JS object | `products` table: id, name, sku, created_at |
| Media storage | Separate JS object | `product_media` table: id, product_id (FK), url, type ('image'\|'video'), sort_order |
| List query | Slice productsMap | `SELECT id, name, sku, image_count, video_count FROM products LIMIT ? OFFSET ?` using a materialized count column or a subquery |
| Detail query | Merge two objects | `SELECT * FROM products p JOIN product_media m ON m.product_id = p.id WHERE p.id = ?` |
| URL storage | Plain strings | URLs pointing to CDN (S3 + CloudFront etc). Files uploaded separately via presigned URLs |
| Pagination | Array slice | SQL `LIMIT` / `OFFSET`, or cursor-based pagination for large datasets |
| Concurrency | Safe (single thread) | Transactions + FK constraints for consistency |

---

### Test with curl — Part 2

```bash
# Create a product
curl -s -X POST http://localhost:3000/products \
  -H "Content-Type: application/json" \
  -d '{
    "name": "Widget A",
    "sku": "SKU-001",
    "image_urls": [
      "https://cdn.example.com/products/sku-001/img-1.jpg",
      "https://cdn.example.com/products/sku-001/img-2.jpg"
    ],
    "video_urls": [
      "https://cdn.example.com/products/sku-001/demo.mp4"
    ]
  }' | python3 -m json.tool

# Try duplicate SKU (should be 409)
curl -s -X POST http://localhost:3000/products \
  -H "Content-Type: application/json" \
  -d '{"name": "Another", "sku": "SKU-001"}' | python3 -m json.tool

# List products (no URL arrays in response)
curl -s "http://localhost:3000/products?limit=5&offset=0" | python3 -m json.tool

# Get detail for product ID 000001 (seeded on startup)
curl -s http://localhost:3000/products/000001 | python3 -m json.tool

# Add more media to a product
curl -s -X POST http://localhost:3000/products/000001/media \
  -H "Content-Type: application/json" \
  -d '{"image_urls": ["https://cdn.example.com/extra-angle.jpg"]}' | python3 -m json.tool

# Validation error — invalid URL
curl -s -X POST http://localhost:3000/products \
  -H "Content-Type: application/json" \
  -d '{"name": "Bad", "sku": "SKU-999", "image_urls": ["not-a-url"]}' | python3 -m json.tool

# 404 — product not found
curl -s http://localhost:3000/products/does-not-exist | python3 -m json.tool
```

---

## Project Structure

```
source-asia-backend/
├── index.js          # Express server — all routes
├── src/
│   ├── rateLimiter.js  # Part 1: rolling window logic, stats
│   └── catalog.js      # Part 2: product store, media store, validation
├── package.json
└── README.md
```

No database, no external services — runs entirely in memory.
