import { expect, it } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { calculateAxis } from "../../../src/core/axis";
import { prepareReport } from "../../../src/reporting/snapshot";
import { restoreTrial } from "../../../src/storage/trial";
import { applyReading, revision, type FormContext } from "../../../src/web/ux03gData";
import { Explain } from "../../../src/web/ux03gResults/Explain";
import { saved } from "../../excel/horizontal/fixture";

it("shows the original target, achieved position and deviation for the selected repeat", async () => {
  let c: FormContext = restoreTrial(await saved("achieved", ["0", "190", "460", "640", "995.25"]));
  for (const { positionId, targetMm } of c.request.inputs.positions) {
    for (const direction of ["down", "up"] as const) {
      for (let repeat = 1; repeat <= 5; repeat++) {
        const raw = direction === "down" && repeat === 3 && targetMm === "995.25" ? "995,24990" : targetMm;
        const outcome = applyReading(c, { trialId: c.record.trialId, revision: revision(c),
          entryMode: "achieved", sourceUnit: "mm", direction, positionId, targetMm, repeat, raw });
        if (outcome.state !== "applied") throw Error(outcome.message);
        c = outcome.next;
      }
    }
  }
  const req = { ...c.request, runId: crypto.randomUUID() };
  const snapshot = await prepareReport(c.record, req, await calculateAxis(req), c.planning, () => true);
  if (!snapshot) throw Error("Expected a current report");
  const row = snapshot.rows[4];
  const html = renderToStaticMarkup(<Explain snapshot={snapshot} selected={row.stats.positionId} row={row}
    select={() => {}} field="B" exact change={() => {}} />);
  expect(html).toContain("№ 5 · 995.25 мм</option>");
  expect(html).toContain("№ 3 · (995,24990 мм − 995.25 мм) × 1 000 → −0,1 мкм");
  expect(html.match(/995,24990/g)).toHaveLength(1);
});
