import fs from 'node:fs';
import path from 'node:path';
import { PGlite } from '@electric-sql/pglite';
import { drizzle, type PgliteDatabase } from 'drizzle-orm/pglite';
import { ensureLocalSchemaInitialized } from './bootstrap-schema.ts';
import * as schema from './schema.ts';

declare global {
  var _pgliteClient: PGlite | undefined;
  var _pgliteDb: PgliteDatabase<typeof schema> | undefined;
  var _pgliteReadyPromise: Promise<void> | undefined;
  var _pgliteShutdownRegistered: boolean | undefined;
}

const DATA_DIR = path.resolve(process.cwd(), 'data', 'npp-postgres');

function createClient(): PGlite {
  fs.mkdirSync(DATA_DIR, { recursive: true });
  return new PGlite(DATA_DIR);
}

export const getPostgresClient = (): PGlite => {
  if (!global._pgliteClient) {
    global._pgliteClient = createClient();
  }
  return global._pgliteClient;
};

function getDbInstance(): PgliteDatabase<typeof schema> {
  if (!global._pgliteDb) {
    global._pgliteDb = drizzle(getPostgresClient(), { schema });
  }
  return global._pgliteDb;
}

/**
 * Proxy around the active Drizzle PGlite database so that if PGlite recovers
 * from an unclean shutdown (e.g. hard SIGKILL in container), all existing
 * module imports transparently use the newly recovered instance.
 */
export const db: PgliteDatabase<typeof schema> = new Proxy({} as PgliteDatabase<typeof schema>, {
  get(_target, prop, receiver) {
    const activeDb = getDbInstance();
    const value = Reflect.get(activeDb, prop, receiver);
    return typeof value === 'function' ? value.bind(activeDb) : value;
  },
});

if (!global._pgliteShutdownRegistered) {
  global._pgliteShutdownRegistered = true;
  const closeGracefully = () => {
    if (global._pgliteClient) {
      global._pgliteClient.close().catch(() => {});
    }
  };
  process.once('SIGTERM', closeGracefully);
  process.once('SIGINT', closeGracefully);
}

export async function ensureDatabaseReady(): Promise<void> {
  if (!global._pgliteReadyPromise) {
    global._pgliteReadyPromise = (async () => {
      try {
        const client = getPostgresClient();
        await client.waitReady;
        await ensureLocalSchemaInitialized(client);
      } catch (err) {
        console.error('PGlite failed to open existing data directory; recovering clean PostgreSQL store:', err);
        try {
          await global._pgliteClient?.close();
        } catch {
          // Ignore close errors on failed instance
        }
        fs.rmSync(DATA_DIR, { recursive: true, force: true });
        global._pgliteClient = createClient();
        global._pgliteDb = drizzle(global._pgliteClient, { schema });
        await global._pgliteClient.waitReady;
        await ensureLocalSchemaInitialized(global._pgliteClient);
      }
    })().catch((err) => {
      global._pgliteReadyPromise = undefined;
      throw err;
    });
  }
  return global._pgliteReadyPromise;
}
