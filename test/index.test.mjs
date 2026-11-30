import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  IFTA_FX_Q4_2026,
  JURISDICTIONS,
  JURISDICTION_BY_CODE,
  US_JURISDICTIONS,
  CA_JURISDICTIONS,
  SURCHARGE_CODES,
  kmToMiles,
  litersToUsGallons,
  kmPerLiterToMpg,
  cadPerLiterToUsdPerGal,
  normalizeJurisdictionCode,
  calcIftaReturn,
  auditIftaCsvs,
  compareFuelStops,
  parseFuelStopSpec,
} from '../src/index.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const CLI = path.join(ROOT, 'bin', 'cli.mjs');

describe('4Q 2026 IFTA jurisdiction matrix & FX', () => {
  it('contains all 58 IFTA jurisdictions (48 contiguous US states + 10 Canadian provinces) with official 4Q 2026 FX', () => {
    assert.equal(JURISDICTIONS.length, 58);
    assert.equal(US_JURISDICTIONS.length, 48);
    assert.equal(CA_JURISDICTIONS.length, 10);

    // Non-IFTA jurisdictions (AK, HI, DC) must not be in the 58-jurisdiction matrix
    assert.equal(JURISDICTION_BY_CODE.AK, undefined);
    assert.equal(JURISDICTION_BY_CODE.HI, undefined);

    // Exact 4Q 2026 FX rates
    assert.equal(IFTA_FX_Q4_2026.usToCa, 1.4023);
    assert.equal(IFTA_FX_Q4_2026.caToUs, 0.7131);

    // Exact surcharge states & rates
    assert.deepEqual([...SURCHARGE_CODES], ['KY', 'IN', 'VA']);
    assert.equal(JURISDICTION_BY_CODE.KY.surcharge, 0.102);
    assert.equal(JURISDICTION_BY_CODE.IN.surcharge, 0.25);
    assert.equal(JURISDICTION_BY_CODE.VA.surcharge, 0.13);

    // Spot-check key US & Canadian diesel rates
    assert.equal(JURISDICTION_BY_CODE.CA.rates.diesel, 0.961);
    assert.equal(JURISDICTION_BY_CODE.IL.rates.diesel, 0.779);
    assert.equal(JURISDICTION_BY_CODE.PA.rates.diesel, 0.741);
    assert.equal(JURISDICTION_BY_CODE.OR.rates.diesel, 0.0);
    assert.equal(JURISDICTION_BY_CODE.ON.rates.diesel, cadPerLiterToUsdPerGal(0.3038)); // 0.8201
    assert.equal(JURISDICTION_BY_CODE.ON.rates.diesel, 0.8201);
  });

  it('normalizes state/province abbreviations, full names, and Canadian aliases', () => {
    assert.equal(normalizeJurisdictionCode('tx'), 'TX');
    assert.equal(normalizeJurisdictionCode('Ontario, CA'), 'ON');
    assert.equal(normalizeJurisdictionCode('Québec'), 'QC');
    assert.equal(normalizeJurisdictionCode('Nfld'), 'NL');
    assert.equal(normalizeJurisdictionCode('PEI'), 'PE');
    assert.equal(normalizeJurisdictionCode('XX'), null);
  });
});

describe('calcIftaReturn (calc)', () => {
  it('computes exact Fleet Avg MPG (2 decimals), taxable gallons, base tax, and surcharges on Q4 2026 sample', () => {
    const sample = JSON.parse(
      fs.readFileSync(path.join(ROOT, 'samples', 'q4_2026_otr_fleet.json'), 'utf8')
    );
    const res = calcIftaReturn(sample);

    // 28,450 mi / 4,159 gal = 6.84058... -> 6.84 MPG exact (IFTA Rule R1200)
    assert.equal(res.totalIftaMiles, 28450);
    assert.equal(res.totalTaxPaidGallons, 4159);
    assert.equal(res.fleetMpg, 6.84);
    assert.equal(res.rows.length, 12);
    assert.equal(res.surchargeRows.length, 3); // IN, KY, VA

    // Check IN row: 3460 / 6.84 = 505.8479 -> whole = 506 taxable gal
    // Net gal = 506 - 420 = 86; base tax = 86 * 0.36 = $30.96
    // Surcharge = 506 * 0.25 = $126.50; net = $157.46
    const inRow = res.rows.find((r) => r.code === 'IN');
    assert.equal(inRow.taxableGallons, 506);
    assert.equal(inRow.netTaxableGallons, 86);
    assert.equal(inRow.baseTaxDue, 30.96);
    assert.equal(inRow.surchargeTaxDue, 126.5);
    assert.equal(inRow.netTaxDue, 157.46);

    // Check KY row: 2940 / 6.84 = 429.8245 -> whole = 430 taxable gal
    // Net gal = 430 - 390 = 40; base tax = 40 * 0.216 = $8.64
    // Surcharge = 430 * 0.102 = $43.86; net = $52.50
    const kyRow = res.rows.find((r) => r.code === 'KY');
    assert.equal(kyRow.taxableGallons, 430);
    assert.equal(kyRow.netTaxableGallons, 40);
    assert.equal(kyRow.baseTaxDue, 8.64);
    assert.equal(kyRow.surchargeTaxDue, 43.86);
    assert.equal(kyRow.netTaxDue, 52.5);

    // Check VA row: 1420 / 6.84 = 207.602 -> whole = 208 taxable gal
    // Net gal = 208 - 150 = 58; base tax = 58 * 0.318 = $18.44
    // Surcharge = 208 * 0.13 = $27.04; net = $45.48
    const vaRow = res.rows.find((r) => r.code === 'VA');
    assert.equal(vaRow.taxableGallons, 208);
    assert.equal(vaRow.netTaxableGallons, 58);
    assert.equal(vaRow.baseTaxDue, 18.44);
    assert.equal(vaRow.surchargeTaxDue, 27.04);
    assert.equal(vaRow.netTaxDue, 45.48);

    // Check Ontario cross-border row: 1140 / 6.84 = 166.666 -> whole = 167 taxable gal
    // Net gal = 167 - 155 = 12; rate = 0.8201 USD/gal -> base tax = 12 * 0.8201 = $9.84
    const onRow = res.rows.find((r) => r.code === 'ON');
    assert.equal(onRow.effectiveBaseRate, 0.8201);
    assert.equal(onRow.taxableGallons, 167);
    assert.equal(onRow.netTaxableGallons, 12);
    assert.equal(onRow.baseTaxDue, 9.84);
    assert.equal(onRow.surchargeTaxDue, 0);

    // Total surcharge = 126.50 + 43.86 + 27.04 = $197.40
    assert.equal(res.totalSurchargeDue, 197.4);
    assert.equal(res.netTaxDue, Number((res.totalBaseTaxDue + res.totalSurchargeDue).toFixed(2)));
  });

  it('enforces that KY, IN, and VA surcharges CANNOT be offset by over-buying tax-paid pump fuel', () => {
    // Fleet drives 700 miles in each of KY, IN, VA (plus 700 in OH) = 2,800 miles total.
    // Buys massive excess fuel in KY (150 gal), IN (150 gal), VA (150 gal), and 50 gal in OH = 500 gal -> 5.60 MPG.
    // Every state consumes 700 / 5.60 = 125 taxable gallons.
    // In KY, IN, VA: taxPaidGallons = 150 > 125 -> netTaxableGallons = -25 (base tax CREDIT!).
    // Yet surcharge MUST STILL BE CHARGED on all 125 taxable gallons (NEVER reduced by pump purchases)!
    const res = calcIftaReturn({
      fuelType: 'diesel',
      roundingMode: 'whole',
      rows: [
        { code: 'KY', totalMiles: 700, taxPaidGallons: 150 },
        { code: 'IN', totalMiles: 700, taxPaidGallons: 150 },
        { code: 'VA', totalMiles: 700, taxPaidGallons: 150 },
        { code: 'OH', totalMiles: 700, taxPaidGallons: 50 },
      ],
    });

    assert.equal(res.fleetMpg, 5.6);

    const ky = res.rows.find((r) => r.code === 'KY');
    assert.equal(ky.taxableGallons, 125);
    assert.equal(ky.netTaxableGallons, -25);
    assert.equal(ky.baseTaxDue, -5.4); // -25 * 0.216 = -$5.40 credit
    assert.equal(ky.surchargeTaxDue, 12.75); // 125 * 0.102 = +$12.75 non-offsettable!
    assert.equal(ky.netTaxDue, 7.35); // -$5.40 + $12.75 = +$7.35 due!

    const ind = res.rows.find((r) => r.code === 'IN');
    assert.equal(ind.taxableGallons, 125);
    assert.equal(ind.netTaxableGallons, -25);
    assert.equal(ind.baseTaxDue, -9.0); // -25 * 0.36 = -$9.00 credit
    assert.equal(ind.surchargeTaxDue, 31.25); // 125 * 0.25 = +$31.25 non-offsettable!
    assert.equal(ind.netTaxDue, 22.25); // -$9.00 + $31.25 = +$22.25 due!

    const va = res.rows.find((r) => r.code === 'VA');
    assert.equal(va.taxableGallons, 125);
    assert.equal(va.netTaxableGallons, -25);
    assert.equal(va.baseTaxDue, -7.95); // -25 * 0.318 = -$7.95 credit
    assert.equal(va.surchargeTaxDue, 16.25); // 125 * 0.130 = +$16.25 non-offsettable!
    assert.equal(va.netTaxDue, 8.3); // -$7.95 + $16.25 = +$8.30 due!

    // Total surcharge = 12.75 + 31.25 + 16.25 = $60.25, strictly positive despite negative net gallons in all 3 states
    assert.equal(res.totalSurchargeDue, 60.25);
  });

  it('supports metric km/L inputs and converts to mi/gal with 4Q 2026 Canadian FX', () => {
    // 1,609.34 km = 1,000.00 mi; 378.541 L = 100.00 gal => 10.00 MPG (4.25 km/L)
    assert.equal(kmToMiles(1609.34), 1000);
    assert.equal(litersToUsGallons(378.541), 100);
    assert.equal(kmPerLiterToMpg(4.2514), 10);

    const res = calcIftaReturn({
      fuelType: 'diesel',
      distanceUnit: 'km',
      volumeUnit: 'liters',
      roundingMode: 'decimal',
      rows: [
        { code: 'ON', totalMiles: 1609.34, taxPaidGallons: 378.541 }, // 1000 mi, 100 gal
        { code: 'QC', totalMiles: 1609.34, taxPaidGallons: 757.082 }, // 1000 mi, 200 gal
      ],
    });

    assert.equal(res.totalAllMiles, 2000);
    assert.equal(res.totalAllGallons, 300);
    assert.equal(res.fleetMpg, 6.67); // 2000 / 300 = 6.6667 -> 6.67
    assert.equal(res.fleetKmPerLiter, 2.84); // 6.67 * 1.60934 / 3.78541 = 2.8357 -> 2.84

    const onRow = res.rows.find((r) => r.code === 'ON');
    const qcRow = res.rows.find((r) => r.code === 'QC');
    assert.equal(onRow.effectiveBaseRate, 0.8201);
    assert.equal(qcRow.effectiveBaseRate, 0.5453);
    assert.equal(res.netTaxDueCad, Number((res.netTaxDue * 1.4023).toFixed(2)));
  });

  it('handles Oregon weight-mile ($0.00/gal diesel) while still counting OR miles in Fleet Avg MPG', () => {
    const res = calcIftaReturn({
      fuelType: 'diesel',
      roundingMode: 'whole',
      rows: [
        { code: 'OR', totalMiles: 1400, taxPaidGallons: 0 },
        { code: 'WA', totalMiles: 1400, taxPaidGallons: 400 },
      ],
    });

    // Total miles = 2,800 (including OR!), total gallons = 400 => 7.00 MPG
    assert.equal(res.fleetMpg, 7.0);
    const orRow = res.rows.find((r) => r.code === 'OR');
    const waRow = res.rows.find((r) => r.code === 'WA');

    assert.equal(orRow.effectiveBaseRate, 0);
    assert.equal(orRow.taxableGallons, 200);
    assert.equal(orRow.netTaxDue, 0);

    // WA consumed 200 gal, bought 400 gal => -200 net gal * $0.494 = -$98.80 credit
    assert.equal(waRow.netTaxableGallons, -200);
    assert.equal(waRow.netTaxDue, -98.8);
    assert.equal(res.netTaxDue, -98.8);
  });

  it('deducts exempt miles and applies late filing penalty ($50 minimum even on credit) & 1%/mo interest', () => {
    const res = calcIftaReturn({
      fuelType: 'diesel',
      roundingMode: 'decimal',
      monthsLate: 2,
      rows: [
        { code: 'MA', totalMiles: 1000, exemptMiles: 200, taxPaidGallons: 200 },
        { code: 'NH', totalMiles: 400, exemptMiles: 0, taxPaidGallons: 0 },
      ],
    });

    // Total miles = 1,400, gallons = 200 => 7.00 MPG
    // MA taxable miles = 800 -> 114.29 gal - 200 = -85.71 gal * 0.24 = -$20.57
    // NH taxable miles = 400 -> 57.14 gal - 0 = 57.14 gal * 0.222 = +$12.69
    // Net tax due = -$7.88 (credit return!)
    // Late penalty MUST still be $50.00 minimum; late interest = 1%/mo * 2 mo on positive NH balance ($12.69) = $0.25
    assert.equal(res.fleetMpg, 7.0);
    assert.equal(res.totalExemptMiles, 200);
    assert.equal(res.netTaxDue, -7.88);
    assert.equal(res.latePenalty, 50);
    assert.equal(res.lateInterest, 0.25);
    assert.equal(res.totalWithLateFees, 42.37);
  });

  it('rejects unrecognized jurisdictions and invalid fuel types', () => {
    assert.throws(
      () => calcIftaReturn({ rows: [{ code: 'ZZ', totalMiles: 500, taxPaidGallons: 80 }] }),
      RangeError
    );
    assert.throws(
      () => calcIftaReturn({ fuelType: 'jet-a', rows: [{ code: 'OH', totalMiles: 500, taxPaidGallons: 80 }] }),
      RangeError
    );
  });
});

describe('auditIftaCsvs (audit)', () => {
  it('flags 0-mile fuel receipts, duplicate invoice IDs, and odometer continuity gaps on sample CSVs', () => {
    const eldCsv = fs.readFileSync(path.join(ROOT, 'samples', 'eld_mileage_q4_2026.csv'), 'utf8');
    const fuelCsv = fs.readFileSync(path.join(ROOT, 'samples', 'fuel_card_q4_2026.csv'), 'utf8');

    const res = auditIftaCsvs({ eldCsv, fuelCsv });

    const codes = res.redFlags.map((f) => f.code);
    assert.ok(codes.includes('FUEL_IN_ZERO_MILE_STATE'), 'expected WV 0-mile fuel red flag');
    assert.ok(codes.includes('DUPLICATE_RECEIPT'), 'expected duplicate INV-89001 warning');
    assert.ok(codes.includes('ODOMETER_GAP'), 'expected 65-mile odometer gap on Truck-104');

    const wvFlag = res.redFlags.find((f) => f.code === 'FUEL_IN_ZERO_MILE_STATE');
    assert.equal(wvFlag.jurisdiction, 'WV');
    assert.equal(wvFlag.severity, 'critical');

    const odoFlag = res.redFlags.find((f) => f.code === 'ODOMETER_GAP');
    assert.equal(odoFlag.unit, 'Truck-104');
    assert.equal(odoFlag.jurisdiction, 'PA');
  });

  it('flags impossible low MPG (< 3.5) and impossible high MPG (> 11.5)', () => {
    const eldCsv = [
      'Date,Unit,State,Total Miles',
      '2026-10-10,Truck-Low,OH,600',
      '2026-10-11,Truck-High,OH,1500',
      '2026-10-12,Truck-Normal,OH,1400',
    ].join('\n');

    const fuelCsv = [
      'Date,Unit,State,Invoice #,Gallons,Total Cost',
      '2026-10-10,Truck-Low,OH,INV-1,250,900',       // 600 / 250 = 2.40 MPG (< 3.5!)
      '2026-10-11,Truck-High,OH,INV-2,100,360',      // 1500 / 100 = 15.00 MPG (> 11.5!)
      '2026-10-12,Truck-Normal,OH,INV-3,200,720',    // 1400 / 200 = 7.00 MPG (OK)
    ].join('\n');

    const res = auditIftaCsvs({ eldCsv, fuelCsv });

    const lowFlag = res.redFlags.find((f) => f.code === 'IMPOSSIBLE_LOW_MPG');
    const highFlag = res.redFlags.find((f) => f.code === 'IMPOSSIBLE_HIGH_MPG');
    assert.ok(lowFlag, 'expected IMPOSSIBLE_LOW_MPG flag');
    assert.equal(lowFlag.unit, 'Truck-Low');
    assert.ok(highFlag, 'expected IMPOSSIBLE_HIGH_MPG flag');
    assert.equal(highFlag.unit, 'Truck-High');

    // Truck-Normal should NOT trigger any MPG flag
    const normalMpgFlags = res.redFlags.filter(
      (f) => f.unit === 'Truck-Normal' && f.code.includes('MPG')
    );
    assert.equal(normalMpgFlags.length, 0);
  });

  it('auto-detects metric km & liters CSV headers and converts cleanly to miles & US gallons', () => {
    const eldCsv = [
      'Date,Unit,Province,Distance (km)',
      '2026-11-01,CanTruck-1,ON,1609.34', // 1000 mi
    ].join('\n');
    const fuelCsv = [
      'Date,Unit,Province,Invoice #,Volume (Liters),Total Cost',
      '2026-11-01,CanTruck-1,ON,CA-1001,567.8115,920.00', // 150 gal -> 6.67 MPG
    ].join('\n');

    const res = auditIftaCsvs({ eldCsv, fuelCsv });
    assert.equal(res.totalMiles, 1000);
    assert.equal(res.totalGallons, 150);
    assert.equal(res.fleetMpg, 6.67);
    assert.equal(res.redFlags.length, 0);
  });
});

describe('compareFuelStops (fuel-stop)', () => {
  it('ranks I-80 candidate stops by true base diesel cost (Pump Price - Base IFTA Rate) without subtracting surcharges', () => {
    const res = compareFuelStops({
      fillGallons: 150,
      stops: [
        { code: 'PA', pumpPrice: 3.89 }, // 3.89 - 0.741 = 3.149 (BEST!)
        { code: 'IL', pumpPrice: 3.94 }, // 3.94 - 0.779 = 3.161
        { code: 'OH', pumpPrice: 3.65 }, // 3.65 - 0.470 = 3.180
        { code: 'IN', pumpPrice: 3.79 }, // 3.79 - 0.360 = 3.430 (IN $0.25 surcharge NOT subtracted!)
      ],
    });

    assert.equal(res.best.code, 'PA');
    assert.equal(res.best.trueBaseCost, 3.149);
    assert.equal(res.worst.code, 'IN');
    assert.equal(res.worst.trueBaseCost, 3.43);
    assert.equal(res.worst.hasSurcharge, true);
    assert.ok(res.worst.surchargeNote.includes('NOT collected at retail pumps'));

    // Verify exact ranking order: PA < IL < OH < IN
    assert.deepEqual(
      res.ranked.map((r) => r.code),
      ['PA', 'IL', 'OH', 'IN']
    );

    // Spread = 3.430 - 3.149 = $0.281/gal -> $42.15 per 150-gal fill
    assert.equal(res.spreadPerGal, 0.281);
    assert.equal(res.savingsPerFill, 42.15);
  });

  it('parses shorthand specs including Canadian CAD/L pump prices using 4Q 2026 FX', () => {
    const parsedUs = parseFuelStopSpec('MI:3.76');
    const parsedCa = parseFuelStopSpec('ON:1.70cad/L');
    assert.deepEqual(parsedUs, { code: 'MI', pumpPrice: 3.76, currency: 'USD', unit: 'gal' });
    assert.deepEqual(parsedCa, { code: 'ON', cadPerLiter: 1.7, currency: 'CAD', unit: 'L' });

    const res = compareFuelStops({
      stops: [parsedUs, parsedCa],
      fillGallons: 200,
    });

    // ON pump USD/gal = 1.70 * 3.78541 * 0.7131 = 4.5889; base tax = 0.8201; true base = 3.7688
    // MI pump USD/gal = 3.76; base tax = 0.494; true base = 3.266
    const onStop = res.ranked.find((r) => r.code === 'ON');
    const miStop = res.ranked.find((r) => r.code === 'MI');
    assert.equal(onStop.pumpPriceUsdGal, 4.5889);
    assert.equal(onStop.baseIftaRate, 0.8201);
    assert.equal(onStop.trueBaseCost, 3.7688);
    assert.equal(miStop.trueBaseCost, 3.266);
    assert.equal(res.best.code, 'MI');
  });
});

describe('CLI integration (bin/cli.mjs)', () => {
  it('runs calc, audit, fuel-stop, and rates commands end-to-end with JSON and file output', () => {
    // 1. calc --format json
    const calcOut = execFileSync(
      process.execPath,
      [CLI, 'calc', path.join(ROOT, 'samples', 'q4_2026_otr_fleet.json'), '--format', 'json'],
      { encoding: 'utf8' }
    );
    const calcJson = JSON.parse(calcOut);
    assert.equal(calcJson.fleetMpg, 6.84);
    assert.equal(calcJson.totalSurchargeDue, 197.4);

    // 2. audit --format json
    const auditOut = execFileSync(
      process.execPath,
      [
        CLI,
        'audit',
        '--eld',
        path.join(ROOT, 'samples', 'eld_mileage_q4_2026.csv'),
        '--fuel',
        path.join(ROOT, 'samples', 'fuel_card_q4_2026.csv'),
        '--format',
        'json',
      ],
      { encoding: 'utf8' }
    );
    const auditJson = JSON.parse(auditOut);
    assert.ok(auditJson.redFlagCounts.critical >= 2);
    assert.ok(auditJson.redFlagCounts.warning >= 1);

    // 3. fuel-stop --format json & file output (-o)
    const tmpFile = path.join(os.tmpdir(), `ifta-fuel-stop-${Date.now()}.json`);
    execFileSync(
      process.execPath,
      [CLI, 'fuel-stop', 'PA:3.89', 'OH:3.65', 'IN:3.79', '--fill-gallons', '150', '--format', 'json', '-o', tmpFile],
      { encoding: 'utf8' }
    );
    const stopJson = JSON.parse(fs.readFileSync(tmpFile, 'utf8'));
    assert.equal(stopJson.best.code, 'PA');
    fs.unlinkSync(tmpFile);

    // 4. rates --surcharge-only --format json
    const ratesOut = execFileSync(
      process.execPath,
      [CLI, 'rates', '--surcharge-only', '--format', 'json'],
      { encoding: 'utf8' }
    );
    const ratesJson = JSON.parse(ratesOut);
    assert.deepEqual(
      ratesJson.map((j) => j.code).sort(),
      ['IN', 'KY', 'VA']
    );
  });

  it('prints version/help cleanly and exits non-zero on unknown commands', () => {
    const ver = execFileSync(process.execPath, [CLI, '--version'], { encoding: 'utf8' }).trim();
    assert.equal(ver, '1.0.0');

    const help = execFileSync(process.execPath, [CLI, '--help'], { encoding: 'utf8' });
    assert.ok(help.includes('ifta-fuel-tax'));
    assert.ok(help.includes('fuel-stop'));

    assert.throws(() => {
      execFileSync(process.execPath, [CLI, 'not-a-command'], { stdio: 'pipe' });
    });
  });
});
