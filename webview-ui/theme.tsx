import { createTheme, MantineProvider, type CSSVariablesResolver } from '@mantine/core';
import { Notifications } from '@mantine/notifications';
import { useEffect, useState, type ReactNode } from 'react';

type Scheme = 'light' | 'dark';

/** VS Code marks the webview body with its theme kind; high contrast dark counts as dark. */
function currentScheme(): Scheme {
  const classes = document.body.classList;
  if (classes.contains('vscode-light') || classes.contains('vscode-high-contrast-light')) {
    return 'light';
  }
  return 'dark';
}

/** Follows VS Code theme switches while the webview is open. */
function useVsCodeScheme(): Scheme {
  const [scheme, setScheme] = useState<Scheme>(currentScheme);
  useEffect(() => {
    const observer = new MutationObserver(() => setScheme(currentScheme()));
    observer.observe(document.body, { attributes: true, attributeFilter: ['class'] });
    return () => observer.disconnect();
  }, []);
  return scheme;
}

const INPUTS = [
  'InputWrapper',
  'TextInput',
  'PasswordInput',
  'NumberInput',
  'Textarea',
  'JsonInput',
  'Select',
  'MultiSelect',
  'Autocomplete',
  'DateInput',
  'DateTimePicker',
  'TimeInput',
] as const;

const theme = createTheme({
  fontFamily: 'var(--vscode-font-family)',
  fontFamilyMonospace: 'var(--vscode-editor-font-family)',
  headings: { fontFamily: 'var(--vscode-font-family)', fontWeight: '600' },
  primaryColor: 'blue',
  defaultRadius: 'sm',
  fontSizes: { xs: '11px', sm: '13px', md: '13px', lg: '15px', xl: '18px' },
  cursorType: 'pointer',
  focusRing: 'never',
  components: {
    // Descriptions go under the input, so fields side by side stay aligned whatever their hints.
    ...Object.fromEntries(
      INPUTS.map((name) => [name, { defaultProps: { inputWrapperOrder: ['label', 'input', 'description', 'error'] } }]),
    ),
    Tooltip: { defaultProps: { withArrow: true, openDelay: 400 } },
    Modal: { defaultProps: { centered: true, overlayProps: { backgroundOpacity: 0.45 } } },
  },
});

/** Maps Mantine's colors onto the active VS Code theme so the UI matches the editor. */
const vscodeVariables: CSSVariablesResolver = () => {
  const shared = {
    '--mantine-color-body': 'var(--vscode-editor-background)',
    '--mantine-color-text': 'var(--vscode-foreground)',
    '--mantine-color-dimmed': 'var(--vscode-descriptionForeground)',
    '--mantine-color-placeholder': 'var(--vscode-input-placeholderForeground)',
    '--mantine-color-anchor': 'var(--vscode-textLink-foreground)',
    '--mantine-color-error': 'var(--vscode-errorForeground)',
    '--mantine-color-default': 'var(--vscode-button-secondaryBackground)',
    '--mantine-color-default-hover': 'var(--vscode-button-secondaryHoverBackground)',
    '--mantine-color-default-color': 'var(--vscode-button-secondaryForeground)',
    '--mantine-color-default-border': 'var(--vscode-input-border, var(--vscode-panel-border))',
    '--mantine-primary-color-filled': 'var(--vscode-button-background)',
    '--mantine-primary-color-filled-hover': 'var(--vscode-button-hoverBackground)',
    '--mantine-primary-color-contrast': 'var(--vscode-button-foreground)',
    '--mantine-primary-color-light': 'var(--vscode-list-inactiveSelectionBackground)',
    '--mantine-primary-color-light-hover': 'var(--vscode-list-hoverBackground)',
    '--mantine-primary-color-light-color': 'var(--vscode-textLink-foreground)',
  };
  return { variables: {}, light: shared, dark: shared };
};

export function AppProvider({ children }: { readonly children: ReactNode }) {
  const scheme = useVsCodeScheme();
  const nonce = document.body.dataset.nonce ?? '';
  return (
    <MantineProvider
      theme={theme}
      forceColorScheme={scheme}
      cssVariablesResolver={vscodeVariables}
      getStyleNonce={() => nonce}
    >
      <Notifications position="bottom-right" autoClose={4000} limit={3} />
      {children}
    </MantineProvider>
  );
}
