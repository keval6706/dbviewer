import { describe, expect, it } from 'vitest';
import { mergeSshHosts, parseSshConfig } from '../../src/features/connectionSetup/sshConfig';

const CONFIG = `
# Global settings
User fallback-user

Host bastion jump
  HostName bastion.example.com
  User ops
  Port 2222
  IdentityFile ~/.ssh/id_ed25519
  IdentityFile ~/.ssh/other

Host db-*  !db-test
  User wildcard

Host plain
  # no HostName: the alias is the host
  Port=2200

Host quoted
  HostName = "10.0.0.5"
  IdentityFile "~/.ssh/my key"

Host tokens
  HostName %h.internal

Match host foo
  User ignored

Host *
  IdentityFile ~/.ssh/default
`;

describe('parseSshConfig', () => {
  const { hosts } = parseSshConfig(CONFIG);
  const byAlias = (alias: string) => hosts.find((h) => h.alias === alias);

  it('lists concrete aliases and skips wildcard and negated patterns', () => {
    expect(hosts.map((h) => h.alias)).toEqual(['bastion', 'jump', 'plain', 'quoted', 'tokens']);
  });

  it('reads HostName, User, Port and the first IdentityFile', () => {
    expect(byAlias('bastion')).toEqual({ alias: 'bastion', hostName: 'bastion.example.com', user: 'ops', port: '2222', identityFile: '~/.ssh/id_ed25519' });
    expect(byAlias('jump')?.hostName).toBe('bastion.example.com');
  });

  it('uses the alias without HostName, supports Key=value and quotes', () => {
    expect(byAlias('plain')).toMatchObject({ hostName: 'plain', port: '2200' });
    expect(byAlias('quoted')).toMatchObject({ hostName: '10.0.0.5', identityFile: '~/.ssh/my key' });
  });

  it('falls back to global and Host * settings', () => {
    expect(byAlias('plain')).toMatchObject({ user: 'fallback-user', identityFile: '~/.ssh/default' });
  });

  it('does not expand % tokens', () => {
    expect(byAlias('tokens')?.hostName).toBe('tokens');
  });

  it('collects Include directives', () => {
    expect(parseSshConfig('Include config.d/* ~/.ssh/work\nHost a').includes).toEqual(['config.d/*', '~/.ssh/work']);
  });

  it('keeps the first block for a repeated alias and ignores invalid ports', () => {
    const parsed = parseSshConfig('Host a\n Port 99999\nHost a\n Port 22');
    expect(parsed.hosts).toHaveLength(1);
    expect(parsed.hosts[0].port).toBe('');
  });

  it('handles empty and garbage input', () => {
    expect(parseSshConfig('').hosts).toEqual([]);
    expect(parseSshConfig('\u0000\n===\nHost').hosts).toEqual([]);
  });
});

describe('mergeSshHosts', () => {
  it('keeps the first entry per alias', () => {
    const a = { alias: 'x', hostName: 'one', user: '', port: '', identityFile: '' };
    const b = { ...a, hostName: 'two' };
    expect(mergeSshHosts([[a], [b]])).toEqual([a]);
  });
});
