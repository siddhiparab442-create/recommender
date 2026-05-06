/**
 * ProductMind — Node.js Middleware Server
 * Sits between the frontend and Python Flask API
 * Handles: caching, rate limiting, CORS, request logging
 */

const express    = require("express");
const axios      = require("axios");
const cors       = require("cors");
const rateLimit  = require("express-rate-limit");
const NodeCache  = require("node-cache");
const morgan     = require("morgan");
const path       = require("path");

const app   = express();
const cache = new NodeCache({ stdTTL: 120 }); // 2-minute cache

const PYTHON_API = process.env.PYTHON_API_URL || "http://localhost:5000";
const PORT       = process.env.PORT || 3000;

// ─── Middleware ───────────────────────────────────────────────────────────────
app.use(cors({ origin: "*" })); // Allow all origins for local development
app.use(express.json());
app.use(morgan("dev")); // Request logging

// Serve static frontend files
app.use(express.static(path.join(__dirname, "public")));

// Rate limiting — 100 requests per 15 minutes per IP
const limiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 100,
  message: { error: "Too many requests. Please try again later." },
});
app.use("/api", limiter);

// ─── Cache Middleware ─────────────────────────────────────────────────────────
function cacheMiddleware(req, res, next) {
  const key = `${req.path}?${JSON.stringify(req.query)}`;
  const cached = cache.get(key);
  if (cached) {
    console.log(`[CACHE HIT] ${key}`);
    return res.json(cached);
  }
  res.sendResponse = res.json.bind(res);
  res.json = (body) => {
    cache.set(key, body);
    res.sendResponse(body);
  };
  next();
}

// ─── Routes ───────────────────────────────────────────────────────────────────

/**
 * GET /api/recommend?category=electronics&sort=score&top_n=6
 * Proxies to Python Flask /api/recommend with caching
 */
app.get("/api/recommend", cacheMiddleware, async (req, res) => {
  const { category = "electronics", sort = "score", top_n = 6 } = req.query;

  const validCategories = ["electronics", "fashion", "books", "home", "sports", "beauty"];
  if (!validCategories.includes(category)) {
    return res.status(400).json({ error: "Invalid category." });
  }

  try {
    const response = await axios.get(`${PYTHON_API}/api/recommend`, {
      params: { category, sort, top_n },
      timeout: 8000,
    });
    return res.json(response.data);
  } catch (err) {
    console.error("[PROXY ERROR]", err.message);
    return res.status(502).json({ error: "Recommender service unavailable." });
  }
});

/**
 * GET /api/similar/:productId
 * Proxies to Python Flask /api/similar/:id
 */
app.get("/api/similar/:productId", cacheMiddleware, async (req, res) => {
  const { productId } = req.params;
  const { top_n = 5 } = req.query;

  if (isNaN(productId)) {
    return res.status(400).json({ error: "Invalid product ID." });
  }

  try {
    const response = await axios.get(`${PYTHON_API}/api/similar/${productId}`, {
      params: { top_n },
      timeout: 8000,
    });
    return res.json(response.data);
  } catch (err) {
    if (err.response && err.response.status === 404) {
      return res.status(404).json({ error: "Product not found." });
    }
    return res.status(502).json({ error: "Recommender service unavailable." });
  }
});

/**
 * GET /api/categories
 * Returns all available product categories
 */
app.get("/api/categories", cacheMiddleware, async (req, res) => {
  try {
    const response = await axios.get(`${PYTHON_API}/api/categories`, { timeout: 5000 });
    return res.json(response.data);
  } catch (err) {
    return res.status(502).json({ error: "Could not fetch categories." });
  }
});

/**
 * GET /api/products
 * Returns all products (with optional query param filtering)
 */
app.get("/api/products", cacheMiddleware, async (req, res) => {
  try {
    const response = await axios.get(`${PYTHON_API}/api/products`, { timeout: 5000 });
    return res.json(response.data);
  } catch (err) {
    return res.status(502).json({ error: "Could not fetch products." });
  }
});

/**
 * GET /api/health — Health check
 */
app.get("/api/health", async (req, res) => {
  try {
    const py = await axios.get(`${PYTHON_API}/`, { timeout: 3000 });
    return res.json({
      node: "healthy",
      python: py.status === 200 ? "healthy" : "degraded",
      cache_stats: cache.getStats(),
    });
  } catch {
    return res.json({ node: "healthy", python: "unreachable" });
  }
});

// ─── Catch-all: serve index.html for SPA ─────────────────────────────────────
app.get("*", (req, res) => {
  res.sendFile(path.join(__dirname, "public", "index.html"));
});

// ─── Start ────────────────────────────────────────────────────────────────────
app.listen(PORT, () => {
  console.log(`\n🟩 Node.js middleware running on http://localhost:${PORT}`);
  console.log(`   Proxying to Python API at: ${PYTHON_API}\n`);
});

module.exports = app;
