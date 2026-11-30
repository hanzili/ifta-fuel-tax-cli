# ifta-fuel-tax-cli

A zero-dependency Node.js CLI & ESM library (`ifta-fuel-tax`) for trucking fleets, owner-operators, dispatchers, and compliance teams to compute **4Q 2026 IFTA quarterly fuel tax returns**, audit **ELD & fuel-card CSV exports**, and optimize **net-of-tax diesel fuel stops** locally from the terminal or CI pipelines.

> **Prefer a visual browser-local IFTA worksheet, ELD CSV reconciler & printable return packet (zero cloud uploads)?** Use **[IFTASheet (`https://ifta.hanzilla.co`)](https://ifta.hanzilla.co)**.

## What It Calculates & Audits

- **Quarterly IFTA Return (`calc`):**
  - Embedded **4Q 2026** tax rate matrix across all **58 IFTA member jurisdictions** (**48 contiguous US states + 10 Canadian provinces**) for `diesel`, `gasoline`, `biodiesel`, `cng`, and `lng`.
  - **IFTA Rule R1200** Fleet Average MPG rounded to **2 decimal places** (`totalAllMiles / totalAllGallons`), taxable gallons (whole-gallon or 2-decimal mode), net taxable gallons, and base tax due/credit.
  - **Non-offsettable surcharge states (`KY` `$0.102/gal`, `IN` `$0.250/gal`, `VA` `$0.130/gal`):** surcharge applies to *all* taxable gallons consumed in those states and is **never offset** by tax-paid pump fuel purchases.
  - **Official 4Q 2026 US/Canada FX (`1 USD = 1.4023 CAD` | `1 CAD = 0.7131 USD`)** plus automatic `km → miles`, `liters → US gallons`, and `km/L ↔ mi/gal` conversions.
  - Oregon weight-mile rule (`$0.00/gal` diesel tax while still counting OR miles in Fleet Avg MPG), exempt miles, and late filing penalty (`max($50, 10% of net tax due)`) + `1%/mo` interest.
- **ELD & Fuel-Card CSV Audit (`audit`):**
  - Zero-dependency RFC-4180 CSV parser with auto-column mapping for common ELD (Motive, Samsara, Geotab) & fuel-card (Comdata, EFS, WEX, Fleet One) exports, including metric `km` / `liters` headers.
  - Flags **impossible MPG** (`< 3.5` or `> 11.5` MPG), **fuel receipts in 0-mile jurisdictions**, **duplicate receipt/invoice IDs**, **odometer continuity gaps (`> 25 mi`)**, missing receipt dates, and high-mile/zero-fuel states.
- **Net-of-Tax Fuel-Stop Comparison (`fuel-stop`):**
  - Compares candidate stops across US states and Canadian provinces using `Pump Price (USD/gal) - State Base IFTA Rate = True Base Diesel Cost` (supports `CAD/L` shorthand such as `ON:1.72cad/L`).
  - Correctly excludes `KY` / `IN` / `VA` surcharges from retail pump tax deductions because surcharges are not collected at the pump.
- **Rate Table Lookup (`rates`):**
  - Query 4Q 2026 rates by jurisdiction code, country (`US` / `CA`), fuel type, or `--surcharge-only`.

## Quick Usage

Requires Node.js `>= 18.0.0` (no `npm install` needed).

```bash
# 1. Quarterly IFTA return (Markdown or JSON)
node bin/cli.mjs calc samples/q4_2026_otr_fleet.json
node bin/cli.mjs calc samples/q4_2026_otr_fleet.json --format json -o out/q4_2026_return.json

# 2. Audit ELD mileage & fuel-card CSVs for IFTA red flags
node bin/cli.mjs audit --eld samples/eld_mileage_q4_2026.csv --fuel samples/fuel_card_q4_2026.csv

# 3. Compare diesel pump prices net of base IFTA tax (I-80 corridor)
node bin/cli.mjs fuel-stop PA:3.89 OH:3.65 IN:3.79 IL:3.94 --fill-gallons 150

# 4. Cross-border US/Canada fuel-stop comparison (CAD/L auto-converted @ 4Q 2026 FX 0.7131)
node bin/cli.mjs fuel-stop MI:3.76 ON:1.70cad/L NY:4.02 --fill-gallons 200

# 5. Inspect 4Q 2026 surcharge states or Canadian provincial rates
node bin/cli.mjs rates --surcharge-only
node bin/cli.mjs rates --country CA
```

### Sample Output (`calc`)

```markdown
# IFTA Quarterly Fuel Tax Return — 4Q 2026

- **Carrier:** Heartland Linehaul Logistics LLC | **Base:** `OH` | **Fuel:** Special Diesel (ULSD) | **Rounding:** `whole`
- **Fleet Avg MPG:** **6.84 MPG** (2.91 km/L) | **Total Miles:** 28,450 | **Tax-Paid Gal:** 4,159.00
- **4Q 2026 IFTA FX:** `1 USD = 1.4023 CAD` | `1 CAD = 0.7131 USD`

## Jurisdiction Schedule

| Jur | Name | Taxable Mi | Tax-Paid Gal | Taxable Gal | Net Gal | Base Rate | Base Tax | Surcharge | Net Tax Due |
| :---: | --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| `OH` | Ohio | 4,820 | 810.00 | 705 | -105 | $0.4700 | -$49.35 | $0.00 | **-$49.35** |
| `IN` | Indiana | 3,460 | 420.00 | 506 | 86 | $0.3600 | +$30.96 | $126.50 ($0.250) | **+$157.46** |
| `KY` | Kentucky | 2,940 | 390.00 | 430 | 40 | $0.2160 | +$8.64 | $43.86 ($0.102) | **+$52.50** |
| `IL` | Illinois | 2,680 | 485.00 | 392 | -93 | $0.7790 | -$72.45 | $0.00 | **-$72.45** |
| `MI` | Michigan | 2,150 | 340.00 | 314 | -26 | $0.4940 | -$12.84 | $0.00 | **-$12.84** |
| `PA` | Pennsylvania | 2,490 | 455.00 | 364 | -91 | $0.7410 | -$67.43 | $0.00 | **-$67.43** |
| `TN` | Tennessee | 2,310 | 315.00 | 338 | 23 | $0.2700 | +$6.21 | $0.00 | **+$6.21** |
| `GA` | Georgia | 2,190 | 280.00 | 320 | 40 | $0.3720 | +$14.88 | $0.00 | **+$14.88** |
| `NC` | North Carolina | 1,640 | 225.00 | 240 | 15 | $0.4050 | +$6.08 | $0.00 | **+$6.08** |
| `VA` | Virginia | 1,420 | 150.00 | 208 | 58 | $0.3180 | +$18.44 | $27.04 ($0.130) | **+$45.48** |
| `MO` | Missouri | 1,210 | 134.00 | 177 | 43 | $0.2950 | +$12.68 | $0.00 | **+$12.68** |
| `ON` | Ontario | 1,140 | 155.00 | 167 | 12 | $0.8201 | +$9.84 | $0.00 | **+$9.84** |

## Return Summary

| Line | Amount |
| --- | ---: |
| Total Taxable Gallons | 4,161.00 gal |
| Total Base Tax Due / (Credit) | -$94.34 |
| Non-Offsettable Surcharges (KY / IN / VA) | +$197.40 |
| **NET IFTA TAX DUE / (CREDIT) (USD)** | **+$103.06** |
| Equivalent in CAD (@ 1.4023) | +CA$144.52 |
```

### Sample Output (`fuel-stop`)

```markdown
# IFTA Net-of-Tax Fuel-Stop Comparison

- **Formula:** `Pump Price (USD/gal) - State Base IFTA Rate = True Base Cost`
- **Fuel:** `diesel` | **Fill Volume:** 150 gal | **Best Stop:** **PA (Pennsylvania)** at **$3.149/gal**

| Rank | Jur | Name | Pump Price | Base IFTA Tax | True Base Cost | Delta vs Best | Per Fill Delta |
| :---: | :---: | --- | ---: | ---: | ---: | ---: | ---: |
| #1 | `PA` | Pennsylvania | $3.890 | -$0.7410 | **$3.149** | **BEST** | $0.00 |
| #2 | `IL` | Illinois | $3.940 | -$0.7790 | **$3.161** | +$0.012/gal | +$1.80 |
| #3 | `OH` | Ohio | $3.650 | -$0.4700 | **$3.180** | +$0.031/gal | +$4.65 |
| #4 | `IN` | Indiana | $3.790 | -$0.3600 | **$3.430** | +$0.281/gal | +$42.15 |

- **Spread (Best vs Worst):** `$0.281/gal` -> **$42.15 saved per 150-gal fill** ($5,620.00/yr @ 20,000 gal).
```

## Formulas Reference

| Calculation | Formula |
| --- | --- |
| Fleet Average MPG (IFTA R1200) | $\text{MPG} = \text{round}_2\!\left(\frac{\text{Total All Miles}}{\text{Total All Gallons}}\right)$ |
| Taxable Gallons | $\text{TaxableGal}_j = \frac{\text{TotalMiles}_j - \text{ExemptMiles}_j}{\text{MPG}}$ |
| Net Taxable Gallons | $\text{NetGal}_j = \text{TaxableGal}_j - \text{TaxPaidGal}_j$ |
| Base Tax Due / (Credit) | $\text{BaseTax}_j = \text{NetGal}_j \times \text{BaseRate}_j$ |
| Surcharge Tax (`KY`, `IN`, `VA`) | $\text{Surcharge}_j = \text{TaxableGal}_j \times \text{SurchargeRate}_j$ *(never offset by pump fuel)* |
| Canadian Province Rate (4Q 2026) | $\text{USD/gal} = \text{CAD/L} \times 3.78541 \times 0.7131$ |
| Metric Economy (`km/L → MPG`) | $\text{MPG} = \text{km/L} \times \frac{3.78541}{1.60934}$ |
| True Base Diesel Cost | $\text{TrueBase} = \text{PumpPrice}_{\text{USD/gal}} - \text{BaseIftaRate}_j$ |

## Programmatic Library API

```js
import {
  IFTA_FX_Q4_2026,
  JURISDICTIONS,
  calcIftaReturn,
  auditIftaCsvs,
  compareFuelStops,
} from './src/index.mjs';

const summary = calcIftaReturn({
  fuelType: 'diesel',
  roundingMode: 'whole',
  rows: [
    { code: 'OH', totalMiles: 4820, taxPaidGallons: 810 },
    { code: 'IN', totalMiles: 3460, taxPaidGallons: 420 },
    { code: 'KY', totalMiles: 2940, taxPaidGallons: 390 },
    { code: 'ON', totalMiles: 1140, taxPaidGallons: 155 },
  ],
});

const comparison = compareFuelStops({
  fillGallons: 150,
  stops: [
    { code: 'PA', pumpPrice: 3.89 },
    { code: 'OH', pumpPrice: 3.65 },
    { code: 'IN', pumpPrice: 3.79 },
  ],
});
```

## Running Tests

```bash
npm test
# or
node --test
```

## License

MIT — see [LICENSE](LICENSE).
