export function canonicalJson(value: unknown, seen = new Set<object>()): string {
  if (value === null) return 'null';
  switch (typeof value) {
    case 'boolean':
      return value ? 'true' : 'false';
    case 'number':
      if (!Number.isFinite(value)) throw new Error('canonical JSON rejects non-finite numbers');
      return JSON.stringify(value);
    case 'string':
      return JSON.stringify(value);
    case 'object': {
      if (seen.has(value)) throw new Error('canonical JSON rejects cycles');
      seen.add(value);
      try {
        if (Array.isArray(value)) return `[${value.map((item) => canonicalJson(item, seen)).join(',')}]`;
        const record = value as Record<string, unknown>;
        const parts = Object.keys(record).sort().map((key) => {
          if (record[key] === undefined) throw new Error(`canonical JSON rejects undefined field ${key}`);
          return `${JSON.stringify(key)}:${canonicalJson(record[key], seen)}`;
        });
        return `{${parts.join(',')}}`;
      } finally {
        seen.delete(value);
      }
    }
    default:
      throw new Error(`canonical JSON rejects ${typeof value}`);
  }
}
