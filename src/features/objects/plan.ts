/** What an object command will run, and the confirmation text shown before it runs. Pure, unit-tested. */
import type { ConnectionConfig } from '../../connections/model';
import { terminate } from '../ddl/sqlText';

export interface ObjectPlan {
  /** Sentence-case summary, e.g. "Drop table public.users". */
  readonly title: string;
  /** Label of the confirm button, e.g. "Drop". */
  readonly action: string;
  /** The exact statements that run, in order. */
  readonly statements: readonly string[];
  /** DROP/TRUNCATE-like: the user must also type `confirmName`. */
  readonly destructive: boolean;
  /** The name the user types to confirm a destructive action. */
  readonly confirmName?: string;
  /** PostgreSQL: database to run on, when not the node's own (e.g. CREATE/DROP DATABASE). */
  readonly database?: string;
  /** Run every statement in one transaction (all or nothing where the dialect allows). */
  readonly transactional?: boolean;
  /** PostgreSQL: close Data Studio's own sessions to this database first (rename/drop database). */
  readonly releaseDatabase?: string;
  /** Extra lines shown in the confirmation, e.g. what is not copied. */
  readonly notes?: readonly string[];
  /** Shown after success. */
  readonly success: string;
}

export interface ConfirmationText {
  readonly message: string;
  readonly detail: string;
}

type ConnectionLabel = Pick<ConnectionConfig, 'name' | 'environment'>;

export function isProduction(config: ConnectionLabel): boolean {
  return config.environment === 'production';
}

/** The modal's message and detail: the connection (PRODUCTION in capitals), notes and the exact SQL. */
export function confirmationText(config: ConnectionLabel, plan: ObjectPlan): ConfirmationText {
  const where = isProduction(config) ? `PRODUCTION connection "${config.name}"` : `"${config.name}"`;
  const message = `${isProduction(config) ? '⚠ PRODUCTION — ' : ''}${plan.title}?`;
  const sql = plan.statements.map(terminate).join('\n');
  const lines = [
    `Connection: ${where}${plan.database ? `, database "${plan.database}"` : ''}`,
    ...(plan.notes ?? []),
    plan.destructive ? 'This cannot be undone.' : '',
    `This will run:\n\n${sql}`,
  ].filter(Boolean);
  return { message, detail: lines.join('\n\n') };
}

/** Prompt for the typed confirmation of a destructive action. */
export function typeToConfirmPrompt(config: ConnectionLabel, plan: ObjectPlan): string {
  const production = isProduction(config) ? `PRODUCTION (${config.name}): ` : '';
  return `${production}type "${plan.confirmName ?? ''}" to confirm: ${plan.title.charAt(0).toLowerCase()}${plan.title.slice(1)}.`;
}

/** Validation for the typed confirmation: must match exactly. */
export function checkTypedName(expected: string, typed: string): string | undefined {
  return typed === expected ? undefined : `Type ${expected} exactly to confirm.`;
}

/** Message for a read-only connection; nothing is run. */
export function readOnlyRefusal(config: Pick<ConnectionConfig, 'name'>, what: string): string {
  return `"${config.name}" is a read-only connection, so Data Studio will not ${what}. Turn off "Read-only" in the connection settings to allow changes.`;
}
