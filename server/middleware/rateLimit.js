/**
 * In-memory sliding-window rate limiter middleware.
 */
function createRateLimiter({ windowMs = 60_000, max = 120, message = 'Too many requests, please try again later.' } = {}) {
  const hits = new Map();

  // Periodic cleanup to prevent memory growth
  const cleanup = setInterval(() => {
    const now = Date.now();
    for (const [key, timestamps] of hits.entries()) {
      const valid = timestamps.filter((t) => now - t < windowMs);
      if (valid.length === 0) hits.delete(key);
      else hits.set(key, valid);
    }
  }, Math.max(30_000, windowMs));
  if (cleanup.unref) cleanup.unref();

  return (req, res, next) => {
    const key = req.ip || req.socket?.remoteAddress || 'unknown';
    const now = Date.now();
    const prev = hits.get(key) || [];
    const recent = prev.filter((t) => now - t < windowMs);

    if (recent.length >= max) {
      return res.status(429).json({ error: message });
    }

    recent.push(now);
    hits.set(key, recent);
    return next();
  };
}

module.exports = { createRateLimiter };
