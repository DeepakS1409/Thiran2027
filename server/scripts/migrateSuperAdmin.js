require('dotenv').config();
const { connectDB, getDbMode } = require('../config/db');
const dal = require('../services/dal');

async function migrateSuperAdmin() {
  const ownerEmail = (process.env.ADMIN_EMAIL || '').toLowerCase().trim();
  if (!ownerEmail) {
    console.error('Migration stopped: ADMIN_EMAIL is not configured in environment variables.');
    process.exit(1);
  }

  await connectDB();
  console.log(`Running SUPER_ADMIN migration on [${getDbMode()}] for owner account: ${ownerEmail}`);

  const owner = await dal.admins.findOne({ email: ownerEmail });
  if (!owner) {
    console.error(
      `Migration stopped: Configured owner account (${ownerEmail}) was not found. No new account was created.`
    );
    process.exit(1);
  }

  if (owner.role === 'SUPER_ADMIN') {
    console.log(`No changes needed: ${ownerEmail} is already SUPER_ADMIN.`);
    process.exit(0);
  }

  await dal.admins.findOneAndUpdate(
    { email: ownerEmail },
    {
      $set: {
        role: 'SUPER_ADMIN',
        ...(owner.isActive === undefined ? { isActive: true } : {}),
      },
    }
  );

  await dal.auditLogs.create({
    action: 'MIGRATE_SUPER_ADMIN',
    entityType: 'admin',
    entityId: ownerEmail,
    adminEmail: ownerEmail,
    details: { previousRole: owner.role, newRole: 'SUPER_ADMIN' },
  });

  console.log(`Migration complete: ${ownerEmail} upgraded to SUPER_ADMIN (existing password & data preserved).`);
  process.exit(0);
}

migrateSuperAdmin().catch((err) => {
  console.error('Migration failed:', err.message);
  process.exit(1);
});
