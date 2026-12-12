import {
  Alert,
  Anchor,
  Autocomplete,
  Button,
  Checkbox,
  Collapse,
  Container,
  Divider,
  Fieldset,
  Grid,
  Group,
  Loader,
  PasswordInput,
  SegmentedControl,
  Stack,
  Switch,
  Text,
  TextInput,
  Title,
} from '@mantine/core';
import { useForm } from '@mantine/form';
import { IconAlertCircle, IconCircleCheck, IconFolderOpen, IconPlugConnected } from '@tabler/icons-react';
import { useState } from 'react';
import { FOLDER_MAX, NAME_MAX, validateConnectionForm } from '../src/shared/connectionRules';
import { suggestConnectionName, type ParsedConnectionUrl } from '../src/shared/connectionUrl';
import { isFileDialect } from '../src/shared/dialects';
import type { ConnectionFormValues, HostMessage, SshHostSuggestion } from '../src/shared/protocol';
import type { Dialect } from '../src/shared/types';
import { ConnectionUrlField } from './features/connectionSetup/ConnectionUrlField';
import { SshHostField } from './features/connectionSetup/SshHostField';
import { post, useHostMessages } from './vscode';

type FormInit = Extract<HostMessage, { type: 'connectionForm' }>;
type FormOptions = Extract<HostMessage, { type: 'connectionFormOptions' }>;
type Banner = { readonly kind: 'error' | 'success'; readonly messages: readonly string[] } | null;
type Action = 'test' | 'save' | null;

const DEFAULT_PORT: Record<Dialect, string> = { postgres: '5432', mysql: '3306', sqlite: '', duckdb: '' };
const ENVIRONMENT_OPTIONS = [
  { value: 'none', label: 'None' },
  { value: 'development', label: 'Development' },
  { value: 'staging', label: 'Staging' },
  { value: 'production', label: 'Production' },
];

const DIALECTS = [
  { value: 'postgres', label: 'PostgreSQL' },
  { value: 'mysql', label: 'MySQL / MariaDB' },
  { value: 'sqlite', label: 'SQLite' },
  { value: 'duckdb', label: 'DuckDB' },
];

/** Loads the initial values from the host, then renders the form. */
export function ConnectionForm() {
  const [init, setInit] = useState<FormInit | null>(null);
  const [status, setStatus] = useState<Extract<HostMessage, { type: 'formStatus' }> | null>(null);
  const [picked, setPicked] = useState<Extract<HostMessage, { type: 'pickedPath' }> | null>(null);
  const [options, setOptions] = useState<FormOptions | null>(null);

  // One listener for the whole view, so "ready" is sent once; the body reacts to the latest message.
  useHostMessages((message) => {
    if (message.type === 'connectionForm') setInit(message);
    else if (message.type === 'formStatus') setStatus(message);
    else if (message.type === 'pickedPath') setPicked(message);
    else if (message.type === 'connectionFormOptions') setOptions(message);
  });

  if (!init) {
    return (
      <Group justify="center" p="xl">
        <Loader size="sm" />
      </Group>
    );
  }
  return <ConnectionFormBody init={init} status={status} picked={picked} folders={options?.folders ?? []} sshHosts={options?.sshHosts ?? []} />;
}

interface BodyProps {
  readonly init: FormInit;
  readonly status: Extract<HostMessage, { type: 'formStatus' }> | null;
  readonly picked: Extract<HostMessage, { type: 'pickedPath' }> | null;
  /** Existing connection folders, offered in the Folder field. */
  readonly folders: readonly string[];
  /** Hosts from ~/.ssh/config, offered in the SSH host field. */
  readonly sshHosts: readonly SshHostSuggestion[];
}

/** Moves focus to the first field showing an error, once React has rendered the errors. */
function focusFirstInvalid(): void {
  requestAnimationFrame(() => {
    const field = document.querySelector<HTMLElement>('[aria-invalid="true"]');
    field?.focus();
    field?.scrollIntoView({ block: 'center', behavior: 'smooth' });
  });
}

function ConnectionFormBody({ init, status, picked, folders, sshHosts }: BodyProps) {
  const [banner, setBanner] = useState<Banner>(null);
  const [action, setAction] = useState<Action>(null);
  const [seenStatus, setSeenStatus] = useState(status);
  const [seenPicked, setSeenPicked] = useState(picked);
  const form = useForm<ConnectionFormValues>({
    mode: 'controlled',
    initialValues: init.values,
    // The same rules the extension host enforces, without bundling a schema library into the webview.
    validate: validateConnectionForm,
    // Validate when the user tests or saves, then clear each error as its field is edited. Validating on
    // blur would insert error text that moves the buttons while the user is clicking them.
    clearInputErrorOnChange: true,
  });
  const values = form.values;
  const network = !isFileDialect(values.dialect);
  const duckdb = values.dialect === 'duckdb';
  const keyAuth = values.sshAuth === 'privateKey';

  // React to a new host status (test or save finished) once.
  if (status !== seenStatus) {
    setSeenStatus(status);
    if (status && status.kind !== 'info') {
      if (status.fieldErrors && Object.keys(status.fieldErrors).length) {
        form.setErrors(status.fieldErrors);
        focusFirstInvalid();
      }
      setAction(null);
      setBanner(status.messages.length ? { kind: status.kind, messages: status.messages } : null);
    }
  }
  if (picked !== seenPicked) {
    setSeenPicked(picked);
    if (picked) {
      form.setFieldValue(picked.field, picked.path);
      form.clearFieldError(picked.field);
    }
  }

  const send = (kind: 'test' | 'save') => {
    if (form.validate().hasErrors) {
      setBanner({ kind: 'error', messages: ['Fix the highlighted fields first.'] });
      focusFirstInvalid();
      return;
    }
    setBanner(null);
    setAction(kind);
    post({ type: kind === 'test' ? 'testConnection' : 'saveConnection', values: form.getValues() });
  };

  const changeDialect = (next: string) => {
    const dialect = next as Dialect;
    const portWasDefault = values.port === DEFAULT_PORT[values.dialect] || values.port === '';
    form.setValues({ dialect, port: portWasDefault ? DEFAULT_PORT[dialect] : values.port });
    form.clearErrors();
    setBanner(null);
  };

  /** Fills the form from a pasted URL. The password only goes to the password field. */
  const applyUrl = (parsed: ParsedConnectionUrl) => {
    const server =
      isFileDialect(parsed.dialect)
        ? { filePath: parsed.filePath }
        : {
            host: parsed.host,
            port: parsed.port || DEFAULT_PORT[parsed.dialect],
            user: parsed.user,
            database: parsed.database,
            ssl: parsed.ssl,
            sslVerify: parsed.sslVerify,
            ...(parsed.password ? { password: parsed.password, clearPassword: false } : {}),
          };
    const name = values.name.trim() ? {} : { name: suggestConnectionName(parsed).slice(0, NAME_MAX) };
    form.setValues({ dialect: parsed.dialect, ...server, ...name });
    form.clearErrors();
    setBanner(null);
  };

  /** Picking a ~/.ssh/config alias fills the real host name, port, user and key file. */
  const applySshHost = (host: SshHostSuggestion) => {
    form.setValues({
      sshHost: host.hostName,
      ...(host.port ? { sshPort: host.port } : {}),
      ...(host.user ? { sshUser: host.user } : {}),
      ...(host.identityFile ? { sshAuth: 'privateKey' as const, sshKeyPath: host.identityFile } : {}),
    });
    form.clearFieldError('sshHost');
  };

  const savedHint = (has: boolean) => (!init.isNew && has ? 'Leave empty to keep the saved value' : undefined);
  const busy = action !== null;

  const browse = (field: 'filePath' | 'sshKeyPath') => (
    <Button
      size="compact-xs"
      variant="default"
      leftSection={<IconFolderOpen size={14} />}
      disabled={busy}
      onClick={() => post({ type: 'pickPath', field, dialect: values.dialect })}
    >
      Browse
    </Button>
  );

  return (
    <Container size={720} py="lg">
      <form
        noValidate
        onSubmit={(e) => {
          e.preventDefault();
          send('save');
        }}
      >
        <Stack gap="lg">
          <div>
            <Title order={3}>{init.isNew ? 'New connection' : `Edit ${init.values.name}`}</Title>
            <Text size="sm" c="dimmed">
              Passwords are stored in your operating system's keychain, never in settings files.
            </Text>
          </div>

          <Fieldset legend="General" disabled={busy}>
            <Stack gap="sm">
              <TextInput
                label="Name"
                placeholder="e.g. Staging Postgres"
                withAsterisk
                maxLength={NAME_MAX}
                autoFocus
                {...form.getInputProps('name')}
              />
              <Autocomplete
                label="Folder"
                placeholder="None"
                description="Optional. Groups the connection in the Connections view."
                data={[...folders]}
                maxLength={FOLDER_MAX}
                spellCheck={false}
                {...form.getInputProps('folder')}
              />
              <ConnectionUrlField disabled={busy} onApply={applyUrl} />
              <div>
                <Text size="sm" fw={500} mb={4}>
                  Database type
                </Text>
                <SegmentedControl fullWidth data={DIALECTS} value={values.dialect} onChange={changeDialect} disabled={busy} />
              </div>
            </Stack>
          </Fieldset>

          <Fieldset legend="Safety" disabled={busy}>
            <Stack gap="sm">
              <div>
                <Text size="sm" fw={500} mb={4}>
                  Environment
                </Text>
                <SegmentedControl
                  fullWidth
                  disabled={busy}
                  data={ENVIRONMENT_OPTIONS}
                  value={values.environment}
                  onChange={(v) => form.setFieldValue('environment', v as ConnectionFormValues['environment'])}
                  color={values.environment === 'production' ? 'red' : values.environment === 'staging' ? 'yellow' : undefined}
                />
                <Text size="xs" c="dimmed" mt={4}>
                  Shown next to the connection everywhere. Production also asks before running statements that change data.
                </Text>
              </div>
              <Switch
                label="Read-only"
                description={
                  duckdb
                    ? 'Blocks every statement that could write: changes to the database, and COPY, EXPORT, ATTACH or INSTALL.'
                    : 'Blocks inserts, updates, deletes and schema changes, and sets the server session to read-only.'
                }
                {...form.getInputProps('readOnly', { type: 'checkbox' })}
              />
            </Stack>
          </Fieldset>

          {!network && (
            <Fieldset legend={duckdb ? 'Database or data file' : 'Database file'} disabled={busy}>
              <TextInput
                label="File"
                withAsterisk
                placeholder={duckdb ? '/path/to/sales.parquet' : '/path/to/app.db'}
                description={
                  duckdb
                    ? 'A DuckDB database (.duckdb, .ddb, .db), or a .parquet, .csv, .tsv, .json, .jsonl or .ndjson file to query with SQL. Data files are only read.'
                    : 'If the file does not exist, you are asked before an empty database is created.'
                }
                spellCheck={false}
                rightSectionWidth={92}
                rightSection={browse('filePath')}
                {...form.getInputProps('filePath')}
              />
            </Fieldset>
          )}

          {network && (
            <Fieldset legend="Server" disabled={busy}>
              <Grid gap="sm">
                <Grid.Col span={{ base: 12, xs: 9 }}>
                  <TextInput label="Host" withAsterisk placeholder="localhost" spellCheck={false} {...form.getInputProps('host')} />
                </Grid.Col>
                <Grid.Col span={{ base: 12, xs: 3 }}>
                  <TextInput label="Port" withAsterisk inputMode="numeric" maxLength={5} {...form.getInputProps('port')} />
                </Grid.Col>
                <Grid.Col span={{ base: 12, xs: 6 }}>
                  <TextInput label="User" withAsterisk autoComplete="off" spellCheck={false} {...form.getInputProps('user')} />
                </Grid.Col>
                <Grid.Col span={{ base: 12, xs: 6 }}>
                  <PasswordInput
                    label="Password"
                    autoComplete="new-password"
                    description={savedHint(init.hasPassword)}
                    disabled={values.clearPassword}
                    {...form.getInputProps('password')}
                  />
                  {!init.isNew && init.hasPassword && (
                    <Checkbox mt={6} size="xs" label="Remove saved password" {...form.getInputProps('clearPassword', { type: 'checkbox' })} />
                  )}
                </Grid.Col>
                <Grid.Col span={12}>
                  <TextInput
                    label={values.dialect === 'postgres' ? 'Default database' : 'Default database (optional)'}
                    placeholder={values.dialect === 'postgres' ? 'postgres' : ''}
                    description={
                      values.dialect === 'postgres'
                        ? 'Optional. Every database on the server is listed; this one is opened first.'
                        : 'Optional. Every database on the server is listed.'
                    }
                    spellCheck={false}
                    {...form.getInputProps('database')}
                  />
                </Grid.Col>
              </Grid>
            </Fieldset>
          )}

          {network && (
            <Fieldset legend="Security" disabled={busy}>
              <Stack gap="sm">
                <Switch label="Use SSL/TLS" {...form.getInputProps('ssl', { type: 'checkbox' })} />
                <Collapse expanded={values.ssl}>
                  <Checkbox
                    ml={44}
                    label="Verify the server certificate"
                    description="Turn off only for self-signed certificates on a network you trust."
                    {...form.getInputProps('sslVerify', { type: 'checkbox' })}
                  />
                </Collapse>
                <Divider />
                <Switch
                  label="Connect through an SSH tunnel"
                  description="The database host and port are then resolved from the SSH server."
                  {...form.getInputProps('useSsh', { type: 'checkbox' })}
                />
                <Collapse expanded={values.useSsh}>
                  <Grid gap="sm" pt="xs">
                    <Grid.Col span={{ base: 12, xs: 9 }}>
                      <SshHostField
                        label="SSH host"
                        withAsterisk
                        spellCheck={false}
                        hosts={sshHosts}
                        onPick={applySshHost}
                        {...form.getInputProps('sshHost')}
                      />
                    </Grid.Col>
                    <Grid.Col span={{ base: 12, xs: 3 }}>
                      <TextInput label="SSH port" withAsterisk inputMode="numeric" maxLength={5} {...form.getInputProps('sshPort')} />
                    </Grid.Col>
                    <Grid.Col span={{ base: 12, xs: 6 }}>
                      <TextInput label="SSH user" withAsterisk spellCheck={false} {...form.getInputProps('sshUser')} />
                    </Grid.Col>
                    <Grid.Col span={{ base: 12, xs: 6 }}>
                      <Text size="sm" fw={500} mb={4}>
                        Authentication
                      </Text>
                      <SegmentedControl
                        fullWidth
                        disabled={busy}
                        data={[
                          { value: 'password', label: 'Password' },
                          { value: 'privateKey', label: 'Private key' },
                        ]}
                        value={values.sshAuth}
                        onChange={(v) => form.setFieldValue('sshAuth', v as ConnectionFormValues['sshAuth'])}
                      />
                    </Grid.Col>
                    {keyAuth && (
                      <Grid.Col span={12}>
                        <TextInput
                          label="Private key file"
                          withAsterisk
                          placeholder="~/.ssh/id_ed25519"
                          spellCheck={false}
                          rightSectionWidth={92}
                          rightSection={browse('sshKeyPath')}
                          {...form.getInputProps('sshKeyPath')}
                        />
                      </Grid.Col>
                    )}
                    <Grid.Col span={12}>
                      <PasswordInput
                        label={keyAuth ? 'Key passphrase' : 'SSH password'}
                        autoComplete="new-password"
                        description={savedHint(init.hasSshSecret) ?? (keyAuth ? 'Leave empty if the key has no passphrase' : undefined)}
                        disabled={values.clearSshSecret}
                        {...form.getInputProps('sshSecret')}
                      />
                      {!init.isNew && init.hasSshSecret && (
                        <Checkbox
                          mt={6}
                          size="xs"
                          label={`Remove saved ${keyAuth ? 'passphrase' : 'password'}`}
                          {...form.getInputProps('clearSshSecret', { type: 'checkbox' })}
                        />
                      )}
                    </Grid.Col>
                    <Grid.Col span={12}>
                      <Text size="xs" c="dimmed">
                        The first time you connect, you are asked to confirm the SSH server's key fingerprint.
                      </Text>
                    </Grid.Col>
                  </Grid>
                </Collapse>
              </Stack>
            </Fieldset>
          )}

          {banner && (
            <Alert
              role="alert"
              color={banner.kind === 'error' ? 'red' : 'teal'}
              variant="light"
              icon={banner.kind === 'error' ? <IconAlertCircle size={18} /> : <IconCircleCheck size={18} />}
              withCloseButton
              onClose={() => setBanner(null)}
              title={banner.kind === 'error' ? 'Could not continue' : 'Connection succeeded'}
            >
              {banner.messages.map((m) => (
                <Text key={m} size="sm" style={{ whiteSpace: 'pre-wrap', wordBreak: 'break-word' }}>
                  {m}
                </Text>
              ))}
            </Alert>
          )}

          <Group justify="space-between">
            <Text size="xs" c="dimmed">
              Fields marked{' '}
              <Text span c="red" inherit>
                *
              </Text>{' '}
              are required.
              {form.isDirty() && (
                <>
                  {' '}
                  <Anchor
                    component="button"
                    type="button"
                    size="xs"
                    onClick={() => {
                      form.reset();
                      setBanner(null);
                    }}
                  >
                    Reset changes
                  </Anchor>
                </>
              )}
            </Text>
            <Group gap="sm">
              <Button
                variant="default"
                leftSection={<IconPlugConnected size={16} />}
                loading={action === 'test'}
                disabled={busy && action !== 'test'}
                onClick={() => send('test')}
              >
                Test connection
              </Button>
              <Button type="submit" loading={action === 'save'} disabled={busy && action !== 'save'}>
                {init.isNew ? 'Save connection' : 'Save changes'}
              </Button>
            </Group>
          </Group>
        </Stack>
      </form>
    </Container>
  );
}
