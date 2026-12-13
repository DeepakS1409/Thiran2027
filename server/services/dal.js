const models = require('../models');
const { getDbMode, getStore, saveLocalStore, genId } = require('../config/db');

function matchQuery(doc, query = {}) {
  for (const [k, v] of Object.entries(query)) {
    if (v === undefined) continue;
    if (v && typeof v === 'object' && !Array.isArray(v) && !(v instanceof Date)) {
      if ('$in' in v) {
        if (!v.$in.includes(doc[k])) return false;
      } else if ('$ne' in v) {
        if (doc[k] === v.$ne) return false;
      } else if ('$regex' in v) {
        const re = new RegExp(v.$regex, v.$options || '');
        if (!re.test(String(doc[k] || ''))) return false;
      }
    } else if (doc[k] !== v) {
      return false;
    }
  }
  return true;
}

function getCollectionAdapter(collectionName, Model) {
  return {
    async find(query = {}, options = {}) {
      if (getDbMode() === 'mongodb-atlas') {
        let q = Model.find(query);
        if (options.sort) q = q.sort(options.sort);
        if (options.limit) q = q.limit(options.limit);
        if (options.select) q = q.select(options.select);
        return q.lean();
      }
      const store = getStore();
      let items = store[collectionName].filter((d) => matchQuery(d, query));
      if (options.sort) {
        const entries = Object.entries(options.sort);
        items = [...items].sort((a, b) => {
          for (const [field, dir] of entries) {
            const av = a[field];
            const bv = b[field];
            if (av === bv) continue;
            if (av === null || av === undefined) return 1;
            if (bv === null || bv === undefined) return -1;
            return av < bv ? -1 * dir : 1 * dir;
          }
          return 0;
        });
      }
      if (options.limit) items = items.slice(0, options.limit);
      return items.map((d) => ({ ...d }));
    },

    async findOne(query = {}) {
      if (getDbMode() === 'mongodb-atlas') {
        return Model.findOne(query).lean();
      }
      const store = getStore();
      const found = store[collectionName].find((d) => matchQuery(d, query));
      return found ? { ...found } : null;
    },

    async countDocuments(query = {}) {
      if (getDbMode() === 'mongodb-atlas') {
        return Model.countDocuments(query);
      }
      const store = getStore();
      return store[collectionName].filter((d) => matchQuery(d, query)).length;
    },

    async create(data) {
      if (getDbMode() === 'mongodb-atlas') {
        const doc = await Model.create(data);
        return doc.toObject();
      }
      const store = getStore();
      const doc = {
        _id: genId(),
        createdAt: new Date().toISOString(),
        ...data,
      };
      store[collectionName].push(doc);
      saveLocalStore();
      return { ...doc };
    },

    async insertMany(items) {
      if (getDbMode() === 'mongodb-atlas') {
        const docs = await Model.insertMany(items, { ordered: false });
        return docs.map((d) => d.toObject());
      }
      const store = getStore();
      const now = new Date().toISOString();
      const created = items.map((item) => ({
        _id: genId(),
        createdAt: now,
        ...item,
      }));
      store[collectionName].push(...created);
      saveLocalStore();
      return created;
    },

    async findOneAndUpdate(query, update, options = {}) {
      if (getDbMode() === 'mongodb-atlas') {
        return Model.findOneAndUpdate(query, update, { new: true, ...options }).lean();
      }
      const store = getStore();
      const idx = store[collectionName].findIndex((d) => matchQuery(d, query));
      if (idx === -1) {
        if (options.upsert) {
          const doc = {
            _id: genId(),
            createdAt: new Date().toISOString(),
            ...query,
            ...(update.$set || update),
          };
          store[collectionName].push(doc);
          saveLocalStore();
          return { ...doc };
        }
        return null;
      }
      const patch = update.$set || update;
      store[collectionName][idx] = { ...store[collectionName][idx], ...patch };
      saveLocalStore();
      return { ...store[collectionName][idx] };
    },

    async deleteOne(query) {
      if (getDbMode() === 'mongodb-atlas') {
        return Model.deleteOne(query);
      }
      const store = getStore();
      const idx = store[collectionName].findIndex((d) => matchQuery(d, query));
      if (idx === -1) return { deletedCount: 0 };
      store[collectionName].splice(idx, 1);
      saveLocalStore();
      return { deletedCount: 1 };
    },

    async deleteMany(query = {}) {
      if (getDbMode() === 'mongodb-atlas') {
        return Model.deleteMany(query);
      }
      const store = getStore();
      const before = store[collectionName].length;
      store[collectionName] = store[collectionName].filter((d) => !matchQuery(d, query));
      saveLocalStore();
      return { deletedCount: before - store[collectionName].length };
    },
  };
}

module.exports = {
  admins: getCollectionAdapter('admins', models.Admin),
  participants: getCollectionAdapter('participants', models.Participant),
  questions: getCollectionAdapter('questions', models.Question),
  answerKeys: getCollectionAdapter('answer_keys', models.AnswerKey),
  submissions: getCollectionAdapter('submissions', models.Submission),
  evaluations: getCollectionAdapter('evaluations', models.Evaluation),
  settings: getCollectionAdapter('competition_settings', models.CompetitionSettings),
  auditLogs: getCollectionAdapter('audit_logs', models.AuditLog),
  sessions: getCollectionAdapter('competition_sessions', models.CompetitionSession),
  paperAssignments: getCollectionAdapter('paper_assignments', models.PaperAssignment),
};
