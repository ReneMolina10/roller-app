/**
 * ============================================================================
 * MÓDULO PRINCIPAL: INICIALIZACIÓN Y EVENTOS GENERALES
 * ============================================================================
 */
async function initApp() {
  // 1. Cargar variables globales desde .env (/api/config) y Base de Datos
  await APP_CONFIG.loadFromEnv();
  await DB.load();

  if (APP_CONFIG.DEFAULT_EMAIL) {
    document.getElementById('emailInput').value = APP_CONFIG.DEFAULT_EMAIL;
  }

  // Tema claro / oscuro
  const themeToggle = document.getElementById('themeToggle');
  const savedTheme = localStorage.getItem(APP_CONFIG.THEME_KEY) || APP_CONFIG.DEFAULT_THEME;
  if (savedTheme === 'light') {
    document.documentElement.setAttribute('data-theme', 'light');
    themeToggle.textContent = '🌙';
  } else {
    themeToggle.textContent = '☀️';
  }

  themeToggle.addEventListener('click', () => {
    const isLight = document.documentElement.getAttribute('data-theme') === 'light';
    if (isLight) {
      document.documentElement.removeAttribute('data-theme');
      localStorage.setItem(APP_CONFIG.THEME_KEY, 'dark');
      themeToggle.textContent = '☀️';
    } else {
      document.documentElement.setAttribute('data-theme', 'light');
      localStorage.setItem(APP_CONFIG.THEME_KEY, 'light');
      themeToggle.textContent = '🌙';
    }
  });

  // Formulario del generador (Columna izquierda)
  document.getElementById('calcForm').addEventListener('submit', (e) => {
    e.preventDefault();
    GENERATOR_MODULE.calculate();
  });

  // Botón copiar siguiente disponible
  document.getElementById('btnCopyNext').addEventListener('click', () => {
    const nextItem = GENERATOR_MODULE.getNextAvailableItem();
    if (!nextItem) return;
    GENERATOR_MODULE.executeCopyAndMarkUsed(nextItem.email, {
      index: nextItem.index,
      dots: nextItem.dots
    });
  });

  // Reiniciar usados
  document.getElementById('btnResetRecord').addEventListener('click', () => {
    const record = DB.getRecord();
    if (!record || Object.keys(record.used).length === 0) {
      UI_UTILS.showToast('No hay correos marcados como usados.');
      return;
    }
    if (confirm(`¿Reiniciar a "No usados" todos los correos de ${APP_STATE.currentBaseEmail}?`)) {
      DB.resetCurrentRecord();
      GENERATOR_MODULE.updateSummaryAndNext();
      GENERATOR_MODULE.applyFiltersAndRender(false);
      UI_UTILS.showToast('Conteo reiniciado.');
    }
  });

  // Clic en copiar o desmarcar en la lista
  document.getElementById('emailList').addEventListener('click', (e) => {
    const unmarkBtn = e.target.closest('.btn-unmark');
    if (unmarkBtn) {
      const email = unmarkBtn.getAttribute('data-email');
      DB.unmarkUsed(email);
      GENERATOR_MODULE.updateSummaryAndNext();
      GENERATOR_MODULE.applyFiltersAndRender(false);
      UI_UTILS.showToast(`Correo disponible de nuevo: ${email}`);
      return;
    }

    const copyBtn = e.target.closest('.btn-copy');
    if (!copyBtn) return;
    const email = copyBtn.getAttribute('data-email');
    const index = Number(copyBtn.getAttribute('data-index')) || null;
    const dots = Number(copyBtn.getAttribute('data-dots')) || 0;
    GENERATOR_MODULE.requestCopyEmail(email, { index, dots });
  });

  // Modal de confirmación de correo repetido
  const confirmModal = document.getElementById('confirmModal');
  const closeConfirm = () => {
    APP_STATE.pendingConfirmEmail = null;
    confirmModal.classList.remove('open');
  };

  document.getElementById('btnModalCancel').addEventListener('click', closeConfirm);
  confirmModal.addEventListener('click', (e) => {
    if (e.target === confirmModal) closeConfirm();
  });
  document.getElementById('btnModalConfirm').addEventListener('click', () => {
    const pending = APP_STATE.pendingConfirmEmail;
    closeConfirm();
    if (pending && pending.email) {
      GENERATOR_MODULE.executeCopyAndMarkUsed(pending.email, pending.meta);
    }
  });

  // Cerrar modales con tecla Escape
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
      closeConfirm();
      INBOX_MODULE.closeMessageModal();
      const storageModal = document.getElementById('storageModal');
      if (storageModal) storageModal.classList.remove('open');
    }
  });

  // Sincronizar usados con Gmail desde la bandeja
  const btnSyncUsed = document.getElementById('btnSyncInboxUsed');
  if (btnSyncUsed) {
    btnSyncUsed.addEventListener('click', () => {
      INBOX_MODULE.syncAllUsedWithGmail();
    });
  }

  // Exportar Base de Datos (JSON)
  const btnExport = document.getElementById('btnExportDb');
  if (btnExport) {
    btnExport.addEventListener('click', () => {
      const dataStr = 'data:text/json;charset=utf-8,' + encodeURIComponent(JSON.stringify(APP_STATE.db, null, 2));
      const downloadAnchor = document.createElement('a');
      downloadAnchor.setAttribute('href', dataStr);
      downloadAnchor.setAttribute('download', `database_correos_${new Date().toISOString().slice(0, 10)}.json`);
      document.body.appendChild(downloadAnchor);
      downloadAnchor.click();
      downloadAnchor.remove();
      UI_UTILS.showToast('Base de datos exportada');
    });
  }

  // Importar y Fusionar Base de Datos (JSON de compañero)
  const inputImport = document.getElementById('inputImportDb');
  if (inputImport) {
    inputImport.addEventListener('change', (e) => {
      const file = e.target.files && e.target.files[0];
      if (!file) return;
      const reader = new FileReader();
      reader.onload = (event) => {
        try {
          const imported = JSON.parse(event.target.result);
          if (!imported || typeof imported.records !== 'object') {
            throw new Error('Formato de archivo inválido.');
          }
          APP_STATE.db = DB.mergeDatabases(APP_STATE.db, imported);
          DB.save();
          GENERATOR_MODULE.updateSummaryAndNext();
          GENERATOR_MODULE.applyFiltersAndRender(false);
          UI_UTILS.showToast('✅ Base de datos importada y fusionada con éxito');
        } catch (err) {
          alert('Error al importar archivo: ' + err.message);
        } finally {
          inputImport.value = '';
        }
      };
      reader.readAsText(file);
    });
  }

  // Navegación ordenada entre Módulos (Generador / Bandeja / RollerCoin)
  const navTabs = document.querySelectorAll('.main-tab-btn');
  let activeMainTab = 'generator';

  function applyActiveMainTab(tab) {
    activeMainTab = tab;
    const isMobile = window.innerWidth <= 1080;
    const emailsMod = document.getElementById('moduleEmails');
    const colGen = document.getElementById('colGenerator');
    const colInb = document.getElementById('colInbox');
    const rcMod = document.getElementById('moduleRollercoin');

    navTabs.forEach((b) => b.classList.toggle('active', b.getAttribute('data-tab') === tab));

    if (tab === 'rollercoin') {
      emailsMod.style.display = 'none';
      rcMod.style.display = 'flex';
      return;
    }

    rcMod.style.display = 'none';
    emailsMod.style.display = 'grid';

    if (isMobile) {
      if (colGen) colGen.style.display = tab === 'generator' ? 'flex' : 'none';
      if (colInb) colInb.style.display = tab === 'inbox' ? 'flex' : 'none';
    } else {
      if (colGen) colGen.style.display = 'flex';
      if (colInb) colInb.style.display = 'flex';
    }
  }

  navTabs.forEach((btn) => {
    btn.addEventListener('click', () => {
      applyActiveMainTab(btn.getAttribute('data-tab'));
    });
  });

  window.addEventListener('resize', () => applyActiveMainTab(activeMainTab));
  applyActiveMainTab('generator');

  // Filtros simples del generador
  document.getElementById('searchFilter').addEventListener('input', () => GENERATOR_MODULE.applyFiltersAndRender(true));
  document.getElementById('statusFilter').addEventListener('change', () => GENERATOR_MODULE.applyFiltersAndRender(true));

  // Inicializar generador y bandeja
  GENERATOR_MODULE.calculate();
  INBOX_MODULE.init();

  // Sincronización automática periódica en segundo plano con el servidor local
  setInterval(() => {
    DB.syncWithServer();
  }, 8000);

  // Inicializar módulo RollerCoin
  if (window.ROLLERCOIN_MODULE && typeof window.ROLLERCOIN_MODULE.init === 'function') {
    window.ROLLERCOIN_MODULE.init();
  }
}

initApp();
