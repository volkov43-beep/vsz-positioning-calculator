import { describe, expect, it, vi } from "vitest";
import { canonicalFileJson, encodeJsonBytes, FILE_LIMITS, fileContentDigest, parseJsonBytes } from "../../src/storage/json";
import { counter, id, list, object, oneOf, string } from "../../src/storage/validation";

const bytes = (s: string) => new TextEncoder().encode(s);
const parse = (s: string) => parseJsonBytes(bytes(s));
const structure = expect.objectContaining({ code: "FILE_STRUCTURE" });
const resource = expect.objectContaining({ code: "FILE_RESOURCE_LIMIT" });

describe("bounded UTF-8 file reader", () => {
  it("reads UTF-8, optional initial BOM, escaped delimiters and paired surrogate escapes", () => {
    const source = '\uFEFF\r\n {"' + '📐' + '" : ["\\uD83D\\uDCD0", "a\\\"b\\\\c",true, false, null]}\t';
    expect(parse(source)).toEqual({ "📐": ["📐", 'a"b\\c', true, false, null] });
  });
  it("rejects malformed UTF-8 before parsing", () => {
    expect(() => parseJsonBytes(Uint8Array.of(34, 0xc3, 0x28, 34))).toThrowError(structure);
  });
  it.each(["", '{"a":[1,]}', '{"a":1,}', '["\\q"]', '"x\n"', '{"a":0}{}', "{a:1}", "[01]", "NaN", "/*x*/null" ])("rejects damaged syntax %j", s => {
    expect(() => parse(s)).toThrowError(structure);
  });
  it.each([
    '{"a":[{"same":0,"same":1}]}', '{"key":1,"k\\u0065y":1}',
    '{"\\uD83D\\uDCD0":1,"📐":2}', '{"a":{"__pro\\u0074o__":{}}}',
    '{"prototype":0}', '{"a":[{"constructor":null}]}',
    '"\\udead"', '{"\\ud800":0}', '"\\ufdd0"', '"\\ud83f\\udfff"',
  ])("rejects ambiguous members, reserved keys or non-interoperable Unicode (%j)", s => {
    expect(() => parse(s)).toThrowError(structure);
  });
  it("does not merge Unicode equivalent keys or confuse inherited names with data", () => {
    const v = parse('{"hasOwnProperty":1,"toString":2,"é":3,"e\\u0301":4}');
    expect(v).toStrictEqual({ hasOwnProperty: 1, toString: 2, "é": 3, "e\u0301": 4 });
    expect(parseJsonBytes(encodeJsonBytes(v))).toStrictEqual(v);
  });
  it("recognizes exact safe counters regardless of integer spelling", () => {
    expect(parse("[1e0,0.0100e2,-12.300e1,0E3000,90071992547409910e-1]"))
      .toEqual([1, 1, -123, 0, Number.MAX_SAFE_INTEGER]);
    for (const token of ["1.00000000000000000001", "1e-999", "1e999", "9007199254740992", "1.5"]) {
      expect(() => parse(token)).toThrowError(structure);
    }
  });
  it("enforces file, depth, token and decoded string limits independently", () => {
    expect(() => parseJsonBytes(new Uint8Array(FILE_LIMITS.bytes + 1))).toThrowError(resource);
    const depth = (layers: number) => "[".repeat(layers) + "0" + "]".repeat(layers);
    expect(() => parse(depth(FILE_LIMITS.depth - 1))).not.toThrow();
    expect(() => parse(depth(FILE_LIMITS.depth))).toThrowError(resource);
    expect(() => parse("1".repeat(FILE_LIMITS.numberCharacters + 1))).toThrowError(resource);
    expect(() => parse('"' + "a".repeat(FILE_LIMITS.stringUnits + 1) + '"')).toThrowError(resource);
  });
  it("limits the total number of JSON values, independently of depth or bytes", () => {
    expect(() => parse("[" + "null,".repeat(FILE_LIMITS.values - 1) + "null]")).toThrowError(resource);
  });
});

describe("canonical wire format", () => {
  const sample = {
    payload: { "😀": "\n", "é": "e\u0301", raw: "−0,00100", A: [0, 1] },
    format: "vsz-trial", formatVersion: "1.0",
  };
  it("matches an independent UTF-8 SHA-256 vector across order and whitespace", async () => {
    const expected = "ea50982da306ffc9bb6209e0696cfca4b6dc717739a75a85aa250fb5d1e5a90e";
    expect(await fileContentDigest(sample)).toBe(expected);
    await expect(fileContentDigest({ ...sample, integrity: {} })).rejects.toMatchObject({ code: "FILE_STRUCTURE" });
    expect(await fileContentDigest(parse(JSON.stringify(sample, null, 4)))).toBe(expected);
    expect(await fileContentDigest({ ...sample, payload: { ...sample.payload, raw: "-0,00100" } })).not.toBe(expected);
    expect(await fileContentDigest({ ...sample, payload: { ...sample.payload, "é": "é" } })).not.toBe(expected);
  });
  it("accepts a 2048-position draft matrix and a 4096-character primary input", () => {
    const raw = "0." + "0".repeat(4094);
    const rows = Array.from({ length: 2048 }, (_, i) => ({
      positionId: "p" + i, observations: Array.from({ length: 10 }, (_, j) => j || i ? "" : raw),
    }));
    expect(parseJsonBytes(encodeJsonBytes(rows))).toEqual(rows);
  });
  it("refuses cycles and JS-only values or members without running an accessor", () => {
    const cyclic: unknown[] = []; cyclic.push(cyclic);
    const getter = vi.fn(() => 1);
    for (const value of [
      cyclic, NaN, Infinity, undefined, 1n, 1.5, new Date(), Array(3), new (class extends Array {})(),
      Object.defineProperty({}, "raw", { enumerable: true, get: getter }),
      { [Symbol("unknown")]: true }, Object.create(null), JSON.parse('{"constructor":1}'),
      "\uD800", "\uFFFF",
    ]) {
      expect(() => canonicalFileJson(value)).toThrowError(structure);
    }
    expect(getter).not.toHaveBeenCalled();
  });
  it("applies the output byte budget to repeated references before full canonical serialization", () => {
    const block = "a".repeat(FILE_LIMITS.stringUnits);
    const value = Array(FILE_LIMITS.bytes / block.length).fill(block);
    expect(() => canonicalFileJson(value)).toThrowError(resource);
  });
  it("distinguishes unavailable hashing from an integrity mismatch", async () => {
    vi.stubGlobal("crypto", undefined);
    try {
      await expect(fileContentDigest(sample)).rejects.toMatchObject({ code: "DIGEST_UNAVAILABLE" });
    } finally {
      vi.unstubAllGlobals();
    }
  });
});

describe("closed field schema", () => {
  it("requires own keys, exact types, safe counters and supported enum members", () => {
    expect(object({ a: 1 }, "$", ["a"], ["b"])).toEqual({ a: 1 });
    for (const validate of [
      () => object({}, "$", ["toString"]), () => object({ a: 1, c: 2 }, "$", ["a"]),
      () => list({}, "$"), () => string(1, "$"), () => id(" ", "$"),
      () => counter(-1, "$"), () => counter(Number.MAX_SAFE_INTEGER + 1, "$"),
      () => oneOf("other", "$", ["known"]),
    ]) expect(validate).toThrowError(structure);
  });
});
