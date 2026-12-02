export type FileErrorCode =
  | "FILE_STRUCTURE"
  | "FILE_RESOURCE_LIMIT"
  | "FILE_VERSION"
  | "FILE_INTEGRITY"
  | "DIGEST_UNAVAILABLE";

/** Paths identify a file field, or a UTF-16 offset for a lexical error. */
export class FileValidationError extends Error {
  constructor(readonly code: FileErrorCode, readonly path: string, detail: string) {
    super(path + " — " + detail);
    this.name = "FileValidationError";
  }
}

export function fail(path: string, detail: string, code: FileErrorCode = "FILE_STRUCTURE"): never {
  throw new FileValidationError(code, path, detail);
}

export function object(
  value: unknown, path: string, requiredKeys: readonly string[], optionalKeys: readonly string[] = [],
): Record<string, unknown> {
  if (!value || typeof value !== "object" || Object.getPrototypeOf(value) !== Object.prototype)
    fail(path, "ожидается объект");
  const allowed = new Set([...requiredKeys, ...optionalKeys]);
  for (const key of Object.keys(value))
    if (!allowed.has(key)) fail(path, "неподдерживаемое поле");
  for (const key of requiredKeys)
    if (!Object.hasOwn(value, key)) fail(path + "." + key, "обязательное поле отсутствует");
  return value as Record<string, unknown>;
}

export function list(value: unknown, path: string): unknown[] {
  if (!Array.isArray(value)) fail(path, "ожидается массив");
  return value;
}

export function string(value: unknown, path: string): string {
  if (typeof value !== "string") fail(path, "ожидается строка");
  return value;
}

export function id(value: unknown, path: string): string {
  const result = string(value, path);
  if (!result.trim()) fail(path, "пустой идентификатор");
  return result;
}

export function counter(value: unknown, path: string): number {
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value < 0)
    fail(path, "ожидается безопасное целое от нуля");
  return value;
}

export function oneOf<const T extends string>(value: unknown, path: string, allowed: readonly T[]): T {
  if (typeof value !== "string" || !allowed.includes(value as T)) fail(path, "неподдерживаемое значение");
  return value as T;
}
