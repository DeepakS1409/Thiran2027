const express = require('express');
const dal = require('../services/dal');
const { requireAuth, requireRole } = require('../middleware/auth');

const router = express.Router();

const BACKUP_COLLECTIONS = [
  'participants',
  'questions',
  'answerKeys',
  'submissions',
  'evaluations',
  'settings',
  'sessions',
  'paperAssignments',
  'auditLogs',
];

// Export full competition backup snapshot (coordinator only, excludes admin password hashes)
router.get('/export', requireAuth, requireRole('SUPER_ADMIN'), async (req, res) => {
  try {
    const snapshot = {
      version: 1,
      exportedAt: new Date().toISOString(),
      exportedBy: req.admin.email,
      collections: {},
    };

    for (const key of BACKUP_COLLECTIONS) {
      snapshot.collections[key] = await dal[key].find({});
    }

    await dal.auditLogs.create({
      action: 'BACKUP_EXPORT',
      entityType: 'system',
      entityId: 'backup',
      adminEmail: req.admin.email,
      details: {
        counts: Object.fromEntries(
          BACKUP_COLLECTIONS.map((k) => [k, snapshot.collections[k].length])
        ),
      },
    });

    return res.json(snapshot);
  } catch (err) {
    return res.status(500).json({ error: 'Backup export failed: ' + err.message });
  }
});

// Restore competition backup snapshot (coordinator only)
router.post('/restore', requireAuth, requireRole('SUPER_ADMIN'), async (req, res) => {
  try {
    const { collections } = req.body || {};
    if (!collections || typeof collections !== 'object') {
      return res.status(400).json({ error: 'Invalid backup payload: collections object required.' });
    }

    const restoredCounts = {};
    for (const key of BACKUP_COLLECTIONS) {
      if (Array.isArray(collections[key])) {
        await dal[key].deleteMany({});
        if (collections[key].length > 0) {
          await dal[key].insertMany(collections[key]);
        }
        restoredCounts[key] = collections[key].length;
      }
    }

    await dal.auditLogs.create({
      action: 'BACKUP_RESTORE',
      entityType: 'system',
      entityId: 'backup',
      adminEmail: req.admin.email,
      details: { restoredCounts },
    });

    return res.json({ message: 'Backup restored successfully.', restoredCounts });
  } catch (err) {
    return res.status(500).json({ error: 'Backup restore failed: ' + err.message });
  }
});

module.exports = router;
