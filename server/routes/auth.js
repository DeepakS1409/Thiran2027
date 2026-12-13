const express = require('express');
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const dal = require('../services/dal');
const { requireAuth, JWT_SECRET } = require('../middleware/auth');

const router = express.Router();

router.post('/login', async (req, res) => {
  try {
    const { email, password } = req.body || {};
    if (!email || !password) {
      return res.status(400).json({ error: 'Email and password are required.' });
    }

    const admin = await dal.admins.findOne({ email: String(email).toLowerCase().trim() });
    if (!admin) {
      return res.status(401).json({ error: 'Invalid credentials.' });
    }
    if (admin.isActive === false) {
      return res.status(403).json({ error: 'Account is deactivated. Contact the Event Owner (SUPER_ADMIN).' });
    }

    const match = await bcrypt.compare(String(password), admin.passwordHash);
    if (!match) {
      return res.status(401).json({ error: 'Invalid credentials.' });
    }

    const effectiveRole = admin.role === 'coordinator' ? 'SUPER_ADMIN' : admin.role;
    const nowIso = new Date().toISOString();
    await dal.admins.findOneAndUpdate(
      { email: admin.email },
      { $set: { lastLoginAt: nowIso } }
    );

    await dal.auditLogs.create({
      action: 'LOGIN_SUCCESS',
      entityType: 'admin',
      entityId: admin.email,
      adminEmail: admin.email,
      details: { role: effectiveRole },
    });

    const token = jwt.sign(
      { id: admin._id, email: admin.email, name: admin.name, role: effectiveRole },
      JWT_SECRET,
      { expiresIn: '24h' }
    );

    return res.json({
      token,
      admin: {
        id: admin._id,
        name: admin.name,
        email: admin.email,
        role: effectiveRole,
      },
    });
  } catch (err) {
    return res.status(500).json({ error: 'Login failed: ' + err.message });
  }
});

router.get('/me', requireAuth, async (req, res) => {
  return res.json({ admin: req.admin });
});

router.post('/change-password', requireAuth, async (req, res) => {
  try {
    const { currentPassword, newPassword } = req.body || {};
    if (!currentPassword || !newPassword || newPassword.length < 6) {
      return res.status(400).json({ error: 'Current password and new password (min 6 chars) are required.' });
    }
    const admin = await dal.admins.findOne({ email: req.admin.email });
    if (!admin) return res.status(404).json({ error: 'Admin not found.' });

    const ok = await bcrypt.compare(String(currentPassword), admin.passwordHash);
    if (!ok) return res.status(401).json({ error: 'Current password is incorrect.' });

    const passwordHash = await bcrypt.hash(String(newPassword), 10);
    await dal.admins.findOneAndUpdate({ email: req.admin.email }, { $set: { passwordHash } });

    await dal.auditLogs.create({
      action: 'CHANGE_PASSWORD',
      entityType: 'admin',
      entityId: admin.email,
      adminEmail: req.admin.email,
      details: {},
    });

    return res.json({ message: 'Password updated successfully.' });
  } catch (err) {
    return res.status(500).json({ error: err.message });
  }
});

module.exports = router;
