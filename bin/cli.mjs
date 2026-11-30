#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
import {
  JURISDICTIONS,
  JURISDICTION_BY_CODE,
  SURCHARGE_CODES,
  normalizeJurisdictionCode,
  calcIftaReturn,
  auditIftaCsvs,
  compareFuelStops,
  parseFuelStopSpec,
  formatIftaReturnMarkdown,
  formatAuditMarkdown,
  formatFuelStopMarkdown,
  formatRatesMarkdown,
} from '../src/index.mjs';

const VERSION = '1.0.0';

function printHelp() {
  console.log(`ifta-fuel-tax v${VERSION}
Zero-dependency Node.js CLI for 4Q 2026 IFTA quarterly fuel tax returns (58 US/Canada jurisdictions),
ELD & fuel-card CSV audit red-flag detection, and net-of-tax fuel-stop price optimization.

USAGE:
  ifta-fuel-tax <command> [options]

COMMANDS:
  calc        Compute quarterly IFTA Fleet Avg MPG, taxable/net gallons, base tax, & KY/IN/VA surcharges
  audit       Audit ELD state-mileage & fuel-card CSV exports for IFTA red flags
  fuel-stop   Compare diesel pump prices net of state base IFTA tax (Pump Price - State IFTA Rate)
  rates       List 4Q 2026 IFTA base rates & surcharges across all 58 US/Canada jurisdictions

COMMON OPTIONS:
  --format <markdown|json>   Output format (default: markdown)
  -o, --output <path>        Write output to file instead of stdout
  -h, --help                 Show help
  -v, --version              Show version

CALC OPTIONS:
  <input.json>               Quarterly IFTA fleet JSON (or --input <path>)
  --fuel <type>              diesel | gasoline | biodiesel | cng | lng (override)
  --rounding <mode>          whole | decimal (override)
  --distance-unit <unit>     miles | km (override)
  --volume-unit <unit>       gallons | liters (override)
  --months-late <n>          Calculate late penalty & 1%/mo interest

AUDIT OPTIONS:
  --eld <path.csv>           ELD state-mileage CSV export
  --fuel <path.csv>          Fuel card transaction CSV export
  --unit <id>                Filter to a specific truck/unit ID (default: ALL)
  --distance-unit <unit>     Force ELD distance unit: miles | km
  --volume-unit <unit>       Force fuel volume unit: gallons | liters
  --min-mpg <n>              Low MPG critical threshold (default: 3.5)
  --max-mpg <n>              High MPG critical threshold (default: 11.5)

FUEL-STOP OPTIONS:
  <STATE:PRICE...>           2+ candidate stops, e.g. PA:3.89 OH:3.65 IN:3.79 IL:3.94 ON:1.72cad/L
  --fill-gallons <n>         Fill-up size in US gallons for savings calculation (default: 150)
  --fuel-type <type>         diesel | gasoline | biodiesel | cng | lng (default: diesel)

RATES OPTIONS:
  [CODE...]                  Optional jurisdiction codes to filter (e.g. KY IN VA ON CA)
  --country <US|CA>          Filter by country
  --surcharge-only           Show only non-offsettable surcharge states (KY, IN, VA)
  --fuel-type <type>         diesel | gasoline | biodiesel | cng | lng (default: diesel)

EXAMPLES:
  ifta-fuel-tax calc samples/q4_2026_otr_fleet.json
  ifta-fuel-tax calc samples/q4_2026_otr_fleet.json --format json -o out/q4_2026_return.json
  ifta-fuel-tax audit --eld samples/eld_mileage_q4_2026.csv --fuel samples/fuel_card_q4_2026.csv
  ifta-fuel-tax fuel-stop PA:3.89 OH:3.65 IN:3.79 IL:3.94 --fill-gallons 150
  ifta-fuel-tax fuel-stop MI:3.76 ON:1.72cad/L NY:4.02 --fill-gallons 200
  ifta-fuel-tax rates --surcharge-only`);
}

function parseFlags(argv) {
  const flags = {};
  const positionals = [];
  for (let i = 0; i < argv.length; i += 1) {
    const token = argv[i];
    if (token === '-h' || token === '--help') {
      flags.help = true;
    } else if (token === '-v' || token === '--version') {
      flags.version = true;
    } else if (token === '-o' || token === '--output') {
      flags.output = argv[++i];
    } else if (token.startsWith('--no-')) {
      flags[token.slice(5)] = false;
    } else if (token.startsWith('--')) {
      const eqIdx = token.indexOf('=');
      if (eqIdx !== -1) {
        const key = token.slice(2, eqIdx);
        const val = token.slice(eqIdx + 1);
        appendFlag(flags, key, val);
      } else {
        const key = token.slice(2);
        const next = argv[i + 1];
        if (next === undefined || next.startsWith('--')) {
          flags[key] = true;
        } else {
          appendFlag(flags, key, next);
          i += 1;
        }
      }
    } else {
      positionals.push(token);
    }
  }
  return { flags, positionals };
}

function appendFlag(flags, key, value) {
  if (key === 'stop') {
    if (!Array.isArray(flags.stop)) flags.stop = [];
    flags.stop.push(value);
  } else {
    flags[key] = value;
  }
}

function num(val, fallback) {
  if (val === undefined) return fallback;
  const parsed = Number(val);
  if (!Number.isFinite(parsed)) {
    throw new RangeError(`Expected numeric value, got "${val}".`);
  }
  return parsed;
}

function emitOutput(data, markdownFormatter, flags) {
  const format = String(flags.format || 'markdown').toLowerCase();
  if (format !== 'json' && format !== 'markdown') {
    throw new RangeError(`Invalid --format "${format}". Expected "markdown" or "json".`);
  }
  const rendered = format === 'json' ? `${JSON.stringify(data, null, 2)}\n` : `${markdownFormatter(data)}\n`;
  if (flags.output) {
    const outPath = path.resolve(flags.output);
    fs.mkdirSync(path.dirname(outPath), { recursive: true });
    fs.writeFileSync(outPath, rendered, 'utf8');
  } else {
    process.stdout.write(rendered);
  }
}

export function runCli(argv = process.argv.slice(2)) {
  if (argv.length === 0 || argv[0] === '-h' || argv[0] === '--help' || argv[0] === 'help') {
    printHelp();
    return 0;
  }
  if (argv[0] === '-v' || argv[0] === '--version') {
    console.log(VERSION);
    return 0;
  }

  const command = argv[0].toLowerCase();
  const { flags, positionals } = parseFlags(argv.slice(1));
  if (flags.help) {
    printHelp();
    return 0;
  }

  try {
    if (command === 'calc') {
      const inputPath = positionals[0] || flags.input;
      if (!inputPath) {
        throw new Error('Missing JSON input file path. Example: ifta-fuel-tax calc samples/q4_2026_otr_fleet.json');
      }
      const raw = fs.readFileSync(path.resolve(inputPath), 'utf8');
      const payload = JSON.parse(raw);

      const targetProfile = payload.profile && typeof payload.profile === 'object' ? payload.profile : payload;
      if (flags.fuel || flags['fuel-type']) targetProfile.fuelType = flags.fuel || flags['fuel-type'];
      if (flags.rounding) targetProfile.roundingMode = flags.rounding;
      if (flags['distance-unit']) targetProfile.distanceUnit = flags['distance-unit'];
      if (flags['volume-unit']) targetProfile.volumeUnit = flags['volume-unit'];
      if (flags['months-late'] !== undefined) targetProfile.monthsLate = num(flags['months-late']);

      const res = calcIftaReturn(payload);
      emitOutput(res, formatIftaReturnMarkdown, flags);
      return 0;
    }

    if (command === 'audit') {
      const eldPath = flags.eld || positionals[0];
      const fuelPath = flags.fuel || positionals[1];
      if (!eldPath && !fuelPath) {
        throw new Error(
          'Missing CSV inputs. Example: ifta-fuel-tax audit --eld samples/eld_mileage_q4_2026.csv --fuel samples/fuel_card_q4_2026.csv'
        );
      }

      const eldCsv = eldPath ? fs.readFileSync(path.resolve(eldPath), 'utf8') : '';
      const fuelCsv = fuelPath ? fs.readFileSync(path.resolve(fuelPath), 'utf8') : '';

      const res = auditIftaCsvs({
        eldCsv,
        fuelCsv,
        eldFileName: eldPath ? path.basename(eldPath) : '',
        fuelFileName: fuelPath ? path.basename(fuelPath) : '',
        unit: flags.unit || 'ALL',
        distanceUnit: flags['distance-unit'] || null,
        volumeUnit: flags['volume-unit'] || null,
        minMpg: num(flags['min-mpg'], 3.5),
        maxMpg: num(flags['max-mpg'], 11.5),
      });
      emitOutput(res, formatAuditMarkdown, flags);
      return 0;
    }

    if (command === 'fuel-stop') {
      const specs = [...positionals, ...(Array.isArray(flags.stop) ? flags.stop : [])];
      if (specs.length < 2) {
        throw new Error(
          'Provide at least 2 candidate stops. Example: ifta-fuel-tax fuel-stop PA:3.89 OH:3.65 IN:3.79 IL:3.94'
        );
      }
      const stops = specs.map((spec) => parseFuelStopSpec(spec));
      const res = compareFuelStops({
        stops,
        fuelType: flags['fuel-type'] || flags.fuel || 'diesel',
        fillGallons: num(flags['fill-gallons'] ?? flags.gallons, 150),
      });
      emitOutput(res, formatFuelStopMarkdown, flags);
      return 0;
    }

    if (command === 'rates') {
      const fuelType = String(flags['fuel-type'] || flags.fuel || 'diesel').toLowerCase();
      let list = [...JURISDICTIONS];

      if (positionals.length > 0) {
        list = positionals.map((token) => {
          const code = normalizeJurisdictionCode(token);
          if (!code || !JURISDICTION_BY_CODE[code]) {
            throw new RangeError(`Unrecognized IFTA jurisdiction "${token}".`);
          }
          return JURISDICTION_BY_CODE[code];
        });
      }
      if (flags.country) {
        const c = String(flags.country).toUpperCase();
        if (c !== 'US' && c !== 'CA') {
          throw new RangeError(`Invalid --country "${flags.country}". Expected "US" or "CA".`);
        }
        list = list.filter((j) => j.country === c);
      }
      if (flags['surcharge-only']) {
        list = list.filter((j) => SURCHARGE_CODES.includes(j.code));
      }

      emitOutput(list, (items) => formatRatesMarkdown(items, fuelType), flags);
      return 0;
    }

    throw new Error(`Unknown command "${command}". Run "ifta-fuel-tax --help" for usage.`);
  } catch (err) {
    console.error(`Error: ${err.message}`);
    return 1;
  }
}

const isDirectRun =
  process.argv[1] && path.resolve(process.argv[1]) === path.resolve(new URL(import.meta.url).pathname);
if (isDirectRun) {
  process.exitCode = runCli();
}
