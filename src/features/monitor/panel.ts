import { randomUUID } from 'node:crypto';
import * as vscode from 'vscode';
import { effectiveDatabase } from '../../connections/manager';
import type { ConnectionConfig } from '../../connections/model';
import type {
  MonitorHostMessage,
  MonitorTab,
  MonitorWebviewMessage,
  SessionAction,
  SessionInfo,
} from '../../shared/monitorProtocol';
import { errorMessage } from '../../util/errors';
import { log } from '../../util/log';
import { bindFeaturePanel, renderHtml, webviewOptions } from '../../webview/html';
import type { FeatureContext } from '../context';
import { fetchLocks, fetchServerInfo, fetchSessions, readSqliteFileInfo, runIntegrityCheck, runSessionAction } from './collect';
import { isValidSessionId } from './queries';
import type { AdminTarget } from './target';

const TABS: readonly MonitorTab[] = ['sessions', 'locks', 'server', 'file'];

function refreshSeconds(): number {
  const value = vscode.workspace.getConfiguration('dataStudio.monitor').get<number>('refreshSeconds', 5);
  return Number.isFinite(value) ? Math.min(3600, Math.max(1, Math.round(value))) : 5;
}

function describeSession(session: SessionInfo | undefined, id: number): string {
  if (!session) return `session ${id}`;
  const who = [session.user, session.database].filter(Boolean).join(' on ');
  return `session ${id}${who ? ` (${who})` : ''}`;
}

/**
 * One Monitor tab per connection and database. It queries on its own channel session, so refreshes
 * never wait behind a user's long query, and closes that session when the tab closes.
 */
export class MonitorPanel {
  private static readonly open = new Map<string, MonitorPanel>();
  private readonly channel = `monitor:${randomUUID()}`;
  private readonly busy = new Set<MonitorTab>();
  private readonly disposables: vscode.Disposable[] = [];
  private readonly post: (message: MonitorHostMessage) => void;
  private lastSessions: readonly SessionInfo[] = [];
  private channelOpened = false;

  static show(ctx: FeatureContext, target: AdminTarget): void {
    const config = ctx.manager.config(target.connectionId);
    const database = effectiveDatabase(config, target.database);
    const key = `${target.connectionId}\u0000${database}`;
    const existing = MonitorPanel.open.get(key);
    if (existing) {
      existing.panel.reveal();
      return;
    }
    const title = `Monitor: ${config.name}${database && database !== config.database ? ` / ${database}` : ''}`;
    const panel = vscode.window.createWebviewPanel('dataStudio.monitor', title, vscode.ViewColumn.Active, webviewOptions(ctx.extensionUri));
    panel.iconPath = new vscode.ThemeIcon('pulse');
    MonitorPanel.open.set(key, new MonitorPanel(ctx, panel, target.connectionId, database, key));
  }

  private constructor(
    private readonly ctx: FeatureContext,
    private readonly panel: vscode.WebviewPanel,
    private readonly connectionId: string,
    private readonly database: string,
    key: string,
  ) {
    panel.webview.html = renderHtml(panel.webview, ctx.extensionUri, 'monitor');
    const binding = bindFeaturePanel<MonitorWebviewMessage, MonitorHostMessage>(panel, (m) => this.handle(m));
    this.post = binding.post;
    this.disposables.push(
      binding.disposable,
      ctx.manager.onDidChange((id) => this.onConnectionChanged(id)),
    );
    panel.onDidDispose(() => {
      MonitorPanel.open.delete(key);
      this.disposables.forEach((d) => d.dispose());
      void ctx.manager.closeChannel(connectionId, database || undefined, this.channel);
    });
  }

  private config(): ConnectionConfig {
    return this.ctx.manager.config(this.connectionId);
  }

  private adapter() {
    this.channelOpened = true;
    return this.ctx.manager.adapter(this.connectionId, this.database || undefined, this.channel);
  }

  /** Disconnecting the connection closes our channel too; stop refreshing so it is not silently reopened. */
  private onConnectionChanged(id: string): void {
    if (id !== this.connectionId || !this.channelOpened) return;
    if (!this.ctx.manager.isChannelAlive(this.connectionId, this.database || undefined, this.channel)) {
      this.channelOpened = false;
      this.post({ type: 'disconnected' });
    }
  }

  private async handle(message: MonitorWebviewMessage): Promise<void> {
    switch (message.type) {
      case 'ready':
        return this.sendInit();
      case 'refresh':
        if (TABS.includes(message.tab)) await this.refresh(message.tab);
        return;
      case 'sessionAction':
        return this.sessionAction(message.action, message.id);
      case 'integrityCheck':
        return this.integrityCheck();
    }
  }

  private sendInit(): void {
    const config = this.config();
    this.post({
      type: 'init',
      dialect: config.dialect,
      connectionName: config.name,
      database: config.dialect === 'sqlite' ? config.filePath : this.database,
      environment: config.environment,
      readOnly: config.readOnly,
      refreshSeconds: refreshSeconds(),
    });
  }

  /** Skips a refresh of a tab whose previous refresh is still running, so slow servers do not pile up queries. */
  private async refresh(tab: MonitorTab): Promise<void> {
    if (this.busy.has(tab)) return;
    this.busy.add(tab);
    try {
      await this.load(tab);
    } catch (error) {
      log.warn(`Monitor ${tab} refresh failed: ${errorMessage(error)}`);
      this.post({ type: 'error', tab, message: errorMessage(error) });
    } finally {
      this.busy.delete(tab);
    }
  }

  private async load(tab: MonitorTab): Promise<void> {
    const at = new Date().toISOString();
    const config = this.config();
    if (tab === 'file') {
      if (config.dialect !== 'sqlite') return;
      this.post({ type: 'file', info: await readSqliteFileInfo(config.filePath), at });
      return;
    }
    if (config.dialect === 'sqlite') return;
    const adapter = await this.adapter();
    if (tab === 'sessions') {
      this.lastSessions = await fetchSessions(adapter);
      this.post({ type: 'sessions', sessions: this.lastSessions, at });
    } else if (tab === 'locks') {
      this.post({ type: 'locks', locks: await fetchLocks(adapter), at });
    } else {
      this.post({ type: 'server', info: await fetchServerInfo(adapter), at });
    }
  }

  private async confirmAction(config: ConnectionConfig, action: SessionAction, id: number): Promise<boolean> {
    const target = describeSession(this.lastSessions.find((s) => s.id === id), id);
    const verb = action === 'cancel' ? 'Cancel the running query of' : 'Terminate';
    const where = config.environment === 'production' ? `the PRODUCTION connection "${config.name}"` : `"${config.name}"`;
    const detail =
      action === 'cancel'
        ? 'The statement stops with an error; its open transaction is rolled back if it was running inside one.'
        : 'The session is disconnected and any open transaction is rolled back.';
    const button = action === 'cancel' ? 'Cancel Query' : 'Terminate Session';
    const choice = await vscode.window.showWarningMessage(`${verb} ${target} on ${where}?`, { modal: true, detail }, button);
    return choice === button;
  }

  private async sessionAction(action: unknown, id: unknown): Promise<void> {
    if ((action !== 'cancel' && action !== 'terminate') || !isValidSessionId(id)) {
      this.post({ type: 'actionResult', ok: false, message: 'Invalid request.' });
      return;
    }
    const config = this.config();
    if (config.dialect === 'sqlite') return;
    if (config.readOnly) {
      this.post({ type: 'actionResult', ok: false, message: 'This connection is read-only, so cancelling and terminating sessions is turned off.' });
      return;
    }
    if (this.lastSessions.find((s) => s.id === id)?.isSelf) {
      this.post({ type: 'actionResult', ok: false, message: 'That is the monitor’s own connection.' });
      return;
    }
    if (!(await this.confirmAction(config, action, id))) return;
    try {
      const outcome = await runSessionAction(await this.adapter(), action, id);
      log.info(`Monitor: ${action} session ${id} on "${config.name}": ${outcome.ok ? 'sent' : outcome.message}`);
      this.post({ type: 'actionResult', ...outcome });
    } catch (error) {
      this.post({ type: 'actionResult', ok: false, message: errorMessage(error) });
    }
    await this.refresh('sessions');
  }

  /** Runs on a fresh copy of the file in its own session, closed right after, so memory is not held. */
  private async integrityCheck(): Promise<void> {
    const config = this.config();
    if (config.dialect !== 'sqlite') return;
    try {
      const adapter = await this.ctx.manager.adapter(this.connectionId, undefined, this.channel);
      const result = await runIntegrityCheck(adapter);
      this.post({ type: 'integrity', ...result });
    } catch (error) {
      this.post({ type: 'integrity', ok: false, messages: [errorMessage(error)] });
    } finally {
      await this.ctx.manager.closeChannel(this.connectionId, undefined, this.channel);
    }
  }
}
