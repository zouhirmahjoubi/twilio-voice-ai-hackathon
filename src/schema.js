import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

/**
 * The published result contract, and a validator for it.
 *
 * A typed result is the whole promise of this product, so the shape is written
 * down as JSON Schema and checked in code rather than described in prose. The
 * validator is deliberately small: no dependency, and only the rules this
 * schema actually uses, so it can run anywhere the service runs.
 */

const here = path.dirname(fileURLToPath(import.meta.url));
export const RESULT_SCHEMA = JSON.parse(
  fs.readFileSync(path.join(here, '..', 'schema', 'voice-call-result.schema.json'), 'utf8'),
);
export const RESULT_SCHEMA_VERSION = '2027-01-01';

const TYPES = {
  object: (v) => v !== null && typeof v === 'object' && !Array.isArray(v),
  array: (v) => Array.isArray(v),
  string: (v) => typeof v === 'string',
  number: (v) => typeof v === 'number' && Number.isFinite(v),
  integer: (v) => Number.isInteger(v),
  boolean: (v) => typeof v === 'boolean',
  null: (v) => v === null,
};

function typeOk(value, type) {
  const names = Array.isArray(type) ? type : [type];
  return names.some((name) => (TYPES[name] ? TYPES[name](value) : true));
}

/** Validate one value against one (small) schema node. Errors read like sentences. */
export function validateAgainst(schema, value, at = 'result') {
  const errors = [];
  if (schema.type && !typeOk(value, schema.type)) {
    const names = Array.isArray(schema.type) ? schema.type.join(' or ') : schema.type;
    errors.push(`${at} should be ${names}, got ${value === null ? 'null' : Array.isArray(value) ? 'array' : typeof value}`);
    return errors;
  }
  if (schema.enum && !schema.enum.includes(value)) {
    errors.push(`${at} is "${value}", which is not one of: ${schema.enum.filter((v) => v !== null).join(', ')}`);
  }
  if (schema.type === 'object' && value && typeof value === 'object') {
    for (const key of schema.required ?? []) {
      if (!(key in value)) errors.push(`${at}.${key} is missing`);
    }
    for (const [key, child] of Object.entries(schema.properties ?? {})) {
      if (key in value && value[key] !== undefined) errors.push(...validateAgainst(child, value[key], `${at}.${key}`));
    }
  }
  if (schema.type === 'array' && Array.isArray(value) && schema.items) {
    value.forEach((item, index) => errors.push(...validateAgainst(schema.items, item, `${at}[${index}]`)));
  }
  return errors;
}

/** Does this result keep the published contract? */
export function validateResult(result) {
  const errors = validateAgainst(RESULT_SCHEMA, result);
  // Two invariants the schema cannot express on its own.
  if (result?.success === true && result?.outcome !== 'confirmed') {
    errors.push('success is true while the outcome is not confirmed');
  }
  if (result?.confirmation?.time && !/^\d{2}:\d{2}$/.test(result.confirmation.time)) {
    errors.push(`result.confirmation.time is "${result.confirmation.time}", not HH:MM`);
  }
  return { ok: errors.length === 0, errors, version: RESULT_SCHEMA_VERSION };
}
