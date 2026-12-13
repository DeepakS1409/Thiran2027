require('dotenv').config();
const fs = require('fs');
const path = require('path');
const { connectDB } = require('../config/db');
const dal = require('../services/dal');

async function runBackup() {
  await connectDB();
  const backupDir = path.join(__dirname, '..', 'backups');
  if (!fs.existsSync(backupDir)) fs.mkdirSync(backupDir, { recursive: true });

  const keys = [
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

  const collections = {};
  for (const k of keys) {
    collections[k] = await dal[k].find({});
  }

  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const outPath = path.join(backupDir, `thiran_backup_${stamp}.json`);
  fs.writeFileSync(outPath, JSON.stringify({ version: 1, exportedAt: new Date().toISOString(), collections }, null, 2));
  console.log(`Backup written to ${outPath}`);
  process.exit(0);
}

runBackup().catch((err) => {
  console.error('CLI backup failed:', err);
  process.exit(1);
});
