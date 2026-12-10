/** Chooses the parser for a scanned file. Pure: the caller reads files and supplies related .env values. */
import { type DiscoveredConnection } from './candidate';
import { candidatesFromCompose } from './compose';
import { parseDotEnv } from './dotenv';
import { candidatesFromEnv } from './envCandidates';
import { candidatesFromRails, candidatesFromSpringProperties, candidatesFromSpringYaml } from './frameworks';

export type DiscoveryFileKind = 'env' | 'compose' | 'rails' | 'springProperties' | 'springYaml';

/** The glob of every file kind below, for vscode.workspace.findFiles. */
export const DISCOVERY_GLOB =
  '**/{.env,.env.local,.env.development,.env.development.local,docker-compose.yml,docker-compose.yaml,compose.yml,compose.yaml,database.yml,application.properties,application.yml,application.yaml}';
export const DISCOVERY_EXCLUDE = '**/{node_modules,.git,vendor,dist,build,out,target,.venv,venv,__pycache__,.next,coverage,bower_components}/**';

/** Which parser applies to a path (forward or back slashes), if any. */
export function discoveryFileKind(path: string): DiscoveryFileKind | undefined {
  const parts = path.split(/[\\/]/);
  const name = parts[parts.length - 1];
  if (/^\.env(\.local|\.development|\.development\.local)?$/.test(name)) return 'env';
  if (/^(docker-)?compose\.ya?ml$/.test(name)) return 'compose';
  if (name === 'database.yml' && parts[parts.length - 2] === 'config') return 'rails';
  if (name === 'application.properties') return 'springProperties';
  if (/^application\.ya?ml$/.test(name)) return 'springYaml';
  return undefined;
}

export interface DiscoveryContext {
  /** Values of the .env file that applies (same folder, or the Rails project root); empty if none. */
  readonly env: ReadonlyMap<string, string>;
  /** Makes relative SQLite paths absolute. */
  readonly resolveRelative: (path: string) => string;
  /** The OS user, for Rails PostgreSQL entries without a username. */
  readonly defaultUser?: string;
}

/** Candidates in one file. Unknown kinds and unparsable content yield nothing. */
export function discoverInText(kind: DiscoveryFileKind, text: string, context: DiscoveryContext): DiscoveredConnection[] {
  const options = { resolveRelative: context.resolveRelative, env: context.env, defaultUser: context.defaultUser };
  switch (kind) {
    case 'env':
      return candidatesFromEnv(parseDotEnv(text), options);
    case 'compose':
      return candidatesFromCompose(text, context.env);
    case 'rails':
      return candidatesFromRails(text, options);
    case 'springProperties':
      return candidatesFromSpringProperties(text, options);
    case 'springYaml':
      return candidatesFromSpringYaml(text, options);
  }
}
