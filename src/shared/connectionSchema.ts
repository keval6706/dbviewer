/**
 * Validation of untrusted connection-form messages on the extension host: a zod shape check,
 * then the same field rules the webview form uses.
 */
import { z } from 'zod';
import { validateConnectionForm, type ConnectionField, type FieldErrors } from './connectionRules';
import type { ConnectionFormValues } from './protocol';

export type { ConnectionField, FieldErrors } from './connectionRules';
export { NAME_MAX, validateConnectionForm } from './connectionRules';

/** Shape check for untrusted input: every field present with the right type. */
const shape = z.object({
  id: z.string().max(255),
  name: z.string(),
  // Optional so forms from before connection folders still validate.
  folder: z.string().max(1024).optional(),
  dialect: z.enum(['postgres', 'mysql', 'sqlite', 'duckdb']),
  host: z.string(),
  port: z.string(),
  user: z.string(),
  database: z.string(),
  ssl: z.boolean(),
  sslVerify: z.boolean(),
  environment: z.enum(['none', 'development', 'staging', 'production']),
  readOnly: z.boolean(),
  filePath: z.string(),
  useSsh: z.boolean(),
  sshHost: z.string(),
  sshPort: z.string(),
  sshUser: z.string(),
  sshAuth: z.enum(['password', 'privateKey']),
  sshKeyPath: z.string(),
  password: z.string(),
  sshSecret: z.string(),
  clearPassword: z.boolean(),
  clearSshSecret: z.boolean(),
});

export const connectionFormSchema = shape.superRefine((values, ctx) => {
  for (const [field, message] of Object.entries(validateConnectionForm(values))) {
    ctx.addIssue({ code: 'custom', path: [field], message });
  }
});

export type ConnectionFormResult =
  | { readonly ok: true; readonly values: ConnectionFormValues }
  | { readonly ok: false; readonly fieldErrors: FieldErrors; readonly formErrors: readonly string[] };

/** Validates untrusted form input. Field errors map to inputs; form errors cover malformed messages. */
export function parseConnectionForm(input: unknown): ConnectionFormResult {
  const result = connectionFormSchema.safeParse(input);
  if (result.success) {
    return { ok: true, values: result.data };
  }
  const fieldErrors: FieldErrors = {};
  const formErrors: string[] = [];
  for (const issue of result.error.issues) {
    const field = issue.path[0];
    if (typeof field === 'string' && field in shape.shape && issue.code === 'custom') {
      fieldErrors[field as ConnectionField] ??= issue.message;
    } else {
      formErrors.push(issue.path.length ? `${issue.path.join('.')}: ${issue.message}` : issue.message);
    }
  }
  return { ok: false, fieldErrors, formErrors };
}
