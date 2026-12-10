import { useState } from 'react';
import {
  DEFAULT_IMPORT_OPTIONS,
  type ColumnMapping,
  type ColumnSource,
  type ImportHostMessage,
  type ImportOptions,
  type ImportProgress,
  type ImportSummary,
  type ImportTarget,
  type ImportWebviewMessage,
  type ParsedFileInfo,
  type ParseOptions,
} from '../../../src/shared/importProtocol';
import { postMessage, useMessages } from '../../vscode';

export interface ImportState {
  readonly target: ImportTarget | null;
  readonly targetError: string | null;
  readonly file: ParsedFileInfo | null;
  readonly fileError: string | null;
  readonly parsingName: string | null;
  readonly mapping: ColumnMapping;
  readonly options: ImportOptions;
  readonly progress: ImportProgress | null;
  readonly summary: ImportSummary | null;
  readonly running: boolean;
}

const INITIAL: ImportState = {
  target: null,
  targetError: null,
  file: null,
  fileError: null,
  parsingName: null,
  mapping: [],
  options: DEFAULT_IMPORT_OPTIONS,
  progress: null,
  summary: null,
  running: false,
};

function send(message: ImportWebviewMessage): void {
  postMessage(message);
}

function reduce(state: ImportState, message: ImportHostMessage): ImportState {
  switch (message.type) {
    case 'target':
      return { ...state, target: message.target, targetError: null };
    case 'targetError':
      return { ...state, targetError: message.message };
    case 'parsing':
      return { ...state, parsingName: message.fileName, fileError: null };
    case 'file':
      return { ...state, file: message.file, mapping: message.file.mapping, parsingName: null, fileError: null, summary: null, progress: null };
    case 'fileError':
      return { ...state, fileError: message.message, parsingName: null };
    case 'progress':
      return { ...state, progress: message.progress };
    case 'done':
      return { ...state, summary: message.summary, running: false };
    default:
      return state;
  }
}

/** State and actions of the import screen. */
export function useImport() {
  const [state, setState] = useState<ImportState>(INITIAL);
  useMessages<ImportHostMessage>((message) => setState((current) => reduce(current, message)));

  return {
    state,
    pickFile: () => send({ type: 'pickFile' }),
    reparse: (options: ParseOptions) => {
      setState((s) => ({ ...s, parsingName: s.file?.fileName ?? '' }));
      send({ type: 'reparse', options });
    },
    setSource: (index: number, source: ColumnSource) =>
      setState((s) => ({ ...s, mapping: s.mapping.map((current, i) => (i === index ? source : current)) })),
    setOptions: (patch: Partial<ImportOptions>) => setState((s) => ({ ...s, options: { ...s.options, ...patch } })),
    start: () => {
      setState((s) => ({ ...s, running: true, summary: null, progress: null }));
      send({ type: 'start', mapping: state.mapping, options: state.options });
    },
    cancel: () => send({ type: 'cancel' }),
  };
}

export type ImportActions = ReturnType<typeof useImport>;
