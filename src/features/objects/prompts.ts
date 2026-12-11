/** Prompts shared by the object commands. */
import type { Dialect } from '../../shared/types';
import { validateName, validateNewName, type NameUse } from './names';
import type { ObjectUi } from './ui';

export interface NamePrompt {
  readonly title: string;
  readonly prompt: string;
  readonly value?: string;
  /** For renames: the new name must differ from this. */
  readonly current?: string;
  readonly use?: NameUse;
}

/** Asks for an object name, validated for the dialect. Undefined when cancelled. */
export async function askName(ui: ObjectUi, dialect: Dialect, options: NamePrompt): Promise<string | undefined> {
  const use = options.use ?? 'other';
  const current = options.current;
  return ui.input({
    title: options.title,
    prompt: options.prompt,
    value: options.value,
    validate: (value) => (current === undefined ? validateName(dialect, value, use) : validateNewName(dialect, value, current, use)),
  });
}

/** Asks for an optional value: empty means "skip". Undefined when cancelled. */
export async function askOptional(ui: ObjectUi, title: string, prompt: string, validate: (value: string) => string | undefined, value = ''): Promise<string | undefined> {
  return ui.input({ title, prompt: `${prompt} Leave empty to skip.`, value, validate: (v) => (v.trim() ? validate(v.trim()) : undefined) });
}

/** "Drop only if nothing depends on it" vs CASCADE. Undefined when cancelled. */
export async function askCascade(
  ui: ObjectUi,
  title: string,
  what: string,
  labels: { readonly restrict: string; readonly cascade: string } = {
    restrict: 'Drop only if nothing depends on it',
    cascade: `Drop with everything that depends on the ${what}`,
  },
): Promise<boolean | undefined> {
  const items = [
    { label: labels.restrict, description: 'RESTRICT', cascade: false },
    { label: labels.cascade, description: 'CASCADE', detail: 'Also drops views, foreign keys and other objects that use it.', cascade: true },
  ];
  const picked = await ui.pick(items, { title, placeHolder: `What if other objects depend on the ${what}?` });
  return picked?.cascade;
}

/** A yes/no quick pick. Undefined when cancelled. */
export async function askYesNo(ui: ObjectUi, title: string, placeHolder: string, yes: string, no: string): Promise<boolean | undefined> {
  const picked = await ui.pick([{ label: no, value: false }, { label: yes, value: true }], { title, placeHolder });
  return picked?.value;
}
