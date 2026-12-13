const express = require('express');
const dal = require('../services/dal');
const { requireAuth } = require('../middleware/auth');

const router = express.Router();

// List all sessions
router.get('/', requireAuth, async (_req, res) => {
  try {
    const sessions = await dal.sessions.find({}, { sort: { createdAt: -1 } });
    return res.json({ sessions });
  } catch (err) {
    return res.status(500).json({ error: err.message });
  }
});

// Create a competition session
router.post('/', requireAuth, async (req, res) => {
  try {
    const { title, round, scheduledDate, scheduledTime, durationMinutes, registrationOpen } = req.body || {};
    const roundNum = Number(round);
    if (!title || (roundNum !== 1 && roundNum !== 2) || !scheduledDate || !scheduledTime) {
      return res.status(400).json({ error: 'Title, Round (1 or 2), Date, and Time are required.' });
    }

    const created = await dal.sessions.create({
      title: String(title).trim(),
      round: roundNum,
      scheduledDate: String(scheduledDate),
      scheduledTime: String(scheduledTime),
      durationMinutes: Math.max(5, Number(durationMinutes) || 45),
      registrationOpen: registrationOpen !== false,
      status: 'scheduled',
      startedAt: null,
      pausedAt: null,
      elapsedPausedSeconds: 0,
      endedAt: null,
    });

    await dal.auditLogs.create({
      action: 'CREATE_SESSION',
      entityType: 'session',
      entityId: created._id,
      adminEmail: req.admin.email,
      details: { title: created.title, round: created.round, durationMinutes: created.durationMinutes },
    });

    return res.status(201).json({ session: created });
  } catch (err) {
    return res.status(500).json({ error: err.message });
  }
});

// Control session state: start | pause | resume | stop | toggle_registration
router.put('/:id/control', requireAuth, async (req, res) => {
  try {
    const { action, registrationOpen } = req.body || {};
    const session = await dal.sessions.findOne({ _id: req.params.id });
    if (!session) return res.status(404).json({ error: 'Session not found.' });

    const now = new Date();
    const patch = {};

    if (action === 'start') {
      patch.status = 'running';
      patch.startedAt = session.startedAt || now.toISOString();
      patch.pausedAt = null;
    } else if (action === 'pause') {
      patch.status = 'paused';
      patch.pausedAt = now.toISOString();
    } else if (action === 'resume') {
      const pausedMs = session.pausedAt ? now.getTime() - new Date(session.pausedAt).getTime() : 0;
      patch.status = 'running';
      patch.pausedAt = null;
      patch.elapsedPausedSeconds = (session.elapsedPausedSeconds || 0) + Math.round(pausedMs / 1000);
    } else if (action === 'stop') {
      patch.status = 'stopped';
      patch.endedAt = now.toISOString();
      patch.registrationOpen = false;
    } else if (action === 'toggle_registration') {
      patch.registrationOpen =
        registrationOpen !== undefined ? Boolean(registrationOpen) : !session.registrationOpen;
    } else {
      return res.status(400).json({ error: 'Invalid control action.' });
    }

    const updated = await dal.sessions.findOneAndUpdate({ _id: req.params.id }, { $set: patch });

    await dal.auditLogs.create({
      action: `SESSION_${String(action).toUpperCase()}`,
      entityType: 'session',
      entityId: req.params.id,
      adminEmail: req.admin.email,
      details: patch,
    });

    return res.json({ session: updated });
  } catch (err) {
    return res.status(500).json({ error: err.message });
  }
});

// Live scanning dashboard metrics & activity feed
router.get('/live-scanning', requireAuth, async (_req, res) => {
  try {
    const [participants, assignments, submissions, evaluations, logs] = await Promise.all([
      dal.participants.find({}),
      dal.paperAssignments.find({}),
      dal.submissions.find({}, { sort: { createdAt: -1 } }),
      dal.evaluations.find({}),
      dal.auditLogs.find({}, { sort: { timestamp: -1 }, limit: 15 }),
    ]);

    const papersDistributed = assignments.filter((a) => a.distributed).length;
    const papersReceived = assignments.filter((a) => a.present).length || papersDistributed;
    const papersScanned = submissions.length;
    const awaitingVerification = submissions.filter((s) => s.status === 'pending_verification').length;
    const evaluatedSuccess = evaluations.length;
    const failedScans = submissions.filter(
      (s) => Array.isArray(s.lowConfidenceCells) && s.lowConfidenceCells.length >= 10
    ).length;

    return res.json({
      metrics: {
        totalRegistered: participants.length,
        papersDistributed,
        papersReceived,
        papersScanned,
        awaitingVerification,
        evaluatedSuccess,
        failedScans,
      },
      activityFeed: logs,
    });
  } catch (err) {
    return res.status(500).json({ error: err.message });
  }
});

module.exports = router;
