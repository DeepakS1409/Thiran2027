const express = require('express');
const bcrypt = require('bcryptjs');
const dal = require('../services/dal');
const { requireAuth, requireRole } = require('../middleware/auth');

const router = express.Router();

// Every team-management endpoint is restricted strictly to SUPER_ADMIN
router.use(requireAuth, requireRole('SUPER_ADMIN'));

function sanitizeUser(u) {
  return {
    id: u._id,
    _id: u._id,
    name: u.name,
    email: u.email,
    role: u.role === 'coordinator' ? 'SUPER_ADMIN' : u.role,
    isActive: u.isActive !== false,
    lastLoginAt: u.lastLoginAt || null,
    createdBy: u.createdBy || 'system',
    createdAt: u.createdAt,
  };
}

// List team accounts & summary stats (never exposes passwordHash)
router.get('/', async (_req, res) => {
  try {
    const all = await dal.admins.find({}, { sort: { createdAt: -1 } });
    const users = all.map(sanitizeUser);
    const volunteers = users.filter((u) => u.role === 'STAFF');
    const weekAgo = Date.now() - 7 * 24 * 60 * 60 * 1000;

    return res.json({
      users,
      stats: {
        totalVolunteers: volunteers.length,
        activeVolunteers: volunteers.filter((v) => v.isActive).length,
        inactiveVolunteers: volunteers.filter((v) => !v.isActive).length,
        recentVolunteers: volunteers.filter((v) => new Date(v.createdAt).getTime() >= weekAgo).length,
      },
    });
  } catch (err) {
    return res.status(500).json({ error: err.message });
  }
});

// Create a new STAFF volunteer account (never creates SUPER_ADMIN)
router.post('/', async (req, res) => {
  try {
    const { name, email, password, confirmPassword, role } = req.body || {};
    if (role && role !== 'STAFF') {
      return res.status(403).json({ error: 'Only STAFF volunteer accounts can be created.' });
    }
    if (!name || !email || !password || !confirmPassword) {
      return res.status(400).json({ error: 'Full Name, Email, Password, and Confirm Password are required.' });
    }
    const cleanEmail = String(email).toLowerCase().trim();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) {
      return res.status(400).json({ error: 'Please enter a valid email address.' });
    }
    if (String(password).length < 8) {
      return res.status(400).json({ error: 'Password must contain at least 8 characters.' });
    }
    if (password !== confirmPassword) {
      return res.status(400).json({ error: 'Password and confirmation do not match.' });
    }

    const existing = await dal.admins.findOne({ email: cleanEmail });
    if (existing) {
      return res.status(409).json({ error: `An account with ${cleanEmail} already exists.` });
    }

    const passwordHash = await bcrypt.hash(String(password), 10);
    const created = await dal.admins.create({
      name: String(name).trim(),
      email: cleanEmail,
      passwordHash,
      role: 'STAFF',
      isActive: true,
      lastLoginAt: null,
      createdBy: req.admin.email,
    });

    await dal.auditLogs.create({
      action: 'CREATE_STAFF_ACCOUNT',
      entityType: 'user',
      entityId: cleanEmail,
      adminEmail: req.admin.email,
      details: { name: created.name, role: 'STAFF' },
    });

    return res.status(201).json({ user: sanitizeUser(created) });
  } catch (err) {
    return res.status(500).json({ error: err.message });
  }
});

// Edit volunteer details (cannot modify SUPER_ADMIN or promote to SUPER_ADMIN)
router.put('/:id', async (req, res) => {
  try {
    const target = await dal.admins.findOne({ _id: req.params.id });
    if (!target) return res.status(404).json({ error: 'User not found.' });

    const targetRole = target.role === 'coordinator' ? 'SUPER_ADMIN' : target.role;
    if (targetRole === 'SUPER_ADMIN') {
      return res.status(403).json({ error: 'Cannot modify the SUPER_ADMIN account from Team Management.' });
    }

    const { name, email, isActive, newPassword, role } = req.body || {};
    if (role && role !== 'STAFF') {
      return res.status(403).json({ error: 'Cannot promote a volunteer account to SUPER_ADMIN.' });
    }

    const patch = {};
    if (name !== undefined && String(name).trim()) patch.name = String(name).trim();
    if (email !== undefined) {
      const cleanEmail = String(email).toLowerCase().trim();
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) {
        return res.status(400).json({ error: 'Invalid email format.' });
      }
      if (cleanEmail !== target.email) {
        const dup = await dal.admins.findOne({ email: cleanEmail });
        if (dup) return res.status(409).json({ error: `Email ${cleanEmail} is already in use.` });
        patch.email = cleanEmail;
      }
    }
    if (isActive !== undefined) patch.isActive = Boolean(isActive);
    if (newPassword !== undefined && String(newPassword).length > 0) {
      if (String(newPassword).length < 8) {
        return res.status(400).json({ error: 'Reset password must be at least 8 characters.' });
      }
      patch.passwordHash = await bcrypt.hash(String(newPassword), 10);
    }

    const updated = await dal.admins.findOneAndUpdate({ _id: req.params.id }, { $set: patch });

    await dal.auditLogs.create({
      action: 'UPDATE_STAFF_ACCOUNT',
      entityType: 'user',
      entityId: updated.email,
      adminEmail: req.admin.email,
      details: {
        updatedFields: Object.keys(patch).filter((k) => k !== 'passwordHash'),
        passwordReset: Boolean(patch.passwordHash),
      },
    });

    return res.json({ user: sanitizeUser(updated) });
  } catch (err) {
    return res.status(500).json({ error: err.message });
  }
});

// Activate or deactivate a STAFF account
router.put('/:id/status', async (req, res) => {
  try {
    const target = await dal.admins.findOne({ _id: req.params.id });
    if (!target) return res.status(404).json({ error: 'User not found.' });

    const targetRole = target.role === 'coordinator' ? 'SUPER_ADMIN' : target.role;
    if (targetRole === 'SUPER_ADMIN' || target.email === req.admin.email) {
      return res.status(403).json({ error: 'Cannot deactivate SUPER_ADMIN or your own account.' });
    }

    const nextActive = req.body?.isActive !== undefined ? Boolean(req.body.isActive) : target.isActive === false;
    const updated = await dal.admins.findOneAndUpdate(
      { _id: req.params.id },
      { $set: { isActive: nextActive } }
    );

    await dal.auditLogs.create({
      action: nextActive ? 'ACTIVATE_STAFF_ACCOUNT' : 'DEACTIVATE_STAFF_ACCOUNT',
      entityType: 'user',
      entityId: updated.email,
      adminEmail: req.admin.email,
      details: { isActive: nextActive },
    });

    return res.json({ user: sanitizeUser(updated) });
  } catch (err) {
    return res.status(500).json({ error: err.message });
  }
});

// Delete a STAFF account
router.delete('/:id', async (req, res) => {
  try {
    const target = await dal.admins.findOne({ _id: req.params.id });
    if (!target) return res.status(404).json({ error: 'User not found.' });

    const targetRole = target.role === 'coordinator' ? 'SUPER_ADMIN' : target.role;
    if (targetRole === 'SUPER_ADMIN' || target.email === req.admin.email) {
      return res.status(403).json({ error: 'Cannot delete SUPER_ADMIN or your own account.' });
    }

    await dal.admins.deleteOne({ _id: req.params.id });

    await dal.auditLogs.create({
      action: 'DELETE_STAFF_ACCOUNT',
      entityType: 'user',
      entityId: target.email,
      adminEmail: req.admin.email,
      details: { name: target.name },
    });

    return res.json({ message: `Deleted volunteer account ${target.email}.` });
  } catch (err) {
    return res.status(500).json({ error: err.message });
  }
});

module.exports = router;
