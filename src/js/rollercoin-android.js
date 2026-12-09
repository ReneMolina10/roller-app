/**
 * ============================================================================
 * MOTOR NATIVO ROLLERCOIN PARA ANDROID (usa CapacitorHttp + localStorage)
 * Evita errores CORS / "Unexpected token < is not valid JSON" en el APK.
 * ============================================================================
 */
(function () {
  const HISTORY_KEY = 'autoroller_rc_history_v1';
  const INVENTORY_KEY = 'autoroller_rc_inventory_v1';

  function parseProfileId(input) {
    if (!input) return 'wazabe';
    let str = String(input).trim().replace(/^@+/, '');
    const match = str.match(/rollercoin\.com\/p\/([a-zA-Z0-9_\-]+)/i);
    if (match) return match[1];
    str = str.replace(/^https?:\/\/[^/]+\//, '');
    return str.replace(/^\/+|\/+$/g, '') || 'wazabe';
  }

  function formatPower(powerInGh) {
    const val = Number(powerInGh) || 0;
    const abs = Math.abs(val);
    const sign = val < 0 ? '-' : '';
    if (abs >= 1e9) return sign + (abs / 1e9).toFixed(3) + ' Eh/s';
    if (abs >= 1e6) return sign + (abs / 1e6).toFixed(3) + ' Ph/s';
    if (abs >= 1e3) return sign + (abs / 1e3).toFixed(3) + ' Th/s';
    return sign + abs.toFixed(2) + ' Gh/s';
  }

  function readInventory() {
    try {
      const parsed = JSON.parse(localStorage.getItem(INVENTORY_KEY) || '{}');
      return {
        miners: Array.isArray(parsed.miners) ? parsed.miners : [],
        racks: Array.isArray(parsed.racks) ? parsed.racks : []
      };
    } catch {
      return { miners: [], racks: [] };
    }
  }

  function saveInventory(inv) {
    try {
      localStorage.setItem(INVENTORY_KEY, JSON.stringify(inv));
    } catch {
      // ignore
    }
  }

  function readHistoryStore() {
    try {
      const parsed = JSON.parse(localStorage.getItem(HISTORY_KEY) || '{}');
      if (parsed && typeof parsed.profiles === 'object') return parsed;
    } catch {
      // ignore
    }
    return { profiles: {} };
  }

  function saveHistoryStore(store) {
    try {
      localStorage.setItem(HISTORY_KEY, JSON.stringify(store));
    } catch {
      // ignore
    }
  }

  function getProfileHistory(profileInput = 'wazabe') {
    const slug = parseProfileId(profileInput).toLowerCase();
    const store = readHistoryStore();
    if (!store.profiles[slug]) {
      store.profiles[slug] = {
        profile: slug,
        updatedAt: null,
        miners: {},
        racks: {},
        snapshots: []
      };
    }
    return { store, slug, profileHist: store.profiles[slug] };
  }

  async function rcGetJson(reqPath) {
    const url = `https://rollercoin.com${reqPath}`;
    const capHttp = window.Capacitor && window.Capacitor.Plugins && window.Capacitor.Plugins.CapacitorHttp;
    if (capHttp && typeof capHttp.get === 'function') {
      const resp = await capHttp.get({
        url,
        headers: {
          'User-Agent': 'Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36 Chrome/120.0.0.0 Mobile Safari/537.36',
          Accept: 'application/json, text/plain, */*'
        }
      });
      if (resp.status < 200 || resp.status >= 300) {
        throw new Error(`RollerCoin respondió HTTP ${resp.status}. Verifica el nombre del perfil.`);
      }
      if (typeof resp.data === 'string') {
        try {
          return JSON.parse(resp.data);
        } catch {
          throw new Error('RollerCoin no devolvió JSON válido (posible protección temporal).');
        }
      }
      return resp.data;
    }

    const res = await fetch(url);
    return res.json();
  }

  function normalizeStorageMiner(sm, sIdx) {
    const rawPower = Number(sm.power) || Number(sm.hashrate) || Number(sm.raw_power) || Number(sm.miner_power) || 0;
    const width = Number(sm.width) || (sm.size === 1 ? 1 : 0) || (sm.miner_info && Number(sm.miner_info.width)) || 2;
    let bonusPercent = 0;
    if (sm.bonusPercent !== undefined) bonusPercent = Number(sm.bonusPercent) || 0;
    else if (sm.bonus_percent !== undefined) bonusPercent = (Number(sm.bonus_percent) || 0) / 100;
    else if (sm.bonus !== undefined) {
      const b = Number(sm.bonus) || 0;
      bonusPercent = b > 100 ? b / 100 : b;
    } else if (sm.miner_info && sm.miner_info.bonus_percent !== undefined) {
      bonusPercent = (Number(sm.miner_info.bonus_percent) || 0) / 100;
    }

    const name = sm.name || sm.title || sm.miner_name || (sm.miner_info && sm.miner_info.name) || `Minero Almacén ${sIdx + 1}`;
    const filename = sm.filename || sm.image || sm.slug || (sm.miner_info && sm.miner_info.filename) || name.toLowerCase().replace(/[^a-z0-9]+/g, '_');
    const id = String(sm.id || sm._id || `storage_miner_${sIdx}`);
    const minerId = String(sm.minerId || sm.miner_id || sm.item_id || (sm.miner_info && sm.miner_info._id) || id);

    return {
      id,
      minerId,
      name,
      width: width === 1 ? 1 : 2,
      level: Number(sm.level || (sm.miner_info && sm.miner_info.level) || 0),
      type: sm.type || (sm.miner_info && sm.miner_info.type) || 'standard',
      power: rawPower,
      powerFormatted: formatPower(rawPower),
      powerPerUnit: rawPower / (width === 1 ? 1 : 2),
      bonusPercent,
      filename,
      rackId: null,
      rackName: 'Almacén (Sin colocar)',
      rackBonusPercent: 0,
      rackBonusPower: 0,
      currentSlotX: 0,
      currentSlotY: 0,
      source: sm.source || 'storage',
      isFromStorage: true,
      enabled: sm.enabled !== false
    };
  }

  function normalizeStorageRack(sr, rIdx) {
    const width = Number((sr.rack_info && sr.rack_info.width) || sr.width || 2);
    let height = Number((sr.rack_info && sr.rack_info.height) || sr.height || sr.shelves || 0);
    if (!height && sr.capacity) height = Math.max(1, Math.round(Number(sr.capacity) / width));
    if (!height) height = 3;

    let bonusPercent = 0;
    let bonusRaw = 0;
    if (sr.bonusPercent !== undefined) {
      bonusPercent = Number(sr.bonusPercent) || 0;
      bonusRaw = Math.round(bonusPercent * 100);
    } else if (sr.bonusRaw !== undefined) {
      bonusRaw = Number(sr.bonusRaw) || 0;
      bonusPercent = bonusRaw / 100;
    } else if (sr.bonus !== undefined) {
      bonusRaw = Number(sr.bonus) || 0;
      bonusPercent = bonusRaw / 100;
    } else if (sr.rack_info && sr.rack_info.bonus !== undefined) {
      bonusRaw = Number(sr.rack_info.bonus) || 0;
      bonusPercent = bonusRaw / 100;
    }

    const name = sr.name || sr.title || (sr.rack_info && sr.rack_info.name) || `Estante Almacén ${rIdx + 1}`;
    const id = String(sr.id || sr._id || `storage_rack_${rIdx}`);

    return {
      id,
      rackId: String(sr.rackId || sr.rack_id || (sr.rack_info && sr.rack_info._id) || id),
      name,
      bonusRaw,
      bonusPercent,
      bonusMultiplier: bonusRaw / 10000,
      roomLevel: -1,
      userRoomId: '',
      x: 0,
      y: 0,
      width,
      height,
      capacityUnits: width * height,
      usedUnits: 0,
      miners: [],
      source: sr.source || 'storage',
      isFromStorage: true,
      enabled: sr.enabled !== false
    };
  }

  function buildOptimizedRoomsView(configResult, rooms, currentRackMap) {
    const chosenRacks = (configResult && configResult.racks) || [];
    const shelfAssignments = (configResult && configResult.shelfAssignments) || [];

    const rackMinersMap = new Map();
    shelfAssignments.forEach((sa) => {
      if (!rackMinersMap.has(sa.rackId)) rackMinersMap.set(sa.rackId, []);
      let currentX = (sa.subCol || 0) * 2;
      sa.miners.forEach((m) => {
        const rackBonusPower = m.power * sa.bonusMultiplier;
        rackMinersMap.get(sa.rackId).push({
          id: m.id,
          minerId: m.minerId,
          name: m.name,
          filename: m.filename,
          width: m.width,
          power: m.power,
          powerFormatted: m.powerFormatted,
          bonusPercent: m.bonusPercent,
          currentSlotX: currentX,
          currentSlotY: sa.shelfIndex,
          rackId: sa.rackId,
          rackName: sa.rackName,
          rackBonusPercent: sa.bonusPercent,
          rackBonusPower,
          wasMoved: m.rackId !== sa.rackId,
          source: m.source || 'room',
          isFromStorage: m.source === 'storage' || !!m.isFromStorage,
          isFromHistory: m.source === 'history',
          previousRackName: m.rackName,
          previousRackBonus: m.rackBonusPercent,
          powerGain: rackBonusPower - (m.rackBonusPower || 0)
        });
        currentX += m.width;
      });
    });

    const racksSorted = [...chosenRacks].sort((a, b) => (b.bonusRaw - a.bonusRaw) || (b.capacityUnits - a.capacityUnits));
    const roomSlots = rooms.map((r, index) => {
      const roomLevel = r.room_info ? r.room_info.level : index;
      const cols = r.room_info ? r.room_info.cols : 12;
      const rows = r.room_info ? r.room_info.rows : 3;
      const currentInRoom = Array.from(currentRackMap.values()).filter((rk) => rk.roomLevel === roomLevel);
      const maxSlots = Math.max(currentInRoom.length, Math.floor(cols / 2) * rows);
      return { id: r._id, level: roomLevel, cols, rows, maxSlots, currentInRoom };
    });

    let rackCursor = 0;
    return roomSlots.map((rs) => {
      const slice = racksSorted.slice(rackCursor, rackCursor + rs.maxSlots);
      rackCursor += slice.length;

      const currentRoomRackPower = rs.currentInRoom.reduce(
        (sum, rk) => sum + rk.miners.reduce((acc, m) => acc + m.rackBonusPower, 0),
        0
      );

      const optRoomRacks = slice.map((rk) => ({
        ...rk,
        wasSwappedIn: !currentRackMap.has(rk.id),
        isFromStorage: rk.source === 'storage',
        isFromHistory: rk.source === 'history',
        miners: rackMinersMap.get(rk.id) || []
      }));

      const optimalRoomRackPower = optRoomRacks.reduce(
        (sum, rk) => sum + rk.miners.reduce((acc, m) => acc + m.rackBonusPower, 0),
        0
      );
      const gain = optimalRoomRackPower - currentRoomRackPower;

      return {
        id: rs.id,
        level: rs.level,
        cols: rs.cols,
        rows: rs.rows,
        racksCount: optRoomRacks.length,
        currentRackPower: currentRoomRackPower,
        currentRackPowerFormatted: formatPower(currentRoomRackPower),
        optimalRackPower: optimalRoomRackPower,
        optimalRackPowerFormatted: formatPower(optimalRoomRackPower),
        rackPowerGain: gain,
        rackPowerGainFormatted: formatPower(gain),
        racks: optRoomRacks
      };
    });
  }

  async function getRoomData(profileInput = 'wazabe', options = {}) {
    const profileSlug = parseProfileId(profileInput);
    const includeHistory = options.includeHistory !== false;

    const profileRes = await rcGetJson(`/api/profile/public-user-profile-data/${encodeURIComponent(profileSlug)}`);
    if (!profileRes || !profileRes.success || !profileRes.data) {
      throw new Error(`No se encontró el perfil de RollerCoin "${profileSlug}".`);
    }

    const profile = profileRes.data;
    const avatarId = profile.avatar_id;
    if (!avatarId) throw new Error(`El usuario "${profileSlug}" no tiene un ID de avatar válido.`);

    const [powerRes, roomConfigRes] = await Promise.all([
      rcGetJson(`/api/profile/user-power-data/${avatarId}`),
      rcGetJson(`/api/game/room-config/${avatarId}`)
    ]);

    if (!roomConfigRes || !roomConfigRes.success || !roomConfigRes.data) {
      throw new Error('No se pudo obtener la configuración de salas del usuario.');
    }

    const power = (powerRes && powerRes.success && powerRes.data)
      ? powerRes.data
      : { games: 0, miners: 0, racks: 0, bonus_percent: 0, current_power: 0, bonus: 0, temp: 0 };

    const roomConfig = roomConfigRes.data;
    const rooms = roomConfig.rooms || [];
    const racks = roomConfig.racks || [];
    const miners = roomConfig.miners || [];

    const rackMap = new Map();
    racks.forEach((r) => {
      const bonusRaw = r.bonus || 0;
      const width = (r.rack_info && r.rack_info.width) || 2;
      const height = (r.rack_info && r.rack_info.height) || 3;
      rackMap.set(String(r._id), {
        id: String(r._id),
        rackId: String((r.rack_info && r.rack_info.rack_id) || r.rack_id || r._id),
        name: r.name || 'Estante',
        bonusRaw,
        bonusPercent: bonusRaw / 100,
        bonusMultiplier: bonusRaw / 10000,
        roomLevel: (r.placement && r.placement.room_level) || 0,
        userRoomId: (r.placement && r.placement.user_room_id) || '',
        x: (r.placement && r.placement.x) || 0,
        y: (r.placement && r.placement.y) || 0,
        width,
        height,
        capacityUnits: width * height,
        usedUnits: 0,
        miners: [],
        source: 'room',
        enabled: true
      });
    });

    let calculatedCurrentRackPower = 0;
    let totalMinersPower = 0;
    const currentUniqueTypes = new Map();

    const enrichedMiners = miners.map((m) => {
      const mPower = m.power || 0;
      totalMinersPower += mPower;
      const rackIdStr = m.placement && m.placement.user_rack_id ? String(m.placement.user_rack_id) : null;
      const rack = rackIdStr ? rackMap.get(rackIdStr) : null;
      const rackBonusPercent = rack ? rack.bonusPercent : 0;
      const rackBonusPower = rack ? mPower * rack.bonusMultiplier : 0;
      calculatedCurrentRackPower += rackBonusPower;

      const typeKey = String(m.miner_id || m._id);
      if (!currentUniqueTypes.has(typeKey)) currentUniqueTypes.set(typeKey, m.bonus_percent || 0);

      const minerObj = {
        id: String(m._id),
        minerId: typeKey,
        name: m.name,
        width: m.width || 2,
        level: m.level || 0,
        type: m.type || 'standard',
        power: mPower,
        powerFormatted: formatPower(mPower),
        powerPerUnit: mPower / (m.width || 2),
        bonusPercent: (m.bonus_percent || 0) / 100,
        filename: m.filename,
        rackId: rackIdStr,
        rackName: rack ? rack.name : 'Sin estante',
        rackBonusPercent,
        rackBonusPower,
        currentSlotX: (m.placement && m.placement.x) || 0,
        currentSlotY: (m.placement && m.placement.y) || 0,
        source: 'room',
        enabled: true
      };

      if (rack) {
        rack.miners.push(minerObj);
        rack.usedUnits += minerObj.width;
      }
      return minerObj;
    });

    const officialRawMiners = power.miners || totalMinersPower;
    const officialRackPower = power.racks || calculatedCurrentRackPower;
    const effectiveCurrentRackPower = officialRackPower > 0 ? officialRackPower : calculatedCurrentRackPower;
    const gamesPower = power.games || 0;
    const tempPower = power.temp || 0;

    let currentUniqueBonusRaw = 0;
    currentUniqueTypes.forEach((bp) => { currentUniqueBonusRaw += bp; });

    const officialBonusRaw = power.bonus_percent || currentUniqueBonusRaw;
    const collectionBonusPercent = officialBonusRaw / 100;
    const collectionBonusRatio = officialBonusRaw / 10000;
    const extraCollectionBonusRatio = Math.max(0, (officialBonusRaw - currentUniqueBonusRaw) / 10000);

    const computedCurrentBonusPower = (officialRawMiners + gamesPower) * collectionBonusRatio;
    const computedCurrentTotal = officialRawMiners + effectiveCurrentRackPower + gamesPower + tempPower + computedCurrentBonusPower;
    const officialCurrentPower = power.current_power || computedCurrentTotal;
    const otherAccountPower = officialCurrentPower - computedCurrentTotal;

    const evalContext = { gamesPower, tempPower, otherAccountPower, extraCollectionBonusRatio };

    const nowIso = new Date().toISOString();
    const userInventory = readInventory();
    const enrichedStorageMiners = (userInventory.miners || []).map((sm, idx) => normalizeStorageMiner(sm, idx));
    const enrichedStorageRacks = (userInventory.racks || []).map((sr, idx) => normalizeStorageRack(sr, idx));

    const { store: historyStore, profileHist } = getProfileHistory(profileSlug);
    const liveRoomMinerIds = new Set(enrichedMiners.map((m) => m.id));
    const liveRoomRackIds = new Set(Array.from(rackMap.keys()));
    const liveStorageMinerIds = new Set(enrichedStorageMiners.map((m) => m.id));
    const liveStorageRackIds = new Set(enrichedStorageRacks.map((r) => r.id));

    enrichedMiners.forEach((m) => {
      const prev = profileHist.miners[m.id];
      profileHist.miners[m.id] = {
        id: m.id, minerId: m.minerId, name: m.name, width: m.width, level: m.level, type: m.type,
        power: m.power, bonusPercent: m.bonusPercent, filename: m.filename, source: 'room',
        lastRackName: m.rackName, lastRackBonus: m.rackBonusPercent,
        firstSeen: (prev && prev.firstSeen) || nowIso, lastSeen: nowIso,
        enabled: prev ? prev.enabled !== false : true
      };
    });

    rackMap.forEach((rk) => {
      const prev = profileHist.racks[rk.id];
      profileHist.racks[rk.id] = {
        id: rk.id, rackId: rk.rackId, name: rk.name, bonusRaw: rk.bonusRaw, bonusPercent: rk.bonusPercent,
        width: rk.width, height: rk.height, capacityUnits: rk.capacityUnits, source: 'room',
        lastRoomLevel: rk.roomLevel, firstSeen: (prev && prev.firstSeen) || nowIso, lastSeen: nowIso,
        enabled: prev ? prev.enabled !== false : true
      };
    });

    Object.values(profileHist.miners).forEach((hm) => {
      if (!liveRoomMinerIds.has(hm.id) && !liveStorageMinerIds.has(hm.id)) hm.source = 'history';
    });
    Object.values(profileHist.racks).forEach((hr) => {
      if (!liveRoomRackIds.has(hr.id) && !liveStorageRackIds.has(hr.id)) hr.source = 'history';
    });

    const roomRacksList = Array.from(rackMap.values());
    const poolRacksMap = new Map();
    const poolMinersMap = new Map();

    roomRacksList.forEach((rk) => {
      const h = profileHist.racks[rk.id];
      if (!h || h.enabled !== false) poolRacksMap.set(rk.id, rk);
    });
    enrichedMiners.forEach((m) => {
      const h = profileHist.miners[m.id];
      if (!h || h.enabled !== false) poolMinersMap.set(m.id, m);
    });

    Object.values(profileHist.racks).forEach((hr) => {
      if (poolRacksMap.has(hr.id) || hr.enabled === false) return;
      if (hr.source === 'history' && !includeHistory) return;
      poolRacksMap.set(hr.id, {
        id: hr.id, rackId: hr.rackId, name: hr.name, bonusRaw: hr.bonusRaw, bonusPercent: hr.bonusPercent,
        bonusMultiplier: hr.bonusRaw / 10000, roomLevel: -1, userRoomId: '', x: 0, y: 0,
        width: hr.width || 2, height: hr.height || 3, capacityUnits: hr.capacityUnits || ((hr.width || 2) * (hr.height || 3)),
        usedUnits: 0, miners: [], source: hr.source, isFromStorage: hr.source === 'storage',
        isFromHistory: hr.source === 'history', enabled: true
      });
    });

    Object.values(profileHist.miners).forEach((hm) => {
      if (poolMinersMap.has(hm.id) || hm.enabled === false) return;
      if (hm.source === 'history' && !includeHistory) return;
      poolMinersMap.set(hm.id, {
        id: hm.id, minerId: hm.minerId, name: hm.name, width: hm.width || 2, level: hm.level || 0,
        type: hm.type || 'standard', power: hm.power || 0, powerFormatted: formatPower(hm.power || 0),
        powerPerUnit: (hm.power || 0) / (hm.width || 2), bonusPercent: hm.bonusPercent || 0, filename: hm.filename,
        rackId: null, rackName: hm.source === 'storage' ? 'Almacén (Sin colocar)' : 'Historial (Sin colocar)',
        rackBonusPercent: 0, rackBonusPower: 0, currentSlotX: 0, currentSlotY: 0,
        source: hm.source, isFromStorage: hm.source === 'storage', isFromHistory: hm.source === 'history', enabled: true
      });
    });

    const totalRackSlots = rooms.reduce((sum, r, index) => {
      const roomLevel = r.room_info ? r.room_info.level : index;
      const cols = r.room_info ? r.room_info.cols : 12;
      const rows = r.room_info ? r.room_info.rows : 3;
      const currentInRoom = roomRacksList.filter((rk) => rk.roomLevel === roomLevel);
      return sum + Math.max(currentInRoom.length, Math.floor(cols / 2) * rows);
    }, 0);

    const optResult = window.ROLLERCOIN_OPTIMIZER.optimizeConfigurations({
      allRacks: Array.from(poolRacksMap.values()),
      allMiners: Array.from(poolMinersMap.values()),
      roomRacksOnly: roomRacksList,
      roomMinersOnly: enrichedMiners,
      totalRackSlots,
      context: evalContext
    });

    const best = optResult.best;
    const bestMetrics = best ? best.metrics : {
      rawMinersPower: officialRawMiners, rackBonusPower: effectiveCurrentRackPower, collectionBonusRatio,
      collectionBonusPercent, collectionBonusPower: computedCurrentBonusPower, totalPower: officialCurrentPower,
      placedMinersCount: enrichedMiners.length, uniqueTypesCount: currentUniqueTypes.size
    };

    profileHist.updatedAt = nowIso;
    const lastSnap = profileHist.snapshots[profileHist.snapshots.length - 1];
    const minElapsed = lastSnap ? (Date.now() - new Date(lastSnap.timestamp).getTime()) / 60000 : 999;
    if (!lastSnap || minElapsed >= 5 || Math.abs(lastSnap.totalPower - officialCurrentPower) > 1000) {
      profileHist.snapshots.push({
        timestamp: nowIso, totalPower: officialCurrentPower, totalPowerFormatted: formatPower(officialCurrentPower),
        optimalPower: bestMetrics.totalPower, optimalPowerFormatted: formatPower(bestMetrics.totalPower),
        rawMiners: officialRawMiners, rackPower: effectiveCurrentRackPower, collectionBonusPercent,
        racksCount: racks.length, minersCount: miners.length
      });
      if (profileHist.snapshots.length > 30) profileHist.snapshots = profileHist.snapshots.slice(-30);
    }
    saveHistoryStore(historyStore);

    const optimizedRooms = buildOptimizedRoomsView(best, rooms, rackMap);
    const chosenRackIds = new Set((best ? best.racks : []).map((r) => r.id));
    const enteringRacks = (best ? best.racks : []).filter((r) => !rackMap.has(r.id));
    const leavingRacks = roomRacksList.filter((r) => !chosenRackIds.has(r.id));
    const rackSwaps = [];
    for (let i = 0; i < Math.max(enteringRacks.length, leavingRacks.length); i++) {
      const inRack = enteringRacks[i] || null;
      const outRack = leavingRacks[i] || null;
      rackSwaps.push({
        action: inRack && outRack ? 'replace' : (inRack ? 'add' : 'remove'),
        fromRack: outRack ? { id: outRack.id, name: outRack.name, bonusPercent: outRack.bonusPercent, capacityUnits: outRack.capacityUnits } : null,
        toRack: inRack ? { id: inRack.id, name: inRack.name, bonusPercent: inRack.bonusPercent, capacityUnits: inRack.capacityUnits, source: inRack.source } : null
      });
    }

    const swapsRecommended = [];
    const placedInBestMap = new Map();
    if (best && best.shelfAssignments) {
      best.shelfAssignments.forEach((sa) => {
        sa.miners.forEach((m) => {
          const optimalRackPower = m.power * sa.bonusMultiplier;
          placedInBestMap.set(m.id, { sa, optimalRackPower });
          const moved = m.rackId !== sa.rackId;
          const isNew = !m.rackId || m.source === 'storage' || m.source === 'history';
          if (isNew || moved) {
            let moveType = 'relocate';
            if (m.source === 'storage') moveType = 'from_storage';
            else if (m.source === 'history') moveType = 'from_history';
            else if (sa.bonusPercent > m.rackBonusPercent) moveType = 'upgrade';
            else if (sa.bonusPercent === m.rackBonusPercent) moveType = 'rack_swap';

            swapsRecommended.push({
              minerId: m.id, minerName: m.name, filename: m.filename, power: m.power, width: m.width, level: m.level,
              minerBonusPercent: m.bonusPercent, currentRackId: m.rackId, currentRackName: m.rackName,
              currentRackBonus: m.rackBonusPercent, currentRackPower: m.rackBonusPower || 0,
              optimalRackId: sa.rackId, optimalRackName: sa.rackName, optimalRackBonus: sa.bonusPercent, optimalRackPower,
              gain: isNew ? (m.power * (1 + bestMetrics.collectionBonusRatio) + optimalRackPower) : (optimalRackPower - (m.rackBonusPower || 0)),
              rackDelta: optimalRackPower - (m.rackBonusPower || 0), moveType,
              isFromStorage: m.source === 'storage', isFromHistory: m.source === 'history'
            });
          }
        });
      });
    }

    enrichedMiners.forEach((m) => {
      if (!placedInBestMap.has(m.id)) {
        swapsRecommended.push({
          minerId: m.id, minerName: m.name, filename: m.filename, power: m.power, width: m.width, level: m.level,
          minerBonusPercent: m.bonusPercent, currentRackId: m.rackId, currentRackName: m.rackName,
          currentRackBonus: m.rackBonusPercent, currentRackPower: m.rackBonusPower || 0,
          optimalRackId: null, optimalRackName: 'Almacén (Retirar)', optimalRackBonus: 0, optimalRackPower: 0,
          gain: -(m.rackBonusPower || 0), rackDelta: -(m.rackBonusPower || 0), moveType: 'remove',
          isFromStorage: false, isFromHistory: false
        });
      }
    });

    const moveOrder = { from_storage: 0, from_history: 1, upgrade: 2, rack_swap: 3, relocate: 4, remove: 5 };
    swapsRecommended.sort((a, b) => {
      const oa = moveOrder[a.moveType] ?? 9;
      const ob = moveOrder[b.moveType] ?? 9;
      return oa !== ob ? oa - ob : b.gain - a.gain;
    });

    const primarySwapsCount = swapsRecommended.filter((s) => s.moveType !== 'relocate' && s.moveType !== 'remove').length;
    const optimalRackPower = bestMetrics.rackBonusPower;
    const rackPowerGain = optimalRackPower - effectiveCurrentRackPower;
    const totalPowerGainWithBonus = Math.max(0, bestMetrics.totalPower - officialCurrentPower);
    const optimalTotalPower = officialCurrentPower + totalPowerGainWithBonus;

    const topConfigurations = (optResult.topConfigurations || []).map((cfg, idx) => {
      const cfgTotalGain = cfg.metrics.totalPower - officialCurrentPower;
      return {
        rank: idx + 1, strategyKey: cfg.strategyKey, label: cfg.label, isGlobalBest: !!cfg.isGlobalBest,
        rackMixSummary: cfg.rackMixSummary, racksCount: cfg.racksCount, totalCells: cfg.totalCells,
        avgRackBonusPercent: Number(cfg.avgRackBonusPercent.toFixed(2)),
        placedMinersCount: cfg.metrics.placedMinersCount, uniqueTypesCount: cfg.metrics.uniqueTypesCount,
        rawMinersPower: cfg.metrics.rawMinersPower, rawMinersFormatted: formatPower(cfg.metrics.rawMinersPower),
        rackBonusPower: cfg.metrics.rackBonusPower, rackBonusPowerFormatted: formatPower(cfg.metrics.rackBonusPower),
        collectionBonusPercent: cfg.metrics.collectionBonusPercent, totalPower: cfg.metrics.totalPower,
        totalPowerFormatted: formatPower(cfg.metrics.totalPower), gainVsCurrent: cfgTotalGain,
        gainVsCurrentFormatted: formatPower(cfgTotalGain),
        roomsPreview: buildOptimizedRoomsView(cfg, rooms, rackMap)
      };
    });

    const histMinersArr = Object.values(profileHist.miners);
    const histRacksArr = Object.values(profileHist.racks);

    return {
      user: {
        slug: profileSlug, name: profile.name, avatarId: profile.avatar_id, gender: profile.gender,
        league: profile.league || { title: { en: 'Desconocido' } }, registration: profile.registration
      },
      power: {
        currentPower: officialCurrentPower, currentPowerFormatted: formatPower(officialCurrentPower),
        optimalTotalPower, optimalTotalPowerFormatted: formatPower(optimalTotalPower),
        rawMiners: officialRawMiners, rawMinersFormatted: formatPower(officialRawMiners),
        optimalRawMiners: bestMetrics.rawMinersPower, optimalRawMinersFormatted: formatPower(bestMetrics.rawMinersPower),
        collectionBonusPercent, optimalCollectionBonusPercent: bestMetrics.collectionBonusPercent,
        rackBonusPower: effectiveCurrentRackPower, rackBonusPowerFormatted: formatPower(effectiveCurrentRackPower),
        gamesPower, gamesPowerFormatted: formatPower(gamesPower), tempPower, otherAccountPower,
        extraCollectionBonusRatio, bonusPower: power.bonus || computedCurrentBonusPower,
        bonusPowerFormatted: formatPower(power.bonus || computedCurrentBonusPower)
      },
      optimization: {
        includeHistory, currentRackPower: effectiveCurrentRackPower,
        currentRackPowerFormatted: formatPower(effectiveCurrentRackPower), optimalRackPower,
        optimalRackPowerFormatted: formatPower(optimalRackPower), rackPowerGain,
        rackPowerGainFormatted: formatPower(rackPowerGain),
        gainPercentage: effectiveCurrentRackPower > 0 ? ((rackPowerGain / effectiveCurrentRackPower) * 100).toFixed(2) : '0.00',
        totalPowerGainWithBonus, totalPowerGainWithBonusFormatted: formatPower(totalPowerGainWithBonus),
        totalGainPercentage: officialCurrentPower > 0 ? ((totalPowerGainWithBonus / officialCurrentPower) * 100).toFixed(2) : '0.00',
        optimalTotalPower, optimalTotalPowerFormatted: formatPower(optimalTotalPower),
        beatHighBonusWithMoreMiners: optResult.beatHighBonusWithMoreMiners,
        extraPowerFromTradeoff: optResult.extraPowerFromTradeoff,
        extraPowerFromTradeoffFormatted: formatPower(optResult.extraPowerFromTradeoff),
        bestRackMixSummary: best ? best.rackMixSummary : '',
        bestPlacedMinersCount: bestMetrics.placedMinersCount,
        swapsCount: primarySwapsCount, totalMovesCount: swapsRecommended.length, rackSwaps, swaps: swapsRecommended
      },
      topConfigurations,
      roomsSummary: {
        roomsCount: rooms.length, totalRackSlots, racksCount: racks.length, minersCount: miners.length,
        storageMinersCount: enrichedStorageMiners.length, storageRacksCount: enrichedStorageRacks.length,
        historyMinersCount: histMinersArr.filter((m) => m.source === 'history').length,
        historyRacksCount: histRacksArr.filter((r) => r.source === 'history').length,
        totalKnownMinersCount: histMinersArr.length, totalKnownRacksCount: histRacksArr.length
      },
      storageMiners: enrichedStorageMiners,
      storageRacks: enrichedStorageRacks,
      history: {
        miners: histMinersArr.sort((a, b) => b.power - a.power),
        racks: histRacksArr.sort((a, b) => (b.bonusRaw - a.bonusRaw) || (b.capacityUnits - a.capacityUnits)),
        snapshots: profileHist.snapshots
      },
      rooms: rooms.map((r, index) => {
        const roomLevel = r.room_info ? r.room_info.level : index;
        const roomRacks = roomRacksList
          .filter((rk) => rk.roomLevel === roomLevel)
          .sort((a, b) => (a.y !== b.y ? a.y - b.y : a.x - b.x));
        const roomRackPower = roomRacks.reduce((sum, rk) => sum + rk.miners.reduce((acc, m) => acc + m.rackBonusPower, 0), 0);
        return {
          id: r._id, level: roomLevel, cols: r.room_info ? r.room_info.cols : 12,
          rows: r.room_info ? r.room_info.rows : 3, racksCount: roomRacks.length,
          rackPower: roomRackPower, rackPowerFormatted: formatPower(roomRackPower), racks: roomRacks
        };
      }),
      optimizedRooms,
      miners: enrichedMiners
    };
  }

  function handleHistoryPost(body) {
    const profile = body.profile || 'wazabe';
    const { store, profileHist } = getProfileHistory(profile);
    const nowIso = new Date().toISOString();

    if (body.action === 'toggleItem') {
      const bucket = body.kind === 'rack' ? profileHist.racks : profileHist.miners;
      if (bucket[body.id]) bucket[body.id].enabled = Boolean(body.enabled);
    } else if (body.action === 'removeItem') {
      const bucket = body.kind === 'rack' ? profileHist.racks : profileHist.miners;
      delete bucket[body.id];
    } else if (body.action === 'clearHistoryOnly') {
      Object.keys(profileHist.miners).forEach((id) => {
        if (profileHist.miners[id].source === 'history') delete profileHist.miners[id];
      });
      Object.keys(profileHist.racks).forEach((id) => {
        if (profileHist.racks[id].source === 'history') delete profileHist.racks[id];
      });
    } else if (body.action === 'addMiner' && body.miner) {
      const id = `manual_miner_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
      const power = Number(body.miner.power) || 0;
      const width = Number(body.miner.width) === 1 ? 1 : 2;
      const bonusPercent = Number(body.miner.bonusPercent) || 0;
      const name = (body.miner.name || 'Minero Manual').trim();
      profileHist.miners[id] = {
        id, minerId: body.miner.minerId ? String(body.miner.minerId) : id, name, width, level: 0, type: 'manual',
        power, powerFormatted: formatPower(power), bonusPercent,
        filename: name.toLowerCase().replace(/[^a-z0-9]+/g, '_'), source: 'history',
        lastRackName: 'Agregado manual', lastRackBonus: 0, firstSeen: nowIso, lastSeen: nowIso, enabled: true
      };
    } else if (body.action === 'addRack' && body.rack) {
      const id = `manual_rack_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
      const width = 2;
      const height = Math.max(1, Math.min(8, Number(body.rack.height) || 4));
      const bonusPercent = Number(body.rack.bonusPercent) || 0;
      const name = (body.rack.name || `Rack ${width * height}c (+${bonusPercent}%)`).trim();
      profileHist.racks[id] = {
        id, rackId: id, name, bonusRaw: Math.round(bonusPercent * 100), bonusPercent, width, height,
        capacityUnits: width * height, source: 'history', lastRoomLevel: -1, firstSeen: nowIso, lastSeen: nowIso, enabled: true
      };
    }

    profileHist.updatedAt = nowIso;
    saveHistoryStore(store);
    return profileHist;
  }

  function handleInventoryPost(body) {
    let inv = readInventory();
    if (body.action === 'clear') inv = { miners: [], racks: [] };
    else if (body.action === 'add' && body.miner) {
      inv.miners = inv.miners || [];
      inv.miners.push(body.miner);
    } else if (body.miners || body.racks) {
      inv = {
        miners: Array.isArray(body.miners) ? body.miners : (inv.miners || []),
        racks: Array.isArray(body.racks) ? body.racks : (inv.racks || [])
      };
    }
    saveInventory(inv);
    return inv;
  }

  window.ROLLERCOIN_ANDROID = {
    getRoomData,
    getProfileHistory,
    handleHistoryPost,
    readInventory,
    handleInventoryPost
  };
})();
