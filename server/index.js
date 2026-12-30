require('dotenv').config();
const fs = require('fs');
const http = require('http');
const https = require('https');
const path = require('path');
const express = require('express');
const cors = require('cors');
const helmet = require('helmet');
const morgan = require('morgan');
const bcrypt = require('bcryptjs');

const { validateEnv } = require('./config/env');
const { connectDB, getDbMode, getDbHealth } = require('./config/db');
const dal = require('./services/dal');
const { requireAuth } = require('./middleware/auth');
const { createRateLimiter } = require('./middleware/rateLimit');

const authRoutes = require('./routes/auth');
const questionRoutes = require('./routes/questions');
const participantRoutes = require('./routes/participants');
const submissionRoutes = require('./routes/submissions');
const evaluationRoutes = require('./routes/evaluations');
const settingsRoutes = require('./routes/settings');
const sessionRoutes = require('./routes/sessions');
const distributionRoutes = require('./routes/distributions');
const backupRoutes = require('./routes/backup');
const verificationRoutes = require('./routes/verification');
const userRoutes = require('./routes/users');
const migrationRoutes = require('./routes/migration');
const cleanupRoutes = require('./routes/cleanup');
const ocrRoutes = require('./routes/ocr');
const round3Routes = require('./routes/round3');

const envConfig = validateEnv();
const app = express();
const PORT = envConfig.port;
const isProd = envConfig.isProd;

if (envConfig.trustProxy) {
  app.set('trust proxy', 1);
}

const allowedOrigins = (process.env.CORS_ORIGIN || '')
  .split(',')
  .map((s) => s.trim())
  .filter(Boolean);

app.use(helmet({ crossOriginResourcePolicy: false }));
app.use(
  cors({
    origin: (origin, cb) => {
      if (!origin) return cb(null, true);
      if (!isProd && allowedOrigins.length === 0) return cb(null, true);
      if (allowedOrigins.includes(origin)) return cb(null, true);
      return cb(new Error('CORS origin not allowed'));
    },
    credentials: true,
  })
);
app.use(morgan(isProd ? 'combined' : 'dev'));
app.use(express.json({ limit: '15mb' }));

// Rate limiters
const apiLimiter = createRateLimiter({ windowMs: 60_000, max: 300 });
const loginLimiter = createRateLimiter({
  windowMs: 15 * 60_000,
  max: 20,
  message: 'Too many login attempts. Please wait 15 minutes.',
});

app.use('/api', apiLimiter);
app.use('/api/auth/login', loginLimiter);

// Protect uploaded answer-sheet images
app.use(
  '/uploads',
  requireAuth,
  (_req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    next();
  },
  express.static(path.join(__dirname, 'uploads'))
);

app.get('/api/health', (_req, res) => {
  const db = getDbHealth();
  const healthy = db.mode === 'local-json' || db.status === 'connected';
  res.status(healthy ? 200 : 503).json({
    status: healthy ? 'ok' : 'degraded',
    service: 'THIRAN Sudoku Competition API',
    environment: isProd ? 'production' : 'development',
    dbMode: getDbMode(),
    dbStatus: db.status,
    uptimeSeconds: Math.round(process.uptime()),
    timestamp: new Date().toISOString(),
  });
});

app.get('/api/health/db', requireAuth, (_req, res) => {
  const db = getDbHealth();
  res.status(db.status === 'disconnected' ? 503 : 200).json(db);
});

app.use('/api/auth', authRoutes);
app.use('/api/questions', questionRoutes);
app.use('/api/participants', participantRoutes);
app.use('/api/submissions', submissionRoutes);
app.use('/api/evaluations', evaluationRoutes);
app.use('/api/settings', settingsRoutes);
app.use('/api/sessions', sessionRoutes);
app.use('/api/distributions', distributionRoutes);
app.use('/api/backup', backupRoutes);
app.use('/api/verification', verificationRoutes);
app.use('/api/users', userRoutes);
app.use('/api/migration', migrationRoutes);
app.use('/api/cleanup', cleanupRoutes);
app.use('/api/ocr', ocrRoutes);
app.use('/api/round3', round3Routes);

async function seedDefaultAdmin() {
  const adminEmail = (process.env.ADMIN_EMAIL || 'admin@sece.ac.in').toLowerCase().trim();
  const existing = await dal.admins.findOne({ email: adminEmail });

  if (existing) {
    // Never overwrite an existing admin account's password on startup
    return;
  }

  const initialPassword = (process.env.ADMIN_PASSWORD || '').trim();
  if (!initialPassword || initialPassword.length < 8) {
    throw new Error(
      `Initial admin account (${adminEmail}) does not exist. Set ADMIN_PASSWORD in environment variables (minimum 8 characters) before starting the server.`
    );
  }

  const passwordHash = await bcrypt.hash(initialPassword, 10);
  await dal.admins.create({
    name: 'THIRAN Coordinator',
    email: adminEmail,
    passwordHash,
    role: 'SUPER_ADMIN',
    isActive: true,
    createdBy: 'system',
  });
  console.log(`Initialized SUPER_ADMIN account: ${adminEmail}`);
}

// Global error handler (including Multer file size / validation errors)
app.use((err, _req, res, _next) => {
  if (err && err.name === 'MulterError') {
    return res.status(400).json({ error: `Upload error: ${err.message}` });
  }
  if (err) {
    return res.status(err.status || 400).json({ error: err.message || 'Bad request' });
  }
});

connectDB()
  .then(seedDefaultAdmin)
  .then(() => {
    if (envConfig.sslKeyPath && envConfig.sslCertPath) {
      const tlsOpts = {
        key: fs.readFileSync(envConfig.sslKeyPath),
        cert: fs.readFileSync(envConfig.sslCertPath),
      };
      https.createServer(tlsOpts, app).listen(PORT, () => {
        console.log(`THIRAN Sudoku HTTPS Server running on https://localhost:${PORT} [${getDbMode()}]`);
      });
    } else {
      http.createServer(app).listen(PORT, () => {
        console.log(`THIRAN Sudoku Server running on http://localhost:${PORT} [${getDbMode()}]`);
      });
    }
  })
  .catch((err) => {
    console.error('Failed to start server:', err);
    process.exit(1);
  });
