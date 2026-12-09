/**
 * ============================================================================
 * MÓDULO: GESTOR DE BASE DE DATOS (data/database.json + localStorage)
 * ============================================================================
 */
window.DB = {
  serverAvailable: false,

  async load() {
    let localData = { records: {} };
    try {
      const raw = localStorage.getItem(APP_CONFIG.STORAGE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (parsed && typeof parsed.records === 'object') {
          localData = parsed;
        }
      }
    } catch (err) {
      console.error('Error al leer localStorage:', err);
    }

    try {
      const res = await fetch('/api/db', { cache: 'no-store' });
      if (res.ok) {
        const diskData = await res.json();
        this.serverAvailable = true;
        APP_STATE.db = this.mergeDatabases(diskData, localData);
        this.save();
        return;
      }
    } catch {
      this.serverAvailable = false;
    }

    APP_STATE.db = localData;
  },

  mergeDatabases(dbA, dbB) {
    const merged = { records: {} };
    const allKeys = new Set([
      ...Object.keys((dbA && dbA.records) || {}),
      ...Object.keys((dbB && dbB.records) || {})
    ]);

    allKeys.forEach(key => {
      const recA = dbA && dbA.records ? dbA.records[key] : null;
      const recB = dbB && dbB.records ? dbB.records[key] : null;
      if (recA && recB) {
        merged.records[key] = {
          ...recB,
          ...recA,
          used: { ...(recB.used || {}), ...(recA.used || {}) },
          updatedAt: new Date(recA.updatedAt) > new Date(recB.updatedAt) ? recA.updatedAt : recB.updatedAt
        };
      } else {
        merged.records[key] = recA || recB;
      }
      if (merged.records[key]) {
        delete merged.records[key].appPassword;
      }
    });
    return merged;
  },

  save() {
    try {
      localStorage.setItem(APP_CONFIG.STORAGE_KEY, JSON.stringify(APP_STATE.db));
    } catch (err) {
      console.error('Error al guardar en localStorage:', err);
    }

    if (this.serverAvailable) {
      fetch('/api/db', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(APP_STATE.db)
      }).catch(err => console.error('Error al guardar en disco:', err));
    }
  },

  async syncWithServer() {
    try {
      const res = await fetch('/api/db', { cache: 'no-store' });
      if (!res.ok) return;
      const diskData = await res.json();
      const prevRecord = this.getRecord();
      const prevUsedCount = prevRecord && prevRecord.used ? Object.keys(prevRecord.used).length : 0;

      APP_STATE.db = this.mergeDatabases(diskData, APP_STATE.db);
      try {
        localStorage.setItem(APP_CONFIG.STORAGE_KEY, JSON.stringify(APP_STATE.db));
      } catch (e) {}

      const newRecord = this.getRecord();
      const newUsedCount = newRecord && newRecord.used ? Object.keys(newRecord.used).length : 0;

      if (newUsedCount > prevUsedCount) {
        const diff = newUsedCount - prevUsedCount;
        GENERATOR_MODULE.updateSummaryAndNext();
        GENERATOR_MODULE.applyFiltersAndRender(false);
        UI_UTILS.showToast(`🔄 Sincronización automática: +${diff} nuevo${diff > 1 ? 's' : ''} correo${diff > 1 ? 's' : ''} marcado${diff > 1 ? 's' : ''} como usado`);
      }
    } catch (e) {
      // Ignorar fallas momentáneas de red
    }
  },

  ensureRecord(cleanUser, domain, total) {
    const baseEmail = `${cleanUser}@${domain}`.toLowerCase();
    if (!APP_STATE.db.records[baseEmail]) {
      APP_STATE.db.records[baseEmail] = {
        baseEmail,
        cleanUser,
        domain,
        total,
        used: {},
        updatedAt: new Date().toISOString()
      };
      this.save();
    } else {
      APP_STATE.db.records[baseEmail].total = total;
    }
    return APP_STATE.db.records[baseEmail];
  },

  getRecord(baseEmail = APP_STATE.currentBaseEmail) {
    return APP_STATE.db.records[baseEmail] || null;
  },

  isUsed(email) {
    const record = this.getRecord();
    return Boolean(record && record.used && record.used[email]);
  },

  getUsageInfo(email) {
    const record = this.getRecord();
    return record && record.used ? record.used[email] || null : null;
  },

  markAsUsed(email, meta = {}) {
    const record = this.getRecord();
    if (!record) return;
    const prev = record.used[email];
    record.used[email] = {
      usedAt: new Date().toISOString(),
      count: prev ? prev.count + 1 : 1,
      index: meta.index || (prev && prev.index) || null,
      dots: meta.dots !== undefined ? meta.dots : (prev && prev.dots) || 0
    };
    record.updatedAt = new Date().toISOString();
    this.save();
  },

  unmarkUsed(email) {
    const record = this.getRecord();
    if (!record || !record.used || !record.used[email]) return;
    delete record.used[email];
    record.updatedAt = new Date().toISOString();
    this.save();
  },

  resetCurrentRecord() {
    const record = this.getRecord();
    if (!record) return;
    record.used = {};
    record.updatedAt = new Date().toISOString();
    this.save();
  },

  deleteRecord(baseEmail) {
    if (APP_STATE.db.records[baseEmail]) {
      delete APP_STATE.db.records[baseEmail];
      this.save();
    }
  }
};
