import * as vscode from 'vscode';

const KNOWN_HOSTS_KEY = 'dataStudio.knownSshHosts.v1';

/**
 * Trust-on-first-use store of SSH host key fingerprints, like ~/.ssh/known_hosts.
 * The first connection asks the user to confirm the fingerprint; a changed key raises a warning.
 */
export class KnownHosts {
  constructor(private readonly state: vscode.Memento) {}

  readonly verify = async (host: string, port: number, fingerprint: string): Promise<boolean> => {
    const id = `${host.toLowerCase()}:${port}`;
    const known = this.state.get<Record<string, string>>(KNOWN_HOSTS_KEY, {});
    const stored = known[id];
    if (stored === fingerprint) {
      return true;
    }
    const message = stored
      ? `WARNING: the SSH host key for ${id} has CHANGED.\n\nSaved: ${stored}\nNow:   ${fingerprint}\n\nThis can mean someone is intercepting the connection. Only continue if you know the server was rebuilt or its key was rotated.`
      : `First connection to SSH host ${id}.\n\nKey fingerprint: ${fingerprint}\n\nCheck it with the server's administrator (ssh-keygen -lf on the server) before trusting it.`;
    const action = stored ? 'Trust New Key' : 'Trust Host';
    const answer = await vscode.window.showWarningMessage(message, { modal: true }, action);
    if (answer !== action) {
      return false;
    }
    await this.state.update(KNOWN_HOSTS_KEY, { ...known, [id]: fingerprint });
    return true;
  };
}
