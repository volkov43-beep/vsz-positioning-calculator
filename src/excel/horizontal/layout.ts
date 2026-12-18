import { mm, pair, type Mode } from "./plan";

export const caption = (mode: Mode) => mode === "achieved" ? "Достигнутая позиция, мм" : "Отклонение, мкм";
export const labels = ["Номер позиции", "Цель, мм", "Направление подхода"];
export const hints = (mode: Mode) => [
  mode === "achieved" ? "В синие ячейки вводите достигнутые позиции в мм." : "В синие ячейки вводите отклонения в мкм.",
  "Заполняйте пары слева направо. Сначала ↓, затем ↑.",
  "Нет измерения — оставьте поле пустым. Ноль учитывается.",
  mode === "achieved" ? "Внизу показана разность с целью в мкм. Вручную её не меняйте." :
    "Цели взяты из сохранённого плана. Для новых целей скачайте другой бланк.",
];
export function blocks(count: number, shift: number) {
  const spans = [1, 2, 3].map(r => "A" + (r + shift) + ":B" + (r + shift));
  spans.push("A" + (4 + shift) + ":A" + (8 + shift));
  for (let i = 0; i < count; i++) {
    const [a, b] = pair(i);
    for (const r of [1 + shift, 2 + shift]) spans.push(a + r + ":" + b + r);
  }
  return spans;
}
// Keep target text exact across locales. Excel arithmetic here is illustrative only.
export const displayTarget = (target: string) => mm(target).normalized.replace(".", ",");
export const mirror = (a: string) => 'IF(ISBLANK(' + a + '2),"",' + a + '2)';
export function formula(at: string, base: string) {
  const target = base + "$2";
  const numeric = (ref: string) =>
    'IF(ISNUMBER(' + ref + '),' + ref + ',VALUE(SUBSTITUTE(SUBSTITUTE(SUBSTITUTE(' + ref + ',"−","-"),",","."),".",MID(1/2,2,1))))';
  return 'IF(OR(ISBLANK(' + at + '),ISBLANK(' + target + ')),"",IFERROR((' +
    numeric(at) + '-' + numeric(target) + ')*1000,""))';
}
