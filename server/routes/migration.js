const express = require('express');
const crypto = require('crypto');
const mongoose = require('mongoose');
const { Admin, CompetitionSettings, AuditLog } = require('../models');
const db = require('../config/db');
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

async function markMigrationFailed() {
  try {
    await CompetitionSettings.findOneAndUpdate(
      { key: 'default', superAdminMigrationStatus: 'IN_PROGRESS' },
      { $set: { superAdminMigrationStatus: 'FAILED' } }
    );
  } catch {
    // Ignore secondary cleanup error
  }
}

/**
 * POST /api/migration/super-admin
 * Temporary one-time migration endpoint for Render Free deployments.
 * Requires `x-migration-secret` header matching `process.env.MIGRATION_SECRET` (>= 24 chars).
 */
router.post('/super-admin', migrationLimiter, async (req, res) => {
  let lockAcquired = false;
  let ownerPromoted = false;
  let migrationCompleted = false;

  try {
    const configuredSecret = (process.env.MIGRATION_SECRET || '').trim();
    if (!configuredSecret || configuredSecret.length < 24) {
      return res.status(404).json({ error: 'Migration endpoint is disabled.' });
    }

    const providedSecret = req.headers['x-migration-secret'];
    if (!timingSafeMatch(providedSecret, configuredSecret)) {
      return res.status(401).json({ error: 'Unauthorized: invalid migration secret.' });
    }

    // Strictly verify MongoDB Atlas connection (never run against local JSON fallback)
    if (db.getDbMode() !== 'mongodb-atlas' || mongoose.connection.readyState !== 1) {
      return res.status(503).json({
        error: 'MongoDB Atlas is not connected. Refusing to run migration against non-Atlas storage.',
      });
    }

    // Step 1: Ensure default CompetitionSettings document exists without racing on upsert
    try {
      await CompetitionSettings.updateOne(
        { key: 'default' },
        {
          $setOnInsert: {
            key: 'default',
            superAdminMigrationStatus: 'IDLE',
            superAdminMigrationCompleted: false,
          },
        },
        { upsert: true }
      );
    } catch (initErr) {
      if (!initErr || initErr.code !== 11000) {
        throw initErr;
      }
    }

    // Step 2: Acquire atomic lock ONLY from IDLE, FAILED, or legacy (missing status)
    // Never reclaim an abandoned IN_PROGRESS lock.
    const lockDoc = await CompetitionSettings.findOneAndUpdate(
      {
        key: 'default',
        superAdminMigrationCompleted: { $ne: true },
        $or: [
          { superAdminMigrationStatus: { $in: ['IDLE', 'FAILED'] } },
          { superAdminMigrationStatus: { $exists: false } },
        ],
      },
      {
        $set: {
          superAdminMigrationStatus: 'IN_PROGRESS',
          superAdminMigrationStartedAt: new Date().toISOString(),
        },
      },
      { new: true }
    );

    if (!lockDoc) {
      const current = await CompetitionSettings.findOne({ key: 'default' }).lean();
      if (
        current?.superAdminMigrationCompleted ||
        current?.superAdminMigrationStatus === 'COMPLETED'
      ) {
        return res.status(409).json({
          error: 'One-time SUPER_ADMIN migration has already been completed.',
          migratedAt: current.superAdminMigratedAt || null,
        });
      }
      return res.status(409).json({
        error: 'One-time SUPER_ADMIN migration is currently in progress.',
      });
    }

    lockAcquired = true;

    const ownerEmail = (process.env.ADMIN_EMAIL || '').toLowerCase().trim();
    if (!ownerEmail) {
      await markMigrationFailed();
      return res.status(400).json({ error: 'ADMIN_EMAIL is not configured on the server.' });
    }

    if (req.body?.email && String(req.body.email).toLowerCase().trim() !== ownerEmail) {
      await markMigrationFailed();
      return res.status(403).json({
        error: 'Provided email does not match configured owner ADMIN_EMAIL.',
      });
    }

    const owner = await Admin.findOne({ email: ownerEmail });
    if (!owner) {
      await markMigrationFailed();
      return res.status(404).json({
        error: 'Configured owner account was not found in MongoDB Atlas. No account was created.',
      });
    }

    if (owner.role === 'STAFF') {
      await markMigrationFailed();
      return res.status(403).json({
        error: 'STAFF accounts cannot be promoted via migration.',
      });
    }

    const previousRole = owner.role;
    if (owner.role !== 'SUPER_ADMIN') {
      // Update ONLY the role field; preserve passwordHash, email, name, isActive, and all other fields
      await Admin.updateOne({ _id: owner._id }, { $set: { role: 'SUPER_ADMIN' } });
      ownerPromoted = true;
    }

    // Verify update persisted
    const verified = await Admin.findById(owner._id).lean();
    if (!verified || verified.role !== 'SUPER_ADMIN') {
      if (!ownerPromoted) await markMigrationFailed();
      return res.status(500).json({ error: 'Migration verification failed.' });
    }

    const nowIso = new Date().toISOString();
    await CompetitionSettings.findOneAndUpdate(
      { key: 'default', superAdminMigrationStatus: 'IN_PROGRESS' },
      {
        $set: {
          superAdminMigrationStatus: 'COMPLETED',
          superAdminMigrationCompleted: true,
          superAdminMigratedAt: nowIso,
          superAdminMigratedEmail: ownerEmail,
        },
      }
    );
    migrationCompleted = true;

    // Audit logging must not roll back a completed migration, and must be reported honestly
    let auditLogged = false;
    try {
      await AuditLog.create({
        action: 'ONE_TIME_MIGRATE_SUPER_ADMIN',
        entityType: 'admin',
        entityId: ownerEmail,
        adminEmail: ownerEmail,
        details: { previousRole, newRole: 'SUPER_ADMIN' },
      });
      auditLogged = true;
    } catch {
      console.error('AuditLog write failed after SUPER_ADMIN migration completed.');
    }

    console.log(`One-time SUPER_ADMIN migration completed for ${ownerEmail}`);

    return res.json({
      message: auditLogged
        ? 'SUPER_ADMIN migration completed, verified, and audited.'
        : 'SUPER_ADMIN migration completed and verified, but audit log recording failed.',
      email: ownerEmail,
      role: verified.role,
      migratedAt: nowIso,
      auditLogged,
    });
  } catch {
    // Only reset to FAILED if owner was NOT already promoted (prevents unsafe duplicate execution)
    if (lockAcquired && !ownerPromoted && !migrationCompleted) {
      await markMigrationFailed();
    }
    console.error('SUPER_ADMIN migration failed due to an internal error.');
    return res.status(500).json({ error: 'Migration failed due to an internal server error.' });
  }
});

module.exports = router;
