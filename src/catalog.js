/**
 * Product Catalog - Part 2
 *
 * Data model design (important for performance):
 *
 * We store products in TWO separate structures:
 *
 *   1. `productsMap`  → { id -> ProductSummary }
 *      Contains: id, name, sku, image_count, video_count, thumbnail_url, created_at
 *      Does NOT contain full URL arrays → stays small for list queries
 *
 *   2. `mediaMap`     → { id -> { image_urls: [], video_urls: [] } }
 *      Contains only the URL arrays, loaded ONLY for detail queries
 *
 * This way, GET /products (list) reads from productsMap only → fast, no URL bloat.
 * GET /products/:id   reads both → full detail.
 *
 * With PostgreSQL in production, this would be:
 *   - products table (no media columns)
 *   - product_media table (product_id FK, url, type: 'image'|'video', sort_order)
 *   - List query: SELECT id, name, sku, image_count, video_count FROM products
 *   - Detail query: JOIN with product_media WHERE product_id = ?
 */

// Simple ID counter — no external deps needed
let idCounter = 1;
function generateId() {
  return String(idCounter++).padStart(6, "0"); // e.g. "000001"
}

// Validation constants
const MAX_URL_LENGTH = 2048;
const MAX_URLS_PER_REQUEST = 20;

// In-memory stores
const productsMap = {};  // id → summary object
const skuIndex = {};     // sku → id  (for fast duplicate-SKU checks)
const mediaMap = {};     // id → { image_urls, video_urls }

// ─── Validation helpers ─────────────────────────────────────────────────────

function isValidUrl(str) {
  if (typeof str !== "string") return false;
  if (str.length > MAX_URL_LENGTH) return false;
  // Must start with http:// or https://
  try {
    const url = new URL(str);
    return url.protocol === "http:" || url.protocol === "https:";
  } catch {
    return false;
  }
}

function validateUrlArray(arr, fieldName) {
  if (!Array.isArray(arr)) return `${fieldName} must be an array`;
  if (arr.length > MAX_URLS_PER_REQUEST)
    return `${fieldName} exceeds max of ${MAX_URLS_PER_REQUEST} URLs per request`;
  for (const url of arr) {
    if (!isValidUrl(url))
      return `Invalid URL in ${fieldName}: "${url}" (must be http/https, max ${MAX_URL_LENGTH} chars)`;
  }
  return null; // no error
}

// ─── CRUD operations ─────────────────────────────────────────────────────────

/**
 * Create a new product.
 * Returns { product } on success or { error, status } on failure.
 */
function createProduct({ name, sku, image_urls = [], video_urls = [] }) {
  // Validate required fields
  if (!name || typeof name !== "string" || name.trim() === "")
    return { error: "name is required and must be a non-empty string", status: 400 };
  if (!sku || typeof sku !== "string" || sku.trim() === "")
    return { error: "sku is required and must be a non-empty string", status: 400 };

  // Validate URL arrays
  const imgError = validateUrlArray(image_urls, "image_urls");
  if (imgError) return { error: imgError, status: 400 };

  const vidError = validateUrlArray(video_urls, "video_urls");
  if (vidError) return { error: vidError, status: 400 };

  // Check for duplicate SKU
  if (skuIndex[sku.trim()]) {
    return { error: `SKU "${sku}" already exists`, status: 409 };
  }

  const id = generateId();
  const now = new Date().toISOString();

  // Store summary (no URL arrays here!)
  productsMap[id] = {
    id,
    name: name.trim(),
    sku: sku.trim(),
    image_count: image_urls.length,
    video_count: video_urls.length,
    thumbnail_url: image_urls[0] || null, // first image as thumbnail
    created_at: now,
  };

  // Store media separately
  mediaMap[id] = {
    image_urls: [...image_urls],
    video_urls: [...video_urls],
  };

  // Register SKU
  skuIndex[sku.trim()] = id;

  // Return full product (summary + media) for the 201 response
  return {
    product: { ...productsMap[id], ...mediaMap[id] },
  };
}

/**
 * List products with pagination.
 * Does NOT include image_urls / video_urls arrays → fast even with 1000s of products.
 */
function listProducts({ limit = 20, offset = 0 }) {
  const MAX_LIMIT = 100;

  // Coerce and clamp
  limit = Math.min(Math.max(parseInt(limit) || 20, 1), MAX_LIMIT);
  offset = Math.max(parseInt(offset) || 0, 0);

  const allIds = Object.keys(productsMap); // insertion order preserved in V8
  const total = allIds.length;
  const pageIds = allIds.slice(offset, offset + limit);

  // Return summaries only (no URL arrays!)
  const items = pageIds.map(id => productsMap[id]);

  return {
    items,
    pagination: {
      total,
      limit,
      offset,
      has_more: offset + limit < total,
    },
  };
}

/**
 * Get a single product with full media.
 * Returns { product } or { error, status }.
 */
function getProduct(id) {
  if (!productsMap[id]) {
    return { error: `Product with id "${id}" not found`, status: 404 };
  }
  return {
    product: { ...productsMap[id], ...mediaMap[id] },
  };
}

/**
 * Append media URLs to an existing product.
 * Returns { product } or { error, status }.
 */
function addMedia(id, { image_urls = [], video_urls = [] }) {
  if (!productsMap[id]) {
    return { error: `Product with id "${id}" not found`, status: 404 };
  }

  // At least one URL must be provided
  if (image_urls.length === 0 && video_urls.length === 0) {
    return { error: "At least one of image_urls or video_urls must be provided", status: 400 };
  }

  // Validate
  const imgError = validateUrlArray(image_urls, "image_urls");
  if (imgError) return { error: imgError, status: 400 };

  const vidError = validateUrlArray(video_urls, "video_urls");
  if (vidError) return { error: vidError, status: 400 };

  // Append
  mediaMap[id].image_urls.push(...image_urls);
  mediaMap[id].video_urls.push(...video_urls);

  // Update summary counts and thumbnail
  productsMap[id].image_count = mediaMap[id].image_urls.length;
  productsMap[id].video_count = mediaMap[id].video_urls.length;
  if (!productsMap[id].thumbnail_url && mediaMap[id].image_urls.length > 0) {
    productsMap[id].thumbnail_url = mediaMap[id].image_urls[0];
  }

  return {
    product: { ...productsMap[id], ...mediaMap[id] },
  };
}

// Optional: seed some sample products for demo/testing
function seedData() {
  const samples = [
    {
      name: "Wireless Headphones Pro",
      sku: "WHP-001",
      image_urls: [
        "https://cdn.example.com/products/whp-001/front.jpg",
        "https://cdn.example.com/products/whp-001/side.jpg",
      ],
      video_urls: ["https://cdn.example.com/products/whp-001/demo.mp4"],
    },
    {
      name: "Smart Watch Series X",
      sku: "SWX-002",
      image_urls: ["https://cdn.example.com/products/swx-002/main.jpg"],
      video_urls: [],
    },
    {
      name: "Bluetooth Speaker Mini",
      sku: "BSM-003",
      image_urls: [
        "https://cdn.example.com/products/bsm-003/top.jpg",
        "https://cdn.example.com/products/bsm-003/bottom.jpg",
      ],
      video_urls: ["https://cdn.example.com/products/bsm-003/unbox.mp4"],
    },
  ];

  for (const p of samples) createProduct(p);
  console.log(`✅ Seeded ${samples.length} sample products`);
}

module.exports = { createProduct, listProducts, getProduct, addMedia, seedData };
