import { checkAxisInputs, type AxisInputs, type AxisResult } from "../core/axis";
import { axisFields } from "../core/aggregate";
import { CoreIssue, type Address } from "../core/diagnostics";
import { canonicalSnapshot } from "../core/snapshot";
import { extremaDirections, positionFields, seriesFields } from "./runsFields";
import { fail, id, list, object, oneOf, string } from "./validation";

type Failure = Exclude<AxisResult, { state: "research-computed" }>;

function resultAddress(value: unknown, inputs: AxisInputs, path: string): Address {
  const a = object(value, path, ["field"], ["positionId", "direction"]);
  const result: Address = { field: id(a.field, path + ".field") };
  if (Object.hasOwn(a, "positionId")) {
    result.positionId = id(a.positionId, path + ".positionId");
    if (!inputs.positions.some(p => p.positionId === result.positionId)) fail(path, "Ссылка на неизвестную позицию.");
  }
  if (Object.hasOwn(a, "direction")) {
    result.direction = oneOf(a.direction, path + ".direction", ["up", "down"]);
    if (result.positionId === undefined) fail(path, "У направления отсутствует позиция.");
  }
  const allowed: readonly string[] = !result.positionId ? axisFields
    : result.direction ? [...seriesFields, "activeCandidates"] : [...positionFields, ...Object.keys(extremaDirections)];
  if (!allowed.includes(result.field)) fail(path + ".field", "Неизвестное поле диагностического адреса.");
  return result;
}

// Only these three kinds of refusal occur after axis-demo-1 has passed the input gate.
// Reconstruct the trusted vocabulary/actions without rerunning expensive arithmetic on an imported file.
function computationalIssue(value: unknown, inputs: AxisInputs, path: string): CoreIssue {
  const d = object(value, path, ["diagnosticId", "runId", "code", "category", "severity", "stage", "reason", "field",
    "message", "action", "evidence", "effects"]);
  const field = resultAddress(d.field, inputs, path + ".field");
  const at = path + ".evidence";
  const stage = oneOf(d.stage, path + ".stage", ["representation", "rounding", "resource"]);
  if (stage === "representation") {
    const e = object(d.evidence, at, ["represented", "sourceWasNonzero"]);
    if (e.represented !== "0" || e.sourceWasNonzero !== true) fail(at, "Некорректный признак потери значения.");
    const message = field.positionId
      ? "Ненулевая характеристика исходных десятичных данных исчезла при представлении входов."
      : "Ненулевая осевая характеристика исходных данных исчезла при представлении входов.";
    return new CoreIssue(stage, "derived-nonzero-to-zero", message, field, { represented: "0", sourceWasNonzero: true });
  }
  if (stage === "rounding") {
    const reason = oneOf(d.reason, path + ".reason", ["output-overflow", "output-nonzero-to-zero", "output-subnormal"]);
    const e = object(d.evidence, at, ["bits", "exactZero"]);
    const bits = string(e.bits, at + ".bits");
    if (!/^[0-9a-f]{16}$/.test(bits) || e.exactZero !== false) fail(at, "Некорректные сведения об округлении.");
    // Strip the sign before comparing the stored absolute bit pattern with the named outcome.
    const magnitude = BigInt("0x" + bits) & ((1n << 63n) - 1n);
    const infinity = 0x7ff0000000000000n;
    const minNormal = 0x0010000000000000n;
    if ((reason === "output-overflow" && magnitude !== infinity) ||
        (reason === "output-nonzero-to-zero" && magnitude !== 0n) ||
        (reason === "output-subnormal" && (magnitude === 0n || magnitude >= minNormal)))
      fail(at + ".bits", "Битовое свидетельство расходится с причиной отказа.");
    return new CoreIssue(stage, reason, "Поле выходит за поддерживаемый диапазон результата.", field, { bits, exactZero: false });
  }
  const e = object(d.evidence, at, ["operation", "precisionBits"]);
  const operation = oneOf(e.operation, at + ".operation", ["order", "round"]);
  const precisionBits = [128, 256, 512, 1024];
  return new CoreIssue(stage, "certificate-resource-limit", "Сертификат не получен в пределах 1024 бит.",
    field, { operation, precisionBits });
}

/** Verify the full diagnostic, including advice text. Neither imported text nor its checksum grants a review status. */
export function readDiagnostics(value: unknown, runId: string, state: Failure["state"], inputStatus: Failure["inputStatus"],
    inputs: AxisInputs, path: string): Failure["errors"] {
  const diagnostics = list(value, path);
  if (diagnostics.length !== 1) fail(path, "Версия axis-demo-1 возвращает одну диагностику отказа.");
  const gate = checkAxisInputs(inputs);
  const issue = gate.valid ? computationalIssue(diagnostics[0], inputs, path + "[0]") : gate.issue;
  const expectedStatus = gate.valid ? "valid" : issue.stage === "parse" ? "invalid" :
    issue.code === "AXIS_EMPTY" ? "empty" : "unconfirmed";
  const expected = issue.diagnostic(runId);
  if (inputStatus !== expectedStatus || (state === "notStarted") !== (issue.stage === "parse") ||
      canonicalSnapshot(diagnostics[0]) !== canonicalSnapshot(expected))
    fail(path, "Причина, состояние или текст диагностики расходятся с поддержанным профилем.");
  return [expected];
}
