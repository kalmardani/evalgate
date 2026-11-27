// A documented subset of JSON Schema, enough to check the shape of structured
// model output. Unsupported keywords are rejected when the schema is checked,
// so a schema never passes because a keyword was silently ignored.

const KEYWORDS = new Set([
  'type',
  'properties',
  'required',
  'additionalProperties',
  'items',
  'enum',
  'const',
  'minLength',
  'maxLength',
  'minimum',
  'maximum',
  'minItems',
  'maxItems',
  'pattern',
  'description',
  'title',
  '$schema',
]);
const TYPES = new Set(['string', 'number', 'integer', 'boolean', 'object', 'array', 'null']);

/** Problems with the schema itself, empty when it is usable. */
export function checkSchema(schema, where = 'schema', depth = 0) {
  const out = [];
  if (depth > 20) return [`${where} is nested deeper than 20 levels`];
  if (!schema || typeof schema !== 'object' || Array.isArray(schema)) return [`${where} must be an object`];
  for (const k of Object.keys(schema)) if (!KEYWORDS.has(k)) out.push(`${where} uses the unsupported keyword "${k.slice(0, 40)}"`);
  if ('type' in schema) {
    const types = Array.isArray(schema.type) ? schema.type : [schema.type];
    for (const t of types) if (!TYPES.has(t)) out.push(`${where}.type "${String(t).slice(0, 20)}" is not a JSON type`);
  }
  if ('properties' in schema) {
    if (!schema.properties || typeof schema.properties !== 'object' || Array.isArray(schema.properties)) out.push(`${where}.properties must be an object`);
    else for (const [k, v] of Object.entries(schema.properties)) out.push(...checkSchema(v, `${where}.properties.${k}`, depth + 1));
  }
  if ('required' in schema && !(Array.isArray(schema.required) && schema.required.every((r) => typeof r === 'string'))) {
    out.push(`${where}.required must be an array of strings`);
  }
  if ('additionalProperties' in schema && typeof schema.additionalProperties !== 'boolean') {
    out.push(`${where}.additionalProperties must be true or false in this subset`);
  }
  if ('items' in schema) out.push(...checkSchema(schema.items, `${where}.items`, depth + 1));
  if ('enum' in schema && !Array.isArray(schema.enum)) out.push(`${where}.enum must be an array`);
  if ('pattern' in schema) {
    try {
      new RegExp(schema.pattern, 'u');
    } catch {
      out.push(`${where}.pattern is not a valid regular expression`);
    }
  }
  for (const k of ['minLength', 'maxLength', 'minItems', 'maxItems']) {
    if (k in schema && !(Number.isInteger(schema[k]) && schema[k] >= 0)) out.push(`${where}.${k} must be a non negative integer`);
  }
  for (const k of ['minimum', 'maximum']) if (k in schema && typeof schema[k] !== 'number') out.push(`${where}.${k} must be a number`);
  return out;
}

function typeOf(v) {
  if (v === null) return 'null';
  if (Array.isArray(v)) return 'array';
  if (typeof v === 'number') return Number.isInteger(v) ? 'integer' : 'number';
  return typeof v;
}

function typeMatches(want, v) {
  const got = typeOf(v);
  if (want === got) return true;
  return want === 'number' && got === 'integer';
}

/** Validate a value. Returns at most `limit` problems with JSON pointer paths. */
export function validate(schema, value, path = '', limit = 10) {
  const out = [];
  const push = (m) => {
    if (out.length < limit) out.push(m);
  };
  const at = path || '/';
  if ('type' in schema) {
    const types = Array.isArray(schema.type) ? schema.type : [schema.type];
    if (!types.some((t) => typeMatches(t, value))) {
      push(`${at} should be ${types.join(' or ')}, got ${typeOf(value)}`);
      return out;
    }
  }
  if ('const' in schema && JSON.stringify(schema.const) !== JSON.stringify(value)) push(`${at} should equal ${JSON.stringify(schema.const).slice(0, 60)}`);
  if (Array.isArray(schema.enum) && !schema.enum.some((e) => JSON.stringify(e) === JSON.stringify(value))) push(`${at} is not one of the allowed values`);
  if (typeof value === 'string') {
    if (schema.minLength !== undefined && [...value].length < schema.minLength) push(`${at} is shorter than ${schema.minLength}`);
    if (schema.maxLength !== undefined && [...value].length > schema.maxLength) push(`${at} is longer than ${schema.maxLength}`);
    if (schema.pattern !== undefined && !new RegExp(schema.pattern, 'u').test(value)) push(`${at} does not match the pattern`);
  }
  if (typeof value === 'number') {
    if (schema.minimum !== undefined && value < schema.minimum) push(`${at} is below ${schema.minimum}`);
    if (schema.maximum !== undefined && value > schema.maximum) push(`${at} is above ${schema.maximum}`);
  }
  if (Array.isArray(value)) {
    if (schema.minItems !== undefined && value.length < schema.minItems) push(`${at} has fewer than ${schema.minItems} items`);
    if (schema.maxItems !== undefined && value.length > schema.maxItems) push(`${at} has more than ${schema.maxItems} items`);
    if (schema.items) value.forEach((v, i) => out.push(...validate(schema.items, v, `${path}/${i}`, limit - out.length)));
  }
  if (value && typeof value === 'object' && !Array.isArray(value)) {
    for (const r of schema.required ?? []) if (!(r in value)) push(`${at} is missing the required property "${r}"`);
    const props = schema.properties ?? {};
    for (const [k, v] of Object.entries(value)) {
      if (k in props) out.push(...validate(props[k], v, `${path}/${k}`, limit - out.length));
      else if (schema.additionalProperties === false) push(`${at} has the unexpected property "${k.slice(0, 40)}"`);
    }
  }
  return out.slice(0, limit);
}
