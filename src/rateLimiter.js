/**
 * Rate Limiter - Part 1
 *
 * Strategy: Rolling 1-minute window per user.
 * We keep an array of timestamps for each user.
 * On every request, we:
 *   1. Remove timestamps older than 60 seconds
 *   2. Check if count >= 5 → reject (429)
 *   3. Otherwise add current timestamp → accept
 *
 * "Concurrency safe" in Node.js: Node is single-threaded,
 * so synchronous operations on shared objects are safe by default.
 * No mutex/lock needed here unlike Go or Java.
 */

const WINDOW_MS = 60 * 1000; // 1 minute in milliseconds
const MAX_REQUESTS = 5;       // max accepted requests per window

// In-memory store: { userId -> { accepted: [timestamps], rejected: number } }
const userStore = {};

/**
 * Try to accept a request for a given userId.
 * Returns { accepted: true } or { accepted: false, retryAfterMs: number }
 */
function tryRequest(userId) {
  const now = Date.now();

  // First time we see this user → create their record
  if (!userStore[userId]) {
    userStore[userId] = {
      timestamps: [],   // timestamps of accepted requests in current window
      rejected: 0,      // cumulative rejected count (across all windows)
    };
  }

  const user = userStore[userId];

  // Remove timestamps outside the rolling window
  user.timestamps = user.timestamps.filter(ts => now - ts < WINDOW_MS);

  if (user.timestamps.length >= MAX_REQUESTS) {
    // Rate limit hit!
    user.rejected += 1;

    // Tell caller how long to wait (oldest request + 60s - now)
    const oldestTs = user.timestamps[0];
    const retryAfterMs = WINDOW_MS - (now - oldestTs);

    return { accepted: false, retryAfterMs };
  }

  // All good — record this accepted request
  user.timestamps.push(now);
  return { accepted: true };
}

/**
 * Get stats for all users (or a specific user).
 * acceptedInWindow = requests accepted in the CURRENT rolling window.
 * rejectedTotal    = cumulative rejected count since server started.
 */
function getStats() {
  const now = Date.now();
  const stats = {};

  for (const [userId, data] of Object.entries(userStore)) {
    // Compute current window count without modifying state
    const windowTimestamps = data.timestamps.filter(ts => now - ts < WINDOW_MS);

    stats[userId] = {
      accepted_in_current_window: windowTimestamps.length,
      rejected_total: data.rejected,
    };
  }

  return stats;
}

module.exports = { tryRequest, getStats };
