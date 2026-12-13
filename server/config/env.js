const DEV_FALLBACK_SECRET = 'thiran_sece_2026_sudoku_secret_key';

function validateEnv() {
  const isProd = process.env.NODE_ENV === 'production';
  const errors = [];

  if (isProd) {
    if (!process.env.MONGODB_URI || !process.env.MONGODB_URI.trim()) {
      errors.push('MONGODB_URI is required in production.');
    }
    if (!process.env.JWT_SECRET || process.env.JWT_SECRET === DEV_FALLBACK_SECRET || process.env.JWT_SECRET.length < 16) {
      errors.push('JWT_SECRET must be set to a strong secret (>= 16 chars) in production.');
    }
    if (!process.env.CORS_ORIGIN || !process.env.CORS_ORIGIN.trim()) {
      errors.push('CORS_ORIGIN must be explicitly configured in production.');
    }
  }

  if (errors.length > 0) {
    throw new Error(`Environment validation failed:\n- ${errors.join('\n- ')}`);
  }

  return {
    isProd,
    port: Number(process.env.PORT) || 5000,
    jwtSecret: process.env.JWT_SECRET || DEV_FALLBACK_SECRET,
    trustProxy: process.env.TRUST_PROXY === '1' || isProd,
    sslKeyPath: process.env.SSL_KEY_PATH || '',
    sslCertPath: process.env.SSL_CERT_PATH || '',
  };
}

module.exports = { validateEnv, DEV_FALLBACK_SECRET };
