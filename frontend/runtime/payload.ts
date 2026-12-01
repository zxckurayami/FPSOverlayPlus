// Millennium may decode a JSON-looking Lua string before delivering its FFI result.
export function payload<T = unknown>(value: unknown): T {
  return (typeof value === 'string' ? JSON.parse(value) : value) as T;
}
