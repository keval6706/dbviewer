import { Autocomplete, Group, Text, type AutocompleteProps } from '@mantine/core';
import type { SshHostSuggestion } from '../../../src/shared/protocol';

interface SshHostFieldProps extends Omit<AutocompleteProps, 'data' | 'onOptionSubmit' | 'renderOption'> {
  readonly hosts: readonly SshHostSuggestion[];
  /** Called after an alias from ~/.ssh/config is picked, once the input has taken the alias text. */
  readonly onPick: (host: SshHostSuggestion) => void;
}

function details(host: SshHostSuggestion): string {
  const target = `${host.user ? `${host.user}@` : ''}${host.hostName}${host.port ? `:${host.port}` : ''}`;
  return host.identityFile ? `${target} · ${host.identityFile}` : target;
}

/** SSH host input that suggests Host aliases from ~/.ssh/config and fills the other SSH fields. */
export function SshHostField({ hosts, onPick, ...inputProps }: SshHostFieldProps) {
  const byAlias = new Map(hosts.map((h) => [h.alias, h]));
  return (
    <Autocomplete
      {...inputProps}
      data={hosts.map((h) => h.alias)}
      limit={50}
      description={hosts.length ? 'Start typing to pick a host from ~/.ssh/config.' : undefined}
      renderOption={({ option }) => {
        const host = byAlias.get(option.value);
        return (
          <Group gap="xs" wrap="nowrap">
            <Text size="sm">{option.value}</Text>
            {host && (
              <Text size="xs" c="dimmed" truncate>
                {details(host)}
              </Text>
            )}
          </Group>
        );
      }}
      onOptionSubmit={(alias) => {
        const host = byAlias.get(alias);
        // Autocomplete writes the alias into the input after this callback, so fill on the next tick.
        if (host) setTimeout(() => onPick(host), 0);
      }}
    />
  );
}
