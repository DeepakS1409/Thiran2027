const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const mongoose = require('mongoose');

const DATA_DIR = path.join(__dirname, '..', 'data');
const STORE_FILE = process.env.STORE_FILE
  ? path.resolve(process.env.STORE_FILE)
  : path.join(DATA_DIR, 'store.json');

const DEFAULT_STORE = {
  admins: [],
  participants: [],
  questions: [],
  answer_keys: [],
  submissions: [],
  evaluations: [],
  competition_settings: [
    {
      _id: 'default',
      key: 'default',
      competitionName: 'THIRAN 2027',
      institution: 'Sri Eshwar College of Engineering (SECE)',
      marksPerCorrectCell: 1,
      negativeMarksPerIncorrectCell: 0,
      maxScore: 81,
      allowDuplicateSubmissions: false,
      lowConfidenceThreshold: 70,
      round1TargetCount: 150,
      round2TargetCount: 100,
      updatedAt: new Date().toISOString(),
    },
  ],
  audit_logs: [],
  competition_sessions: [],
  paper_assignments: [],
};

let dbMode = 'local-json';
let memoryStore = null;
const dbHealth = {
  status: 'initializing',
  lastConnectedAt: null,
  lastDisconnectedAt: null,
  lastError: null,
  reconnectAttempts: 0,
};

function attachMongooseListeners() {
  if (mongoose.connection.listenerCount('disconnected') > 0) return;

  mongoose.connection.on('connected', () => {
    dbHealth.status = 'connected';
    dbHealth.lastConnectedAt = new Date().toISOString();
    dbHealth.lastError = null;
    console.log('MongoDB Atlas connection established');
  });

  mongoose.connection.on('reconnected', () => {
    dbHealth.status = 'connected';
    dbHealth.lastConnectedAt = new Date().toISOString();
    dbHealth.reconnectAttempts += 1;
    dbHealth.lastError = null;
    console.log('MongoDB Atlas reconnected');
  });

  mongoose.connection.on('disconnected', () => {
    dbHealth.status = 'disconnected';
    dbHealth.lastDisconnectedAt = new Date().toISOString();
    console.error('ALERT: MongoDB Atlas disconnected. Automatic reconnection active...');
  });

  mongoose.connection.on('error', (err) => {
    dbHealth.lastError = err.message;
    console.error('MongoDB Atlas connection error:', err.message);
  });
}

function loadLocalStore() {
  if (!fs.existsSync(DATA_DIR)) fs.mkdirSync(DATA_DIR, { recursive: true });
  if (!fs.existsSync(STORE_FILE)) {
    fs.writeFileSync(STORE_FILE, JSON.stringify(DEFAULT_STORE, null, 2));
  }
  const raw = fs.readFileSync(STORE_FILE, 'utf-8');
  memoryStore = JSON.parse(raw);
  for (const key of Object.keys(DEFAULT_STORE)) {
    if (!Array.isArray(memoryStore[key])) {
      memoryStore[key] = DEFAULT_STORE[key];
    }
  }
  return memoryStore;
}

function saveLocalStore() {
  if (!memoryStore) return;
  if (!fs.existsSync(DATA_DIR)) fs.mkdirSync(DATA_DIR, { recursive: true });
  fs.writeFileSync(STORE_FILE, JSON.stringify(memoryStore, null, 2));
}

async function connectDB() {
  const isProd = process.env.NODE_ENV === 'production';
  const uri = (process.env.MONGODB_URI || '').trim();

  if (isProd && !uri) {
    throw new Error('MONGODB_URI must be set in production. Refusing to use local JSON fallback.');
  }

  if (uri) {
    try {
      attachMongooseListeners();
      await mongoose.connect(uri, {
        serverSelectionTimeoutMS: 5000,
        heartbeatFrequencyMS: 10000,
        maxPoolSize: 20,
      });
      dbMode = 'mongodb-atlas';
      dbHealth.status = 'connected';
      dbHealth.lastConnectedAt = new Date().toISOString();
      return dbMode;
    } catch (err) {
      dbHealth.status = 'disconnected';
      dbHealth.lastError = err.message;
      if (isProd) {
        throw new Error(`MongoDB Atlas connection failed in production: ${err.message}`);
      }
      console.warn('MongoDB connection failed, falling back to local persistent JSON store:', err.message);
    }
  } else {
    console.log('MONGODB_URI not set — using local persistent JSON store (server/data/store.json)');
  }
  dbMode = 'local-json';
  dbHealth.status = 'local-json';
  loadLocalStore();
  return dbMode;
}

function getDbMode() {
  return dbMode;
}

function getDbHealth() {
  return {
    mode: dbMode,
    ...dbHealth,
  };
}

function getStore() {
  if (!memoryStore) loadLocalStore();
  return memoryStore;
}

function genId() {
  return crypto.randomBytes(12).toString('hex');
}

module.exports = {
  connectDB,
  getDbMode,
  getDbHealth,
  getStore,
  saveLocalStore,
  genId,
};
