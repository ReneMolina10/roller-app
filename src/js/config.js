/**
 * ============================================================================
 * MÓDULO: CONFIGURACIÓN, ESTADO GLOBAL Y UTILIDADES UI
 * ============================================================================
 */
window.APP_CONFIG = {
  STORAGE_KEY: 'calculadora_correos_db_v1',
  THEME_KEY: 'calculadora_correos_theme',
  PAGE_SIZE: 100,
  INBOX_LIMIT: 25,
  AUTO_REFRESH_SECONDS: 15,
  DEFAULT_THEME: 'dark',
  MAX_PREGEN_CHARS: 15,
  MAX_TOTAL_CHARS: 52,
  SCAN_LIMIT: 50000,
  DEFAULT_DOMAIN: 'gmail.com',
  DEFAULT_EMAIL: 'rene1rollercoin1cuentas@gmail.com',
  ROLLERCOIN_DEFAULT_PROFILE: 'https://rollercoin.com/p/wazabe',

  async loadFromEnv() {
    try {
      const res = await fetch('/api/config', { cache: 'no-store' });
      if (!res.ok) return;
      const envCfg = await res.json();
      if (envCfg.gmailUser) this.DEFAULT_EMAIL = envCfg.gmailUser;
      if (envCfg.pageSize) this.PAGE_SIZE = Number(envCfg.pageSize);
      if (envCfg.inboxLimit) this.INBOX_LIMIT = Number(envCfg.inboxLimit);
      if (envCfg.autoRefreshSeconds) this.AUTO_REFRESH_SECONDS = Number(envCfg.autoRefreshSeconds);
      if (envCfg.defaultTheme) this.DEFAULT_THEME = envCfg.defaultTheme;
      if (envCfg.rollercoinDefaultProfile) this.ROLLERCOIN_DEFAULT_PROFILE = envCfg.rollercoinDefaultProfile;
    } catch {
      // Fallback a valores locales si no responde el servidor
    }
  }
};

window.APP_STATE = {
  currentBaseEmail: '',
  currentCleanUser: '',
  currentDomain: window.APP_CONFIG.DEFAULT_DOMAIN,
  totalPossible: 0,
  isVirtualMode: false,
  allCombinations: [],
  filteredCombinations: [],
  currentPage: 1,
  pendingConfirmEmail: null,
  db: {
    records: {}
  }
};

window.UI_UTILS = {
  async copyText(text, label = 'Copiado') {
    try {
      await navigator.clipboard.writeText(text);
      this.showToast(`${label}: ${text}`);
      return true;
    } catch {
      this.showToast('No se pudo copiar al portapapeles');
      return false;
    }
  },

  showToast(msg) {
    const toast = document.getElementById('toast');
    if (!toast) return;
    toast.textContent = msg;
    toast.classList.add('show');
    clearTimeout(this._toastTimer);
    this._toastTimer = setTimeout(() => {
      toast.classList.remove('show');
    }, 2400);
  },

  formatDateTime(isoString) {
    if (!isoString) return '';
    try {
      const d = new Date(isoString);
      return d.toLocaleString('es-MX', {
        day: '2-digit',
        month: '2-digit',
        year: 'numeric',
        hour: '2-digit',
        minute: '2-digit'
      });
    } catch {
      return isoString;
    }
  },

  formatHighlightedLocal(local) {
    return (local || '')
      .split('.')
      .map(part => part.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;'))
      .join('<span class="dot-char">.</span>');
  },

  formatHighlightedEmailFull(fullEmail) {
    if (!fullEmail || !fullEmail.includes('@')) return fullEmail || '-';
    const [local, domain] = fullEmail.split('@');
    return `${this.formatHighlightedLocal(local)}<span class="domain-part">@${domain}</span>`;
  }
};
