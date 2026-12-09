(function () {
/**
 * ============================================================================
 * MOTOR DE OPTIMIZACIÓN COMBINATORIA PARA ROLLERCOIN
 * ============================================================================
 * Maximiza el Poder Total real considerando:
 *  1. Poder base de mineros + bonus de colección único por tipo (miner_id).
 *  2. Bonus de cada rack (sobre el poder base de los mineros colocados en él).
 *  3. Empaquetado exacto por estantes (ancho 2: 1 minero de 2 celdas o 2 de 1 celda).
 *  4. Selección conjunta de racks (ej. rack de 8 celdas con menor bonus vs
 *     rack de 6 celdas con mayor bonus cuando permite colocar más mineros).
 */

function computeExactPower(shelfAssignments, racks, context) {
  const {
    gamesPower = 0,
    tempPower = 0,
    otherAccountPower = 0,
    extraCollectionBonusRatio = 0
  } = context;

  let rawMinersPower = 0;
  let rackBonusPower = 0;
  let uniqueBonusRatio = 0;
  const seenMinerTypes = new Set();
  let placedMinersCount = 0;

  for (let i = 0; i < shelfAssignments.length; i++) {
    const sa = shelfAssignments[i];
    const bonusMult = sa.bonusMultiplier;
    for (let j = 0; j < sa.miners.length; j++) {
      const m = sa.miners[j];
      placedMinersCount++;
      rawMinersPower += m.power;
      rackBonusPower += m.power * bonusMult;

      const typeKey = m.minerId || m.id;
      if (!seenMinerTypes.has(typeKey)) {
        seenMinerTypes.add(typeKey);
        uniqueBonusRatio += (m.bonusPercent || 0) / 100;
      }
    }
  }

  const totalCollectionBonusRatio = extraCollectionBonusRatio + uniqueBonusRatio;
  const collectionBonusPower = (rawMinersPower + gamesPower) * totalCollectionBonusRatio;
  const totalPower = rawMinersPower + rackBonusPower + gamesPower + tempPower + collectionBonusPower + otherAccountPower;

  return {
    rawMinersPower,
    rackBonusPower,
    collectionBonusRatio: totalCollectionBonusRatio,
    collectionBonusPercent: totalCollectionBonusRatio * 100,
    collectionBonusPower,
    totalPower,
    placedMinersCount,
    uniqueTypesCount: seenMinerTypes.size
  };
}

/**
 * Empaqueta un conjunto elegido de mineros en los estantes dados usando el
 * Teorema de Reordenamiento:
 *  - Los mineros de ancho 1 se emparejan de mayor a menor poder base.
 *  - Los bloques de estante resultantes se ordenan por poder base total
 *    descendente y se asignan a los estantes ordenados por bonus descendente.
 */
function buildShelfAssignmentsFromSelection(selectedW2, selectedW1, sortedShelves) {
  const w1Sorted = [...selectedW1].sort((a, b) => b.power - a.power);
  const shelfBlocks = [];

  for (let i = 0; i < selectedW2.length; i++) {
    const m = selectedW2[i];
    shelfBlocks.push({
      powerSum: m.power,
      miners: [m]
    });
  }

  for (let i = 0; i < w1Sorted.length; i += 2) {
    if (i + 1 < w1Sorted.length) {
      const m1 = w1Sorted[i];
      const m2 = w1Sorted[i + 1];
      shelfBlocks.push({
        powerSum: m1.power + m2.power,
        miners: [m1, m2]
      });
    } else {
      const m1 = w1Sorted[i];
      shelfBlocks.push({
        powerSum: m1.power,
        miners: [m1]
      });
    }
  }

  shelfBlocks.sort((a, b) => b.powerSum - a.powerSum);

  const assignments = [];
  const limit = Math.min(sortedShelves.length, shelfBlocks.length);
  for (let i = 0; i < limit; i++) {
    assignments.push({
      rackId: sortedShelves[i].rackId,
      rackName: sortedShelves[i].rackName,
      bonusPercent: sortedShelves[i].bonusPercent,
      bonusMultiplier: sortedShelves[i].bonusMultiplier,
      shelfIndex: sortedShelves[i].shelfIndex,
      miners: shelfBlocks[i].miners
    });
  }

  return assignments;
}

/**
 * Dada una lista de racks elegidos, encuentra la selección y acomodo óptimo
 * de mineros (ancho 1 y ancho 2) considerando tanto poder base, bonus de rack
 * como el bonus único de colección por miner_id.
 */
function packMinersOntoRacks(selectedRacks, allMiners, context) {
  // Construir estantes de ancho 2 por cada rack (soportando racks de ancho distinto si existieran)
  const shelves = [];
  for (let i = 0; i < selectedRacks.length; i++) {
    const r = selectedRacks[i];
    const shelfCount = r.height || 3;
    const shelfWidth = r.width || 2;
    // Si un rack tuviera ancho múltiplo de 2 (ej. 4), cada fila ofrece floor(width/2) estantes de 2
    const colsPerShelf = Math.max(1, Math.floor(shelfWidth / 2));
    for (let s = 0; s < shelfCount; s++) {
      for (let c = 0; c < colsPerShelf; c++) {
        shelves.push({
          rackId: r.id,
          rackName: r.name,
          bonusPercent: r.bonusPercent,
          bonusMultiplier: r.bonusMultiplier,
          shelfIndex: s,
          subCol: c,
          width: 2
        });
      }
    }
  }

  shelves.sort((a, b) => b.bonusMultiplier - a.bonusMultiplier);
  const H = shelves.length;

  if (H === 0 || allMiners.length === 0) {
    const evalRes = computeExactPower([], selectedRacks, context);
    return {
      racks: selectedRacks,
      shelves,
      shelfAssignments: [],
      placedMiners: [],
      unplacedMiners: [...allMiners],
      metrics: evalRes
    };
  }

  // Estimar parámetros iniciales para la fase constructiva
  const totalCells = H * 2;
  const sortedByPower = [...allMiners].sort((a, b) => b.power - a.power);
  let estRaw = context.gamesPower || 0;
  let cellsAcc = 0;
  const estUnique = new Set();
  let estBonusRatio = context.extraCollectionBonusRatio || 0;
  for (let i = 0; i < sortedByPower.length && cellsAcc < totalCells; i++) {
    const m = sortedByPower[i];
    if (cellsAcc + m.width <= totalCells) {
      estRaw += m.power;
      cellsAcc += m.width;
      const tk = m.minerId || m.id;
      if (!estUnique.has(tk)) {
        estUnique.add(tk);
        estBonusRatio += (m.bonusPercent || 0) / 100;
      }
    }
  }
  const avgRackMult = shelves.reduce((s, sh) => s + sh.bonusMultiplier, 0) / H;

  // Fase 1: Selección constructiva sensible a bloques de estante (w=2 vs w=1+w=1) y bonus único
  const w2Pool = allMiners.filter(m => (m.width || 2) >= 2);
  const w1Pool = allMiners.filter(m => (m.width || 2) === 1);

  const usedIds = new Set();
  const activeTypes = new Set();
  const selectedW2 = [];
  const selectedW1 = [];

  function minerMarginalValue(m, extraTypesSet) {
    const tk = m.minerId || m.id;
    const isNew = !activeTypes.has(tk) && (!extraTypesSet || !extraTypesSet.has(tk));
    const uniqueGain = isNew ? estRaw * ((m.bonusPercent || 0) / 100) : 0;
    return m.power * (1 + estBonusRatio + avgRackMult) + uniqueGain;
  }

  // Ordenar dinámicamente con selección paso a paso por capacidad de estante (2 unidades)
  let remainingShelves = H;
  const availW2 = [...w2Pool];
  const availW1 = [...w1Pool];

  while (remainingShelves > 0 && (availW2.length > 0 || availW1.length > 0)) {
    // Mejor w2 disponible
    let bestW2Idx = -1;
    let bestW2Score = -1;
    for (let i = 0; i < availW2.length; i++) {
      const sc = minerMarginalValue(availW2[i]);
      if (sc > bestW2Score) {
        bestW2Score = sc;
        bestW2Idx = i;
      }
    }

    // Mejor par (o único) de w1 disponible
    let bestW1AIdx = -1;
    let bestW1AScore = -1;
    for (let i = 0; i < availW1.length; i++) {
      const sc = minerMarginalValue(availW1[i]);
      if (sc > bestW1AScore) {
        bestW1AScore = sc;
        bestW1AIdx = i;
      }
    }

    let bestW1BIdx = -1;
    let bestW1BScore = 0;
    if (bestW1AIdx !== -1 && availW1.length > 1) {
      const tempSet = new Set([availW1[bestW1AIdx].minerId || availW1[bestW1AIdx].id]);
      for (let i = 0; i < availW1.length; i++) {
        if (i === bestW1AIdx) continue;
        const sc = minerMarginalValue(availW1[i], tempSet);
        if (sc > bestW1BScore) {
          bestW1BScore = sc;
          bestW1BIdx = i;
        }
      }
    }

    const pairScore = bestW1AIdx !== -1 ? (bestW1AScore + bestW1BScore) : -1;

    if (bestW2Idx === -1 && bestW1AIdx === -1) break;

    if (bestW2Score >= pairScore && bestW2Idx !== -1) {
      const picked = availW2.splice(bestW2Idx, 1)[0];
      selectedW2.push(picked);
      usedIds.add(picked.id);
      activeTypes.add(picked.minerId || picked.id);
      remainingShelves--;
    } else if (bestW1AIdx !== -1) {
      const pickedA = availW1[bestW1AIdx];
      const pickedB = bestW1BIdx !== -1 ? availW1[bestW1BIdx] : null;
      // Eliminar del mayor índice al menor para no desfasar
      const idxs = [bestW1AIdx];
      if (bestW1BIdx !== -1) idxs.push(bestW1BIdx);
      idxs.sort((a, b) => b - a).forEach(idx => availW1.splice(idx, 1));

      selectedW1.push(pickedA);
      usedIds.add(pickedA.id);
      activeTypes.add(pickedA.minerId || pickedA.id);

      if (pickedB) {
        selectedW1.push(pickedB);
        usedIds.add(pickedB.id);
        activeTypes.add(pickedB.minerId || pickedB.id);
      }
      remainingShelves--;
    } else {
      break;
    }
  }

  let currentAssignments = buildShelfAssignmentsFromSelection(selectedW2, selectedW1, shelves);
  let currentMetrics = computeExactPower(currentAssignments, selectedRacks, context);

  // Fase 2: Búsqueda Local Exacta (Hill Climbing sobre el Poder Total real)
  // Refina intercambios 1-por-1, 2-de-ancho-1 vs 1-de-ancho-2, y huecos libres
  let unplacedW2 = availW2;
  let unplacedW1 = availW1;

  if (unplacedW2.length > 0 || unplacedW1.length > 0) {
    // Contar cuántas veces aparece cada minerId en la selección actual
    const getTypeCounts = () => {
      const counts = new Map();
      for (const m of selectedW2) {
        const k = m.minerId || m.id;
        counts.set(k, (counts.get(k) || 0) + 1);
      }
      for (const m of selectedW1) {
        const k = m.minerId || m.id;
        counts.set(k, (counts.get(k) || 0) + 1);
      }
      return counts;
    };

    const maxLocalPasses = 12;
    for (let pass = 0; pass < maxLocalPasses; pass++) {
      let improved = false;
      const typeCounts = getTypeCounts();
      const placedRaw = currentMetrics.rawMinersPower + (context.gamesPower || 0);
      const placedGamma = currentMetrics.collectionBonusRatio;

      // Función rápida de valor marginal de remover un minero colocado
      const removalLoss = (m) => {
        const k = m.minerId || m.id;
        const isOnlyCopy = (typeCounts.get(k) || 0) === 1;
        return m.power * (1 + placedGamma) + (isOnlyCopy ? placedRaw * ((m.bonusPercent || 0) / 100) : 0);
      };

      // Ordenar colocados por menor pérdida de remoción (candidatos a salir)
      const w2OutCandidates = selectedW2
        .map((m, idx) => ({ m, idx, loss: removalLoss(m) }))
        .sort((a, b) => a.loss - b.loss)
        .slice(0, 15);

      const w1OutCandidates = selectedW1
        .map((m, idx) => ({ m, idx, loss: removalLoss(m) }))
        .sort((a, b) => a.loss - b.loss)
        .slice(0, 18);

      // Ordenar no colocados por mayor potencial (poder bruto o bonus único)
      const additionScore = (m) => {
        const k = m.minerId || m.id;
        const isNew = !typeCounts.has(k);
        return m.power * (1 + placedGamma) + (isNew ? placedRaw * ((m.bonusPercent || 0) / 100) : 0);
      };

      const w2InCandidates = unplacedW2
        .map((m, idx) => ({ m, idx, gain: additionScore(m) }))
        .sort((a, b) => b.gain - a.gain)
        .slice(0, 15);

      const w1InCandidates = unplacedW1
        .map((m, idx) => ({ m, idx, gain: additionScore(m) }))
        .sort((a, b) => b.gain - a.gain)
        .slice(0, 18);

      const tryCandidate = (nextW2, nextW1) => {
        const candAssignments = buildShelfAssignmentsFromSelection(nextW2, nextW1, shelves);
        const candMetrics = computeExactPower(candAssignments, selectedRacks, context);
        if (candMetrics.totalPower > currentMetrics.totalPower + 1e-6) {
          return { candAssignments, candMetrics };
        }
        return null;
      };

      // A) Si hay un hueco de 1 celda en el último estante (selectedW1 impar y hay w1 disponible)
      if (selectedW1.length % 2 === 1 && w1InCandidates.length > 0) {
        const inCand = w1InCandidates[0];
        const nextW1 = [...selectedW1, inCand.m];
        const res = tryCandidate(selectedW2, nextW1);
        if (res) {
          selectedW1.push(inCand.m);
          unplacedW1.splice(inCand.idx, 1);
          currentAssignments = res.candAssignments;
          currentMetrics = res.candMetrics;
          improved = true;
          continue;
        }
      }

      // B) Swap 1x w2 colocado <-> 1x w2 no colocado
      if (!improved && w2OutCandidates.length > 0 && w2InCandidates.length > 0) {
        for (const outC of w2OutCandidates.slice(0, 8)) {
          for (const inC of w2InCandidates.slice(0, 8)) {
            if (inC.gain <= outC.loss * 0.75) continue;
            const nextW2 = [...selectedW2];
            nextW2[outC.idx] = inC.m;
            const res = tryCandidate(nextW2, selectedW1);
            if (res) {
              selectedW2[outC.idx] = inC.m;
              unplacedW2[inC.idx] = outC.m;
              currentAssignments = res.candAssignments;
              currentMetrics = res.candMetrics;
              improved = true;
              break;
            }
          }
          if (improved) break;
        }
      }

      // C) Swap 1x w1 colocado <-> 1x w1 no colocado
      if (!improved && w1OutCandidates.length > 0 && w1InCandidates.length > 0) {
        for (const outC of w1OutCandidates.slice(0, 8)) {
          for (const inC of w1InCandidates.slice(0, 8)) {
            if (inC.gain <= outC.loss * 0.75) continue;
            const nextW1 = [...selectedW1];
            nextW1[outC.idx] = inC.m;
            const res = tryCandidate(selectedW2, nextW1);
            if (res) {
              selectedW1[outC.idx] = inC.m;
              unplacedW1[inC.idx] = outC.m;
              currentAssignments = res.candAssignments;
              currentMetrics = res.candMetrics;
              improved = true;
              break;
            }
          }
          if (improved) break;
        }
      }

      // D) Swap 1x w2 colocado <-> 2x w1 no colocados (más mineros por 1 minero grande)
      if (!improved && w2OutCandidates.length > 0 && w1InCandidates.length >= 2) {
        const topOut = w2OutCandidates.slice(0, 5);
        const topIn = w1InCandidates.slice(0, 6);
        for (const outC of topOut) {
          for (let a = 0; a < topIn.length; a++) {
            for (let b = a + 1; b < topIn.length; b++) {
              const nextW2 = selectedW2.filter((_, i) => i !== outC.idx);
              const nextW1 = [...selectedW1, topIn[a].m, topIn[b].m];
              const res = tryCandidate(nextW2, nextW1);
              if (res) {
                selectedW2.splice(outC.idx, 1);
                const remIdxs = [topIn[a].idx, topIn[b].idx].sort((x, y) => y - x);
                remIdxs.forEach(idx => unplacedW1.splice(idx, 1));
                selectedW1.push(topIn[a].m, topIn[b].m);
                unplacedW2.push(outC.m);
                currentAssignments = res.candAssignments;
                currentMetrics = res.candMetrics;
                improved = true;
                break;
              }
            }
            if (improved) break;
          }
          if (improved) break;
        }
      }

      // E) Swap 2x w1 colocados <-> 1x w2 no colocado
      if (!improved && w1OutCandidates.length >= 2 && w2InCandidates.length > 0) {
        const topOut = w1OutCandidates.slice(0, 6);
        const topIn = w2InCandidates.slice(0, 5);
        for (const inC of topIn) {
          for (let a = 0; a < topOut.length; a++) {
            for (let b = a + 1; b < topOut.length; b++) {
              const idxA = topOut[a].idx;
              const idxB = topOut[b].idx;
              const nextW1 = selectedW1.filter((_, i) => i !== idxA && i !== idxB);
              const nextW2 = [...selectedW2, inC.m];
              const res = tryCandidate(nextW2, nextW1);
              if (res) {
                const remIdxs = [idxA, idxB].sort((x, y) => y - x);
                remIdxs.forEach(idx => selectedW1.splice(idx, 1));
                unplacedW1.push(topOut[a].m, topOut[b].m);
                unplacedW2.splice(inC.idx, 1);
                selectedW2.push(inC.m);
                currentAssignments = res.candAssignments;
                currentMetrics = res.candMetrics;
                improved = true;
                break;
              }
            }
            if (improved) break;
          }
          if (improved) break;
        }
      }

      if (!improved) break;
    }
  }

  const placedMiners = [];
  currentAssignments.forEach(sa => {
    sa.miners.forEach(m => placedMiners.push(m));
  });
  const unplacedMiners = [...unplacedW2, ...unplacedW1];

  return {
    racks: selectedRacks,
    shelves,
    shelfAssignments: currentAssignments,
    placedMiners,
    unplacedMiners,
    metrics: currentMetrics
  };
}

/**
 * Genera combinaciones válidas de conteos por grupo de altura de rack que sumen targetCount.
 * Dentro de cada altura, siempre es óptimo elegir los racks con mayor bonus primero.
 */
function generateRackGroupCountCombinations(groups, targetCount, maxCombos = 160) {
  // groups: [{ height, racks: sortedDescByBonus }]
  const results = [];

  if (groups.length === 0 || targetCount === 0) return results;

  function backtrack(groupIdx, remaining, currentCounts) {
    if (results.length >= maxCombos) return;
    if (groupIdx === groups.length - 1) {
      if (remaining >= 0 && remaining <= groups[groupIdx].racks.length) {
        results.push([...currentCounts, remaining]);
      }
      return;
    }

    const maxTake = Math.min(remaining, groups[groupIdx].racks.length);
    // Calcular mínimo necesario de los grupos restantes
    let restCap = 0;
    for (let j = groupIdx + 1; j < groups.length; j++) {
      restCap += groups[j].racks.length;
    }
    const minTake = Math.max(0, remaining - restCap);

    for (let take = minTake; take <= maxTake; take++) {
      currentCounts.push(take);
      backtrack(groupIdx + 1, remaining - take, currentCounts);
      currentCounts.pop();
      if (results.length >= maxCombos) return;
    }
  }

  backtrack(0, targetCount, []);
  return results;
}

/**
 * Optimiza conjuntamente la selección de racks (entre racks en sala + almacén/historial)
 * y la asignación de mineros, devolviendo la configuración máxima y el top de alternativas.
 */
function optimizeConfigurations({
  allRacks,
  allMiners,
  roomRacksOnly,
  roomMinersOnly,
  totalRackSlots,
  context
}) {
  const targetRackCount = Math.min(allRacks.length, Math.max(1, totalRackSlots || allRacks.length));

  // Agrupar racks por capacidad/altura (ej. 3 -> 6 celdas, 4 -> 8 celdas)
  const groupMap = new Map();
  allRacks.forEach(r => {
    const key = `${r.width || 2}x${r.height || 3}`;
    if (!groupMap.has(key)) {
      groupMap.set(key, {
        key,
        width: r.width || 2,
        height: r.height || 3,
        cells: (r.width || 2) * (r.height || 3),
        racks: []
      });
    }
    groupMap.get(key).racks.push(r);
  });

  const groups = Array.from(groupMap.values()).sort((a, b) => a.cells - b.cells);
  groups.forEach(g => g.racks.sort((a, b) => b.bonusRaw - a.bonusRaw));

  const candidates = [];
  const evaluatedSignatures = new Set();

  function evaluateRackSelection(selectedRacks, label, strategyKey, customMiners = allMiners) {
    const rackSig = selectedRacks.map(r => r.id).sort().join(',') + '|' + strategyKey + '|' + customMiners.length;
    if (evaluatedSignatures.has(rackSig)) return null;
    evaluatedSignatures.add(rackSig);

    const packed = packMinersOntoRacks(selectedRacks, customMiners, context);
    const totalCells = selectedRacks.reduce((s, r) => s + (r.capacityUnits || (r.width * r.height)), 0);
    const avgBonus = selectedRacks.length > 0
      ? selectedRacks.reduce((s, r) => s + r.bonusPercent, 0) / selectedRacks.length
      : 0;

    // Resumen por tamaño de rack (ej. "40x 6-celdas + 26x 8-celdas")
    const sizeCounts = new Map();
    selectedRacks.forEach(r => {
      const cells = r.capacityUnits || (r.width * r.height);
      sizeCounts.set(cells, (sizeCounts.get(cells) || 0) + 1);
    });
    const rackMixSummary = Array.from(sizeCounts.entries())
      .sort((a, b) => a[0] - b[0])
      .map(([cells, cnt]) => `${cnt}× ${cells}c`)
      .join(' + ');

    const candidate = {
      strategyKey,
      label,
      rackMixSummary,
      totalCells,
      avgRackBonusPercent: avgBonus,
      racksCount: selectedRacks.length,
      ...packed
    };
    candidates.push(candidate);
    return candidate;
  }

  // 1. Evaluar combinaciones de conteo por tamaño de rack cuando hay más racks que slots
  if (allRacks.length <= targetRackCount) {
    evaluateRackSelection([...allRacks], 'Todos tus racks disponibles', 'all_racks');
  } else {
    const combos = generateRackGroupCountCombinations(groups, targetRackCount, 160);
    if (combos.length > 0) {
      combos.forEach((counts, idx) => {
        const chosen = [];
        counts.forEach((cnt, gIdx) => {
          for (let i = 0; i < cnt; i++) {
            chosen.push(groups[gIdx].racks[i]);
          }
        });
        evaluateRackSelection(chosen, `Combinación #${idx + 1}`, `combo_${idx}`);
      });
    }

    // Semillas explícitas de referencia para comparación clara:
    // A) Mayor Bonus % de Rack primero (estrategia clásica)
    const byBonusDesc = [...allRacks]
      .sort((a, b) => (b.bonusRaw !== a.bonusRaw ? b.bonusRaw - a.bonusRaw : b.capacityUnits - a.capacityUnits))
      .slice(0, targetRackCount);
    evaluateRackSelection(byBonusDesc, 'Solo Racks de Mayor Bonus %', 'max_bonus_racks');

    // B) Mayor Capacidad (más mineros primero)
    const byCapDesc = [...allRacks]
      .sort((a, b) => (b.capacityUnits !== a.capacityUnits ? b.capacityUnits - a.capacityUnits : b.bonusRaw - a.bonusRaw))
      .slice(0, targetRackCount);
    evaluateRackSelection(byCapDesc, 'Máxima Capacidad (Más Mineros)', 'max_capacity_racks');
  }

  // 2. Evaluar configuración manteniendo exactamente los racks actuales de sala (con todos los mineros)
  if (roomRacksOnly && roomRacksOnly.length > 0) {
    evaluateRackSelection([...roomRacksOnly], 'Racks Actuales + Almacén/Historial', 'current_racks_all_miners', allMiners);
  }

  // 3. Evaluar configuración SOLO con lo que está actualmente en sala (sin almacén ni historial)
  let roomOnlyResult = null;
  if (roomRacksOnly && roomRacksOnly.length > 0 && roomMinersOnly && roomMinersOnly.length > 0) {
    roomOnlyResult = evaluateRackSelection(
      [...roomRacksOnly],
      'Solo Sala Actual (sin almacén/historial)',
      'room_only',
      roomMinersOnly
    );
  }

  // Ordenar todas las configuraciones de mayor a menor Poder Total
  const ranked = [...candidates].sort((a, b) => b.metrics.totalPower - a.metrics.totalPower);
  const best = ranked[0];

  // Etiquetar la mejor global y seleccionar top 5 configuraciones distintas e informativas
  if (best) {
    best.isGlobalBest = true;
    if (best.strategyKey.startsWith('combo_') || best.strategyKey === 'all_racks') {
      best.label = 'Óptima Global (Máximo Poder)';
    }
  }

  // Estrategia de referencia "Solo Racks de Mayor Bonus %" (para detectar si ganó una con más mineros y menor bonus)
  const maxBonusRef = candidates.find(c => c.strategyKey === 'max_bonus_racks');
  let beatHighBonusWithMoreMiners = false;
  let extraPowerFromTradeoff = 0;

  if (best && maxBonusRef && best.metrics.totalPower > maxBonusRef.metrics.totalPower + 1) {
    beatHighBonusWithMoreMiners = true;
    extraPowerFromTradeoff = best.metrics.totalPower - maxBonusRef.metrics.totalPower;
  }

  // Construir Top Configuraciones distintas por (rackMixSummary, totalPower redondeado)
  const topConfigurations = [];
  const seenSummaries = new Set();

  for (const cand of ranked) {
    const dedupKey = `${cand.strategyKey === 'room_only' ? 'room_only' : cand.rackMixSummary}_${Math.round(cand.metrics.totalPower)}`;
    if (!seenSummaries.has(dedupKey)) {
      seenSummaries.add(dedupKey);
      topConfigurations.push(cand);
      if (topConfigurations.length >= 5) break;
    }
  }

  // Asegurar que roomOnlyResult y maxBonusRef aparezcan en la comparativa si aportan contexto distinto
  if (maxBonusRef && !topConfigurations.includes(maxBonusRef) && topConfigurations.length < 6) {
    topConfigurations.push(maxBonusRef);
  }
  if (roomOnlyResult && !topConfigurations.includes(roomOnlyResult) && topConfigurations.length < 6) {
    topConfigurations.push(roomOnlyResult);
  }

  return {
    best,
    roomOnlyResult,
    maxBonusRef,
    beatHighBonusWithMoreMiners,
    extraPowerFromTradeoff,
    topConfigurations
  };
}

window.ROLLERCOIN_OPTIMIZER = {
  computeExactPower,
  packMinersOntoRacks,
  optimizeConfigurations
};

})();
