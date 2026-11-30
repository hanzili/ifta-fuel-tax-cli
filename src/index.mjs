import {
  IFTA_FX_Q4_2026,
  FUEL_TYPES,
  FUEL_TYPE_LABELS,
  SURCHARGE_CODES,
  JURISDICTIONS,
  JURISDICTION_BY_CODE,
  US_JURISDICTIONS,
  CA_JURISDICTIONS,
  caRateFromCadPerLiter,
  normalizeJurisdictionCode,
} from './jurisdictions.mjs';

export {
  IFTA_FX_Q4_2026,
  FUEL_TYPES,
  FUEL_TYPE_LABELS,
  SURCHARGE_CODES,
  JURISDICTIONS,
  JURISDICTION_BY_CODE,
  US_JURISDICTIONS,
  CA_JURISDICTIONS,
  caRateFromCadPerLiter,
  normalizeJurisdictionCode,
};

// ============================================================================
// Rounding & Unit / FX Conversion Helpers
// ============================================================================

export function round2(n) {
  return Math.round((n + Number.EPSILON) * 100) / 100;
}

export function round3(n) {
  return Math.round((n + Number.EPSILON) * 1000) / 1000;
}

export function round4(n) {
  return Math.round((n + Number.EPSILON) * 10000) / 10000;
}

export function kmToMiles(km) {
  return round2(Number(km) / IFTA_FX_Q4_2026.kmPerMile);
}

export function milesToKm(miles) {
  return round2(Number(miles) * IFTA_FX_Q4_2026.kmPerMile);
}

export function litersToUsGallons(liters) {
  return round2(Number(liters) / IFTA_FX_Q4_2026.litersPerUsGal);
}

export function usGallonsToLiters(gallons) {
  return round2(Number(gallons) * IFTA_FX_Q4_2026.litersPerUsGal);
}

export function kmPerLiterToMpg(kmPerLiter) {
  return round2((Number(kmPerLiter) * IFTA_FX_Q4_2026.litersPerUsGal) / IFTA_FX_Q4_2026.kmPerMile);
}

export function mpgToKmPerLiter(mpg) {
  return round2((Number(mpg) * IFTA_FX_Q4_2026.kmPerMile) / IFTA_FX_Q4_2026.litersPerUsGal);
}

export function cadPerLiterToUsdPerGal(cadPerLiter, caToUsFx = IFTA_FX_Q4_2026.caToUs) {
  return round4(Number(cadPerLiter) * IFTA_FX_Q4_2026.litersPerUsGal * caToUsFx);
}

export function usdToCad(usd, usToCaFx = IFTA_FX_Q4_2026.usToCa) {
  return round2(Number(usd) * usToCaFx);
}

export function cadToUsd(cad, caToUsFx = IFTA_FX_Q4_2026.caToUs) {
  return round2(Number(cad) * caToUsFx);
}

function assertNonNegative(value, fieldName) {
  if (!Number.isFinite(value) || value < 0) {
    throw new RangeError(`${fieldName} must be a non-negative finite number, got "${value}".`);
  }
}

function fmtUsd(n, signed = false) {
  const abs = Math.abs(n).toLocaleString('en-US', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
  if (n < 0) return `-$${abs}`;
  if (signed && n > 0) return `+$${abs}`;
  return `$${abs}`;
}

function fmtNum(n, decimals = 0) {
  return Number(n).toLocaleString('en-US', {
    minimumFractionDigits: decimals,
    maximumFractionDigits: decimals,
  });
}

// ============================================================================
// 1. Quarterly IFTA Tax Return Calculator (`calc`)
// ============================================================================

/**
 * Compute quarterly IFTA return across any subset of the 58 US/Canada jurisdictions.
 *
 * Implements:
 * - IFTA Rule R1200: Fleet Average MPG rounded to 2 decimal places (`totalAllMiles / totalAllGallons`)
 * - Taxable gallons (`taxableMiles / fleetMpg`), whole-gallon or 2-decimal rounding
 * - Net taxable gallons (`taxableGallons - taxPaidGallons`)
 * - Base tax due/credit (`netTaxableGallons * effectiveBaseRate`)
 * - Non-offsettable surcharge tax (`KY`, `IN`, `VA`) applied to ALL `taxableGallons`
 * - Canadian 4Q 2026 FX (`1.4023` US->CA / `0.7131` CA->US) and `km/L -> mi/gal` support
 * - Late filing penalty (max of $50 or 10% of net tax due) & 1%/mo interest on positive balances
 *
 * @param {object} input
 */
export function calcIftaReturn(input) {
  if (!input || typeof input !== 'object') {
    throw new RangeError('Input payload must be an object with jurisdiction rows.');
  }

  const rawRows = Array.isArray(input.rows)
    ? input.rows
    : Array.isArray(input.jurisdictions)
      ? input.jurisdictions
      : null;

  if (!rawRows || rawRows.length === 0) {
    throw new RangeError('At least one jurisdiction row is required in "rows" or "jurisdictions".');
  }

  const profileSrc = input.profile && typeof input.profile === 'object' ? input.profile : input;
  const fuelType = String(profileSrc.fuelType || 'diesel').toLowerCase();
  if (!FUEL_TYPES.includes(fuelType)) {
    throw new RangeError(`Unsupported fuelType "${fuelType}". Expected one of: ${FUEL_TYPES.join(', ')}.`);
  }

  const roundingMode = String(profileSrc.roundingMode || 'whole').toLowerCase();
  if (roundingMode !== 'whole' && roundingMode !== 'decimal') {
    throw new RangeError(`Unsupported roundingMode "${roundingMode}". Expected "whole" or "decimal".`);
  }

  const globalDistanceUnit = String(profileSrc.distanceUnit || 'miles').toLowerCase();
  if (globalDistanceUnit !== 'miles' && globalDistanceUnit !== 'km') {
    throw new RangeError(`Unsupported distanceUnit "${globalDistanceUnit}". Expected "miles" or "km".`);
  }

  const globalVolumeUnit = String(profileSrc.volumeUnit || 'gallons').toLowerCase();
  if (globalVolumeUnit !== 'gallons' && globalVolumeUnit !== 'liters') {
    throw new RangeError(`Unsupported volumeUnit "${globalVolumeUnit}". Expected "gallons" or "liters".`);
  }

  const caToUsFx =
    profileSrc.caToUsFx !== undefined && profileSrc.caToUsFx !== null
      ? Number(profileSrc.caToUsFx)
      : IFTA_FX_Q4_2026.caToUs;
  const usToCaFx =
    profileSrc.usToCaFx !== undefined && profileSrc.usToCaFx !== null
      ? Number(profileSrc.usToCaFx)
      : IFTA_FX_Q4_2026.usToCa;

  if (!Number.isFinite(caToUsFx) || caToUsFx <= 0 || !Number.isFinite(usToCaFx) || usToCaFx <= 0) {
    throw new RangeError('FX rates (caToUsFx, usToCaFx) must be positive numbers.');
  }

  const baseJurisdictionRaw = profileSrc.baseJurisdiction || 'OH';
  const baseJurisdiction = normalizeJurisdictionCode(baseJurisdictionRaw) || String(baseJurisdictionRaw).toUpperCase();

  const nonIftaMilesRaw =
    profileSrc.nonIftaKm !== undefined
      ? kmToMiles(Number(profileSrc.nonIftaKm))
      : globalDistanceUnit === 'km' && profileSrc.nonIftaMiles
        ? kmToMiles(Number(profileSrc.nonIftaMiles))
        : Number(profileSrc.nonIftaMiles || 0);

  const nonIftaGallonsRaw =
    profileSrc.nonIftaLiters !== undefined
      ? litersToUsGallons(Number(profileSrc.nonIftaLiters))
      : globalVolumeUnit === 'liters' && profileSrc.nonIftaGallons
        ? litersToUsGallons(Number(profileSrc.nonIftaGallons))
        : Number(profileSrc.nonIftaGallons || 0);

  assertNonNegative(nonIftaMilesRaw, 'nonIftaMiles');
  assertNonNegative(nonIftaGallonsRaw, 'nonIftaGallons');

  const monthsLateRaw = Number(profileSrc.monthsLate || 0);
  assertNonNegative(monthsLateRaw, 'monthsLate');
  const monthsLate = Math.min(24, Math.floor(monthsLateRaw));

  // Normalize & convert each row to miles & US gallons
  const normalizedRows = rawRows.map((row, idx) => {
    const rawCode = row.code ?? row.jurisdiction ?? row.state;
    const code = normalizeJurisdictionCode(rawCode);
    if (!code || !JURISDICTION_BY_CODE[code]) {
      throw new RangeError(`Unrecognized IFTA jurisdiction "${rawCode}" at row ${idx + 1}.`);
    }

    const rowDistUnit = String(row.distanceUnit || globalDistanceUnit).toLowerCase();
    const rowVolUnit = String(row.volumeUnit || globalVolumeUnit).toLowerCase();

    const totalMiles =
      row.totalKm !== undefined && row.totalKm !== null
        ? kmToMiles(Number(row.totalKm))
        : rowDistUnit === 'km'
          ? kmToMiles(Number(row.totalMiles ?? row.distance ?? 0))
          : Number(row.totalMiles ?? row.miles ?? 0);

    const rawExempt =
      row.exemptKm !== undefined && row.exemptKm !== null
        ? kmToMiles(Number(row.exemptKm))
        : rowDistUnit === 'km'
          ? kmToMiles(Number(row.exemptMiles ?? 0))
          : Number(row.exemptMiles ?? 0);

    const taxPaidGallons =
      row.taxPaidLiters !== undefined && row.taxPaidLiters !== null
        ? litersToUsGallons(Number(row.taxPaidLiters))
        : rowVolUnit === 'liters'
          ? litersToUsGallons(Number(row.taxPaidGallons ?? row.gallons ?? row.volume ?? 0))
          : Number(row.taxPaidGallons ?? row.gallons ?? 0);

    assertNonNegative(totalMiles, `rows[${idx}].totalMiles`);
    assertNonNegative(rawExempt, `rows[${idx}].exemptMiles`);
    assertNonNegative(taxPaidGallons, `rows[${idx}].taxPaidGallons`);

    const exemptMiles = Math.min(rawExempt, totalMiles);
    const rateOverride =
      row.rateOverride !== undefined && row.rateOverride !== null ? Number(row.rateOverride) : null;
    const surchargeOverride =
      row.surchargeOverride !== undefined && row.surchargeOverride !== null ? Number(row.surchargeOverride) : null;

    if (rateOverride !== null) assertNonNegative(rateOverride, `rows[${idx}].rateOverride`);
    if (surchargeOverride !== null) assertNonNegative(surchargeOverride, `rows[${idx}].surchargeOverride`);

    return {
      code,
      totalMiles: round2(totalMiles),
      exemptMiles: round2(exemptMiles),
      taxPaidGallons: round2(taxPaidGallons),
      rateOverride,
      surchargeOverride,
    };
  });

  const totalIftaMiles = normalizedRows.reduce((sum, r) => sum + r.totalMiles, 0);
  const totalExemptMiles = normalizedRows.reduce((sum, r) => sum + r.exemptMiles, 0);
  const totalTaxableMiles = Math.max(0, totalIftaMiles - totalExemptMiles);
  const totalAllMiles = totalIftaMiles + nonIftaMilesRaw;

  const totalTaxPaidGallons = normalizedRows.reduce((sum, r) => sum + r.taxPaidGallons, 0);
  const totalAllGallons = totalTaxPaidGallons + nonIftaGallonsRaw;

  // IFTA Rule R1200: Fleet Average MPG is rounded to 2 decimal places
  const fleetMpg = totalAllGallons > 0 ? round2(totalAllMiles / totalAllGallons) : 0;
  const fleetKmPerLiter = fleetMpg > 0 ? mpgToKmPerLiter(fleetMpg) : 0;

  const computedRows = normalizedRows.map((row) => {
    const meta = JURISDICTION_BY_CODE[row.code];
    const taxableMiles = round2(Math.max(0, row.totalMiles - row.exemptMiles));

    // Recompute Canadian province USD/gal rate if custom FX was supplied
    let matrixBase = meta.rates[fuelType];
    if (meta.country === 'CA' && caToUsFx !== IFTA_FX_Q4_2026.caToUs && meta.cadPerLiterDiesel !== undefined) {
      if (fuelType === 'diesel' || fuelType === 'biodiesel') {
        matrixBase = caRateFromCadPerLiter(meta.cadPerLiterDiesel, caToUsFx);
      } else {
        matrixBase = round4((meta.rates[fuelType] / IFTA_FX_Q4_2026.caToUs) * caToUsFx);
      }
    }

    const effectiveBaseRate = row.rateOverride !== null ? row.rateOverride : matrixBase;
    const effectiveSurchargeRate = row.surchargeOverride !== null ? row.surchargeOverride : meta.surcharge;

    const rawTaxableGallons = fleetMpg > 0 ? taxableMiles / fleetMpg : 0;
    const taxableGallons = roundingMode === 'whole' ? Math.round(rawTaxableGallons) : round2(rawTaxableGallons);

    const netTaxableGallons =
      roundingMode === 'whole'
        ? Math.round(taxableGallons - row.taxPaidGallons)
        : round2(taxableGallons - row.taxPaidGallons);

    const baseTaxDue = round2(netTaxableGallons * effectiveBaseRate);

    // CRITICAL IFTA RULE: Surcharge (KY, IN, VA) applies to ALL taxable gallons consumed
    // and can NEVER be offset by tax-paid pump fuel purchases.
    const surchargeTaxDue =
      effectiveSurchargeRate > 0 ? round2(taxableGallons * effectiveSurchargeRate) : 0;

    const netTaxDue = round2(baseTaxDue + surchargeTaxDue);

    return {
      code: row.code,
      name: meta.name,
      country: meta.country,
      hasSurcharge: effectiveSurchargeRate > 0 || meta.hasSurcharge,
      specialRule: meta.specialRule || null,
      totalMiles: row.totalMiles,
      exemptMiles: row.exemptMiles,
      taxableMiles,
      taxPaidGallons: row.taxPaidGallons,
      effectiveBaseRate,
      effectiveSurchargeRate,
      taxableGallons,
      netTaxableGallons,
      baseTaxDue,
      surchargeTaxDue,
      netTaxDue,
    };
  });

  const totalTaxableGallons = round2(computedRows.reduce((s, r) => s + r.taxableGallons, 0));
  const totalNetTaxableGallons = round2(computedRows.reduce((s, r) => s + r.netTaxableGallons, 0));
  const totalBaseTaxDue = round2(computedRows.reduce((s, r) => s + r.baseTaxDue, 0));
  const totalSurchargeDue = round2(computedRows.reduce((s, r) => s + r.surchargeTaxDue, 0));
  const netTaxDue = round2(totalBaseTaxDue + totalSurchargeDue);

  // IFTA Penalty: Greater of $50 or 10% of net tax due (applies if filed late, even on $0/credit return)
  const latePenalty = monthsLate > 0 ? round2(Math.max(50, Math.max(0, netTaxDue) * 0.1)) : 0;

  // IFTA Interest: 1% per month on each positive tax-due jurisdiction balance
  const positiveTaxSum = computedRows.reduce((s, r) => s + (r.netTaxDue > 0 ? r.netTaxDue : 0), 0);
  const lateInterest = monthsLate > 0 ? round2(positiveTaxSum * 0.01 * monthsLate) : 0;

  const totalWithLateFees = round2(netTaxDue + latePenalty + lateInterest);

  return {
    profile: {
      carrierName: profileSrc.carrierName || 'Unnamed Carrier',
      baseJurisdiction,
      iftaAccountNumber: profileSrc.iftaAccountNumber || '',
      usdotNumber: profileSrc.usdotNumber || '',
      quarter: profileSrc.quarter || IFTA_FX_Q4_2026.quarterLabel,
      fuelType,
      roundingMode,
      nonIftaMiles: round2(nonIftaMilesRaw),
      nonIftaGallons: round2(nonIftaGallonsRaw),
      monthsLate,
    },
    fx: {
      quarterLabel: IFTA_FX_Q4_2026.quarterLabel,
      usToCa: usToCaFx,
      caToUs: caToUsFx,
      kmPerMile: IFTA_FX_Q4_2026.kmPerMile,
      litersPerUsGal: IFTA_FX_Q4_2026.litersPerUsGal,
    },
    rows: computedRows,
    totalIftaMiles: round2(totalIftaMiles),
    totalAllMiles: round2(totalAllMiles),
    totalExemptMiles: round2(totalExemptMiles),
    totalTaxableMiles: round2(totalTaxableMiles),
    totalTaxPaidGallons: round2(totalTaxPaidGallons),
    totalAllGallons: round2(totalAllGallons),
    fleetMpg,
    fleetKmPerLiter,
    totalTaxableGallons,
    totalNetTaxableGallons,
    totalBaseTaxDue,
    totalSurchargeDue,
    netTaxDue,
    netTaxDueCad: usdToCad(netTaxDue, usToCaFx),
    latePenalty,
    lateInterest,
    totalWithLateFees,
    surchargeRows: computedRows.filter((r) => r.effectiveSurchargeRate > 0),
    creditJurisdictionCount: computedRows.filter((r) => r.netTaxDue < 0).length,
    dueJurisdictionCount: computedRows.filter((r) => r.netTaxDue > 0).length,
  };
}

// ============================================================================
// 2. ELD State-Mileage & Fuel-Card CSV Audit Engine (`audit`)
// ============================================================================

export function parseCsvText(text, fileName = 'input.csv') {
  const lines = [];
  let row = [];
  let field = '';
  let inQuotes = false;

  const normalized = String(text || '').replace(/\r\n/g, '\n').replace(/\r/g, '\n');
  for (let i = 0; i < normalized.length; i += 1) {
    const ch = normalized[i];
    if (inQuotes) {
      if (ch === '"') {
        if (normalized[i + 1] === '"') {
          field += '"';
          i += 1;
        } else {
          inQuotes = false;
        }
      } else {
        field += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === ',') {
      row.push(field.trim());
      field = '';
    } else if (ch === '\n') {
      row.push(field.trim());
      if (row.some((cell) => cell.length > 0)) {
        lines.push(row);
      }
      row = [];
      field = '';
    } else {
      field += ch;
    }
  }
  if (field.length > 0 || row.length > 0) {
    row.push(field.trim());
    if (row.some((cell) => cell.length > 0)) {
      lines.push(row);
    }
  }

  if (lines.length === 0) {
    return { fileName, headers: [], rows: [] };
  }

  const headers = lines[0].map((h, idx) => h.replace(/^\uFEFF/, '').trim() || `Column_${idx + 1}`);
  const rows = lines.slice(1).map((cols) => {
    const rec = {};
    headers.forEach((h, idx) => {
      rec[h] = (cols[idx] ?? '').trim();
    });
    return rec;
  });

  return { fileName, headers, rows };
}

function guessColumn(headers, candidates) {
  for (const rx of candidates) {
    const found = headers.find((h) => rx.test(h.toLowerCase()));
    if (found) return found;
  }
  return '';
}

function parseNum(v) {
  if (v === undefined || v === null || v === '') return 0;
  const cleaned = String(v).replace(/[$,\s]/g, '');
  const n = Number(cleaned);
  return Number.isFinite(n) ? n : 0;
}

export function autoMapEldColumns(headers) {
  return {
    stateCol: guessColumn(headers, [/^state$/, /jurisdiction/, /prov/, /region/, /st$/]),
    milesCol: guessColumn(headers, [/total.*mile/, /^miles?$/, /distance/, /dist/, /km/, /kilomet/]),
    unitCol: guessColumn(headers, [/unit/, /truck/, /vehicle/, /asset/, /tractor/, /vin/]),
    dateCol: guessColumn(headers, [/date/, /trip/, /day/]),
    odoStartCol: guessColumn(headers, [/start.*odo/, /odo.*start/, /begin.*odo/]),
    odoEndCol: guessColumn(headers, [/end.*odo/, /odo.*end/, /finish.*odo/]),
    distanceUnit: headers.some((h) => /\bkm\b|kilomet/i.test(h)) ? 'km' : 'miles',
  };
}

export function autoMapFuelColumns(headers) {
  return {
    stateCol: guessColumn(headers, [/^state$/, /jurisdiction/, /prov/, /st$/, /location.*st/]),
    gallonsCol: guessColumn(headers, [/gallon/, /^gal/, /qty/, /quantity/, /volume/, /liter/, /litre/]),
    unitCol: guessColumn(headers, [/unit/, /truck/, /vehicle/, /card.*unit/, /tractor/]),
    dateCol: guessColumn(headers, [/date/, /tran.*date/, /purchase/]),
    invoiceCol: guessColumn(headers, [/invoice/, /receipt/, /trans.*id/, /auth/, /ref/]),
    amountCol: guessColumn(headers, [/amount/, /total.*cost/, /cost/, /spend/, /net.*amt/, /price/]),
    vendorCol: guessColumn(headers, [/vendor/, /merchant/, /stop/, /station/, /location/, /city/]),
    volumeUnit: headers.some((h) => /\bliter|\blitre/i.test(h)) ? 'liters' : 'gallons',
  };
}

/**
 * Audit ELD state-mileage CSV and fuel-card CSV for IFTA compliance red flags:
 * - Impossible MPG (< 3.5 or > 11.5 by default)
 * - Fuel receipts recorded in 0-mile jurisdictions
 * - Duplicate receipt / invoice IDs
 * - Odometer continuity gaps (> 25 miles by default)
 * - Missing receipt dates
 * - High miles (>= 1,800 mi) with zero fuel receipts
 *
 * @param {object} options
 */
export function auditIftaCsvs({
  eldCsv = '',
  fuelCsv = '',
  eldFileName = 'eld.csv',
  fuelFileName = 'fuel.csv',
  eldMap: eldMapOverride = null,
  fuelMap: fuelMapOverride = null,
  unit: selectedUnit = 'ALL',
  distanceUnit = null,
  volumeUnit = null,
  minMpg = 3.5,
  maxMpg = 11.5,
  maxOdoGap = 25,
} = {}) {
  if (!eldCsv && !fuelCsv) {
    throw new RangeError('Provide at least one CSV input (eldCsv and/or fuelCsv).');
  }

  const eldTable = eldCsv ? parseCsvText(eldCsv, eldFileName) : null;
  const fuelTable = fuelCsv ? parseCsvText(fuelCsv, fuelFileName) : null;

  const eldMap = eldTable
    ? {
        ...autoMapEldColumns(eldTable.headers),
        ...(eldMapOverride || {}),
        ...(distanceUnit ? { distanceUnit } : {}),
      }
    : null;

  const fuelMap = fuelTable
    ? {
        ...autoMapFuelColumns(fuelTable.headers),
        ...(fuelMapOverride || {}),
        ...(volumeUnit ? { volumeUnit } : {}),
      }
    : null;

  const aggMap = {};
  const unitMap = {};
  const unrecognized = new Set();
  const receipts = [];
  const redFlags = [];
  const seenInvoices = new Map();

  const ensureAgg = (code) => {
    if (!aggMap[code]) aggMap[code] = { miles: 0, gallons: 0, receiptCount: 0, fuelSpend: 0 };
    return aggMap[code];
  };
  const ensureUnit = (unitId) => {
    if (!unitMap[unitId]) {
      unitMap[unitId] = { totalMiles: 0, totalGallons: 0, byJurisdiction: {}, odoRanges: [] };
    }
    return unitMap[unitId];
  };

  if (eldTable && eldMap.stateCol && eldMap.milesCol) {
    for (const row of eldTable.rows) {
      const unitId = (eldMap.unitCol ? row[eldMap.unitCol] : '') || 'Unit-101';
      if (selectedUnit !== 'ALL' && unitId !== selectedUnit) continue;

      const rawState = row[eldMap.stateCol] || '';
      const code = normalizeJurisdictionCode(rawState);
      if (!code) {
        if (rawState) unrecognized.add(rawState);
        continue;
      }

      const rawDist = parseNum(row[eldMap.milesCol]);
      const miles = eldMap.distanceUnit === 'km' ? kmToMiles(rawDist) : rawDist;
      if (miles < 0) continue;

      ensureAgg(code).miles += miles;

      const u = ensureUnit(unitId);
      u.totalMiles += miles;
      if (!u.byJurisdiction[code]) u.byJurisdiction[code] = { miles: 0, gallons: 0 };
      u.byJurisdiction[code].miles += miles;

      if (eldMap.odoStartCol && eldMap.odoEndCol) {
        const start = parseNum(row[eldMap.odoStartCol]);
        const end = parseNum(row[eldMap.odoEndCol]);
        if (start > 0 && end > 0) {
          u.odoRanges.push({
            date: eldMap.dateCol ? row[eldMap.dateCol] || '' : '',
            state: code,
            start,
            end,
          });
        }
      }
    }
  }

  if (fuelTable && fuelMap.stateCol && fuelMap.gallonsCol) {
    for (const row of fuelTable.rows) {
      const unitId = (fuelMap.unitCol ? row[fuelMap.unitCol] : '') || 'Unit-101';
      if (selectedUnit !== 'ALL' && unitId !== selectedUnit) continue;

      const rawState = row[fuelMap.stateCol] || '';
      const code = normalizeJurisdictionCode(rawState);
      if (!code) {
        if (rawState) unrecognized.add(rawState);
        continue;
      }

      const rawVol = parseNum(row[fuelMap.gallonsCol]);
      const gallons = fuelMap.volumeUnit === 'liters' ? litersToUsGallons(rawVol) : rawVol;
      if (gallons <= 0) continue;

      const amount = fuelMap.amountCol ? parseNum(row[fuelMap.amountCol]) : 0;
      const date = fuelMap.dateCol ? row[fuelMap.dateCol] || '' : '';
      const invoice = fuelMap.invoiceCol ? (row[fuelMap.invoiceCol] || '').trim() : '';
      const vendor = fuelMap.vendorCol ? row[fuelMap.vendorCol] || '' : 'Fuel Stop';

      ensureAgg(code).gallons += gallons;
      ensureAgg(code).receiptCount += 1;
      ensureAgg(code).fuelSpend += amount;

      const u = ensureUnit(unitId);
      u.totalGallons += gallons;
      if (!u.byJurisdiction[code]) u.byJurisdiction[code] = { miles: 0, gallons: 0 };
      u.byJurisdiction[code].gallons += gallons;

      receipts.push({
        date,
        unit: unitId,
        state: code,
        vendor,
        invoice,
        gallons: round2(gallons),
        amount: round2(amount),
      });

      if (invoice) {
        const invKey = invoice.toUpperCase();
        const prev = seenInvoices.get(invKey) || 0;
        seenInvoices.set(invKey, prev + 1);
        if (prev === 1) {
          redFlags.push({
            id: `dup-${invKey}`,
            code: 'DUPLICATE_RECEIPT',
            severity: 'warning',
            category: 'Duplicate Fuel Receipt',
            unit: unitId,
            jurisdiction: code,
            message: `Invoice/Receipt #${invoice} appears multiple times (${unitId}, ${code}).`,
            action: 'Verify whether split reefer + tractor fill or duplicate CSV export before claiming IFTA credit.',
          });
        }
      }

      if (!date && fuelMap.dateCol) {
        redFlags.push({
          id: `nodate-${unitId}-${code}-${receipts.length}`,
          code: 'MISSING_DATE',
          severity: 'warning',
          category: 'Missing Receipt Date',
          unit: unitId,
          jurisdiction: code,
          message: `Fuel purchase of ${round2(gallons)} gal in ${code} is missing a transaction date.`,
          action: 'IFTA P560 requires date, seller name/address, gallons, and unit ID on every tax-paid receipt.',
        });
      }
    }
  }

  // Jurisdiction-level unmatched fuel / zero-fuel checks
  for (const [code, data] of Object.entries(aggMap)) {
    if (data.gallons > 0 && data.miles === 0) {
      redFlags.push({
        id: `zero-miles-${code}`,
        code: 'FUEL_IN_ZERO_MILE_STATE',
        severity: 'critical',
        category: 'Fuel Purchased in 0-Mile Jurisdiction',
        unit: selectedUnit,
        jurisdiction: code,
        message: `${round2(data.gallons)} tax-paid gallons recorded in ${code}, but ELD mileage shows 0 miles in ${code}.`,
        action: 'Check ELD GPS state-line ping or mis-tagged fuel card state code — auditors disallow unmatched credits.',
      });
    } else if (data.miles >= 1800 && data.gallons === 0) {
      redFlags.push({
        id: `no-fuel-${code}`,
        code: 'HIGH_MILES_ZERO_FUEL',
        severity: 'info',
        category: 'High Miles / Zero Fuel Receipts',
        unit: selectedUnit,
        jurisdiction: code,
        message: `${Math.round(data.miles).toLocaleString('en-US')} miles logged in ${code} with 0 fuel gallons purchased.`,
        action: 'Normal if fueling across border, or confirm no missing cash/personal-card receipts were omitted.',
      });
    }
  }

  // Unit-level MPG & odometer continuity checks
  const units = Object.entries(unitMap)
    .map(([unitId, u]) => {
      const mpg = u.totalGallons > 0 ? round2(u.totalMiles / u.totalGallons) : 0;

      if (u.totalMiles >= 50 && u.totalGallons >= 5) {
        if (mpg < minMpg) {
          redFlags.push({
            id: `mpg-low-${unitId}`,
            code: 'IMPOSSIBLE_LOW_MPG',
            severity: 'critical',
            category: `Impossible Low MPG (< ${minMpg})`,
            unit: unitId,
            jurisdiction: 'FLEET',
            message: `${unitId} calculated ${mpg.toFixed(2)} MPG (${Math.round(u.totalMiles).toLocaleString('en-US')} mi / ${round2(u.totalGallons)} gal).`,
            action: 'Check for reefer fuel mixed into tractor IFTA gallons, missing ELD miles, or duplicate fuel card rows.',
          });
        } else if (mpg > maxMpg) {
          redFlags.push({
            id: `mpg-high-${unitId}`,
            code: 'IMPOSSIBLE_HIGH_MPG',
            severity: 'critical',
            category: `Impossible High MPG (> ${maxMpg})`,
            unit: unitId,
            jurisdiction: 'FLEET',
            message: `${unitId} calculated ${mpg.toFixed(2)} MPG (${Math.round(u.totalMiles).toLocaleString('en-US')} mi / ${round2(u.totalGallons)} gal).`,
            action: 'Likely missing fuel receipts or bulk yard withdrawals — IFTA auditors frequently assess a punitive 4.00 MPG default.',
          });
        }
      }

      if (u.odoRanges.length > 1) {
        for (let i = 1; i < u.odoRanges.length; i += 1) {
          const prev = u.odoRanges[i - 1];
          const curr = u.odoRanges[i];
          const gap = curr.start - prev.end;
          if (gap > maxOdoGap) {
            redFlags.push({
              id: `odo-gap-${unitId}-${i}`,
              code: 'ODOMETER_GAP',
              severity: 'critical',
              category: 'Odometer Continuity Gap',
              unit: unitId,
              jurisdiction: curr.state,
              message: `${unitId} has a ${Math.round(gap).toLocaleString('en-US')}-mile odometer gap between ${prev.state} (${prev.end.toLocaleString('en-US')}) and ${curr.state} (${curr.start.toLocaleString('en-US')}).`,
              action: 'Unaccounted odometer gaps trigger IFTA audit assessments. Verify personal conveyance or missing trip logs.',
            });
          }
        }
      }

      return {
        unit: unitId,
        totalMiles: round2(u.totalMiles),
        totalGallons: round2(u.totalGallons),
        mpg,
        jurisdictionCount: Object.keys(u.byJurisdiction).length,
        byJurisdiction: u.byJurisdiction,
      };
    })
    .sort((a, b) => b.totalMiles - a.totalMiles);

  const aggregated = Object.entries(aggMap)
    .map(([code, data]) => ({
      code,
      name: JURISDICTION_BY_CODE[code]?.name || code,
      totalMiles: round2(data.miles),
      taxPaidGallons: round2(data.gallons),
      receiptCount: data.receiptCount,
      fuelSpend: round2(data.fuelSpend),
    }))
    .sort((a, b) => b.totalMiles - a.totalMiles);

  const totalMiles = round2(aggregated.reduce((s, r) => s + r.totalMiles, 0));
  const totalGallons = round2(aggregated.reduce((s, r) => s + r.taxPaidGallons, 0));
  const fleetMpg = totalGallons > 0 ? round2(totalMiles / totalGallons) : 0;

  const severityOrder = { critical: 0, warning: 1, info: 2 };
  redFlags.sort((a, b) => (severityOrder[a.severity] ?? 3) - (severityOrder[b.severity] ?? 3));

  const redFlagCounts = {
    critical: redFlags.filter((f) => f.severity === 'critical').length,
    warning: redFlags.filter((f) => f.severity === 'warning').length,
    info: redFlags.filter((f) => f.severity === 'info').length,
    total: redFlags.length,
  };

  return {
    selectedUnit,
    aggregated,
    units,
    receipts,
    redFlags,
    redFlagCounts,
    totalMiles,
    totalGallons,
    fleetMpg,
    fleetKmPerLiter: fleetMpg > 0 ? mpgToKmPerLiter(fleetMpg) : 0,
    unrecognizedStates: Array.from(unrecognized),
  };
}

// ============================================================================
// 3. Net-of-Tax Fuel-Stop Comparison (`fuel-stop`)
// ============================================================================

/**
 * Parse shorthand fuel-stop strings such as:
 * - "PA:3.89" or "PA=3.89" (USD/gal)
 * - "ON:1.72cad/L" or "BC=1.85CAD/L" (CAD/liter, auto-converted via 4Q 2026 FX)
 *
 * @param {string} spec
 */
export function parseFuelStopSpec(spec) {
  const raw = String(spec || '').trim();
  const match = raw.match(/^([A-Za-z\s-]+)\s*[:=]\s*\$?([0-9]+(?:\.[0-9]+)?)\s*(cad\/l|cad\/liter|usd\/g|usd\/gal)?$/i);
  if (!match) {
    throw new RangeError(
      `Invalid fuel stop spec "${spec}". Use format "STATE:PRICE" (e.g. "PA:3.89" or "ON:1.72cad/L").`
    );
  }
  const code = normalizeJurisdictionCode(match[1]);
  if (!code) {
    throw new RangeError(`Unrecognized jurisdiction "${match[1]}" in fuel stop "${spec}".`);
  }
  const price = Number(match[2]);
  const unitTag = (match[3] || '').toLowerCase();
  if (unitTag.startsWith('cad/')) {
    return { code, cadPerLiter: price, currency: 'CAD', unit: 'L' };
  }
  return { code, pumpPrice: price, currency: 'USD', unit: 'gal' };
}

/**
 * Compare candidate fueling stops net of base state/provincial IFTA tax:
 *   True Base Diesel Cost = Pump Price (USD/gal) - State Base IFTA Rate (USD/gal)
 *
 * Note: KY, IN, and VA surcharges are NOT collected at retail fuel pumps and do NOT
 * reduce true base pump cost.
 *
 * @param {object} options
 */
export function compareFuelStops({
  stops,
  fuelType = 'diesel',
  fillGallons = 150,
  caToUsFx = IFTA_FX_Q4_2026.caToUs,
} = {}) {
  if (!Array.isArray(stops) || stops.length < 2) {
    throw new RangeError('Provide at least 2 candidate fuel stops to compare.');
  }

  const normalizedFuel = String(fuelType || 'diesel').toLowerCase();
  if (!FUEL_TYPES.includes(normalizedFuel)) {
    throw new RangeError(`Unsupported fuelType "${fuelType}". Expected one of: ${FUEL_TYPES.join(', ')}.`);
  }

  const fillGal = Number(fillGallons);
  if (!Number.isFinite(fillGal) || fillGal <= 0) {
    throw new RangeError(`fillGallons must be a positive number, got "${fillGallons}".`);
  }

  const evaluated = stops.map((s, idx) => {
    const code = normalizeJurisdictionCode(s.code ?? s.state ?? s.jurisdiction);
    if (!code || !JURISDICTION_BY_CODE[code]) {
      throw new RangeError(`Unrecognized jurisdiction "${s.code ?? s.state}" at stop #${idx + 1}.`);
    }
    const meta = JURISDICTION_BY_CODE[code];

    let pumpPriceUsdGal;
    let inputCurrency = 'USD';
    let inputCadPerLiter = null;

    if (s.cadPerLiter !== undefined && s.cadPerLiter !== null) {
      inputCadPerLiter = Number(s.cadPerLiter);
      assertNonNegative(inputCadPerLiter, `stops[${idx}].cadPerLiter`);
      pumpPriceUsdGal = round4(inputCadPerLiter * IFTA_FX_Q4_2026.litersPerUsGal * caToUsFx);
      inputCurrency = 'CAD';
    } else if (String(s.currency || '').toUpperCase() === 'CAD' && String(s.unit || '').toLowerCase().startsWith('l')) {
      inputCadPerLiter = Number(s.pumpPrice);
      assertNonNegative(inputCadPerLiter, `stops[${idx}].pumpPrice`);
      pumpPriceUsdGal = round4(inputCadPerLiter * IFTA_FX_Q4_2026.litersPerUsGal * caToUsFx);
      inputCurrency = 'CAD';
    } else {
      pumpPriceUsdGal = Number(s.pumpPrice);
      assertNonNegative(pumpPriceUsdGal, `stops[${idx}].pumpPrice`);
    }

    // Only base retail fuel tax is embedded in pump price — never subtract KY/IN/VA surcharges!
    let baseIftaRate = meta.rates[normalizedFuel];
    if (meta.country === 'CA' && caToUsFx !== IFTA_FX_Q4_2026.caToUs && meta.cadPerLiterDiesel !== undefined) {
      if (normalizedFuel === 'diesel' || normalizedFuel === 'biodiesel') {
        baseIftaRate = caRateFromCadPerLiter(meta.cadPerLiterDiesel, caToUsFx);
      } else {
        baseIftaRate = round4((meta.rates[normalizedFuel] / IFTA_FX_Q4_2026.caToUs) * caToUsFx);
      }
    }

    const trueBaseCost = round4(Math.max(0, pumpPriceUsdGal - baseIftaRate));

    return {
      code,
      name: meta.name,
      country: meta.country,
      label: s.label || `${meta.code} — ${meta.name}`,
      inputCurrency,
      inputCadPerLiter,
      pumpPriceUsdGal: round4(pumpPriceUsdGal),
      baseIftaRate,
      surchargeRate: meta.surcharge,
      hasSurcharge: meta.hasSurcharge,
      trueBaseCost,
      surchargeNote: meta.hasSurcharge
        ? `${meta.code} $${meta.surcharge.toFixed(3)}/gal surcharge is NOT collected at retail pumps and applies only to ${meta.code} miles burned.`
        : null,
    };
  });

  const ranked = [...evaluated]
    .sort((a, b) => a.trueBaseCost - b.trueBaseCost)
    .map((item, idx, arr) => {
      const bestCost = arr[0].trueBaseCost;
      const deltaVsBestPerGal = round4(item.trueBaseCost - bestCost);
      const deltaPerFill = round2(deltaVsBestPerGal * fillGal);
      return {
        rank: idx + 1,
        ...item,
        deltaVsBestPerGal,
        deltaPerFill,
        isBest: idx === 0,
      };
    });

  const best = ranked[0];
  const worst = ranked[ranked.length - 1];
  const spreadPerGal = round4(worst.trueBaseCost - best.trueBaseCost);
  const savingsPerFill = round2(spreadPerGal * fillGal);
  const annualizedSavings20kGal = round2(spreadPerGal * 20000);

  return {
    fuelType: normalizedFuel,
    fillGallons: fillGal,
    caToUsFx,
    ranked,
    best,
    worst,
    spreadPerGal,
    savingsPerFill,
    annualizedSavings20kGal,
  };
}

// ============================================================================
// Markdown Formatters
// ============================================================================

export function formatIftaReturnMarkdown(res) {
  const lines = [];
  const fuelLabel = FUEL_TYPE_LABELS[res.profile.fuelType]?.label || res.profile.fuelType;
  lines.push(`# IFTA Quarterly Fuel Tax Return — ${res.profile.quarter}`);
  lines.push('');
  lines.push(
    `- **Carrier:** ${res.profile.carrierName} | **Base:** \`${res.profile.baseJurisdiction}\` | **Fuel:** ${fuelLabel} | **Rounding:** \`${res.profile.roundingMode}\``
  );
  lines.push(
    `- **Fleet Avg MPG:** **${res.fleetMpg.toFixed(2)} MPG** (${res.fleetKmPerLiter.toFixed(2)} km/L) | **Total Miles:** ${fmtNum(res.totalAllMiles)} | **Tax-Paid Gal:** ${fmtNum(res.totalAllGallons, 2)}`
  );
  lines.push(
    `- **4Q 2026 IFTA FX:** \`1 USD = ${res.fx.usToCa} CAD\` | \`1 CAD = ${res.fx.caToUs} USD\``
  );
  lines.push('');
  lines.push('## Jurisdiction Schedule');
  lines.push('');
  lines.push(
    '| Jur | Name | Taxable Mi | Tax-Paid Gal | Taxable Gal | Net Gal | Base Rate | Base Tax | Surcharge | Net Tax Due |'
  );
  lines.push('| :---: | --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |');

  for (const r of res.rows) {
    const surTag = r.effectiveSurchargeRate > 0 ? `${fmtUsd(r.surchargeTaxDue)} ($${r.effectiveSurchargeRate.toFixed(3)})` : '$0.00';
    lines.push(
      `| \`${r.code}\` | ${r.name} | ${fmtNum(r.taxableMiles)} | ${fmtNum(r.taxPaidGallons, 2)} | ${fmtNum(r.taxableGallons, res.profile.roundingMode === 'whole' ? 0 : 2)} | ${fmtNum(r.netTaxableGallons, res.profile.roundingMode === 'whole' ? 0 : 2)} | $${r.effectiveBaseRate.toFixed(4)} | ${fmtUsd(r.baseTaxDue, true)} | ${surTag} | **${fmtUsd(r.netTaxDue, true)}** |`
    );
  }

  lines.push('');
  lines.push('## Return Summary');
  lines.push('');
  lines.push('| Line | Amount |');
  lines.push('| --- | ---: |');
  lines.push(`| Total Taxable Gallons | ${fmtNum(res.totalTaxableGallons, 2)} gal |`);
  lines.push(`| Total Base Tax Due / (Credit) | ${fmtUsd(res.totalBaseTaxDue, true)} |`);
  lines.push(`| Non-Offsettable Surcharges (KY / IN / VA) | ${fmtUsd(res.totalSurchargeDue, true)} |`);
  lines.push(`| **NET IFTA TAX DUE / (CREDIT) (USD)** | **${fmtUsd(res.netTaxDue, true)}** |`);
  const cadSign = res.netTaxDueCad < 0 ? '-' : res.netTaxDueCad > 0 ? '+' : '';
  const cadAbs = Math.abs(res.netTaxDueCad).toLocaleString('en-US', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
  lines.push(`| Equivalent in CAD (@ ${res.fx.usToCa}) | ${cadSign}CA$${cadAbs} |`);

  if (res.profile.monthsLate > 0) {
    lines.push(`| Late Filing Penalty (${res.profile.monthsLate} mo late) | ${fmtUsd(res.latePenalty, true)} |`);
    lines.push(`| Late Interest (1%/mo on positive balances) | ${fmtUsd(res.lateInterest, true)} |`);
    lines.push(`| **TOTAL DUE WITH LATE FEES** | **${fmtUsd(res.totalWithLateFees, true)}** |`);
  }

  if (res.surchargeRows.length > 0) {
    lines.push('');
    lines.push(
      `> **Surcharge Rule:** ${res.surchargeRows.map((r) => `${r.code} ($${r.effectiveSurchargeRate.toFixed(3)}/gal)`).join(', ')} surcharges apply to all taxable gallons consumed and **cannot be offset** by tax-paid pump fuel purchases.`
    );
  }

  return lines.join('\n');
}

export function formatAuditMarkdown(res) {
  const lines = [];
  lines.push('# IFTA ELD & Fuel-Card Audit Report');
  lines.push('');
  lines.push(
    `- **Scope:** \`${res.selectedUnit}\` | **Fleet MPG:** **${res.fleetMpg.toFixed(2)} MPG** | **Total Miles:** ${fmtNum(res.totalMiles)} | **Total Fuel:** ${fmtNum(res.totalGallons, 2)} gal`
  );
  lines.push(
    `- **Red Flags:** ${res.redFlagCounts.critical} Critical | ${res.redFlagCounts.warning} Warning | ${res.redFlagCounts.info} Info (${res.redFlagCounts.total} total)`
  );
  lines.push('');

  lines.push('## Audit Findings');
  lines.push('');
  if (res.redFlags.length === 0) {
    lines.push('No IFTA compliance red flags detected.');
  } else {
    lines.push('| Severity | Code | Unit | Jur | Finding |');
    lines.push('| :---: | --- | --- | :---: | --- |');
    for (const f of res.redFlags) {
      lines.push(`| **${f.severity.toUpperCase()}** | \`${f.code}\` | ${f.unit} | \`${f.jurisdiction}\` | ${f.message} |`);
    }
  }

  if (res.units.length > 0) {
    lines.push('');
    lines.push('## Unit MPG Summary');
    lines.push('');
    lines.push('| Unit | Total Miles | Tax-Paid Gallons | Unit MPG | Jurisdictions |');
    lines.push('| --- | ---: | ---: | ---: | ---: |');
    for (const u of res.units) {
      lines.push(
        `| ${u.unit} | ${fmtNum(u.totalMiles)} | ${fmtNum(u.totalGallons, 2)} | **${u.mpg.toFixed(2)}** | ${u.jurisdictionCount} |`
      );
    }
  }

  if (res.aggregated.length > 0) {
    lines.push('');
    lines.push('## Reconciled Jurisdiction Totals');
    lines.push('');
    lines.push('| Jur | Name | Total Miles | Tax-Paid Gal | Receipts | Fuel Spend |');
    lines.push('| :---: | --- | ---: | ---: | ---: | ---: |');
    for (const row of res.aggregated) {
      lines.push(
        `| \`${row.code}\` | ${row.name} | ${fmtNum(row.totalMiles)} | ${fmtNum(row.taxPaidGallons, 2)} | ${row.receiptCount} | ${fmtUsd(row.fuelSpend)} |`
      );
    }
  }

  if (res.unrecognizedStates.length > 0) {
    lines.push('');
    lines.push(`> **Unrecognized State Codes Skipped:** ${res.unrecognizedStates.join(', ')}`);
  }

  return lines.join('\n');
}

export function formatFuelStopMarkdown(res) {
  const lines = [];
  lines.push('# IFTA Net-of-Tax Fuel-Stop Comparison');
  lines.push('');
  lines.push(
    `- **Formula:** \`Pump Price (USD/gal) - State Base IFTA Rate = True Base Cost\``
  );
  lines.push(
    `- **Fuel:** \`${res.fuelType}\` | **Fill Volume:** ${fmtNum(res.fillGallons)} gal | **Best Stop:** **${res.best.code} (${res.best.name})** at **$${res.best.trueBaseCost.toFixed(3)}/gal**`
  );
  lines.push('');
  lines.push('| Rank | Jur | Name | Pump Price | Base IFTA Tax | True Base Cost | Delta vs Best | Per Fill Delta |');
  lines.push('| :---: | :---: | --- | ---: | ---: | ---: | ---: | ---: |');

  for (const s of res.ranked) {
    const badge = s.isBest ? '**BEST**' : `+$${s.deltaVsBestPerGal.toFixed(3)}/gal`;
    const fillDelta = s.isBest ? '$0.00' : `+${fmtUsd(s.deltaPerFill)}`;
    lines.push(
      `| #${s.rank} | \`${s.code}\` | ${s.name} | $${s.pumpPriceUsdGal.toFixed(3)} | -$${s.baseIftaRate.toFixed(4)} | **$${s.trueBaseCost.toFixed(3)}** | ${badge} | ${fillDelta} |`
    );
  }

  lines.push('');
  lines.push(
    `- **Spread (Best vs Worst):** \`$${res.spreadPerGal.toFixed(3)}/gal\` -> **${fmtUsd(res.savingsPerFill)} saved per ${fmtNum(res.fillGallons)}-gal fill** (${fmtUsd(res.annualizedSavings20kGal)}/yr @ 20,000 gal).`
  );

  const surchargeNotes = res.ranked.filter((s) => s.surchargeNote).map((s) => s.surchargeNote);
  if (surchargeNotes.length > 0) {
    lines.push('');
    for (const note of surchargeNotes) {
      lines.push(`> **Surcharge Note:** ${note}`);
    }
  }

  return lines.join('\n');
}

export function formatRatesMarkdown(jurisdictions, fuelType = 'diesel') {
  const lines = [];
  lines.push(`# 4Q 2026 IFTA Tax Rate Matrix (${jurisdictions.length} Jurisdictions — ${fuelType})`);
  lines.push('');
  lines.push(
    `- **FX (4Q 2026):** \`1 USD = ${IFTA_FX_Q4_2026.usToCa} CAD\` | \`1 CAD = ${IFTA_FX_Q4_2026.caToUs} USD\` | **Surcharge States:** \`KY\`, \`IN\`, \`VA\``
  );
  lines.push('');
  lines.push('| Code | Jurisdiction | Country | Base Rate ($/gal) | Surcharge ($/gal) | Total Effective | Special Rule |');
  lines.push('| :---: | --- | :---: | ---: | ---: | ---: | --- |');
  for (const j of jurisdictions) {
    const base = j.rates[fuelType] ?? 0;
    const total = round4(base + j.surcharge);
    lines.push(
      `| \`${j.code}\` | ${j.name} | ${j.country} | $${base.toFixed(4)} | ${j.surcharge > 0 ? `$${j.surcharge.toFixed(4)}` : '—'} | $${total.toFixed(4)} | ${j.specialRule || '—'} |`
    );
  }
  return lines.join('\n');
}
