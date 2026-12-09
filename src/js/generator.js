/**
 * ============================================================================
 * MÓDULO: GENERADOR DE COMBINACIONES Y PAGINACIÓN DE 100 EN 100 (COLUMNA IZQ)
 * ============================================================================
 */
window.GENERATOR_MODULE = {
  getCombinationAtIndex(cleanUser, domain, index1Based) {
    const n = cleanUser.length;
    let rem = index1Based - 1;
    let startIndex = 0;
    const parts = [];
    let dots = 0;

    while (rem > 0 && startIndex < n) {
      rem -= 1;
      for (let i = startIndex + 1; i < n; i++) {
        const subtreeSize = Math.pow(2, n - 1 - i);
        if (rem < subtreeSize) {
          parts.push(cleanUser.slice(startIndex, i));
          dots++;
          startIndex = i;
          break;
        } else {
          rem -= subtreeSize;
        }
      }
    }

    parts.push(cleanUser.slice(startIndex));
    const local = parts.join('.');
    return {
      index: index1Based,
      local,
      email: `${local}@${domain}`,
      dots
    };
  },

  generateAllProgressiveCombinations(cleanUser, domain) {
    const results = [];
    const n = cleanUser.length;
    if (n === 0) return results;

    let seqIndex = 1;
    function helper(startIndex, prefix, dotsCount) {
      const local = prefix + cleanUser.slice(startIndex);
      results.push({
        index: seqIndex++,
        local,
        email: `${local}@${domain}`,
        dots: dotsCount
      });

      for (let i = startIndex + 1; i < n; i++) {
        helper(i, prefix + cleanUser.slice(startIndex, i) + '.', dotsCount + 1);
      }
    }

    helper(0, '', 0);
    return results;
  },

  getNextAvailableItem() {
    const total = APP_STATE.totalPossible;
    if (total === 0) return null;

    if (!APP_STATE.isVirtualMode) {
      for (const item of APP_STATE.allCombinations) {
        if (!DB.isUsed(item.email)) return item;
      }
      return null;
    }

    const record = DB.getRecord();
    const maxCheck = Math.min(total, Object.keys(record ? record.used : {}).length + 5);
    for (let idx = 1; idx <= maxCheck; idx++) {
      const item = this.getCombinationAtIndex(APP_STATE.currentCleanUser, APP_STATE.currentDomain, idx);
      if (!DB.isUsed(item.email)) return item;
    }
    return null;
  },

  updateSummaryAndNext() {
    const total = APP_STATE.totalPossible;
    const record = DB.getRecord();
    const usedCount = record ? Object.keys(record.used).length : 0;
    const availableCount = Math.max(0, total - usedCount);

    document.getElementById('statTotal').textContent = total.toLocaleString();
    document.getElementById('statUsed').textContent = usedCount.toLocaleString();
    document.getElementById('statAvailable').textContent = availableCount.toLocaleString();

    const nextEmailValue = document.getElementById('nextEmailValue');
    const nextEmailMeta = document.getElementById('nextEmailMeta');
    const btnCopyNext = document.getElementById('btnCopyNext');

    const nextItem = this.getNextAvailableItem();
    if (!nextItem) {
      nextEmailValue.innerHTML = '¡Todas las combinaciones fueron usadas!';
      nextEmailMeta.textContent = `${total.toLocaleString()} completadas`;
      btnCopyNext.disabled = true;
    } else {
      nextEmailValue.innerHTML = `${UI_UTILS.formatHighlightedLocal(nextItem.local)}<span class="domain-part">@${APP_STATE.currentDomain}</span>`;
      nextEmailMeta.textContent = `Combinación #${nextItem.index.toLocaleString()} (${nextItem.dots} ${nextItem.dots === 1 ? 'punto' : 'puntos'})`;
      btnCopyNext.disabled = false;
    }

    this.renderDbRecordsChips();
  },

  renderDbRecordsChips() {
    const container = document.getElementById('dbRecordsList');
    const records = Object.values(APP_STATE.db.records).sort(
      (a, b) => new Date(b.updatedAt) - new Date(a.updatedAt)
    );

    if (records.length === 0) {
      container.innerHTML = '';
      return;
    }

    container.innerHTML = '';
    records.forEach(rec => {
      const usedCount = Object.keys(rec.used || {}).length;
      const isActive = rec.baseEmail === APP_STATE.currentBaseEmail;

      const chip = document.createElement('div');
      chip.className = `db-chip ${isActive ? 'active' : ''}`;
      chip.innerHTML = `
        <span class="db-chip-email">${rec.baseEmail}</span>
        <span class="db-chip-count">(${usedCount.toLocaleString()} usados)</span>
        <button type="button" class="db-chip-delete" data-delete-email="${rec.baseEmail}" title="Eliminar registro">✕</button>
      `;

      chip.addEventListener('click', (e) => {
        if (e.target.closest('.db-chip-delete')) {
          const emailToDelete = e.target.getAttribute('data-delete-email');
          DB.deleteRecord(emailToDelete);
          this.renderDbRecordsChips();
          if (emailToDelete === APP_STATE.currentBaseEmail) {
            DB.ensureRecord(APP_STATE.currentCleanUser, APP_STATE.currentDomain, APP_STATE.totalPossible);
            this.updateSummaryAndNext();
            this.applyFiltersAndRender(false);
          }
          UI_UTILS.showToast(`Registro eliminado: ${emailToDelete}`);
          return;
        }
        document.getElementById('emailInput').value = rec.baseEmail;
        this.calculate();
      });

      container.appendChild(chip);
    });
  },

  isDefaultUnfilteredView() {
    const query = document.getElementById('searchFilter').value.trim();
    const statusVal = document.getElementById('statusFilter').value;
    return !query && statusVal === 'all';
  },

  applyFiltersAndRender(resetPage = true) {
    const query = document.getElementById('searchFilter').value.trim().toLowerCase();
    const statusVal = document.getElementById('statusFilter').value;

    if (!APP_STATE.isVirtualMode) {
      APP_STATE.filteredCombinations = APP_STATE.allCombinations.filter(item => {
        const used = DB.isUsed(item.email);
        if (statusVal === 'available' && used) return false;
        if (statusVal === 'used' && !used) return false;
        if (query && !item.email.toLowerCase().includes(query)) return false;
        return true;
      });
    } else if (!this.isDefaultUnfilteredView()) {
      if (statusVal === 'used') {
        const record = DB.getRecord();
        const usedEntries = record ? Object.entries(record.used) : [];
        APP_STATE.filteredCombinations = usedEntries
          .map(([email, info], idx) => {
            const local = email.split('@')[0];
            return {
              index: info.index || idx + 1,
              local,
              email,
              dots: (local.match(/\./g) || []).length
            };
          })
          .filter(item => !query || item.email.toLowerCase().includes(query));
      } else {
        const maxScan = Math.min(APP_STATE.totalPossible, APP_CONFIG.SCAN_LIMIT);
        const matches = [];
        for (let idx = 1; idx <= maxScan; idx++) {
          const item = this.getCombinationAtIndex(APP_STATE.currentCleanUser, APP_STATE.currentDomain, idx);
          if (statusVal === 'available' && DB.isUsed(item.email)) continue;
          if (query && !item.email.toLowerCase().includes(query)) continue;
          matches.push(item);
        }
        APP_STATE.filteredCombinations = matches;
      }
    }

    const totalItems =
      APP_STATE.isVirtualMode && this.isDefaultUnfilteredView()
        ? APP_STATE.totalPossible
        : APP_STATE.filteredCombinations.length;

    if (resetPage) {
      APP_STATE.currentPage = 1;
    } else {
      const maxPage = Math.max(1, Math.ceil(totalItems / APP_CONFIG.PAGE_SIZE));
      if (APP_STATE.currentPage > maxPage) APP_STATE.currentPage = maxPage;
    }

    this.renderList();
  },

  getCurrentPageSlice() {
    const useVirtualDirect = APP_STATE.isVirtualMode && this.isDefaultUnfilteredView();
    const totalFiltered = useVirtualDirect ? APP_STATE.totalPossible : APP_STATE.filteredCombinations.length;
    const totalPages = Math.max(1, Math.ceil(totalFiltered / APP_CONFIG.PAGE_SIZE));
    if (APP_STATE.currentPage > totalPages) APP_STATE.currentPage = totalPages;

    const startIdx = (APP_STATE.currentPage - 1) * APP_CONFIG.PAGE_SIZE;
    const endIdx = Math.min(startIdx + APP_CONFIG.PAGE_SIZE, totalFiltered);
    const slice = [];

    if (useVirtualDirect) {
      for (let idx = startIdx + 1; idx <= endIdx; idx++) {
        slice.push(this.getCombinationAtIndex(APP_STATE.currentCleanUser, APP_STATE.currentDomain, idx));
      }
    } else {
      slice.push(...APP_STATE.filteredCombinations.slice(startIdx, endIdx));
    }

    return { slice, totalFiltered, totalPages, startIdx, endIdx };
  },

  renderList() {
    const emailList = document.getElementById('emailList');
    const { slice, totalFiltered, totalPages, startIdx, endIdx } = this.getCurrentPageSlice();
    const nextItem = this.getNextAvailableItem();

    if (totalFiltered === 0) {
      emailList.innerHTML =
        '<div style="padding: 1.75rem; text-align: center; color: var(--text-muted);">No se encontraron combinaciones.</div>';
      this.renderPagination(0, 1, 0, 0);
      return;
    }

    const fragment = document.createDocumentFragment();
    slice.forEach(item => {
      const row = document.createElement('div');
      const isUsed = DB.isUsed(item.email);
      const isNextUp = nextItem && nextItem.email === item.email;

      row.className = 'email-row' + (isUsed ? ' used-row' : '') + (isNextUp ? ' next-up-row' : '');
      row.innerHTML = `
        <div class="email-left">
          <span class="row-index">#${item.index.toLocaleString()}</span>
          <span class="email-text">
            ${UI_UTILS.formatHighlightedLocal(item.local)}<span class="domain-part">@${APP_STATE.currentDomain}</span>
          </span>
          ${isUsed ? '<span class="status-badge used">✓ Usado</span>' : isNextUp ? '<span class="status-badge next">Siguiente</span>' : ''}
        </div>
        <div class="row-actions">
          <button
            type="button"
            class="btn-outline btn-sm btn-copy ${isUsed ? 'used' : ''}"
            data-email="${item.email}"
            data-index="${item.index}"
            data-dots="${item.dots}"
          >
            ${isUsed ? 'Usado' : 'Copiar'}
          </button>
          ${isUsed ? `<button type="button" class="btn-danger-outline btn-sm btn-unmark" data-email="${item.email}" title="Desmarcar como usado">✕</button>` : ''}
        </div>
      `;
      fragment.appendChild(row);
    });

    emailList.innerHTML = '';
    emailList.appendChild(fragment);
    this.renderPagination(totalFiltered, totalPages, startIdx, endIdx);
  },

  renderPagination(totalItems, totalPages, startIdx, endIdx) {
    const bar = document.getElementById('paginationBar');
    const info = document.getElementById('paginationInfo');
    const controls = document.getElementById('paginationControls');
    const emailList = document.getElementById('emailList');

    if (totalItems === 0) {
      bar.style.display = 'none';
      return;
    }
    bar.style.display = 'flex';
    info.textContent = `${(startIdx + 1).toLocaleString()}-${endIdx.toLocaleString()} de ${totalItems.toLocaleString()} (Pág. ${APP_STATE.currentPage.toLocaleString()}/${totalPages.toLocaleString()})`;
    controls.innerHTML = '';

    const prevBtn = document.createElement('button');
    prevBtn.type = 'button';
    prevBtn.className = 'page-btn';
    prevBtn.textContent = '«';
    prevBtn.disabled = APP_STATE.currentPage <= 1;
    prevBtn.addEventListener('click', () => {
      APP_STATE.currentPage--;
      this.renderList();
      emailList.scrollTop = 0;
    });
    controls.appendChild(prevBtn);

    const pages = this.getVisiblePages(APP_STATE.currentPage, totalPages);
    pages.forEach(p => {
      if (p === '...') {
        const span = document.createElement('span');
        span.className = 'page-ellipsis';
        span.textContent = '...';
        controls.appendChild(span);
        return;
      }
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = `page-btn ${p === APP_STATE.currentPage ? 'active' : ''}`;
      btn.textContent = p.toLocaleString();
      btn.addEventListener('click', () => {
        APP_STATE.currentPage = p;
        this.renderList();
        emailList.scrollTop = 0;
      });
      controls.appendChild(btn);
    });

    const nextBtn = document.createElement('button');
    nextBtn.type = 'button';
    nextBtn.className = 'page-btn';
    nextBtn.textContent = '»';
    nextBtn.disabled = APP_STATE.currentPage >= totalPages;
    nextBtn.addEventListener('click', () => {
      APP_STATE.currentPage++;
      this.renderList();
      emailList.scrollTop = 0;
    });
    controls.appendChild(nextBtn);

    if (totalPages > 7) {
      const jumpWrap = document.createElement('div');
      jumpWrap.className = 'page-jump-wrap';
      jumpWrap.innerHTML = `
        <input type="text" id="pageJumpInput" class="page-jump-input" placeholder="Pág..." />
        <button type="button" id="btnPageJump" class="page-btn">Ir</button>
      `;
      controls.appendChild(jumpWrap);

      const jumpInput = jumpWrap.querySelector('#pageJumpInput');
      const doJump = () => {
        const val = parseInt(jumpInput.value.replace(/,/g, ''), 10);
        if (!isNaN(val) && val >= 1 && val <= totalPages) {
          APP_STATE.currentPage = val;
          this.renderList();
          emailList.scrollTop = 0;
        }
      };
      jumpWrap.querySelector('#btnPageJump').addEventListener('click', doJump);
      jumpInput.addEventListener('keydown', (e) => {
        if (e.key === 'Enter') {
          e.preventDefault();
          doJump();
        }
      });
    }
  },

  getVisiblePages(current, total) {
    if (total <= 5) return Array.from({ length: total }, (_, i) => i + 1);
    const pages = [1];
    if (current > 3) pages.push('...');
    for (let p = Math.max(2, current - 1); p <= Math.min(total - 1, current + 1); p++) {
      pages.push(p);
    }
    if (current < total - 2) pages.push('...');
    pages.push(total);
    return pages;
  },

  async executeCopyAndMarkUsed(email, meta = {}) {
    try {
      await navigator.clipboard.writeText(email);
      DB.markAsUsed(email, meta);
      this.updateSummaryAndNext();
      this.applyFiltersAndRender(false);
      UI_UTILS.showToast(`Copiado y marcado como usado: ${email}`);
    } catch {
      UI_UTILS.showToast('No se pudo copiar al portapapeles');
    }
  },

  requestCopyEmail(email, meta = {}) {
    if (DB.isUsed(email)) {
      const info = DB.getUsageInfo(email);
      APP_STATE.pendingConfirmEmail = { email, meta };
      document.getElementById('modalEmailText').textContent = email;
      document.getElementById('modalUsedMeta').textContent = info
        ? `Usado ${info.count} ${info.count === 1 ? 'vez' : 'veces'} (última vez: ${UI_UTILS.formatDateTime(info.usedAt)}).`
        : 'Este correo ya está marcado como usado.';
      document.getElementById('confirmModal').classList.add('open');
      return;
    }
    this.executeCopyAndMarkUsed(email, meta);
  },

  calculate() {
    const errorBox = document.getElementById('errorBox');
    errorBox.style.display = 'none';

    const raw = document.getElementById('emailInput').value.trim();
    if (!raw) return;

    let localPart = raw;
    let domainPart = APP_CONFIG.DEFAULT_DOMAIN;
    if (raw.includes('@')) {
      const parts = raw.split('@');
      if (parts.length !== 2 || !parts[0] || !parts[1]) {
        errorBox.textContent = 'Formato de correo inválido.';
        errorBox.style.display = 'block';
        return;
      }
      localPart = parts[0];
      domainPart = parts[1].toLowerCase();
    }

    const cleanUser = localPart.replace(/\./g, '').trim().toLowerCase();
    const n = cleanUser.length;
    if (!cleanUser || n > APP_CONFIG.MAX_TOTAL_CHARS) {
      errorBox.textContent = 'Nombre de usuario inválido o demasiado largo.';
      errorBox.style.display = 'block';
      return;
    }

    const totalPossible = Math.pow(2, Math.max(0, n - 1));
    APP_STATE.currentCleanUser = cleanUser;
    APP_STATE.currentDomain = domainPart;
    APP_STATE.currentBaseEmail = `${cleanUser}@${domainPart}`;
    APP_STATE.totalPossible = totalPossible;
    APP_STATE.isVirtualMode = n > APP_CONFIG.MAX_PREGEN_CHARS;

    APP_STATE.allCombinations = APP_STATE.isVirtualMode
      ? []
      : this.generateAllProgressiveCombinations(cleanUser, domainPart);

    DB.ensureRecord(cleanUser, domainPart, totalPossible);
    this.updateSummaryAndNext();
    this.applyFiltersAndRender(true);
  }
};
