/**
 * ============================================================================
 * MÓDULO: CALCULADORA Y OPTIMIZADOR DE SALA ROLLERCOIN (ESTILO MINARYGANAR)
 * ============================================================================
 */
const FALLBACK_MINER_SVG = "data:image/svg+xml;utf8,<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 44 32' width='44' height='32'><rect width='44' height='32' rx='4' fill='%231e293b'/><text x='22' y='21' font-size='14' text-anchor='middle'>⛏️</text></svg>";
const FALLBACK_AVATAR_SVG = "data:image/svg+xml;utf8,<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 64 64' width='64' height='64'><circle cx='32' cy='32' r='30' fill='%231e293b' stroke='%233b82f6' stroke-width='2'/><text x='32' y='40' font-size='28' text-anchor='middle'>🐹</text></svg>";

function getMinerIconUrl(slug) {
  const clean = String(slug || '').toLowerCase().replace(/[^a-z0-9_]+/g, '_');
  if (window.Capacitor && window.Capacitor.Plugins && window.Capacitor.Plugins.CapacitorHttp) {
    return clean ? `https://static.rollercoin.com/static/img/market/miners/${clean}.gif` : FALLBACK_MINER_SVG;
  }
  return `/api/rollercoin/image?miner=${encodeURIComponent(slug || '')}`;
}

function getAvatarIconUrl(avatarId) {
  if (window.Capacitor && window.Capacitor.Plugins && window.Capacitor.Plugins.CapacitorHttp) {
    return avatarId ? `https://static.rollercoin.com/static/img/avatar/${encodeURIComponent(avatarId)}.png` : FALLBACK_AVATAR_SVG;
  }
  return `/api/rollercoin/avatar?id=${encodeURIComponent(avatarId || '')}`;
}

window.ROLLERCOIN_MODULE = {
  currentData: null,
  activeSubTab: 'swaps',
  activeRoomIndex: 0,
  roomViewMode: 'current', // 'current' | 'optimized' | 'config:<rank>'
  selectedConfigIndex: 0,
  completedSwaps: new Set(),

  formatPowerLocal(powerInGh) {
    const val = Number(powerInGh) || 0;
    const abs = Math.abs(val);
    const sign = val < 0 ? '-' : '';
    if (abs >= 1e9) return sign + (abs / 1e9).toFixed(3) + ' Eh/s';
    if (abs >= 1e6) return sign + (abs / 1e6).toFixed(3) + ' Ph/s';
    if (abs >= 1e3) return sign + (abs / 1e3).toFixed(3) + ' Th/s';
    return sign + abs.toFixed(2) + ' Gh/s';
  },

  escapeHtml(str) {
    return String(str || '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  },

  showError(msg) {
    const box = document.getElementById('rcErrorBox');
    if (!box) return;
    if (!msg) {
      box.style.display = 'none';
      box.textContent = '';
      return;
    }
    box.textContent = msg;
    box.style.display = 'block';
  },

  getCurrentProfileSlug() {
    if (this.currentData && this.currentData.user && this.currentData.user.slug) {
      return this.currentData.user.slug;
    }
    const input = document.getElementById('rcProfileInput');
    return (input && input.value.trim()) || 'wazabe';
  },

  async loadRoomData(profileInput = null) {
    const btn = document.getElementById('btnLoadRcProfile');
    const input = document.getElementById('rcProfileInput');
    const histChk = document.getElementById('chkIncludeHistory');
    const includeHistory = histChk ? histChk.checked : true;
    const defaultFromEnv = (window.APP_CONFIG && window.APP_CONFIG.ROLLERCOIN_DEFAULT_PROFILE) || 'https://rollercoin.com/p/wazabe';
    const query = (profileInput !== null && profileInput !== undefined ? profileInput : (input ? input.value : defaultFromEnv)).trim() || defaultFromEnv;

    if (input) {
      const displayVal = (profileInput || query);
      input.value = displayVal.includes('rollercoin.com/p/') ? displayVal : `https://rollercoin.com/p/${displayVal}`;
    }

    this.showError('');
    if (btn) {
      btn.disabled = true;
      btn.textContent = '⏳ Cargando sala...';
    }

    try {
      const res = await fetch('/api/rollercoin/room-optimize', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ profile: query, includeHistory })
      });

      const resData = await res.json();
      if (!res.ok || !resData.ok) {
        throw new Error(resData.error || 'No se pudo cargar la información de RollerCoin.');
      }

      this.currentData = resData.data;
      this.completedSwaps.clear();
      this.activeRoomIndex = 0;
      this.selectedConfigIndex = 0;
      this.renderAll();
      UI_UTILS.showToast(`Sala de ${this.currentData.user.name} cargada y optimizada`);
    } catch (err) {
      this.showError(err.message);
    } finally {
      if (btn) {
        btn.disabled = false;
        btn.textContent = '⚡ Cargar & Optimizar';
      }
    }
  },

  renderAll() {
    if (!this.currentData) return;
    const { user, power, optimization, roomsSummary } = this.currentData;

    // 1. Perfil del Usuario
    document.getElementById('rcUserName').textContent = user.name || 'Wazabe';
    document.getElementById('rcUserLeague').textContent = (user.league && user.league.title && user.league.title.en) || 'Titan';
    const extraKnown = [];
    if (roomsSummary.storageMinersCount || roomsSummary.storageRacksCount) {
      extraKnown.push(`Almacén: ${roomsSummary.storageMinersCount}M/${roomsSummary.storageRacksCount}R`);
    }
    if (roomsSummary.historyMinersCount || roomsSummary.historyRacksCount) {
      extraKnown.push(`Historial: ${roomsSummary.historyMinersCount}M/${roomsSummary.historyRacksCount}R`);
    }
    const extraStr = extraKnown.length ? ` • ${extraKnown.join(' • ')}` : '';
    document.getElementById('rcUserMeta').textContent =
      `Miembro desde ${new Date(user.registration).toLocaleDateString()} • ${roomsSummary.roomsCount} salas (${roomsSummary.totalRackSlots} slots) • ${roomsSummary.racksCount} racks • ${roomsSummary.minersCount} mineros${extraStr}`;

    const avatarImg = document.getElementById('rcAvatarImg');
    if (avatarImg) {
      avatarImg.onerror = () => { avatarImg.src = FALLBACK_AVATAR_SVG; };
      avatarImg.src = getAvatarIconUrl(user.avatarId || '');
    }

    // 2. Grilla de Poder
    document.getElementById('rcStatTotalPower').textContent = power.currentPowerFormatted;
    const optTotal = document.getElementById('rcStatOptimalTotalPower');
    if (optTotal) optTotal.textContent = power.optimalTotalPowerFormatted || optimization.optimalTotalPowerFormatted || '-';
    const subgain = document.getElementById('rcStatOptimalSubgain');
    if (subgain) {
      subgain.textContent = `Ganancia: +${optimization.totalPowerGainWithBonusFormatted} (+${optimization.totalGainPercentage || '0.00'}%)`;
    }
    document.getElementById('rcStatRawMiners').textContent = power.rawMinersFormatted;
    document.getElementById('rcStatBonusPercent').textContent = `+${power.collectionBonusPercent.toFixed(2)}%`;
    document.getElementById('rcStatRackBonusPower').textContent = power.rackBonusPowerFormatted;

    // 3. Banner de Optimización
    document.getElementById('rcOptCurrentRack').textContent = optimization.currentRackPowerFormatted;
    document.getElementById('rcOptOptimalRack').textContent = optimization.optimalRackPowerFormatted;
    const rackGainSign = optimization.rackPowerGain >= 0 ? '+' : '';
    document.getElementById('rcOptGainRack').textContent = `${rackGainSign}${optimization.rackPowerGainFormatted} (${rackGainSign}${optimization.gainPercentage}%)`;
    document.getElementById('rcOptGainTotal').textContent = `+${optimization.totalPowerGainWithBonusFormatted}`;
    const rackMovesCount = (optimization.rackSwaps && optimization.rackSwaps.length) || 0;
    document.getElementById('rcOptSwapsCount').textContent =
      `${optimization.swapsCount} mejoras${rackMovesCount ? ` + ${rackMovesCount} cambios de rack` : ''}`;

    const noticeEl = document.getElementById('rcOptNotice');
    if (noticeEl) {
      if (optimization.beatHighBonusWithMoreMiners) {
        noticeEl.innerHTML =
          `🔥 <strong>¡Combinación Ganadora Detectada!</strong> Colocar <strong>más mineros en racks de mayor capacidad (aunque tengan menor %)</strong> (${this.escapeHtml(optimization.bestRackMixSummary)}) genera <strong>+${this.escapeHtml(optimization.extraPowerFromTradeoffFormatted)} más de poder total</strong> que usar únicamente los racks de mayor % de bonus.`;
      } else {
        noticeEl.innerHTML =
          `💡 <strong>Estrategia Combinatoria:</strong> Config. óptima actual: <strong>${this.escapeHtml(optimization.bestRackMixSummary || '-')}</strong> (${optimization.bestPlacedMinersCount || roomsSummary.minersCount} mineros activos). Se optimiza simultáneamente poder base, bonus único de colección (+${power.collectionBonusPercent.toFixed(2)}%) y empaquetado exacto por estante.`;
      }
    }

    // 4. Renderizar la subpestaña activa
    this.renderActiveSubTab();
  },

  renderActiveSubTab() {
    document.querySelectorAll('.rc-subtab-pane').forEach(p => p.style.display = 'none');
    document.querySelectorAll('.rc-subtab-btn').forEach(b => b.classList.remove('active'));

    const activeBtn = document.querySelector(`.rc-subtab-btn[data-subtab="${this.activeSubTab}"]`);
    if (activeBtn) activeBtn.classList.add('active');

    const activePane = document.getElementById(`rcPane_${this.activeSubTab}`);
    if (activePane) activePane.style.display = 'block';

    if (this.activeSubTab === 'swaps') this.renderSwaps();
    if (this.activeSubTab === 'configs') this.renderConfigs();
    if (this.activeSubTab === 'rooms') this.renderRoomsVisualizer();
    if (this.activeSubTab === 'history') this.renderHistory();
    if (this.activeSubTab === 'miners') this.renderMinersTable();
    if (this.activeSubTab === 'calculator') this.renderAcquisitionCalc();
  },

  // SUBTAB 1: PLAN DE MOVIMIENTOS RECOMENDADOS
  renderSwaps() {
    const list = document.getElementById('rcSwapsList');
    const rackBox = document.getElementById('rcRackSwapsBox');
    const showAllChk = document.getElementById('chkShowAllMoves');
    const showAll = showAllChk ? showAllChk.checked : false;
    if (!list || !this.currentData) return;

    const rackSwaps = (this.currentData.optimization && this.currentData.optimization.rackSwaps) || [];
    if (rackBox) {
      if (rackSwaps.length === 0) {
        rackBox.style.display = 'none';
        rackBox.innerHTML = '';
      } else {
        rackBox.style.display = 'block';
        rackBox.innerHTML = `
          <div class="rack-swaps-panel">
            <div class="rack-swaps-title">🗄️ Cambios de Racks Recomendados (${rackSwaps.length})</div>
            ${rackSwaps.map(rs => {
              const fromTxt = rs.fromRack
                ? `${this.escapeHtml(rs.fromRack.name)} (${rs.fromRack.bonusPercent}%, ${rs.fromRack.capacityUnits}c)`
                : 'Hueco libre en sala';
              const toSrc = rs.toRack && rs.toRack.source === 'history' ? '📚 Historial' : '📦 Almacén';
              const toTxt = rs.toRack
                ? `${this.escapeHtml(rs.toRack.name)} (${rs.toRack.bonusPercent}%, ${rs.toRack.capacityUnits}c) [${toSrc}]`
                : 'Almacén';
              return `
                <div class="rack-swap-row">
                  <span class="swap-rack-badge from">${fromTxt}</span>
                  <span>➔</span>
                  <span class="swap-rack-badge to">${toTxt}</span>
                </div>
              `;
            }).join('')}
          </div>
        `;
      }
    }

    const allSwaps = (this.currentData.optimization && this.currentData.optimization.swaps) || [];
    const swaps = showAll
      ? allSwaps
      : allSwaps.filter(s => s.moveType !== 'relocate' && s.moveType !== 'remove');

    if (swaps.length === 0) {
      list.innerHTML = allSwaps.length > 0
        ? '<div style="padding: 1.5rem; text-align: center; color: var(--text-muted);">No hay mejoras directas pendientes. Activa "Mostrar también reubicaciones / retiros" para ver movimientos complementarios.</div>'
        : '<div style="padding: 2rem; text-align: center; color: var(--success); font-weight: 700;">🎉 ¡Excelente! Tus mineros y racks ya están en la combinación óptima.</div>';
      return;
    }

    const moveLabels = {
      from_storage: '📦 Almacén',
      from_history: '📚 Historial',
      upgrade: '⬆ Mejora Rack',
      rack_swap: '🔄 Cambio Rack',
      relocate: '⇄ Reubicación',
      remove: '⬇ Retirar a Almacén'
    };

    list.innerHTML = '';
    swaps.forEach(s => {
      const isDone = this.completedSwaps.has(s.minerId);
      const item = document.createElement('div');
      item.className = 'swap-item';
      if (isDone) item.style.opacity = '0.45';

      const gainFormatted = this.formatPowerLocal(s.gain);
      const minerPowerFormatted = this.formatPowerLocal(s.power);
      const slug = s.filename || s.minerName.toLowerCase().replace(/[^a-z0-9]+/g, '_');
      const iconUrl = getMinerIconUrl(slug);
      const tagLabel = moveLabels[s.moveType] || '';
      const gainSign = s.gain >= 0 ? '+' : '';

      item.innerHTML = `
        <div class="swap-miner-info">
          <input type="checkbox" class="swap-done-chk" data-id="${this.escapeHtml(s.minerId)}" ${isDone ? 'checked' : ''} title="Marcar como movido" />
          <img src="${iconUrl}"
               class="swap-miner-img"
               width="44"
               height="32"
               onerror="this.onerror=null; this.src='${FALLBACK_MINER_SVG}';"
               alt="${this.escapeHtml(s.minerName)}" />
          <div>
            <div class="swap-miner-name">${this.escapeHtml(s.minerName)} (${s.width} celda${s.width > 1 ? 's' : ''}) <span style="font-size:0.72rem; color:var(--primary); margin-left:0.25rem;">${tagLabel}</span></div>
            <div class="swap-miner-power">Poder: ${minerPowerFormatted} • Bonus minero: +${(s.minerBonusPercent || 0).toFixed(2)}%</div>
          </div>
        </div>
        <div class="swap-transition">
          <span class="swap-rack-badge from" title="Rack actual">
            ${this.escapeHtml(s.currentRackName)} (${s.currentRackBonus}%)
          </span>
          <span>➔</span>
          <span class="swap-rack-badge to" title="Rack recomendado">
            ${this.escapeHtml(s.optimalRackName)} (${s.optimalRackBonus}%)
          </span>
        </div>
        <div class="swap-gain-pill" title="Impacto de poder estimado">
          ${gainSign}${gainFormatted}
        </div>
      `;

      item.querySelector('.swap-done-chk').addEventListener('change', (e) => {
        if (e.target.checked) this.completedSwaps.add(s.minerId);
        else this.completedSwaps.delete(s.minerId);
        item.style.opacity = e.target.checked ? '0.45' : '1';
      });

      list.appendChild(item);
    });
  },

  // SUBTAB 2: MEJORES CONFIGURACIONES POSIBLES
  renderConfigs() {
    const container = document.getElementById('rcConfigsList');
    if (!container || !this.currentData) return;

    const configs = this.currentData.topConfigurations || [];
    if (configs.length === 0) {
      container.innerHTML = '<div style="padding:2rem; text-align:center; color:var(--text-muted);">Carga un perfil para calcular las mejores configuraciones posibles.</div>';
      return;
    }

    container.innerHTML = '';
    configs.forEach((cfg, idx) => {
      const card = document.createElement('div');
      card.className = `config-card ${cfg.isGlobalBest ? 'best' : ''}`;
      const gainSign = cfg.gainVsCurrent >= 0 ? '+' : '';
      const gainColor = cfg.gainVsCurrent >= 0 ? 'var(--success)' : 'var(--danger)';

      card.innerHTML = `
        <div class="config-card-head">
          <div>
            <div class="config-card-title">#${cfg.rank} ${this.escapeHtml(cfg.label)}</div>
            <div class="config-card-mix">${this.escapeHtml(cfg.rackMixSummary)} • ${cfg.totalCells} celdas • ${cfg.placedMinersCount} mineros</div>
          </div>
          ${cfg.isGlobalBest ? '<span class="rc-opt-pill">Máximo Poder</span>' : ''}
        </div>
        <div class="config-metrics-grid">
          <div>
            <div class="config-metric-label">Poder Total</div>
            <div class="config-metric-val" style="color:#38bdf8;">${cfg.totalPowerFormatted}</div>
          </div>
          <div>
            <div class="config-metric-label">Diferencia vs Actual</div>
            <div class="config-metric-val" style="color:${gainColor};">${gainSign}${cfg.gainVsCurrentFormatted}</div>
          </div>
          <div>
            <div class="config-metric-label">Poder Base Mineros</div>
            <div class="config-metric-val">${cfg.rawMinersFormatted}</div>
          </div>
          <div>
            <div class="config-metric-label">Poder por Racks (Prom. ${cfg.avgRackBonusPercent}%)</div>
            <div class="config-metric-val">${cfg.rackBonusPowerFormatted}</div>
          </div>
          <div>
            <div class="config-metric-label">Bonus Colección</div>
            <div class="config-metric-val">+${cfg.collectionBonusPercent.toFixed(2)}%</div>
          </div>
          <div>
            <div class="config-metric-label">Modelos Únicos</div>
            <div class="config-metric-val">${cfg.uniqueTypesCount}</div>
          </div>
        </div>
        <div style="display:flex; justify-content:flex-end;">
          <button type="button" class="btn-outline btn-sm btn-preview-cfg" data-idx="${idx}">
            👁 Ver en Simulador de Salas
          </button>
        </div>
      `;

      card.querySelector('.btn-preview-cfg').addEventListener('click', () => {
        this.selectedConfigIndex = idx;
        this.roomViewMode = 'optimized';
        this.activeSubTab = 'rooms';
        this.renderActiveSubTab();
      });

      container.appendChild(card);
    });
  },

  // SUBTAB 3: SIMULADOR VISUAL DE SALAS (ACTUAL VS OPTIMIZADO)
  renderRoomsVisualizer() {
    const selector = document.getElementById('rcRoomSelector');
    const grid = document.getElementById('rcRoomRacksGrid');
    if (!selector || !grid || !this.currentData) return;

    const btnCurrent = document.getElementById('btnModeCurrent');
    const btnOptimized = document.getElementById('btnModeOptimized');
    if (btnCurrent) btnCurrent.classList.toggle('active', this.roomViewMode === 'current');
    if (btnOptimized) btnOptimized.classList.toggle('active', this.roomViewMode === 'optimized');

    const isOpt = this.roomViewMode === 'optimized';
    const configs = this.currentData.topConfigurations || [];
    const activeConfig = configs[this.selectedConfigIndex] || null;
    if (btnOptimized) {
      btnOptimized.textContent = activeConfig && this.selectedConfigIndex > 0
        ? `✨ Config #${activeConfig.rank}: ${activeConfig.label}`
        : '✨ Configuración Óptima';
    }

    const roomList = isOpt
      ? ((activeConfig && activeConfig.roomsPreview) || this.currentData.optimizedRooms || [])
      : (this.currentData.rooms || []);

    selector.innerHTML = '';
    roomList.forEach((r, idx) => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = `room-tab-btn ${idx === this.activeRoomIndex ? 'active' : ''}`;
      btn.textContent = `Sala ${idx + 1} (${r.racksCount} racks)`;
      btn.addEventListener('click', () => {
        this.activeRoomIndex = idx;
        this.renderRoomsVisualizer();
      });
      selector.appendChild(btn);
    });

    const currentRoom = roomList[this.activeRoomIndex];
    const banner = document.getElementById('roomGainBanner');
    if (banner && currentRoom) {
      banner.style.display = 'inline-flex';
      if (isOpt) {
        const gainSign = currentRoom.rackPowerGain >= 0 ? '+' : '';
        banner.innerHTML = `Racks en Sala ${this.activeRoomIndex + 1}: <strong style="color:var(--success); margin-left:0.35rem;">${gainSign}${currentRoom.rackPowerGainFormatted}</strong> <span style="margin-left:0.4rem; color:var(--text-muted); font-size:0.78rem;">(${currentRoom.currentRackPowerFormatted} ➔ ${currentRoom.optimalRackPowerFormatted})</span>`;
      } else {
        banner.innerHTML = `Poder en Racks (Sala ${this.activeRoomIndex + 1}): <strong style="color:#38bdf8; margin-left:0.35rem;">${currentRoom.rackPowerFormatted || currentRoom.currentRackPowerFormatted || '-'}</strong>`;
      }
    }

    if (!currentRoom || !currentRoom.racks || currentRoom.racks.length === 0) {
      grid.innerHTML = '<div style="padding: 2.5rem; text-align: center; color: var(--text-muted); grid-column: 1/-1;">No hay estantes colocados en esta sala.</div>';
      return;
    }

    grid.innerHTML = '';
    currentRoom.racks.forEach(rk => {
      const card = document.createElement('div');
      const isSwappedIn = isOpt && rk.wasSwappedIn;
      card.className = `rack-card ${isSwappedIn ? 'swapped-in' : ''}`;
      const isHighBonus = rk.bonusPercent >= 15;

      let shelvesHtml = '';
      for (let s = 0; s < rk.height; s++) {
        const shelfMiners = rk.miners.filter(m => m.currentSlotY === s);

        let shelfContent = '';
        if (shelfMiners.length === 0) {
          shelfContent = '<span class="empty-shelf">— vacío —</span>';
        } else {
          shelfMiners.forEach(m => {
            const slug = (m.filename || m.name).toLowerCase().replace(/[^a-z0-9]+/g, '_');
            const iconUrl = getMinerIconUrl(slug);
            const isMoved = isOpt && m.wasMoved;
            const isStorage = isOpt && m.isFromStorage;
            const isHistory = isOpt && m.isFromHistory;

            let tagHtml = '';
            let extraClass = '';
            if (isStorage) {
              tagHtml = '<span class="miner-storage-tag">📦 Almacén</span>';
              extraClass = 'storage';
            } else if (isHistory) {
              tagHtml = '<span class="miner-history-tag">📚 Historial</span>';
              extraClass = 'history-src';
            } else if (isMoved) {
              tagHtml = '<span class="miner-moved-tag">⬆ Movido</span>';
              extraClass = 'moved';
            }

            const titleTooltip = isStorage
              ? `${m.name} | Poder: ${m.powerFormatted} | Desde Almacén en ${rk.name} (+${rk.bonusPercent}%)`
              : isHistory
                ? `${m.name} | Poder: ${m.powerFormatted} | Desde Historial en ${rk.name} (+${rk.bonusPercent}%)`
                : (isMoved
                  ? `${m.name} | Poder: ${m.powerFormatted} | Movido desde ${m.previousRackName} (${m.previousRackBonus}%)`
                  : `${m.name} | Poder: ${m.powerFormatted} | Bonus: ${m.bonusPercent}%`);

            shelfContent += `
              <div class="placed-miner width-${m.width} ${extraClass}" title="${this.escapeHtml(titleTooltip)}">
                <img src="${iconUrl}" width="26" height="22" onerror="this.onerror=null; this.src='${FALLBACK_MINER_SVG}';" alt="${this.escapeHtml(m.name)}" />
                <div class="placed-miner-text">
                  <span class="placed-miner-name">
                    ${this.escapeHtml(m.name)}
                    ${tagHtml}
                  </span>
                  <span class="placed-miner-power">${m.powerFormatted}</span>
                </div>
              </div>
            `;
          });
        }

        shelvesHtml += `<div class="rack-shelf-row">${shelfContent}</div>`;
      }

      const rackSrcBadge = isSwappedIn
        ? `<span class="source-badge ${rk.isFromHistory ? 'history' : 'storage'}">${rk.isFromHistory ? '📚' : '📦'}</span>`
        : '';

      card.innerHTML = `
        <div class="rack-header">
          <span class="rack-title" title="${this.escapeHtml(rk.name)}">${rackSrcBadge} ${this.escapeHtml(rk.name)}</span>
          <span class="rack-bonus-badge ${isHighBonus ? 'high' : ''}" title="Bonus del estante (+${rk.capacityUnits || rk.width * rk.height} celdas)">+${rk.bonusPercent}%</span>
        </div>
        <div class="rack-shelves">
          ${shelvesHtml}
        </div>
      `;

      grid.appendChild(card);
    });
  },

  // SUBTAB 4: HISTORIAL DE MINEROS Y RACKS
  renderHistory() {
    if (!this.currentData) return;
    const hist = this.currentData.history || { miners: [], racks: [], snapshots: [] };
    const summaryBar = document.getElementById('rcHistorySummary');
    const racksBody = document.getElementById('rcHistRacksBody');
    const minersBody = document.getElementById('rcHistMinersBody');
    const searchInput = document.getElementById('rcHistorySearch');
    const snapshotsBox = document.getElementById('rcSnapshotsBox');
    const q = (searchInput ? searchInput.value : '').trim().toLowerCase();

    const sourceNames = { room: 'En Sala', storage: 'Almacén', history: 'Historial' };

    if (summaryBar) {
      const mRoom = hist.miners.filter(m => m.source === 'room').length;
      const mStor = hist.miners.filter(m => m.source === 'storage').length;
      const mHist = hist.miners.filter(m => m.source === 'history').length;
      const rRoom = hist.racks.filter(r => r.source === 'room').length;
      const rStor = hist.racks.filter(r => r.source === 'storage').length;
      const rHist = hist.racks.filter(r => r.source === 'history').length;
      summaryBar.innerHTML = `
        <span class="history-pill">⛏️ Mineros conocidos: ${hist.miners.length} (${mRoom} sala, ${mStor} almacén, ${mHist} historial)</span>
        <span class="history-pill">🗄️ Racks conocidos: ${hist.racks.length} (${rRoom} sala, ${rStor} almacén, ${rHist} historial)</span>
      `;
    }

    const filteredRacks = hist.racks.filter(r => !q || (r.name || '').toLowerCase().includes(q));
    const filteredMiners = hist.miners.filter(m => !q || (m.name || '').toLowerCase().includes(q));

    const racksCountEl = document.getElementById('histRacksCount');
    const minersCountEl = document.getElementById('histMinersCount');
    if (racksCountEl) racksCountEl.textContent = filteredRacks.length;
    if (minersCountEl) minersCountEl.textContent = filteredMiners.length;

    const slug = this.getCurrentProfileSlug();

    if (racksBody) {
      racksBody.innerHTML = '';
      filteredRacks.forEach(r => {
        const tr = document.createElement('tr');
        tr.innerHTML = `
          <td><input type="checkbox" class="hist-toggle-chk" data-kind="rack" data-id="${this.escapeHtml(r.id)}" ${r.enabled !== false ? 'checked' : ''} /></td>
          <td><strong>${this.escapeHtml(r.name)}</strong></td>
          <td>${r.capacityUnits || (r.width * r.height)}c</td>
          <td style="color:var(--warning); font-weight:700;">+${r.bonusPercent}%</td>
          <td><span class="source-badge ${r.source}">${sourceNames[r.source] || r.source}</span></td>
          <td>${r.source !== 'room' ? `<button type="button" class="btn-danger-outline btn-sm hist-del-btn" data-kind="rack" data-id="${this.escapeHtml(r.id)}" title="Eliminar del historial">🗑️</button>` : ''}</td>
        `;
        racksBody.appendChild(tr);
      });
    }

    if (minersBody) {
      minersBody.innerHTML = '';
      filteredMiners.forEach(m => {
        const tr = document.createElement('tr');
        tr.innerHTML = `
          <td><input type="checkbox" class="hist-toggle-chk" data-kind="miner" data-id="${this.escapeHtml(m.id)}" ${m.enabled !== false ? 'checked' : ''} /></td>
          <td><strong>${this.escapeHtml(m.name)}</strong></td>
          <td>${m.width}c</td>
          <td style="font-family:var(--font-mono); color:#38bdf8;">${this.formatPowerLocal(m.power)}</td>
          <td style="color:var(--warning);">+${(m.bonusPercent || 0).toFixed(2)}%</td>
          <td><span class="source-badge ${m.source}">${sourceNames[m.source] || m.source}</span></td>
          <td>${m.source !== 'room' ? `<button type="button" class="btn-danger-outline btn-sm hist-del-btn" data-kind="miner" data-id="${this.escapeHtml(m.id)}" title="Eliminar del historial">🗑️</button>` : ''}</td>
        `;
        minersBody.appendChild(tr);
      });
    }

    // Eventos de toggle y borrado
    document.querySelectorAll('.hist-toggle-chk').forEach(chk => {
      chk.addEventListener('change', async (e) => {
        await fetch('/api/rollercoin/history', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            profile: slug,
            action: 'toggleItem',
            kind: e.target.getAttribute('data-kind'),
            id: e.target.getAttribute('data-id'),
            enabled: e.target.checked
          })
        });
        UI_UTILS.showToast('Preferencia guardada. Haz clic en Recalcular para aplicar.');
      });
    });

    document.querySelectorAll('.hist-del-btn').forEach(btn => {
      btn.addEventListener('click', async () => {
        await fetch('/api/rollercoin/history', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            profile: slug,
            action: 'removeItem',
            kind: btn.getAttribute('data-kind'),
            id: btn.getAttribute('data-id')
          })
        });
        this.loadRoomData(slug);
      });
    });

    if (snapshotsBox) {
      const snaps = (hist.snapshots || []).slice().reverse().slice(0, 8);
      if (snaps.length === 0) {
        snapshotsBox.innerHTML = '';
      } else {
        snapshotsBox.innerHTML = `
          <h4 class="history-section-h">📈 Evolución Reciente del Perfil</h4>
          <div class="rc-miners-table-wrap" style="max-height:200px;">
            <table class="rc-table">
              <thead>
                <tr>
                  <th>Fecha</th>
                  <th>Poder Actual</th>
                  <th>Poder Óptimo</th>
                  <th>Bonus</th>
                  <th>Racks / Mineros</th>
                </tr>
              </thead>
              <tbody>
                ${snaps.map(sp => `
                  <tr>
                    <td>${UI_UTILS.formatDateTime ? UI_UTILS.formatDateTime(sp.timestamp) : new Date(sp.timestamp).toLocaleString()}</td>
                    <td style="font-family:var(--font-mono);">${this.escapeHtml(sp.totalPowerFormatted || this.formatPowerLocal(sp.totalPower))}</td>
                    <td style="font-family:var(--font-mono); color:var(--success);">${this.escapeHtml(sp.optimalPowerFormatted || this.formatPowerLocal(sp.optimalPower))}</td>
                    <td>+${(sp.collectionBonusPercent || 0).toFixed(2)}%</td>
                    <td>${sp.racksCount}R / ${sp.minersCount}M</td>
                  </tr>
                `).join('')}
              </tbody>
            </table>
          </div>
        `;
      }
    }
  },

  // SUBTAB 5: TABLA DE INVENTARIO EN SALA
  renderMinersTable() {
    const tbody = document.getElementById('rcMinersTableBody');
    const searchInput = document.getElementById('rcMinerSearchInput');
    if (!tbody || !this.currentData) return;

    const query = (searchInput ? searchInput.value : '').trim().toLowerCase();
    const miners = this.currentData.miners || [];

    const filtered = miners.filter(m => {
      if (!query) return true;
      return m.name.toLowerCase().includes(query) || (m.rackName && m.rackName.toLowerCase().includes(query));
    });

    tbody.innerHTML = '';
    filtered.forEach((m, idx) => {
      const tr = document.createElement('tr');
      const slug = (m.filename || m.name).toLowerCase().replace(/[^a-z0-9]+/g, '_');
      const iconUrl = getMinerIconUrl(slug);
      tr.innerHTML = `
        <td>#${idx + 1}</td>
        <td>
          <div style="display: flex; align-items: center; gap: 0.5rem;">
            <img src="${iconUrl}" style="width: 32px; height: 24px; object-fit: contain; flex-shrink: 0;" width="32" height="24" onerror="this.onerror=null; this.src='${FALLBACK_MINER_SVG}';" alt="${this.escapeHtml(m.name)}" />
            <strong>${this.escapeHtml(m.name)}</strong>
          </div>
        </td>
        <td>${m.width} celda${m.width > 1 ? 's' : ''}</td>
        <td style="font-family: var(--font-mono); font-weight: 700; color: #38bdf8;">${m.powerFormatted}</td>
        <td style="color: var(--warning); font-weight: 700;">+${m.bonusPercent.toFixed(2)}%</td>
        <td>${this.escapeHtml(m.rackName)}</td>
        <td><span class="badge" style="background: rgba(59, 130, 246, 0.15); color: var(--primary);">+${m.rackBonusPercent}%</span></td>
      `;
      tbody.appendChild(tr);
    });
  },

  // SUBTAB 6: CALCULADORA DE ADQUISICIÓN / NUEVO MINERO (FÓRMULA EXACTA)
  renderAcquisitionCalc() {
    const powerInput = document.getElementById('acqPowerInput');
    const bonusInput = document.getElementById('acqBonusInput');
    const unitSelect = document.getElementById('acqUnitSelect');
    const widthSelect = document.getElementById('acqWidthSelect');

    const updateCalc = () => {
      if (!this.currentData) return;
      const val = parseFloat(powerInput.value) || 0;
      const bonusVal = parseFloat(bonusInput.value) || 0;
      const unit = unitSelect ? unitSelect.value : 'Th';
      const width = widthSelect ? (parseInt(widthSelect.value, 10) || 2) : 2;

      let powerInGh = val;
      if (unit === 'Th') powerInGh = val * 1e3;
      if (unit === 'Ph') powerInGh = val * 1e6;
      if (unit === 'Eh') powerInGh = val * 1e9;

      const p = this.currentData.power;
      const currentTotal = p.currentPower;
      const currentCollectionBonus = p.collectionBonusPercent; // ej. 2252.28%

      // Buscar mejor rack disponible de todas las salas
      const allRacks = [];
      (this.currentData.rooms || []).forEach(rm => (rm.racks || []).forEach(rk => allRacks.push(rk)));
      allRacks.sort((a, b) => b.bonusPercent - a.bonusPercent);
      const bestRack = allRacks[0] || { name: 'Estante recomendado', bonusPercent: 20 };

      const bestRackBonus = bestRack ? bestRack.bonusPercent : 15;
      const rackPowerGain = powerInGh * (bestRackBonus / 100);
      const newCollectionBonusRatio = (currentCollectionBonus + bonusVal) / 100;

      const newTotalRawMiners = p.rawMiners + powerInGh;
      const newTotalRackPower = p.rackBonusPower + rackPowerGain;
      const newTotalBonusPower = (newTotalRawMiners + p.gamesPower) * newCollectionBonusRatio;
      const newTotalPower = newTotalRawMiners + newTotalRackPower + p.gamesPower + (p.tempPower || 0) + (p.otherAccountPower || 0) + newTotalBonusPower;
      const totalGain = newTotalPower - currentTotal;

      document.getElementById('acqResultRackGain').textContent = `+${this.formatPowerLocal(rackPowerGain)}`;
      document.getElementById('acqResultBestRack').textContent = `${bestRack.name} (+${bestRackBonus}%, ${width}c)`;
      document.getElementById('acqResultTotalGain').textContent = `+${this.formatPowerLocal(totalGain)}`;
      document.getElementById('acqResultNewTotal').textContent = this.formatPowerLocal(newTotalPower);
    };

    if (powerInput) powerInput.oninput = updateCalc;
    if (bonusInput) bonusInput.oninput = updateCalc;
    if (unitSelect) unitSelect.onchange = updateCalc;
    if (widthSelect) widthSelect.onchange = updateCalc;
    updateCalc();
  },

  init() {
    const form = document.getElementById('rcProfileForm');
    if (form) {
      form.addEventListener('submit', (e) => {
        e.preventDefault();
        const input = document.getElementById('rcProfileInput');
        const val = input ? input.value.trim() : '';
        this.loadRoomData(val || 'wazabe');
      });
    }

    const chkHistory = document.getElementById('chkIncludeHistory');
    if (chkHistory) {
      chkHistory.addEventListener('change', () => {
        this.loadRoomData(this.getCurrentProfileSlug());
      });
    }

    const chkShowAllMoves = document.getElementById('chkShowAllMoves');
    if (chkShowAllMoves) {
      chkShowAllMoves.addEventListener('change', () => this.renderSwaps());
    }

    const btnWazabe = document.getElementById('btnLoadWazabePreset');
    if (btnWazabe) {
      btnWazabe.addEventListener('click', () => {
        const defaultProfile = (window.APP_CONFIG && window.APP_CONFIG.ROLLERCOIN_DEFAULT_PROFILE) || 'https://rollercoin.com/p/wazabe';
        this.loadRoomData(defaultProfile);
      });
    }

    document.querySelectorAll('.rc-subtab-btn').forEach(btn => {
      btn.addEventListener('click', () => {
        this.activeSubTab = btn.getAttribute('data-subtab');
        this.renderActiveSubTab();
      });
    });

    const searchInput = document.getElementById('rcMinerSearchInput');
    if (searchInput) {
      searchInput.addEventListener('input', () => this.renderMinersTable());
    }

    const histSearch = document.getElementById('rcHistorySearch');
    if (histSearch) {
      histSearch.addEventListener('input', () => this.renderHistory());
    }

    const btnCurrent = document.getElementById('btnModeCurrent');
    const btnOptimized = document.getElementById('btnModeOptimized');
    if (btnCurrent) {
      btnCurrent.addEventListener('click', () => {
        this.roomViewMode = 'current';
        this.renderRoomsVisualizer();
      });
    }
    if (btnOptimized) {
      btnOptimized.addEventListener('click', () => {
        this.roomViewMode = 'optimized';
        this.renderRoomsVisualizer();
      });
    }

    // Formularios de agregar rack / minero manual al historial
    const addRackForm = document.getElementById('rcAddRackForm');
    if (addRackForm) {
      addRackForm.addEventListener('submit', async (e) => {
        e.preventDefault();
        const name = (document.getElementById('histRackName').value || '').trim();
        const height = parseInt(document.getElementById('histRackHeight').value, 10) || 4;
        const bonusPercent = parseFloat(document.getElementById('histRackBonus').value) || 0;
        const slug = this.getCurrentProfileSlug();
        await fetch('/api/rollercoin/history', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            profile: slug,
            action: 'addRack',
            rack: { name: name || `Rack ${height * 2}c (+${bonusPercent}%)`, height, bonusPercent }
          })
        });
        document.getElementById('histRackName').value = '';
        this.loadRoomData(slug);
      });
    }

    const addMinerForm = document.getElementById('rcAddMinerForm');
    if (addMinerForm) {
      addMinerForm.addEventListener('submit', async (e) => {
        e.preventDefault();
        const name = (document.getElementById('histMinerName').value || '').trim();
        const val = parseFloat(document.getElementById('histMinerPower').value) || 0;
        const unit = document.getElementById('histMinerUnit').value || 'Th';
        const width = parseInt(document.getElementById('histMinerWidth').value, 10) || 2;
        const bonusPercent = parseFloat(document.getElementById('histMinerBonus').value) || 0;

        let power = val;
        if (unit === 'Th') power = val * 1e3;
        if (unit === 'Ph') power = val * 1e6;

        const slug = this.getCurrentProfileSlug();
        await fetch('/api/rollercoin/history', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            profile: slug,
            action: 'addMiner',
            miner: { name: name || `Minero Manual (${val} ${unit}/s)`, power, width, bonusPercent }
          })
        });
        document.getElementById('histMinerName').value = '';
        this.loadRoomData(slug);
      });
    }

    const btnClearOldHist = document.getElementById('btnClearOldHistory');
    if (btnClearOldHist) {
      btnClearOldHist.addEventListener('click', async () => {
        if (!confirm('¿Eliminar del historial los ítems que ya no están en sala ni en almacén sincronizado?')) return;
        const slug = this.getCurrentProfileSlug();
        await fetch('/api/rollercoin/history', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ profile: slug, action: 'clearHistoryOnly' })
        });
        this.loadRoomData(slug);
      });
    }

    const btnRecalcHist = document.getElementById('btnRecalcFromHistory');
    if (btnRecalcHist) {
      btnRecalcHist.addEventListener('click', () => {
        this.loadRoomData(this.getCurrentProfileSlug());
      });
    }

    const defaultProfile = (window.APP_CONFIG && window.APP_CONFIG.ROLLERCOIN_DEFAULT_PROFILE) || 'https://rollercoin.com/p/wazabe';
    this.loadRoomData(defaultProfile);
    this.setupStorageModal();
  },

  setupStorageModal() {
    const modal = document.getElementById('storageModal');
    const openBtn = document.getElementById('btnOpenStorageModal');
    const closeBtn = document.getElementById('btnCloseStorageModal');
    const copyBtn = document.getElementById('btnCopyStorageScript');
    const clearBtn = document.getElementById('btnClearStorage');
    const reloadBtn = document.getElementById('btnReloadOptimization');
    const codeArea = document.getElementById('storageScriptCode');
    const statusLabel = document.getElementById('storageSyncStatus');

    const scriptCode = `(async () => {
  try {
    console.log('%c[RollerCoin Sync]%c Iniciando extracción de almacén...', 'color: #06b6d4; font-weight: bold;', 'color: inherit;');

    let token = '';
    try {
      if (window.$nuxt && window.$nuxt.$axios && window.$nuxt.$axios.defaults.headers.common.Authorization) {
        token = window.$nuxt.$axios.defaults.headers.common.Authorization;
      }
      if (!token && window.$nuxt && window.$nuxt.$auth) {
        token = (typeof window.$nuxt.$auth.getToken === 'function' ? window.$nuxt.$auth.getToken('local') : '') ||
                window.$nuxt.$auth.token || '';
      }
    } catch (e) {}

    try {
      if (!token) {
        for (const storage of [localStorage, sessionStorage]) {
          for (let i = 0; i < storage.length; i++) {
            const key = storage.key(i);
            const val = storage.getItem(key);
            if (typeof val === 'string') {
              if (val.startsWith('Bearer ') || val.startsWith('eyJ')) {
                token = val;
                break;
              }
              if (key.toLowerCase().includes('token') || key.toLowerCase().includes('auth')) {
                const m = val.match(/Bearer\\s+([A-Za-z0-9_\\-\\.]+)/i) || val.match(/eyJ[A-Za-z0-9_\\-]+\\.[A-Za-z0-9_\\-]+\\.[A-Za-z0-9_\\-]+/);
                if (m) { token = m[0]; break; }
              }
            }
          }
          if (token) break;
        }
      }
    } catch (e) {}

    const headers = { 'Accept': 'application/json, text/plain, */*' };
    if (token) headers['Authorization'] = 'Bearer ' + token.replace(/^Bearer\\s+/i, '');

    async function fetchStorageEndpoint(endpoint) {
      let items = [];
      let page = 1;
      const maxPages = 25;

      while (page <= maxPages) {
        let url = \`\${endpoint}?page=\${page}&limit=100\`;
        let res = await fetch(url, { credentials: 'include', headers });

        if (!res.ok && page === 1) {
          res = await fetch(endpoint, { credentials: 'include', headers });
        }

        if (!res.ok) {
          console.warn(\`[RollerCoin Sync] \${endpoint} status: \${res.status}\`);
          break;
        }

        const json = await res.json();
        const d = json && json.data;
        let pageList = [];
        if (Array.isArray(d)) {
          pageList = d;
        } else if (d && typeof d === 'object') {
          pageList = d.miners || d.racks || d.items || d.data || [];
        } else if (Array.isArray(json)) {
          pageList = json;
        }

        if (Array.isArray(pageList) && pageList.length > 0) {
          items.push(...pageList);
          const totalPages = (d && (d.total_pages || d.pages || d.last_page)) || 1;
          const totalCount = d && (d.total || d.count);
          if (page >= totalPages || (totalCount && items.length >= totalCount)) break;
          if (!d.total_pages && pageList.length < 50) break;
          page++;
        } else {
          break;
        }
      }
      return items;
    }

    let storageMiners = await fetchStorageEndpoint('/api/storage/inventory/miners');
    let storageRacks = await fetchStorageEndpoint('/api/storage/inventory/racks');

    if (storageMiners.length === 0 && window.$nuxt && window.$nuxt.$store && window.$nuxt.$store.state) {
      try {
        const st = window.$nuxt.$store.state;
        for (const mod of ['storage', 'inventory', 'game', 'miners']) {
          const modState = st[mod];
          if (modState) {
            const possible = modState.miners || modState.items || modState.inventory;
            if (Array.isArray(possible) && possible.length > storageMiners.length) {
              storageMiners = possible;
            }
          }
        }
      } catch (e) {}
    }

    const postRes = await fetch('http://localhost:8080/api/rollercoin/inventory', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ miners: storageMiners, racks: storageRacks })
    });

    if (!postRes.ok) {
      const errText = await postRes.text();
      throw new Error('Servidor local respondió con error ' + postRes.status + ': ' + errText);
    }
    const postData = await postRes.json();

    if (postData.ok) {
      alert(\`🎉 ¡Sincronización Exitosa!\\n\\n📦 Mineros: \${storageMiners.length}\\n🗄️ Racks: \${storageRacks.length}\\n\\nVuelve al Control Hub y haz clic en "🔄 Recalcular Optimización".\`);
    } else {
      alert('Aviso del Control Hub: ' + (postData.error || 'No se pudo guardar el inventario.'));
    }
  } catch (err) {
    alert('❌ Error al sincronizar con tu Control Hub:\\n' + err.message);
  }
})();`;

    if (codeArea) codeArea.value = scriptCode;

    const updateStatus = async () => {
      try {
        const res = await fetch('/api/rollercoin/inventory');
        const data = await res.json();
        const minersCount = (data && data.inventory && data.inventory.miners) ? data.inventory.miners.length : 0;
        const racksCount = (data && data.inventory && data.inventory.racks) ? data.inventory.racks.length : 0;
        if (statusLabel) {
          statusLabel.textContent = `${minersCount} minero${minersCount === 1 ? '' : 's'} y ${racksCount} rack${racksCount === 1 ? '' : 's'} en almacén sincronizados`;
          statusLabel.style.color = (minersCount > 0 || racksCount > 0) ? 'var(--success)' : 'var(--warning)';
        }
      } catch (e) {}
    };

    if (openBtn && modal) {
      openBtn.addEventListener('click', () => {
        modal.classList.add('open');
        updateStatus();
      });
      modal.addEventListener('click', (e) => {
        if (e.target === modal) modal.classList.remove('open');
      });
    }

    if (closeBtn && modal) {
      closeBtn.addEventListener('click', () => modal.classList.remove('open'));
    }

    if (copyBtn && codeArea) {
      copyBtn.addEventListener('click', () => {
        UI_UTILS.copyText(codeArea.value, 'Script copiado');
      });
    }

    if (clearBtn) {
      clearBtn.addEventListener('click', async () => {
        if (!confirm('¿Vaciar los mineros y racks sincronizados del almacén?')) return;
        await fetch('/api/rollercoin/inventory', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ action: 'clear' })
        });
        UI_UTILS.showToast('Almacén limpiado');
        updateStatus();
        this.loadRoomData(this.getCurrentProfileSlug());
      });
    }

    if (reloadBtn) {
      reloadBtn.addEventListener('click', () => {
        modal.classList.remove('open');
        this.loadRoomData(this.getCurrentProfileSlug());
      });
    }
  }
};
