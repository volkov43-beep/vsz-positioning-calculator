import blankUrl from "../../../docs/excel-01a/templates/VSZ_Шаблон_испытания.xlsx?url&inline";

/** Vite embeds the signed-off form in the worker, including for file:// with connect-src 'none'. */
export function layoutBytes() {
  return Uint8Array.from(atob(blankUrl.slice(blankUrl.indexOf(",") + 1)), (c) => c.charCodeAt(0));
}
