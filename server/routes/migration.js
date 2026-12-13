const express = require('express');
const crypto = require('crypto');
const mongoose = require('mongoose');
const { Admin, CompetitionSettings, AuditLog } = require('../models');
const { getDbMode } = require('../config/db');
const { createRateLimiter } = require('../middleware/rateLimit');

const router = express.Router();

const migrationLimiter = createRateLimiter({
  windowMs: 15 * 60_000,
  max: 5,
  message: 'Too many migration attempts. Please wait 15 minutes.',
});

function timingSafeMatch(provided, expected) {
  const a = Buffer.from(String(provided || ''), 'utf8');
  const b = Buffer.from(String(expected || ''), 'utf8');
  if (a.length !== b.length || a.length === 0) return false;
  return crypto.timingSafeEqual(a, b);
}

/**
 * POST /api/migration/super-admin
 * Temporary one-time migration endpoint for Render Free deployments.
 * Requires `x-migration-secret` header matching `process.env.MIGRATION_SECRET` (>= 24 chars).
 */
router.post('/super-admin', migrationLimiter, async (req, res) => {
  try {
    const configuredSecret = (process.env.MIGRATION_SECRET || '').trim();
    if (!configuredSecret || configuredSecret.length < 24) {
      return res.status(404).json({
        error: 'Migration endpoint is disabled.',
      });
    }

    const providedSecret = req.headers['x-migration-secret'];
    if (!timingSafeMatch(providedSecret, configuredSecret)) {
      return res.status(401).json({ error: 'Unauthorized: invalid migration secret.' });
    }

    // Strictly verify MongoDB Atlas connection (never run against local JSON fallback)
    if (getDbMode() !== 'mongodb-atlas' || mongoose.connection.readyState !== 1) {
      return res.status(503).json({
        error: 'MongoDB Atlas is not connected. Refusing to run migration against non-Atlas storage.',
      });
    }

    // Enforce one-time execution lock
    const settings = await CompetitionSettings.findOne({ key: 'default' }).lean();
    if (settings?.superAdminMigrationCompleted) {
      return res.status(409).json({
        error: 'One-time SUPER_ADMIN migration has already been completed.',
        migratedAt: settings.superAdminMigratedAt || null,
      });
    }

    const ownerEmail = (process.env.ADMIN_EMAIL || '').toLowerCase().trim();
    if (!ownerEmail) {
      return res.status(400).json({ error: 'ADMIN_EMAIL is not configured on the server.' });
    }

    if (req.body?.email && String(req.body.email).toLowerCase().trim() !== ownerEmail) {
      return res.status(403).json({
        error: 'Provided email does not match configured owner ADMIN_EMAIL.',
      });
    }

    const owner = await Admin.findOne({ email: ownerEmail });
    if (!owner) {
      return res.status(404).json({
        error: 'Configured owner account was not found in MongoDB Atlas. No account was created.',
      });
    }

    if (owner.role === 'STAFF') {
      return res.status(403).json({
        error: 'STAFF accounts cannot be promoted via migration.',
      });
    }

    const previousRole = owner.role;
    if (owner.role !== 'SUPER_ADMIN') {
      await Admin.updateOne(
        { _id: owner._id },
        {
          $set: {
            role: 'SUPER_ADMIN',
            ...(owner.isActive === undefined ? { isActive: true } : {}),
          },
        }
      );
    }

    // Verify update persisted
    const verified = await Admin.findById(owner._id).lean();
    if (!verified || verified.role !== 'SUPER_ADMIN') {
      return res.status(500).json({ error: 'Migration verification failed.' });
    }

    const nowIso = new Date().toISOString();
    await CompetitionSettings.findOneAndUpdate(
      { key: 'default' },
      {
        $set: {
          superAdminMigrationCompleted: true,
          superAdminMigratedAt: nowIso,
          superAdminMigratedEmail: ownerEmail,
        },
      },
      { upsert: true }
    );

    await AuditLog.create({
      action: 'ONE_TIME_MIGRATE_SUPER_ADMIN',
      entityType: 'admin',
      entityId: ownerEmail,
      adminEmail: ownerEmail,
      details: { previousRole, newRole: 'SUPER_ADMIN' },
    });

    console.log(`One-time SUPER_ADMIN migration completed for ${ownerEmail}`);

    return res.json({
      message: 'SUPER_ADMIN migration completed and verified.',
      email: ownerEmail,
      role: verified.role,
      migratedAt: nowIso,
    });
  } catch (err) {
    return res.status(500).json({ error: 'Migration error: ' + err.message });
  }
});

module.exports = router;
