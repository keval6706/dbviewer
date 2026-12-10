import * as vscode from 'vscode';
import type { CellValue } from '../../shared/types';
import { NULL_LITERAL, parameterValue } from './namedParameters';

/** Asks for parameter values; resolves undefined when the user cancels. */
export type ParameterPrompt = (names: readonly string[]) => Promise<Record<string, CellValue> | undefined>;

const STATE_KEY = 'dataStudio.queryParameters.v1';
/** Values are remembered for this many names at most, so the stored map cannot grow without bound. */
const MAX_REMEMBERED = 200;

const EMPTY_CHOICES = [
  { label: 'Empty string', value: '' as CellValue },
  { label: NULL_LITERAL, value: null as CellValue },
];

/** For an empty answer, asks whether the user meant NULL or an empty string. Undefined on cancel. */
async function resolveEmpty(name: string): Promise<{ value: CellValue } | undefined> {
  const picked = await vscode.window.showQuickPick(EMPTY_CHOICES, {
    placeHolder: `:${name} is empty. Use NULL or an empty string?`,
  });
  return picked ? { value: picked.value } : undefined;
}

/**
 * Builds a prompt that asks for each name in turn with an InputBox prefilled with the last value
 * used for it in this workspace. Cancelling any box cancels the whole run.
 */
export function createParameterPrompt(state: vscode.Memento): ParameterPrompt {
  return async (names) => {
    const remembered = state.get<Record<string, string>>(STATE_KEY, {});
    const values: Record<string, CellValue> = {};
    const typed: Record<string, string> = {};
    for (const [index, name] of names.entries()) {
      const input = await vscode.window.showInputBox({
        title: `Query parameter ${index + 1} of ${names.length}`,
        prompt: `Value for :${name} (type ${NULL_LITERAL} for null; sent as text)`,
        value: remembered[name] ?? '',
        ignoreFocusOut: true,
      });
      if (input === undefined) {
        return undefined;
      }
      const resolved = input === '' ? await resolveEmpty(name) : { value: parameterValue(input) };
      if (!resolved) {
        return undefined;
      }
      values[name] = resolved.value;
      typed[name] = resolved.value === null ? NULL_LITERAL : input;
    }
    await remember(state, remembered, typed);
    return values;
  };
}

async function remember(state: vscode.Memento, previous: Record<string, string>, typed: Record<string, string>): Promise<void> {
  // Newest names last, so trimming drops the oldest.
  const others = Object.entries(previous).filter(([name]) => !(name in typed));
  const merged = [...others, ...Object.entries(typed)].slice(-MAX_REMEMBERED);
  await state.update(STATE_KEY, Object.fromEntries(merged));
}
