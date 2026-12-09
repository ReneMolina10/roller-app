/**
 * ============================================================================
 * PUENTE NATIVO ANDROID (Capacitor): Gmail IMAP + Notificaciones + OTA
 * - En PC (node server.js): no intercepta /api/* y mantiene compatibilidad 100%.
 * - En Android (APK): conecta /api/* directamente a GmailImapPlugin (TLS 993),
 *   sincroniza correos usados localmente, activa notificaciones en bandeja con
 *   botón "Copiar" y gestiona actualizaciones OTA (GitLab / GitHub).
 * ============================================================================
 */
(function () {
  const STORAGE_KEY = 'calculadora_correos_db_v1';
  const SEED_FLAG_KEY = 'autoroller_seed_loaded_v1';
  const APP_VERSION = '1.0.2';

  const getImapPlugin = () => window.Capacitor && window.Capacitor.Plugins && window.Capacitor.Plugins.GmailImap;
  const getOtaPlugin = () => window.Capacitor && window.Capacitor.Plugins && window.Capacitor.Plugins.OtaUpdater;
  const isAndroidNative = () => Boolean(getImapPlugin());

  const originalFetch = window.fetch.bind(window);

  function jsonResponse(data, status = 200) {
    return new Response(JSON.stringify(data), {
      status,
      headers: { 'Content-Type': 'application/json; charset=utf-8' }
    });
  }

  function readLocalDb() {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (parsed && typeof parsed.records === 'object') return parsed;
      }
    } catch {
      // ignore
    }
    return { records: {} };
  }

  function writeLocalDb(db) {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(db));
    } catch {
      // ignore
    }
  }

  function mergeDb(dbA, dbB) {
    const merged = { records: {} };
    const keys = new Set([
      ...Object.keys((dbA && dbA.records) || {}),
      ...Object.keys((dbB && dbB.records) || {})
    ]);
    keys.forEach((key) => {
      const a = dbA && dbA.records ? dbA.records[key] : null;
      const b = dbB && dbB.records ? dbB.records[key] : null;
      if (a && b) {
        merged.records[key] = {
          ...b,
          ...a,
          used: { ...(b.used || {}), ...(a.used || {}) },
          updatedAt: new Date(a.updatedAt || 0) > new Date(b.updatedAt || 0) ? a.updatedAt : b.updatedAt
        };
      } else {
        merged.records[key] = a || b;
      }
    });
    return merged;
  }

  function syncUsedFromMessagesLocal(messages, targetBaseEmail) {
    const db = readLocalDb();
    let addedCount = 0;
    const newEmails = [];

    if (!Array.isArray(messages) || messages.length === 0) {
      return { addedCount: 0, newEmails: [], db };
    }

    messages.forEach((msg) => {
      const rawTo = ((msg && msg.to) || '').trim().toLowerCase();
      if (!rawTo || !rawTo.includes('@')) return;

      const parts = rawTo.split('@');
      const local = parts[0];
      const domain = parts[1];
      const cleanUser = local.replace(/\./g, '');
      const baseEmail = `${cleanUser}@${domain}`;

      if (targetBaseEmail && baseEmail !== targetBaseEmail.toLowerCase()) return;

      if (!db.records[baseEmail]) {
        db.records[baseEmail] = {
          baseEmail,
          cleanUser,
          domain,
          total: Math.pow(2, cleanUser.length - 1),
          used: {},
          updatedAt: new Date().toISOString()
        };
      }

      const rec = db.records[baseEmail];
      if (!rec.used) rec.used = {};

      if (!rec.used[rawTo]) {
        const dots = (local.match(/\./g) || []).length;
        rec.used[rawTo] = {
          usedAt: msg.date ? new Date(msg.date).toISOString() : new Date().toISOString(),
          count: 1,
          index: null,
          dots,
          source: 'gmail_sync',
          lastSubject: msg.subject || '',
          lastCode: msg.code || null
        };
        rec.updatedAt = new Date().toISOString();
        addedCount++;
        newEmails.push(rawTo);
      }
    });

    if (addedCount > 0) {
      writeLocalDb(db);
    }
    return { addedCount, newEmails, db };
  }

  async function ensureSeedDatabaseLoaded() {
    if (localStorage.getItem(SEED_FLAG_KEY) === '1') return;
    try {
      const res = await originalFetch('./seed-database.json', { cache: 'no-store' });
      if (res.ok) {
        const seed = await res.json();
        if (seed && typeof seed.records === 'object') {
          const merged = mergeDb(readLocalDb(), seed);
          writeLocalDb(merged);
        }
      }
    } catch {
      // Sin archivo semilla (ej. OTA limpio)
    } finally {
      localStorage.setItem(SEED_FLAG_KEY, '1');
    }
  }

  async function absorbBackgroundArrivedEmails() {
    const imap = getImapPlugin();
    if (!imap) return 0;
    try {
      const cfg = await imap.getConfig();
      const res = await imap.consumeBackgroundArrivedEmails();
      const msgs = (res && res.messages) || [];
      if (msgs.length > 0) {
        const syncRes = syncUsedFromMessagesLocal(msgs, cfg.gmailUser);
        return syncRes.addedCount;
      }
    } catch {
      // ignore
    }
    return 0;
  }

  // Interceptar /api/* solo cuando corre dentro de Android Capacitor
  if (isAndroidNative()) {
    window.fetch = async function (input, init = {}) {
      const url = typeof input === 'string' ? input : (input && input.url) || '';
      const pathOnly = url.split('?')[0];
      const method = ((init && init.method) || 'GET').toUpperCase();

      if (!pathOnly.startsWith('/api/')) {
        return originalFetch(input, init);
      }

      const imap = getImapPlugin();
      let body = {};
      if (init && typeof init.body === 'string' && init.body.trim()) {
        try {
          body = JSON.parse(init.body);
        } catch {
          body = {};
        }
      }

      try {
        if (pathOnly === '/api/config' && method === 'GET') {
          await ensureSeedDatabaseLoaded();
          const cfg = await imap.getConfig();
          return jsonResponse(cfg, 200);
        }

        if (pathOnly === '/api/db') {
          await ensureSeedDatabaseLoaded();
          if (method === 'GET') {
            await absorbBackgroundArrivedEmails();
            return jsonResponse(readLocalDb(), 200);
          }
          if (method === 'POST') {
            if (body && typeof body.records === 'object') {
              writeLocalDb(body);
              return jsonResponse({ ok: true }, 200);
            }
            return jsonResponse({ ok: false, error: 'Formato inválido' }, 400);
          }
        }

        if (pathOnly === '/api/inbox' && method === 'POST') {
          const data = await imap.fetchInbox({
            limit: Number(body.limit) || 25,
            email: body.email || '',
            appPassword: body.appPassword || ''
          });
          const syncResult = syncUsedFromMessagesLocal(data.messages || [], data.email);
          return jsonResponse(
            {
              ok: true,
              email: data.email,
              totalMessages: data.totalMessages || 0,
              messages: data.messages || [],
              syncedUsed: {
                count: syncResult.addedCount,
                newEmails: syncResult.newEmails,
                db: syncResult.db
              }
            },
            200
          );
        }

        if (pathOnly === '/api/inbox/message' && method === 'POST') {
          const data = await imap.fetchMessage({ uid: Number(body.uid) });
          return jsonResponse({ ok: true, message: data.message }, 200);
        }

        if (pathOnly === '/api/inbox/delete' && method === 'POST') {
          const data = await imap.deleteMessage({ uid: Number(body.uid) });
          return jsonResponse({ ok: true, deletedUid: data.deletedUid }, 200);
        }

        if (pathOnly === '/api/inbox/sync-used') {
          const data = await imap.fetchInbox({
            limit: Number(body.limit) || 100,
            email: body.email || '',
            appPassword: body.appPassword || ''
          });
          const syncResult = syncUsedFromMessagesLocal(data.messages || [], data.email);
          return jsonResponse(
            {
              ok: true,
              email: data.email,
              totalInboxMessages: data.totalMessages || 0,
              scannedMessages: (data.messages || []).length,
              syncedCount: syncResult.addedCount,
              newEmails: syncResult.newEmails,
              db: syncResult.db
            },
            200
          );
        }

        // Rutas nativas de RollerCoin (usa CapacitorHttp + localStorage)
        if (pathOnly === '/api/rollercoin/room-optimize' && window.ROLLERCOIN_ANDROID) {
          let profile = body.profile || 'wazabe';
          let includeHistory = body.includeHistory !== false;
          if (method === 'GET' && url.includes('?')) {
            const params = new URLSearchParams(url.slice(url.indexOf('?')));
            profile = params.get('profile') || profile;
            if (params.get('includeHistory') === 'false') includeHistory = false;
          }
          const data = await window.ROLLERCOIN_ANDROID.getRoomData(profile, { includeHistory });
          return jsonResponse({ ok: true, data }, 200);
        }

        if (pathOnly === '/api/rollercoin/history' && window.ROLLERCOIN_ANDROID) {
          if (method === 'GET') {
            let profile = 'wazabe';
            if (url.includes('?')) {
              const params = new URLSearchParams(url.slice(url.indexOf('?')));
              profile = params.get('profile') || profile;
            }
            const res = window.ROLLERCOIN_ANDROID.getProfileHistory(profile);
            return jsonResponse({ ok: true, profile: res.slug, history: res.profileHist }, 200);
          }
          if (method === 'POST') {
            const history = window.ROLLERCOIN_ANDROID.handleHistoryPost(body);
            return jsonResponse({ ok: true, history }, 200);
          }
        }

        if (pathOnly === '/api/rollercoin/inventory' && window.ROLLERCOIN_ANDROID) {
          if (method === 'GET') {
            return jsonResponse({ ok: true, inventory: window.ROLLERCOIN_ANDROID.readInventory() }, 200);
          }
          if (method === 'POST') {
            const inv = window.ROLLERCOIN_ANDROID.handleInventoryPost(body);
            return jsonResponse({ ok: true, count: (inv.miners || []).length, inventory: inv }, 200);
          }
        }
      } catch (err) {
        return jsonResponse({ ok: false, error: (err && err.message) || 'Error nativo Android' }, 400);
      }

      return originalFetch(input, init);
    };
  }

  // ============================================================================
  // CONTROLADOR DE AJUSTES MÓVILES, NOTIFICACIONES Y ACTUALIZACIONES OTA
  // ============================================================================
  const MOBILE_CTRL = {
    pendingOta: null,
    lastOtaCheckAt: 0,
    otaInfo: { activeVersion: APP_VERSION, isUsingOta: false, updateUrl: '' },

    toast(msg) {
      if (window.UI_UTILS && window.UI_UTILS.showToast) {
        window.UI_UTILS.showToast(msg);
      }
    },

    async refreshSettingsUI() {
      const imap = getImapPlugin();
      const ota = getOtaPlugin();

      const badge = document.getElementById('mobileNotifBadge');
      const chkMonitor = document.getElementById('chkBgMonitor');
      const btnPerm = document.getElementById('btnRequestNotifPerm');
      const btnTest = document.getElementById('btnTestNotif');
      const inputEmail = document.getElementById('cfgGmailUser');
      const inputRefresh = document.getElementById('cfgRefreshSeconds');
      const otaVerBadge = document.getElementById('otaVersionBadge');
      const otaUrlInput = document.getElementById('otaUrlInput');
      const btnResetOta = document.getElementById('btnResetOta');

      if (imap) {
        try {
          const cfg = await imap.getConfig();
          if (chkMonitor) chkMonitor.checked = Boolean(cfg.monitorEnabled);
          if (inputEmail) inputEmail.value = cfg.gmailUser || '';
          if (inputRefresh) inputRefresh.value = String(cfg.autoRefreshSeconds || 15);

          if (badge) {
            if (!cfg.hasNotificationPermission) {
              badge.textContent = 'Sin permiso';
              badge.style.background = 'var(--danger-soft)';
              badge.style.color = 'var(--danger)';
            } else if (cfg.monitorEnabled) {
              badge.textContent = 'Activo 24/7';
              badge.style.background = 'var(--success-soft)';
              badge.style.color = 'var(--success)';
            } else {
              badge.textContent = 'Pausado';
              badge.style.background = 'var(--primary-soft)';
              badge.style.color = 'var(--text-muted)';
            }
          }
          if (btnPerm) btnPerm.style.display = cfg.hasNotificationPermission ? 'none' : 'inline-flex';
          if (btnTest) btnTest.disabled = !cfg.hasNotificationPermission;
        } catch {
          // ignore
        }
      } else if (badge) {
        badge.textContent = 'Modo PC';
      }

      if (ota) {
        try {
          const info = await ota.getCurrentInfo();
          this.otaInfo = info;
          if (otaVerBadge) {
            otaVerBadge.textContent = info.isUsingOta ? `v${info.activeVersion} (OTA)` : `v${info.activeVersion}`;
          }
          if (otaUrlInput) otaUrlInput.value = info.updateUrl || '';
          if (btnResetOta) btnResetOta.style.display = info.isUsingOta ? 'inline-flex' : 'none';
        } catch {
          // ignore
        }
      } else if (otaVerBadge) {
        otaVerBadge.textContent = `v${APP_VERSION}`;
      }
    },

    async silentCheckOta(force = false) {
      const ota = getOtaPlugin();
      if (!ota) return;
      const now = Date.now();
      if (!force && now - this.lastOtaCheckAt < 60000) return;
      this.lastOtaCheckAt = now;

      try {
        const info = await ota.getCurrentInfo();
        this.otaInfo = info;
        if (!info.updateUrl) return;
        const res = await ota.checkUpdate({ url: info.updateUrl });
        const banner = document.getElementById('otaBanner');
        if (res && res.hasUpdate && banner) {
          this.pendingOta = res;
          document.getElementById('otaBannerTitle').textContent = `Existe una nueva versión (v${res.remoteVersion})`;
          document.getElementById('otaBannerText').textContent = res.notes || 'Lista para aplicar sin reinstalar';
          banner.style.display = 'flex';
        } else if (banner) {
          banner.style.display = 'none';
        }
      } catch {
        // Sin conexión o URL no configurada
      }
    },

    async applyPendingOta() {
      const ota = getOtaPlugin();
      if (!ota || !this.pendingOta) return;
      const bannerBtn = document.getElementById('otaBannerBtn');
      const modalBtn = document.getElementById('btnApplyOta');
      if (bannerBtn) {
        bannerBtn.disabled = true;
        bannerBtn.textContent = 'Actualizando...';
      }
      if (modalBtn) modalBtn.disabled = true;
      this.toast(`Descargando v${this.pendingOta.remoteVersion}...`);
      try {
        await ota.downloadAndApply({
          version: this.pendingOta.version || this.pendingOta.remoteVersion,
          bundleUrl: this.pendingOta.bundleUrl,
          sha256: this.pendingOta.sha256 || ''
        });
        this.toast('Actualización aplicada. Recargando...');
      } catch (err) {
        this.toast((err && err.message) || 'Error aplicando actualización');
        if (bannerBtn) {
          bannerBtn.disabled = false;
          bannerBtn.textContent = 'Actualizar';
        }
        if (modalBtn) modalBtn.disabled = false;
      }
    },

    bindUI() {
      const modal = document.getElementById('mobileSettingsModal');
      const btnOpen = document.getElementById('btnOpenMobileSettings');
      const btnClose = document.getElementById('btnCloseMobileSettings');

      if (btnOpen && modal) {
        btnOpen.addEventListener('click', async () => {
          await this.refreshSettingsUI();
          modal.classList.add('open');
        });
      }
      if (btnClose && modal) {
        btnClose.addEventListener('click', () => modal.classList.remove('open'));
        modal.addEventListener('click', (e) => {
          if (e.target === modal) modal.classList.remove('open');
        });
      }

      const chkMonitor = document.getElementById('chkBgMonitor');
      if (chkMonitor) {
        chkMonitor.addEventListener('change', async () => {
          const imap = getImapPlugin();
          if (!imap) return;
          try {
            const res = await imap.setMonitorEnabled({ enabled: chkMonitor.checked });
            await this.refreshSettingsUI();
            this.toast(res.monitorEnabled ? '🔔 Monitor de correos activado 24/7' : 'Monitor pausado');
          } catch (err) {
            this.toast((err && err.message) || 'Error al cambiar monitor');
          }
        });
      }

      const btnPerm = document.getElementById('btnRequestNotifPerm');
      if (btnPerm) {
        btnPerm.addEventListener('click', async () => {
          const imap = getImapPlugin();
          if (!imap) return;
          const res = await imap.requestNotificationPermission();
          await this.refreshSettingsUI();
          this.toast(res.granted ? '✅ Permiso concedido' : 'Activa las notificaciones en Ajustes de Android');
        });
      }

      const btnTest = document.getElementById('btnTestNotif');
      if (btnTest) {
        btnTest.addEventListener('click', async () => {
          const imap = getImapPlugin();
          if (!imap) {
            this.toast('Las notificaciones de bandeja funcionan en Android');
            return;
          }
          try {
            await imap.testNotification({ code: '744720' });
            this.toast('🔔 Notificación enviada a tu bandeja del teléfono');
          } catch (err) {
            this.toast((err && err.message) || 'No se pudo enviar notificación');
          }
        });
      }

      const btnSaveGmail = document.getElementById('btnSaveGmailConfig');
      if (btnSaveGmail) {
        btnSaveGmail.addEventListener('click', async () => {
          const imap = getImapPlugin();
          if (!imap) {
            this.toast('En PC edita el archivo .env');
            return;
          }
          const email = (document.getElementById('cfgGmailUser').value || '').trim();
          const appPassword = (document.getElementById('cfgGmailPass').value || '').trim();
          const autoRefreshSeconds = Number(document.getElementById('cfgRefreshSeconds').value) || 15;
          try {
            await imap.saveCredentials({ email, appPassword, autoRefreshSeconds });
            document.getElementById('cfgGmailPass').value = '';
            await this.refreshSettingsUI();
            if (window.INBOX_MODULE) window.INBOX_MODULE.fetchMessages(false);
            this.toast('✅ Configuración Gmail guardada');
          } catch (err) {
            this.toast((err && err.message) || 'Error guardando configuración');
          }
        });
      }

      const btnSaveOta = document.getElementById('btnSaveOtaUrl');
      if (btnSaveOta) {
        btnSaveOta.addEventListener('click', async () => {
          const ota = getOtaPlugin();
          if (!ota) return;
          const url = (document.getElementById('otaUrlInput').value || '').trim();
          try {
            await ota.setUpdateUrl({ url });
            await this.refreshSettingsUI();
            this.toast('URL OTA guardada');
          } catch (err) {
            this.toast((err && err.message) || 'URL inválida');
          }
        });
      }

      const btnCheckOta = document.getElementById('btnCheckOta');
      if (btnCheckOta) {
        btnCheckOta.addEventListener('click', async () => {
          const ota = getOtaPlugin();
          if (!ota) {
            this.toast('Las actualizaciones OTA funcionan en Android');
            return;
          }
          const box = document.getElementById('otaResultBox');
          const txt = document.getElementById('otaResultText');
          const applyBtn = document.getElementById('btnApplyOta');
          const url = (document.getElementById('otaUrlInput').value || '').trim();

          box.style.display = 'block';
          applyBtn.style.display = 'none';
          txt.textContent = 'Buscando actualización...';
          try {
            if (url) await ota.setUpdateUrl({ url });
            const res = await ota.checkUpdate({ url });
            if (res.hasUpdate) {
              this.pendingOta = res;
              txt.textContent = `Nueva versión v${res.remoteVersion} disponible${res.notes ? `: ${res.notes}` : ''}`;
              applyBtn.style.display = 'inline-flex';
            } else {
              txt.textContent = `Ya tienes la versión más reciente (v${res.currentVersion}).`;
            }
          } catch (err) {
            txt.textContent = (err && err.message) || 'Error consultando actualizaciones.';
          }
        });
      }

      const btnApplyOta = document.getElementById('btnApplyOta');
      if (btnApplyOta) btnApplyOta.addEventListener('click', () => this.applyPendingOta());

      const otaBannerBtn = document.getElementById('otaBannerBtn');
      if (otaBannerBtn) otaBannerBtn.addEventListener('click', () => this.applyPendingOta());

      const btnResetOta = document.getElementById('btnResetOta');
      if (btnResetOta) {
        btnResetOta.addEventListener('click', async () => {
          const ota = getOtaPlugin();
          if (!ota) return;
          if (!confirm('¿Restaurar la app a la versión base del APK?')) return;
          await ota.resetToBundled();
        });
      }

      document.addEventListener('visibilitychange', () => {
        if (document.visibilityState === 'visible') {
          this.silentCheckOta();
          if (isAndroidNative() && window.INBOX_MODULE) {
            window.INBOX_MODULE.fetchMessages(true);
          }
        }
      });

      // Al iniciar en Android: solicitar permiso de notificaciones si falta y comprobar OTA
      if (isAndroidNative()) {
        const imap = getImapPlugin();
        imap.getConfig().then((cfg) => {
          if (!cfg.hasNotificationPermission) {
            imap.requestNotificationPermission().catch(() => {});
          }
        }).catch(() => {});
        this.silentCheckOta(true);
      }
    }
  };

  window.ANDROID_MOBILE = MOBILE_CTRL;
  document.addEventListener('DOMContentLoaded', () => MOBILE_CTRL.bindUI());
})();
