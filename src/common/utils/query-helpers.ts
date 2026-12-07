import { TransformFnParams } from 'class-transformer';

/**
 * Safely parses string query booleans ('true'/'false') before ValidationPipe implicit conversion turns "false" into true.
 */
export function parseOptionalBooleanQuery({ obj, key }: TransformFnParams): unknown {
  const raw = (obj as Record<string, unknown> | undefined)?.[key];
  if (raw === undefined || raw === null || raw === '') {
    return undefined;
  }
  if (raw === true || raw === 'true') {
    return true;
  }
  if (raw === false || raw === 'false') {
    return false;
  }
  return raw;
}
