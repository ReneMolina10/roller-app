const https = require('https');
const fs = require('fs');
const path = require('path');
const { optimizeConfigurations } = require('./rollercoin.optimizer');

const DATA_DIR = path.join(__dirname, '..', 'data');
const INVENTORY_FILE = path.join(DATA_DIR, 'user_inventory.json');
const HISTORY_FILE = path.join(DATA_DIR, 'rollercoin_history.json');

function ensureDataDir() {
  if (!fs.existsSync(DATA_DIR)) {
    fs.mkdirSync(DATA_DIR, { recursive: true });
  }
}

function readUserInventory() {
  try {
    if (fs.existsSync(INVENTORY_FILE)) {
      return JSON.parse(fs.readFileSync(INVENTORY_FILE, 'utf8'));
    }
  } catch (e) {
    console.error('Error reading user inventory:', e);
  }
  return { miners: [], racks: [] };
}

function saveUserInventory(inv) {
  try {
    ensureDataDir();
    fs.writeFileSync(INVENTORY_FILE, JSON.stringify(inv, null, 2), 'utf8');
    return true;
  } catch (e) {
    console.error('Error saving user inventory:', e);
    return false;
  }
}

function readHistoryStore() {
  try {
    if (fs.existsSync(HISTORY_FILE)) {
      const parsed = JSON.parse(fs.readFileSync(HISTORY_FILE, 'utf8'));
      if (parsed && typeof parsed.profiles === 'object') {
        return parsed;
      }
    }
  } catch (e) {
    console.error('Error reading rollercoin history:', e);
  }
  return { profiles: {} };
}

function saveHistoryStore(store) {
  try {
    ensureDataDir();
    fs.writeFileSync(HISTORY_FILE, JSON.stringify(store, null, 2), 'utf8');
    return true;
  } catch (e) {
    console.error('Error saving rollercoin history:', e);
    return false;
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

function httpsGetJson(reqPath) {
  return new Promise((resolve, reject) => {
    const req = https.request({
      hostname: 'rollercoin.com',
      path: reqPath,
      method: 'GET',
      headers: {
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36',
        'Accept': 'application/json, text/plain, */*'
      }
    }, (res) => {
      let data = '';
      res.on('data', chunk => data += chunk);
      res.on('end', () => {
        try {
          resolve(JSON.parse(data));
        } catch (e) {
          reject(new Error(`Error parseando respuesta de RollerCoin (${res.statusCode}): ${data.slice(0, 100)}`));
        }
      });
    });
    req.on('error', reject);
    req.end();
  });
}

function parseProfileId(input) {
  if (!input) return 'wazabe';
  let str = input.trim().replace(/^@+/, '');
  const match = str.match(/rollercoin\.com\/p\/([a-zA-Z0-9_\-]+)/i);
  if (match) return match[1];
  str = str.replace(/^https?:\/\/[^\/]+\//, '');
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

function normalizeStorageMiner(sm, sIdx) {
  const rawPower = Number(sm.power) || Number(sm.hashrate) || Number(sm.raw_power) || Number(sm.miner_power) || 0;
  const width = Number(sm.width) || (sm.size === 1 ? 1 : 0) || (sm.miner_info && Number(sm.miner_info.width)) || 2;
  let bonusPercent = 0;
  if (sm.bonusPercent !== undefined) {
    bonusPercent = Number(sm.bonusPercent) || 0;
  } else if (sm.bonus_percent !== undefined) {
    bonusPercent = (Number(sm.bonus_percent) || 0) / 100;
  } else if (sm.bonus !== undefined) {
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
  if (!height && sr.capacity) {
    height = Math.max(1, Math.round(Number(sr.capacity) / width));
  }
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

  // Agrupar asignaciones de estantes por rackId
  const rackMinersMap = new Map();
  shelfAssignments.forEach(sa => {
    if (!rackMinersMap.has(sa.rackId)) {
      rackMinersMap.set(sa.rackId, []);
    }
    let currentX = (sa.subCol || 0) * 2;
    sa.miners.forEach(m => {
      const rackBonusPower = m.power * sa.bonusMultiplier;
      const wasMoved = m.rackId !== sa.rackId;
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
        wasMoved,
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

  // Ordenar racks elegidos de mayor a menor bonus para asignarlos limpiamente a las salas
  const racksSorted = [...chosenRacks].sort((a, b) => (b.bonusRaw - a.bonusRaw) || (b.capacityUnits - a.capacityUnits));

  // Calcular capacidad de slots por sala
  const roomSlots = rooms.map((r, index) => {
    const roomLevel = r.room_info ? r.room_info.level : index;
    const cols = r.room_info ? r.room_info.cols : 12;
    const rows = r.room_info ? r.room_info.rows : 3;
    const currentInRoom = Array.from(currentRackMap.values()).filter(rk => rk.roomLevel === roomLevel);
    const maxSlots = Math.max(currentInRoom.length, Math.floor(cols / 2) * rows);
    return {
      id: r._id,
      level: roomLevel,
      cols,
      rows,
      maxSlots,
      currentInRoom
    };
  });

  let rackCursor = 0;
  return roomSlots.map(rs => {
    const slice = racksSorted.slice(rackCursor, rackCursor + rs.maxSlots);
    rackCursor += slice.length;

    const currentRoomRackPower = rs.currentInRoom.reduce(
      (sum, rk) => sum + rk.miners.reduce((acc, m) => acc + m.rackBonusPower, 0),
      0
    );

    const optRoomRacks = slice.map(rk => {
      const placed = rackMinersMap.get(rk.id) || [];
      return {
        ...rk,
        wasSwappedIn: !currentRackMap.has(rk.id),
        isFromStorage: rk.source === 'storage',
        isFromHistory: rk.source === 'history',
        miners: placed
      };
    });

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

async function getRollerCoinRoomData(profileInput = 'wazabe', options = {}) {
  const profileSlug = parseProfileId(profileInput);
  const includeHistory = options.includeHistory !== false;

  // 1. Obtener perfil público
  const profileRes = await httpsGetJson(`/api/profile/public-user-profile-data/${encodeURIComponent(profileSlug)}`);
  if (!profileRes || !profileRes.success || !profileRes.data) {
    throw new Error(`No se encontró el perfil de RollerCoin "${profileSlug}".`);
  }

  const profile = profileRes.data;
  const avatarId = profile.avatar_id;
  if (!avatarId) {
    throw new Error(`El usuario "${profileSlug}" no tiene un ID de avatar válido.`);
  }

  // 2. Obtener datos de poder y configuración de salas en paralelo
  const [powerRes, roomConfigRes] = await Promise.all([
    httpsGetJson(`/api/profile/user-power-data/${avatarId}`),
    httpsGetJson(`/api/game/room-config/${avatarId}`)
  ]);

  if (!roomConfigRes || !roomConfigRes.success || !roomConfigRes.data) {
    throw new Error('No se pudo obtener la configuración de salas del usuario.');
  }

  const power = (powerRes && powerRes.success && powerRes.data) ? powerRes.data : {
    games: 0,
    miners: 0,
    racks: 0,
    bonus_percent: 0,
    current_power: 0,
    bonus: 0,
    temp: 0
  };

  const roomConfig = roomConfigRes.data;
  const rooms = roomConfig.rooms || [];
  const racks = roomConfig.racks || [];
  const miners = roomConfig.miners || [];

  // Mapear racks actuales de las salas
  const rackMap = new Map();
  racks.forEach(r => {
    const bonusRaw = r.bonus || 0;
    const bonusPercent = bonusRaw / 100; // 200 -> 2%, 4500 -> 45%
    const bonusMultiplier = bonusRaw / 10000;
    const width = (r.rack_info && r.rack_info.width) || 2;
    const height = (r.rack_info && r.rack_info.height) || 3;
    const capacityUnits = width * height;

    rackMap.set(String(r._id), {
      id: String(r._id),
      rackId: String((r.rack_info && r.rack_info.rack_id) || r.rack_id || r._id),
      name: r.name || 'Estante',
      bonusRaw,
      bonusPercent,
      bonusMultiplier,
      roomLevel: (r.placement && r.placement.room_level) || 0,
      userRoomId: (r.placement && r.placement.user_room_id) || '',
      x: (r.placement && r.placement.x) || 0,
      y: (r.placement && r.placement.y) || 0,
      width,
      height,
      capacityUnits,
      usedUnits: 0,
      miners: [],
      source: 'room',
      enabled: true
    });
  });

  // Mapear mineros actuales de las salas
  let calculatedCurrentRackPower = 0;
  let totalMinersPower = 0;
  const currentUniqueTypes = new Map();

  const enrichedMiners = miners.map(m => {
    const mPower = m.power || 0;
    totalMinersPower += mPower;
    const rackIdStr = (m.placement && m.placement.user_rack_id) ? String(m.placement.user_rack_id) : null;
    const rack = rackIdStr ? rackMap.get(rackIdStr) : null;
    const rackBonusPercent = rack ? rack.bonusPercent : 0;
    const rackBonusPower = rack ? (mPower * rack.bonusMultiplier) : 0;
    calculatedCurrentRackPower += rackBonusPower;

    const typeKey = String(m.miner_id || m._id);
    if (!currentUniqueTypes.has(typeKey)) {
      currentUniqueTypes.set(typeKey, m.bonus_percent || 0);
    }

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
      bonusPercent: (m.bonus_percent || 0) / 100, // 2600 -> 26%? Wait: 2600/100 = 26% or 2.6%? Let's check: sumUnique = 225228, /100 = 2252.28%!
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

  // =========================================================================
  // FÓRMULA EXACTA DE PODER EN ROLLERCOIN
  // =========================================================================
  // bonus_percent de API está en centésimas de % (225228 = 2252.28%, ratio = 22.5228)
  const officialRawMiners = power.miners || totalMinersPower;
  const officialRackPower = power.racks || calculatedCurrentRackPower;
  const effectiveCurrentRackPower = officialRackPower > 0 ? officialRackPower : calculatedCurrentRackPower;
  const gamesPower = power.games || 0;
  const tempPower = power.temp || 0;

  let currentUniqueBonusRaw = 0;
  currentUniqueTypes.forEach(bp => { currentUniqueBonusRaw += bp; });

  const officialBonusRaw = power.bonus_percent || currentUniqueBonusRaw;
  const collectionBonusPercent = officialBonusRaw / 100; // ej. 2252.28%
  const collectionBonusRatio = officialBonusRaw / 10000; // ej. 22.5228
  const extraCollectionBonusRatio = Math.max(0, (officialBonusRaw - currentUniqueBonusRaw) / 10000);

  const computedCurrentBonusPower = (officialRawMiners + gamesPower) * collectionBonusRatio;
  const computedCurrentTotal = officialRawMiners + effectiveCurrentRackPower + gamesPower + tempPower + computedCurrentBonusPower;
  const officialCurrentPower = power.current_power || computedCurrentTotal;
  const otherAccountPower = officialCurrentPower - computedCurrentTotal;

  const evalContext = {
    gamesPower,
    tempPower,
    otherAccountPower,
    extraCollectionBonusRatio
  };

  // =========================================================================
  // HISTORIAL PERSISTENTE DE MINEROS Y RACKS + ALMACÉN
  // =========================================================================
  const nowIso = new Date().toISOString();
  const userInventory = readUserInventory();
  const rawStorageMiners = (userInventory && userInventory.miners) || [];
  const rawStorageRacks = (userInventory && userInventory.racks) || [];

  const enrichedStorageMiners = rawStorageMiners.map((sm, idx) => normalizeStorageMiner(sm, idx));
  const enrichedStorageRacks = rawStorageRacks.map((sr, idx) => normalizeStorageRack(sr, idx));

  const { store: historyStore, profileHist } = getProfileHistory(profileSlug);
  const liveRoomMinerIds = new Set(enrichedMiners.map(m => m.id));
  const liveRoomRackIds = new Set(Array.from(rackMap.keys()));
  const liveStorageMinerIds = new Set(enrichedStorageMiners.map(m => m.id));
  const liveStorageRackIds = new Set(enrichedStorageRacks.map(r => r.id));

  // Actualizar registros en historial con los ítems vistos actualmente en sala
  enrichedMiners.forEach(m => {
    const prev = profileHist.miners[m.id];
    profileHist.miners[m.id] = {
      id: m.id,
      minerId: m.minerId,
      name: m.name,
      width: m.width,
      level: m.level,
      type: m.type,
      power: m.power,
      bonusPercent: m.bonusPercent,
      filename: m.filename,
      source: 'room',
      lastRackName: m.rackName,
      lastRackBonus: m.rackBonusPercent,
      firstSeen: (prev && prev.firstSeen) || nowIso,
      lastSeen: nowIso,
      enabled: prev ? prev.enabled !== false : true
    };
  });

  rackMap.forEach(rk => {
    const prev = profileHist.racks[rk.id];
    profileHist.racks[rk.id] = {
      id: rk.id,
      rackId: rk.rackId,
      name: rk.name,
      bonusRaw: rk.bonusRaw,
      bonusPercent: rk.bonusPercent,
      width: rk.width,
      height: rk.height,
      capacityUnits: rk.capacityUnits,
      source: 'room',
      lastRoomLevel: rk.roomLevel,
      firstSeen: (prev && prev.firstSeen) || nowIso,
      lastSeen: nowIso,
      enabled: prev ? prev.enabled !== false : true
    };
  });

  // Actualizar con ítems de almacén (solo si no están en sala)
  enrichedStorageMiners.forEach(sm => {
    if (liveRoomMinerIds.has(sm.id)) return;
    const prev = profileHist.miners[sm.id];
    profileHist.miners[sm.id] = {
      id: sm.id,
      minerId: sm.minerId,
      name: sm.name,
      width: sm.width,
      level: sm.level,
      type: sm.type,
      power: sm.power,
      bonusPercent: sm.bonusPercent,
      filename: sm.filename,
      source: 'storage',
      lastRackName: 'Almacén',
      lastRackBonus: 0,
      firstSeen: (prev && prev.firstSeen) || nowIso,
      lastSeen: nowIso,
      enabled: prev ? prev.enabled !== false : true
    };
  });

  enrichedStorageRacks.forEach(sr => {
    if (liveRoomRackIds.has(sr.id)) return;
    const prev = profileHist.racks[sr.id];
    profileHist.racks[sr.id] = {
      id: sr.id,
      rackId: sr.rackId,
      name: sr.name,
      bonusRaw: sr.bonusRaw,
      bonusPercent: sr.bonusPercent,
      width: sr.width,
      height: sr.height,
      capacityUnits: sr.capacityUnits,
      source: 'storage',
      lastRoomLevel: -1,
      firstSeen: (prev && prev.firstSeen) || nowIso,
      lastSeen: nowIso,
      enabled: prev ? prev.enabled !== false : true
    };
  });

  // Marcar ítems previos que ya no están en sala ni en almacén actual como 'history'
  Object.values(profileHist.miners).forEach(hm => {
    if (!liveRoomMinerIds.has(hm.id) && !liveStorageMinerIds.has(hm.id)) {
      hm.source = 'history';
    }
  });
  Object.values(profileHist.racks).forEach(hr => {
    if (!liveRoomRackIds.has(hr.id) && !liveStorageRackIds.has(hr.id)) {
      hr.source = 'history';
    }
  });

  // Construir pools de candidatos para optimización (deduplicados por id)
  const roomRacksList = Array.from(rackMap.values());
  const poolRacksMap = new Map();
  const poolMinersMap = new Map();

  // Primero ítems de sala (respetando toggle enabled si usuario lo desactivó, aunque por defecto true)
  roomRacksList.forEach(rk => {
    const h = profileHist.racks[rk.id];
    if (!h || h.enabled !== false) poolRacksMap.set(rk.id, rk);
  });
  enrichedMiners.forEach(m => {
    const h = profileHist.miners[m.id];
    if (!h || h.enabled !== false) poolMinersMap.set(m.id, m);
  });

  // Luego ítems de almacén e historial
  Object.values(profileHist.racks).forEach(hr => {
    if (poolRacksMap.has(hr.id)) return;
    if (hr.enabled === false) return;
    if (hr.source === 'history' && !includeHistory) return;
    poolRacksMap.set(hr.id, {
      id: hr.id,
      rackId: hr.rackId,
      name: hr.name,
      bonusRaw: hr.bonusRaw,
      bonusPercent: hr.bonusPercent,
      bonusMultiplier: hr.bonusRaw / 10000,
      roomLevel: -1,
      userRoomId: '',
      x: 0,
      y: 0,
      width: hr.width || 2,
      height: hr.height || 3,
      capacityUnits: hr.capacityUnits || ((hr.width || 2) * (hr.height || 3)),
      usedUnits: 0,
      miners: [],
      source: hr.source,
      isFromStorage: hr.source === 'storage',
      isFromHistory: hr.source === 'history',
      enabled: true
    });
  });

  Object.values(profileHist.miners).forEach(hm => {
    if (poolMinersMap.has(hm.id)) return;
    if (hm.enabled === false) return;
    if (hm.source === 'history' && !includeHistory) return;
    poolMinersMap.set(hm.id, {
      id: hm.id,
      minerId: hm.minerId,
      name: hm.name,
      width: hm.width || 2,
      level: hm.level || 0,
      type: hm.type || 'standard',
      power: hm.power || 0,
      powerFormatted: formatPower(hm.power || 0),
      powerPerUnit: (hm.power || 0) / (hm.width || 2),
      bonusPercent: hm.bonusPercent || 0,
      filename: hm.filename,
      rackId: null,
      rackName: hm.source === 'storage' ? 'Almacén (Sin colocar)' : 'Historial (Sin colocar)',
      rackBonusPercent: 0,
      rackBonusPower: 0,
      currentSlotX: 0,
      currentSlotY: 0,
      source: hm.source,
      isFromStorage: hm.source === 'storage',
      isFromHistory: hm.source === 'history',
      enabled: true
    });
  });

  const allRacksForOpt = Array.from(poolRacksMap.values());
  const allMinersForOpt = Array.from(poolMinersMap.values());

  const totalRackSlots = rooms.reduce((sum, r, index) => {
    const roomLevel = r.room_info ? r.room_info.level : index;
    const cols = r.room_info ? r.room_info.cols : 12;
    const rows = r.room_info ? r.room_info.rows : 3;
    const currentInRoom = roomRacksList.filter(rk => rk.roomLevel === roomLevel);
    return sum + Math.max(currentInRoom.length, Math.floor(cols / 2) * rows);
  }, 0);

  // =========================================================================
  // EJECUTAR OPTIMIZADOR COMBINATORIO GLOBAL
  // =========================================================================
  const optResult = optimizeConfigurations({
    allRacks: allRacksForOpt,
    allMiners: allMinersForOpt,
    roomRacksOnly: roomRacksList,
    roomMinersOnly: enrichedMiners,
    totalRackSlots,
    context: evalContext
  });

  const best = optResult.best;
  const bestMetrics = best ? best.metrics : {
    rawMinersPower: officialRawMiners,
    rackBonusPower: effectiveCurrentRackPower,
    collectionBonusRatio,
    collectionBonusPercent,
    collectionBonusPower: computedCurrentBonusPower,
    totalPower: officialCurrentPower,
    placedMinersCount: enrichedMiners.length,
    uniqueTypesCount: currentUniqueTypes.size
  };

  // Guardar snapshot en historial (máx 30, cada >=5 min o si cambió el poder)
  profileHist.updatedAt = nowIso;
  const lastSnap = profileHist.snapshots[profileHist.snapshots.length - 1];
  const minElapsed = lastSnap ? ((Date.now() - new Date(lastSnap.timestamp).getTime()) / 60000) : 999;
  if (!lastSnap || minElapsed >= 5 || Math.abs(lastSnap.totalPower - officialCurrentPower) > 1000) {
    profileHist.snapshots.push({
      timestamp: nowIso,
      totalPower: officialCurrentPower,
      totalPowerFormatted: formatPower(officialCurrentPower),
      optimalPower: bestMetrics.totalPower,
      optimalPowerFormatted: formatPower(bestMetrics.totalPower),
      rawMiners: officialRawMiners,
      rackPower: effectiveCurrentRackPower,
      collectionBonusPercent,
      racksCount: racks.length,
      minersCount: miners.length
    });
    if (profileHist.snapshots.length > 30) {
      profileHist.snapshots = profileHist.snapshots.slice(-30);
    }
  }
  saveHistoryStore(historyStore);

  // Construir vista de salas optimizada para la mejor configuración
  const optimizedRooms = buildOptimizedRoomsView(best, rooms, rackMap);

  // Detectar cambios de racks (racks que entran de almacén/historial vs racks que salen)
  const chosenRackIds = new Set((best ? best.racks : []).map(r => r.id));
  const enteringRacks = (best ? best.racks : []).filter(r => !rackMap.has(r.id));
  const leavingRacks = roomRacksList.filter(r => !chosenRackIds.has(r.id));
  const rackSwaps = [];

  const maxSwapPairs = Math.max(enteringRacks.length, leavingRacks.length);
  for (let i = 0; i < maxSwapPairs; i++) {
    const inRack = enteringRacks[i] || null;
    const outRack = leavingRacks[i] || null;
    rackSwaps.push({
      action: inRack && outRack ? 'replace' : (inRack ? 'add' : 'remove'),
      fromRack: outRack ? {
        id: outRack.id,
        name: outRack.name,
        bonusPercent: outRack.bonusPercent,
        capacityUnits: outRack.capacityUnits
      } : null,
      toRack: inRack ? {
        id: inRack.id,
        name: inRack.name,
        bonusPercent: inRack.bonusPercent,
        capacityUnits: inRack.capacityUnits,
        source: inRack.source
      } : null
    });
  }

  // Construir Plan de Movimientos de Mineros (Swaps) a partir de las asignaciones reales en estantes
  const swapsRecommended = [];
  const placedInBestMap = new Map();

  if (best && best.shelfAssignments) {
    best.shelfAssignments.forEach(sa => {
      sa.miners.forEach(m => {
        const optimalRackPower = m.power * sa.bonusMultiplier;
        placedInBestMap.set(m.id, { sa, optimalRackPower });

        const movedToDifferentRack = m.rackId !== sa.rackId;
        const isNewEntry = !m.rackId || m.source === 'storage' || m.source === 'history';

        if (isNewEntry || movedToDifferentRack) {
          let moveType = 'relocate';
          if (m.source === 'storage') moveType = 'from_storage';
          else if (m.source === 'history') moveType = 'from_history';
          else if (sa.bonusPercent > m.rackBonusPercent) moveType = 'upgrade';
          else if (sa.bonusPercent === m.rackBonusPercent) moveType = 'rack_swap';

          swapsRecommended.push({
            minerId: m.id,
            minerName: m.name,
            filename: m.filename,
            power: m.power,
            width: m.width,
            level: m.level,
            minerBonusPercent: m.bonusPercent,
            currentRackId: m.rackId,
            currentRackName: m.rackName,
            currentRackBonus: m.rackBonusPercent,
            currentRackPower: m.rackBonusPower || 0,
            optimalRackId: sa.rackId,
            optimalRackName: sa.rackName,
            optimalRackBonus: sa.bonusPercent,
            optimalRackPower,
            gain: isNewEntry
              ? (m.power * (1 + bestMetrics.collectionBonusRatio) + optimalRackPower)
              : (optimalRackPower - (m.rackBonusPower || 0)),
            rackDelta: optimalRackPower - (m.rackBonusPower || 0),
            moveType,
            isFromStorage: m.source === 'storage',
            isFromHistory: m.source === 'history'
          });
        }
      });
    });
  }

  // Mineros que estaban en la sala y salen para dar espacio a una mejor combinación
  enrichedMiners.forEach(m => {
    if (!placedInBestMap.has(m.id)) {
      swapsRecommended.push({
        minerId: m.id,
        minerName: m.name,
        filename: m.filename,
        power: m.power,
        width: m.width,
        level: m.level,
        minerBonusPercent: m.bonusPercent,
        currentRackId: m.rackId,
        currentRackName: m.rackName,
        currentRackBonus: m.rackBonusPercent,
        currentRackPower: m.rackBonusPower || 0,
        optimalRackId: null,
        optimalRackName: 'Almacén (Retirar)',
        optimalRackBonus: 0,
        optimalRackPower: 0,
        gain: -(m.rackBonusPower || 0),
        rackDelta: -(m.rackBonusPower || 0),
        moveType: 'remove',
        isFromStorage: false,
        isFromHistory: false
      });
    }
  });

  // Ordenar movimientos: primero entradas/mejoras por ganancia desc, luego reubicaciones/salidas
  const moveOrder = { from_storage: 0, from_history: 1, upgrade: 2, rack_swap: 3, relocate: 4, remove: 5 };
  swapsRecommended.sort((a, b) => {
    const oa = moveOrder[a.moveType] ?? 9;
    const ob = moveOrder[b.moveType] ?? 9;
    if (oa !== ob) return oa - ob;
    return b.gain - a.gain;
  });

  const primarySwapsCount = swapsRecommended.filter(s => s.moveType !== 'relocate' && s.moveType !== 'remove').length;

  const optimalRackPower = bestMetrics.rackBonusPower;
  const rackPowerGain = optimalRackPower - effectiveCurrentRackPower;
  const totalPowerGainWithBonus = Math.max(0, bestMetrics.totalPower - officialCurrentPower);
  const optimalTotalPower = officialCurrentPower + totalPowerGainWithBonus;

  // Serializar Top Configuraciones con sus vistas de salas para previsualización
  const topConfigurations = (optResult.topConfigurations || []).map((cfg, idx) => {
    const cfgTotalGain = cfg.metrics.totalPower - officialCurrentPower;
    return {
      rank: idx + 1,
      strategyKey: cfg.strategyKey,
      label: cfg.label,
      isGlobalBest: !!cfg.isGlobalBest,
      rackMixSummary: cfg.rackMixSummary,
      racksCount: cfg.racksCount,
      totalCells: cfg.totalCells,
      avgRackBonusPercent: Number(cfg.avgRackBonusPercent.toFixed(2)),
      placedMinersCount: cfg.metrics.placedMinersCount,
      uniqueTypesCount: cfg.metrics.uniqueTypesCount,
      rawMinersPower: cfg.metrics.rawMinersPower,
      rawMinersFormatted: formatPower(cfg.metrics.rawMinersPower),
      rackBonusPower: cfg.metrics.rackBonusPower,
      rackBonusPowerFormatted: formatPower(cfg.metrics.rackBonusPower),
      collectionBonusPercent: cfg.metrics.collectionBonusPercent,
      totalPower: cfg.metrics.totalPower,
      totalPowerFormatted: formatPower(cfg.metrics.totalPower),
      gainVsCurrent: cfgTotalGain,
      gainVsCurrentFormatted: formatPower(cfgTotalGain),
      roomsPreview: buildOptimizedRoomsView(cfg, rooms, rackMap)
    };
  });

  const histMinersArr = Object.values(profileHist.miners);
  const histRacksArr = Object.values(profileHist.racks);

  return {
    user: {
      slug: profileSlug,
      name: profile.name,
      avatarId: profile.avatar_id,
      gender: profile.gender,
      league: profile.league || { title: { en: 'Desconocido' } },
      registration: profile.registration
    },
    power: {
      currentPower: officialCurrentPower,
      currentPowerFormatted: formatPower(officialCurrentPower),
      optimalTotalPower,
      optimalTotalPowerFormatted: formatPower(optimalTotalPower),
      rawMiners: officialRawMiners,
      rawMinersFormatted: formatPower(officialRawMiners),
      optimalRawMiners: bestMetrics.rawMinersPower,
      optimalRawMinersFormatted: formatPower(bestMetrics.rawMinersPower),
      collectionBonusPercent,
      optimalCollectionBonusPercent: bestMetrics.collectionBonusPercent,
      rackBonusPower: effectiveCurrentRackPower,
      rackBonusPowerFormatted: formatPower(effectiveCurrentRackPower),
      gamesPower,
      gamesPowerFormatted: formatPower(gamesPower),
      tempPower,
      otherAccountPower,
      extraCollectionBonusRatio,
      bonusPower: power.bonus || computedCurrentBonusPower,
      bonusPowerFormatted: formatPower(power.bonus || computedCurrentBonusPower)
    },
    optimization: {
      includeHistory,
      currentRackPower: effectiveCurrentRackPower,
      currentRackPowerFormatted: formatPower(effectiveCurrentRackPower),
      optimalRackPower,
      optimalRackPowerFormatted: formatPower(optimalRackPower),
      rackPowerGain,
      rackPowerGainFormatted: formatPower(rackPowerGain),
      gainPercentage: effectiveCurrentRackPower > 0 ? ((rackPowerGain / effectiveCurrentRackPower) * 100).toFixed(2) : '0.00',
      totalPowerGainWithBonus,
      totalPowerGainWithBonusFormatted: formatPower(totalPowerGainWithBonus),
      totalGainPercentage: officialCurrentPower > 0 ? ((totalPowerGainWithBonus / officialCurrentPower) * 100).toFixed(2) : '0.00',
      optimalTotalPower,
      optimalTotalPowerFormatted: formatPower(optimalTotalPower),
      beatHighBonusWithMoreMiners: optResult.beatHighBonusWithMoreMiners,
      extraPowerFromTradeoff: optResult.extraPowerFromTradeoff,
      extraPowerFromTradeoffFormatted: formatPower(optResult.extraPowerFromTradeoff),
      bestRackMixSummary: best ? best.rackMixSummary : '',
      bestPlacedMinersCount: bestMetrics.placedMinersCount,
      swapsCount: primarySwapsCount,
      totalMovesCount: swapsRecommended.length,
      rackSwaps,
      swaps: swapsRecommended
    },
    topConfigurations,
    roomsSummary: {
      roomsCount: rooms.length,
      totalRackSlots,
      racksCount: racks.length,
      minersCount: miners.length,
      storageMinersCount: enrichedStorageMiners.length,
      storageRacksCount: enrichedStorageRacks.length,
      historyMinersCount: histMinersArr.filter(m => m.source === 'history').length,
      historyRacksCount: histRacksArr.filter(r => r.source === 'history').length,
      totalKnownMinersCount: histMinersArr.length,
      totalKnownRacksCount: histRacksArr.length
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
        .filter(rk => rk.roomLevel === roomLevel)
        .sort((a, b) => (a.y !== b.y ? a.y - b.y : a.x - b.x));
      const roomRackPower = roomRacks.reduce((sum, rk) => sum + rk.miners.reduce((acc, m) => acc + m.rackBonusPower, 0), 0);
      return {
        id: r._id,
        level: roomLevel,
        cols: r.room_info ? r.room_info.cols : 12,
        rows: r.room_info ? r.room_info.rows : 3,
        racksCount: roomRacks.length,
        rackPower: roomRackPower,
        rackPowerFormatted: formatPower(roomRackPower),
        racks: roomRacks
      };
    }),
    optimizedRooms,
    miners: enrichedMiners
  };
}

const imageCache = new Map();

function getPlaceholderMinerSvg() {
  return Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 44 32" width="44" height="32">
  <rect width="44" height="32" rx="4" fill="#1e293b"/>
  <rect x="2" y="2" width="40" height="28" rx="3" fill="#0f172a" stroke="#334155" stroke-width="1"/>
  <text x="22" y="19" font-size="14" text-anchor="middle" dominant-baseline="middle">⛏️</text>
</svg>`, 'utf8');
}

function getPlaceholderAvatarSvg() {
  return Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64" width="64" height="64">
  <circle cx="32" cy="32" r="30" fill="#1e293b" stroke="#3b82f6" stroke-width="2"/>
  <text x="32" y="40" font-size="28" text-anchor="middle" dominant-baseline="middle">🐹</text>
</svg>`, 'utf8');
}

function proxyMinerImage(minerSlug, res) {
  if (!minerSlug) {
    res.writeHead(200, { 'Content-Type': 'image/svg+xml' });
    return res.end(getPlaceholderMinerSvg());
  }

  const cleanSlug = minerSlug.toLowerCase().replace(/[^a-z0-9_]+/g, '_');
  if (imageCache.has(cleanSlug)) {
    const cached = imageCache.get(cleanSlug);
    res.writeHead(200, {
      'Content-Type': cached.contentType,
      'Cache-Control': 'public, max-age=604800',
      'Content-Length': cached.data.length
    });
    return res.end(cached.data);
  }

  const remoteUrl = `https://static.rollercoin.com/static/img/market/miners/${cleanSlug}.gif`;
  const req = https.get(remoteUrl, {
    headers: {
      'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36'
    }
  }, (remoteRes) => {
    if (remoteRes.statusCode === 200) {
      const chunks = [];
      remoteRes.on('data', c => chunks.push(c));
      remoteRes.on('end', () => {
        const buf = Buffer.concat(chunks);
        const contentType = remoteRes.headers['content-type'] || 'image/gif';
        imageCache.set(cleanSlug, { data: buf, contentType });
        res.writeHead(200, {
          'Content-Type': contentType,
          'Cache-Control': 'public, max-age=604800',
          'Content-Length': buf.length
        });
        res.end(buf);
      });
    } else {
      const svg = getPlaceholderMinerSvg();
      imageCache.set(cleanSlug, { data: svg, contentType: 'image/svg+xml' });
      res.writeHead(200, { 'Content-Type': 'image/svg+xml', 'Cache-Control': 'public, max-age=86400' });
      res.end(svg);
    }
  });

  req.on('error', () => {
    const svg = getPlaceholderMinerSvg();
    res.writeHead(200, { 'Content-Type': 'image/svg+xml' });
    res.end(svg);
  });
}

function proxyAvatarImage(avatarId, res) {
  if (!avatarId) {
    res.writeHead(200, { 'Content-Type': 'image/svg+xml' });
    return res.end(getPlaceholderAvatarSvg());
  }

  const cacheKey = `avatar_${avatarId}`;
  if (imageCache.has(cacheKey)) {
    const cached = imageCache.get(cacheKey);
    res.writeHead(200, {
      'Content-Type': cached.contentType,
      'Cache-Control': 'public, max-age=604800',
      'Content-Length': cached.data.length
    });
    return res.end(cached.data);
  }

  const remoteUrl = `https://static.rollercoin.com/static/img/avatar/${avatarId}.png`;
  const req = https.get(remoteUrl, {
    headers: { 'User-Agent': 'Mozilla/5.0' }
  }, (remoteRes) => {
    if (remoteRes.statusCode === 200) {
      const chunks = [];
      remoteRes.on('data', c => chunks.push(c));
      remoteRes.on('end', () => {
        const buf = Buffer.concat(chunks);
        const contentType = remoteRes.headers['content-type'] || 'image/png';
        imageCache.set(cacheKey, { data: buf, contentType });
        res.writeHead(200, {
          'Content-Type': contentType,
          'Cache-Control': 'public, max-age=604800',
          'Content-Length': buf.length
        });
        res.end(buf);
      });
    } else {
      const svg = getPlaceholderAvatarSvg();
      imageCache.set(cacheKey, { data: svg, contentType: 'image/svg+xml' });
      res.writeHead(200, { 'Content-Type': 'image/svg+xml', 'Cache-Control': 'public, max-age=86400' });
      res.end(svg);
    }
  });

  req.on('error', () => {
    res.writeHead(200, { 'Content-Type': 'image/svg+xml' });
    res.end(getPlaceholderAvatarSvg());
  });
}

module.exports = {
  getRollerCoinRoomData,
  parseProfileId,
  formatPower,
  proxyMinerImage,
  proxyAvatarImage,
  readUserInventory,
  saveUserInventory,
  readHistoryStore,
  saveHistoryStore,
  getProfileHistory,
  normalizeStorageMiner,
  normalizeStorageRack
};
