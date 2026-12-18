import { CoreIssue, invalid, type Address } from "../diagnostics";
import { Q } from "../rational";
import type { Unit } from "./types";

const limit = 4096;
const numberPattern = /^([+-]?)(\d+(?:\.\d+)?|\.\d+)(?:[eE]([+-]?\d+))?$/;
const dmsPattern = /^([+-]?)(\d+)\s*°\s*(\d+)\s*[′']\s*(\d+(?:\.\d+)?|\.\d+)\s*[″"]$/;
const sixty = new Q(60n);
const turnScale = new Q(3600n);

function resource(address: Address): never {
  throw new CoreIssue("resource", "decimal-resource-limit",
    "Лимит исходной записи и модуля десятичного порядка — 4 096.", address);
}

function readDecimal(text: string, address: Address): Q {
  const match = numberPattern.exec(text);
  if (!match) invalid(address, "MODE_NUMBER", "Нужно конечное десятичное число без группировки разрядов.");
  const [, sign, mantissa, exponent = "0"] = match;
  const exp = Number(exponent);
  if (Math.abs(exp) > limit) resource(address);
  const power = exp - (mantissa.split(".")[1]?.length ?? 0);
  const n = BigInt(mantissa.replace(".", "")) * (sign === "-" ? -1n : 1n);
  return power < 0 ? new Q(n, 10n ** BigInt(-power)) : new Q(n * 10n ** BigInt(power));
}

/** Exact quantity in the stated unit. DMS has a single leading sign. */
export function quantity(raw: string, unit: Unit, address: Address = { field: "value" }): Q {
  if (!["mm", "deg", "um", "arcsec"].includes(unit)) invalid(address, "MODE_UNIT", "Неизвестная единица.");
  if (typeof raw !== "string" || !raw.trim()) invalid(address, "MODE_MISSING", "Заполните значение.");
  if (raw.length > limit) resource(address);
  let text = raw.trim().replaceAll("−", "-").replaceAll(",", ".");
  if (unit === "deg" || unit === "arcsec") {
    const dms = dmsPattern.exec(text);
    if (dms) {
      const [, sign, degrees, minutes, seconds] = dms;
      const s = readDecimal(seconds, address);
      if (BigInt(minutes) >= 60n || s.cmp(sixty) >= 0)
        invalid(address, "MODE_DMS", "Минуты и секунды DMS должны быть от 0 до 60, не включая 60.");
      const total = new Q(BigInt(degrees) * 3600n + BigInt(minutes) * 60n).add(s);
      const signed = sign === "-" ? total.neg() : total;
      return unit === "deg" ? signed.div(turnScale) : signed;
    }
    if (unit === "deg" && text.endsWith("°") || unit === "arcsec" && /[″"]$/.test(text))
      text = text.slice(0, -1).trimEnd();
    if (/[°′'″"]/.test(text)) invalid(address, "MODE_DMS",
      "Сверьте единицу. В DMS нужны целые градусы и минуты, например −0° 10′ 2,5″.");
  }
  return readDecimal(text, address);
}

/** Produce the exact terminating expansion. Never round a recurring DMS fraction to the grid. */
export function decimal(q: Q): string {
  if (q.d === 1n) return q.n.toString();
  // For d = 2^a 5^b, the shortest decimal has max(a,b) places, at most the bit length of d.
  let high = q.d.toString(2).length;
  if (10n ** BigInt(high) % q.d !== 0n)
    throw new RangeError("Дробь не имеет конечной десятичной записи. Проверьте исполнительную сетку.");
  let low = 1;
  while (low < high) {
    const middle = Math.floor((low + high) / 2);
    if (10n ** BigInt(middle) % q.d === 0n) high = middle;
    else low = middle + 1;
  }
  const digits = (q.abs().n * (10n ** BigInt(high) / q.d)).toString().padStart(high + 1, "0");
  return (q.n < 0n ? "-" : "") + digits.slice(0, -high) + "." + digits.slice(-high);
}
