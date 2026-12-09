/**
 * ============================================================================
 * MÓDULO: BANDEJA DE ENTRADA GMAIL Y VISOR EN MODAL (USA VARIABLES DE .ENV)
 * ============================================================================
 */
window.INBOX_MODULE = {
  messages: [],
  activeUid: null,
  isFetching: false,
  autoRefreshTimer: null,

  showError(msg) {
    const box = document.getElementById('inboxErrorBox');
    if (!msg) {
      box.style.display = 'none';
      box.textContent = '';
      return;
    }
    box.textContent = msg;
    box.style.display = 'block';
  },

  async fetchMessages(silent = false) {
    if (this.isFetching) return;
    const btnFetch = document.getElementById('btnFetchInbox');
    const badge = document.getElementById('inboxStatusBadge');

    this.showError('');
    this.isFetching = true;
    const origText = btnFetch.textContent;
    btnFetch.textContent = '⏳...';
    btnFetch.disabled = true;

    try {
      const res = await fetch('/api/inbox', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ limit: APP_CONFIG.INBOX_LIMIT })
      });
      const data = await res.json();
      if (!res.ok || !data.ok) {
        throw new Error(data.error || 'No se pudo conectar a la bandeja.');
      }

      this.messages = data.messages || [];
      this.renderLatestCode();
      badge.textContent = `Conectado (${data.totalMessages.toLocaleString()})`;
      badge.style.background = 'var(--success-soft)';
      badge.style.color = 'var(--success)';
      document.getElementById('inboxAccountLabel').textContent = `Cuenta (.env): ${data.email}`;
      document.getElementById('inboxLastSyncText').textContent = `Sync: ${new Date().toLocaleTimeString()}`;

      // Si llegaron correos que aún no estaban en la base de datos local, actualizamos automáticamente
      if (data.syncedUsed && data.syncedUsed.count > 0) {
        if (data.syncedUsed.db) {
          APP_STATE.db = DB.mergeDatabases(APP_STATE.db, data.syncedUsed.db);
          DB.save();
        }
        GENERATOR_MODULE.updateSummaryAndNext();
        GENERATOR_MODULE.applyFiltersAndRender(false);
        UI_UTILS.showToast(`🔄 Se detectaron y sincronizaron ${data.syncedUsed.count} correos usados desde Gmail`);
      }

      this.renderList();
      if (!silent && (!data.syncedUsed || data.syncedUsed.count === 0)) {
        UI_UTILS.showToast('Bandeja actualizada');
      }
    } catch (err) {
      badge.textContent = 'Error .env';
      badge.style.background = 'var(--danger-soft)';
      badge.style.color = 'var(--danger)';
      this.showError(err.message);
    } finally {
      this.isFetching = false;
      btnFetch.textContent = origText;
      btnFetch.disabled = false;
    }
  },

  renderList() {
    const query = document.getElementById('inboxSearchInput').value.trim().toLowerCase();
    const listEl = document.getElementById('inboxList');
    const countEl = document.getElementById('inboxCountText');

    const filtered = this.messages.filter(m => {
      if (!query) return true;
      return (
        (m.to && m.to.toLowerCase().includes(query)) ||
        (m.subject && m.subject.toLowerCase().includes(query)) ||
        (m.from && m.from.toLowerCase().includes(query))
      );
    });

    countEl.textContent = `${filtered.length} correos recientes (clic para abrir en modal)`;

    if (filtered.length === 0) {
      listEl.innerHTML =
        '<div style="padding: 2rem; text-align: center; color: var(--text-muted);">No hay correos para mostrar.</div>';
      return;
    }

    listEl.innerHTML = '';
    filtered.forEach(msg => {
      const item = document.createElement('div');
      item.className = 'inbox-item';
      const safeSubject = (msg.subject || '(Sin asunto)').replace(/</g, '&lt;').replace(/>/g, '&gt;');
      const safeFrom = (msg.from || 'Desconocido').replace(/</g, '&lt;').replace(/>/g, '&gt;');
      const dateShort = msg.date ? UI_UTILS.formatDateTime(msg.date) : '';

      item.innerHTML = `
        <div class="inbox-item-top">
          <span class="inbox-from">${safeFrom}</span>
          <div style="display: flex; align-items: center; gap: 0.45rem;">
            <span class="inbox-date">${dateShort}</span>
            <button type="button" class="btn-danger-outline btn-sm btn-delete-inbox" data-uid="${msg.uid}" title="Eliminar correo">
              🗑️
            </button>
          </div>
        </div>
        <div class="inbox-subject">${safeSubject}</div>
        <div class="inbox-item-bottom">
          <div class="inbox-to-pill">Para: ${UI_UTILS.formatHighlightedEmailFull(msg.to)}</div>
          ${msg.code ? `<button type="button" class="code-pill btn-copy-code" data-code="${msg.code}" title="Copiar código">🔑 ${msg.code} 📋</button>` : ''}
        </div>
      `;

      item.addEventListener('click', (e) => {
        const codeBtn = e.target.closest('.btn-copy-code');
        if (codeBtn) {
          e.stopPropagation();
          UI_UTILS.copyText(codeBtn.getAttribute('data-code'), 'Código copiado');
          return;
        }
        if (e.target.closest('.btn-delete-inbox')) {
          e.stopPropagation();
          this.deleteMessage(msg.uid);
          return;
        }
        this.openMessageModal(msg.uid);
      });

      listEl.appendChild(item);
    });
  },

  renderLatestCode() {
    const box = document.getElementById('latestCodeBox');
    const latest = this.messages.find(m => m.code);
    if (!latest) {
      box.style.display = 'none';
      return;
    }
    const safeFrom = (latest.from || '').replace(/</g, '&lt;').replace(/>/g, '&gt;');
    document.getElementById('latestCodeValue').textContent = latest.code;
    document.getElementById('latestCodeMeta').innerHTML =
      `De: ${safeFrom} • ${UI_UTILS.formatDateTime(latest.date)} • Para: ${UI_UTILS.formatHighlightedEmailFull(latest.to)}`;
    document.getElementById('btnCopyLatestCode').setAttribute('data-code', latest.code);
    box.style.display = 'flex';
  },

  async openMessageModal(uid) {
    this.activeUid = uid;
    document.getElementById('viewerCodeBox').style.display = 'none';
    const modal = document.getElementById('emailViewerModal');
    const subjectEl = document.getElementById('viewerSubject');
    const fromEl = document.getElementById('viewerFrom');
    const toEl = document.getElementById('viewerTo');
    const dateEl = document.getElementById('viewerDate');
    const bodyEl = document.getElementById('viewerBody');

    modal.classList.add('open');
    subjectEl.textContent = 'Cargando correo...';
    fromEl.textContent = '...';
    toEl.innerHTML = '...';
    dateEl.textContent = '...';
    bodyEl.innerHTML = '<div style="color: var(--text-muted); padding: 1rem 0;">Descargando contenido del mensaje...</div>';

    try {
      const res = await fetch('/api/inbox/message', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ uid })
      });
      const data = await res.json();
      if (!res.ok || !data.ok) {
        throw new Error(data.error || 'Error al cargar el mensaje.');
      }

      const msg = data.message;
      subjectEl.textContent = msg.subject;
      fromEl.textContent = msg.from;
      toEl.innerHTML = UI_UTILS.formatHighlightedEmailFull(msg.to);
      dateEl.textContent = UI_UTILS.formatDateTime(msg.date);

      if (msg.code) {
        document.getElementById('viewerCodeValue').textContent = msg.code;
        document.getElementById('btnCopyViewerCode').setAttribute('data-code', msg.code);
        document.getElementById('viewerCodeBox').style.display = 'flex';
      }

      if (msg.html) {
        bodyEl.innerHTML = '';
        const iframe = document.createElement('iframe');
        iframe.className = 'message-viewer-iframe';
        iframe.setAttribute('sandbox', 'allow-popups allow-popups-to-escape-sandbox');
        iframe.srcdoc = msg.html;
        bodyEl.appendChild(iframe);
      } else {
        bodyEl.textContent = msg.text || '(Mensaje sin contenido de texto)';
      }
    } catch (err) {
      bodyEl.innerHTML = `<div style="color: var(--danger);">${err.message}</div>`;
    }
  },

  closeMessageModal() {
    document.getElementById('emailViewerModal').classList.remove('open');
    this.activeUid = null;
  },

  async syncAllUsedWithGmail() {
    const btn = document.getElementById('btnSyncInboxUsed');
    const origText = btn ? btn.textContent : '';
    if (btn) {
      btn.disabled = true;
      btn.textContent = '⏳ Sincronizando...';
    }

    try {
      const res = await fetch('/api/inbox/sync-used', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ limit: 100 })
      });
      const data = await res.json();
      if (!res.ok || !data.ok) {
        throw new Error(data.error || 'No se pudo sincronizar con Gmail.');
      }

      if (data.db) {
        APP_STATE.db = DB.mergeDatabases(APP_STATE.db, data.db);
        DB.save();
      }

      GENERATOR_MODULE.updateSummaryAndNext();
      GENERATOR_MODULE.applyFiltersAndRender(false);
      this.fetchMessages(true);

      if (data.syncedCount > 0) {
        const details = (data.newEmails || []).slice(0, 3).join(', ');
        const moreTxt = (data.newEmails || []).length > 3 ? ` (+${data.newEmails.length - 3} más)` : '';
        UI_UTILS.showToast(`🎉 ¡Sincronizados ${data.syncedCount} correos usados!: ${details}${moreTxt}`);
      } else {
        UI_UTILS.showToast(`✨ Base de datos al día: los correos recibidos ya estaban registrados como usados`);
      }
    } catch (err) {
      UI_UTILS.showToast(`Error de sincronización: ${err.message}`);
    } finally {
      if (btn) {
        btn.disabled = false;
        btn.textContent = origText || '⚡ Sync con Gmail';
      }
    }
  },

  async deleteMessage(uid) {
    if (!uid) return;
    try {
      UI_UTILS.showToast('Eliminando correo...');
      const res = await fetch('/api/inbox/delete', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ uid })
      });
      const data = await res.json();
      if (!res.ok || !data.ok) {
        throw new Error(data.error || 'No se pudo eliminar el correo.');
      }

      this.messages = this.messages.filter(m => m.uid !== Number(uid));
      if (this.activeUid === Number(uid)) {
        this.closeMessageModal();
      }
      this.renderList();
      UI_UTILS.showToast('Correo eliminado');
    } catch (err) {
      this.showError(err.message);
    }
  },

  init() {
    const chkAuto = document.getElementById('chkAutoRefresh');
    const viewerModal = document.getElementById('emailViewerModal');
    const intervalMs = (APP_CONFIG.AUTO_REFRESH_SECONDS || 15) * 1000;

    document.getElementById('autoRefreshLabel').textContent = `Auto (${APP_CONFIG.AUTO_REFRESH_SECONDS || 15}s)`;

    document.getElementById('btnFetchInbox').addEventListener('click', () => {
      this.fetchMessages(false);
    });

    document.getElementById('inboxSearchInput').addEventListener('input', () => this.renderList());

    document.getElementById('btnCloseViewerModal').addEventListener('click', () => this.closeMessageModal());
    viewerModal.addEventListener('click', (e) => {
      if (e.target === viewerModal) this.closeMessageModal();
    });

    document.getElementById('btnDeleteViewerMsg').addEventListener('click', () => {
      if (this.activeUid) this.deleteMessage(this.activeUid);
    });

    ['btnCopyLatestCode', 'btnCopyViewerCode'].forEach(id => {
      document.getElementById(id).addEventListener('click', (e) => {
        const code = e.currentTarget.getAttribute('data-code');
        if (code) UI_UTILS.copyText(code, 'Código copiado');
      });
    });

    const savedAuto = localStorage.getItem('calculadora_correos_autorefresh');
    const isAutoOn = savedAuto === null ? true : savedAuto === '1';

    chkAuto.checked = isAutoOn;
    chkAuto.addEventListener('change', () => {
      clearInterval(this.autoRefreshTimer);
      localStorage.setItem('calculadora_correos_autorefresh', chkAuto.checked ? '1' : '0');
      if (chkAuto.checked) {
        this.fetchMessages(true);
        this.autoRefreshTimer = setInterval(() => this.fetchMessages(true), intervalMs);
      }
    });

    this.fetchMessages(true);

    if (isAutoOn) {
      this.autoRefreshTimer = setInterval(() => this.fetchMessages(true), intervalMs);
    }
  }
};
