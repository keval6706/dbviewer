/** The few native UI calls object commands make, behind an interface so tests can answer them. */
import * as vscode from 'vscode';

export interface InputOptions {
  readonly title: string;
  readonly prompt: string;
  readonly value?: string;
  readonly placeHolder?: string;
  /** Returns an error message, or undefined when the value is acceptable. */
  readonly validate?: (value: string) => string | undefined;
}

export interface PickItem {
  readonly label: string;
  readonly description?: string;
  readonly detail?: string;
  readonly picked?: boolean;
}

export interface PickOptions {
  readonly title: string;
  readonly placeHolder: string;
}

export interface ObjectUi {
  /** Undefined when cancelled. */
  input(options: InputOptions): Promise<string | undefined>;
  /** Undefined when cancelled. */
  pick<T extends PickItem>(items: readonly T[], options: PickOptions): Promise<T | undefined>;
  /** Undefined when cancelled; may be empty. */
  pickMany<T extends PickItem>(items: readonly T[], options: PickOptions): Promise<readonly T[] | undefined>;
  /** Modal confirmation; true only when the user clicks `action`. */
  confirm(message: string, detail: string, action: string): Promise<boolean>;
  info(message: string): void;
  error(message: string): void;
}

/** The real implementation: input boxes, quick picks and modal dialogs. */
export const vscodeUi: ObjectUi = {
  async input(options) {
    return vscode.window.showInputBox({
      title: options.title,
      prompt: options.prompt,
      value: options.value,
      placeHolder: options.placeHolder,
      ignoreFocusOut: true,
      validateInput: options.validate ? (value) => options.validate?.(value) ?? null : undefined,
    });
  },
  async pick(items, options) {
    return vscode.window.showQuickPick([...items], { title: options.title, placeHolder: options.placeHolder, ignoreFocusOut: true });
  },
  async pickMany(items, options) {
    return vscode.window.showQuickPick([...items], { title: options.title, placeHolder: options.placeHolder, ignoreFocusOut: true, canPickMany: true });
  },
  async confirm(message, detail, action) {
    const answer = await vscode.window.showWarningMessage(message, { modal: true, detail }, action);
    return answer === action;
  },
  info(message) {
    void vscode.window.showInformationMessage(message);
  },
  error(message) {
    void vscode.window.showErrorMessage(message);
  },
};
