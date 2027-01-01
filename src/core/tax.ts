/** Bill arithmetic. Whole paise in, whole paise out; the parts always add up to the total. */
export interface BillInput {
  lines: { gross: number; gstBp: number }[];
  discountType: 'amount' | 'percent';
  /** Paise, or hundredths of a percent. */
  discountValue: number;
  chargeTax: boolean;
  pricesIncludeTax: boolean;
  roundToRupee: boolean;
}
export interface TaxRate { gstBp: number; taxable: number; cgst: number; sgst: number }
export interface Bill {
  subtotal: number; discount: number; taxable: number; cgst: number; sgst: number; roundOff: number; total: number;
  lineTaxable: number[]; rates: TaxRate[];
}

/** Splits a whole amount by weight without losing a paisa. */
export function allocate(total: number, weights: number[]): number[] {
  const sum = weights.reduce((a, b) => a + b, 0);
  if (!sum) return weights.map(() => 0);
  const exact = weights.map((w) => (total * w) / sum);
  const parts = exact.map(Math.floor);
  let left = total - parts.reduce((a, b) => a + b, 0);
  for (const { i } of exact.map((x, i) => ({ i, rest: x - Math.floor(x) })).sort((a, b) => b.rest - a.rest)) {
    if (left-- <= 0) break;
    parts[i]!++;
  }
  return parts;
}

export function computeBill(b: BillInput): Bill {
  const subtotal = b.lines.reduce((s, l) => s + l.gross, 0);
  const wanted = b.discountType === 'percent' ? Math.round((subtotal * b.discountValue) / 10_000) : b.discountValue;
  const discount = Math.min(Math.max(wanted, 0), subtotal);
  const cuts = allocate(discount, b.lines.map((l) => l.gross));
  const nets = b.lines.map((l, i) => l.gross - cuts[i]!);
  const lineTaxable = [...nets];
  const rates: TaxRate[] = [];

  if (b.chargeTax) {
    for (const gstBp of [...new Set(b.lines.map((l) => l.gstBp))].sort((x, y) => x - y)) {
      const at = b.lines.flatMap((l, i) => (l.gstBp === gstBp ? [i] : []));
      const net = at.reduce((s, i) => s + nets[i]!, 0);
      // CGST and SGST are equal halves, each rounded on the total for the rate.
      const half = b.pricesIncludeTax ? Math.round((net * gstBp) / (2 * (10_000 + gstBp))) : Math.round((net * gstBp) / 20_000);
      const taxable = b.pricesIncludeTax ? net - 2 * half : net;
      allocate(taxable, at.map((i) => nets[i]!)).forEach((v, k) => { lineTaxable[at[k]!] = v; });
      rates.push({ gstBp, taxable, cgst: half, sgst: half });
    }
  }
  const taxable = lineTaxable.reduce((a, x) => a + x, 0);
  const tax = rates.reduce((s, r) => s + r.cgst, 0);
  const exact = taxable + 2 * tax;
  const total = b.roundToRupee ? Math.round(exact / 100) * 100 : exact;
  return { subtotal, discount, taxable, cgst: tax, sgst: tax, roundOff: total - exact, total, lineTaxable, rates };
}

/** Indian financial year of a day, for example "2627" for 1 April 2026 to 31 March 2027. */
export function financialYear(day: string): string {
  const [y, m] = day.split('-').map(Number);
  const start = m! >= 4 ? y! : y! - 1;
  return `${String(start).slice(2)}${String(start + 1).slice(2)}`;
}
