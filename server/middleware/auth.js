const jwt = require('jsonwebtoken');
const { DEV_FALLBACK_SECRET } = require('../config/env');
const dal = require('../services/dal');

const JWT_SECRET = process.env.JWT_SECRET || DEV_FALLBACK_SECRET;

if (process.env.NODE_ENV === 'production' && (!process.env.JWT_SECRET || process.env.JWT_SECRET === DEV_FALLBACK_SECRET)) {
  throw new Error('JWT_SECRET must be set to a secure value in production.');
}

async function requireAuth(req, res, next) {
  const authHeader = req.headers.authorization || '';
  const token = authHeader.startsWith('Bearer ') ? authHeader.slice(7) : null;

  if (!token) {
    return res.status(401).json({ error: 'Authentication required. Please log in.' });
  }

  try {
    const decoded = jwt.verify(token, JWT_SECRET);
    const account = await dal.admins.findOne({ email: String(decoded.email || '').toLowerCase() });
    if (!account) {
      return res.status(401).json({ error: 'Account no longer exists.' });
    }
    if (account.isActive === false) {
      return res.status(403).json({ error: 'Account is deactivated. Contact the Event Owner (SUPER_ADMIN).' });
    }
    req.admin = {
      id: account._id,
      email: account.email,
      name: account.name,
      role: account.role === 'coordinator' ? 'SUPER_ADMIN' : account.role,
    };
    return next();
  } catch (err) {
    return res.status(401).json({ error: 'Invalid or expired session token.' });
  }
}

function requireRole(...allowedRoles) {
  return (req, res, next) => {
    if (!req.admin) {
      return res.status(401).json({ error: 'Authentication required.' });
    }
    if (!allowedRoles.includes(req.admin.role)) {
      return res.status(403).json({ error: 'Insufficient permissions for this action.' });
    }
    return next();
  };
}

module.exports = { requireAuth, requireRole, JWT_SECRET };
