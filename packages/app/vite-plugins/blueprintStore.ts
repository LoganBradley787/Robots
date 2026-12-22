import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, unlinkSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import type { Plugin } from 'vite';
import { gitBuild } from '../../cli/src/gitBuild.ts';
import { BLUEPRINTS, handleBlueprintRequest, handleShelfRequest, REPLAYS, WORLDS, type FileStore, type StoreOptions } from '../src/storage/blueprintHandler.ts';

/** Serves a folder of JSON files at `route` during `vite dev`. The handler rejects any name that could escape it. */
function jsonFileStore(dir: string, route: string, opts: StoreOptions): Plugin {
  const store: FileStore = {
    list: () => (existsSync(dir) ? readdirSync(dir) : []),
    read: (f) => (existsSync(join(dir, f)) ? readFileSync(join(dir, f), 'utf8') : undefined),
    write: (f, text) => {
      // Write then rename, so a crash mid-write never leaves a half-written file.
      mkdirSync(dir, { recursive: true });
      const tmp = join(dir, `.${f}.tmp`);
      writeFileSync(tmp, text);
      renameSync(tmp, join(dir, f));
    },
    remove: (f) => unlinkSync(join(dir, f)),
  };
  return {
    name: `robots-${opts.noun}-store`,
    configureServer(server) {
      server.middlewares.use(route, (req, res) => {
        const chunks: Buffer[] = [];
        let size = 0;
        req.on('data', (c: Buffer) => {
          size += c.length;
          if (size <= opts.maxBytes + 1) chunks.push(c);
        });
        req.on('end', () => {
          const body = size > opts.maxBytes ? 'x'.repeat(opts.maxBytes + 1) : Buffer.concat(chunks).toString('utf8');
          const r = handleBlueprintRequest(req.method ?? 'GET', req.url ?? '/', body, store, opts);
          res.statusCode = r.status;
          res.setHeader('content-type', 'application/json');
          res.end(r.body);
        });
      });
    },
  };
}

/** `blueprints/` at /api/blueprints. */
export function blueprintStore(dir: string): Plugin {
  return jsonFileStore(dir, '/api/blueprints', BLUEPRINTS);
}

/**
 * `replays/` at /api/replays (M3): the world toolbar's Save replay writes here, and only a dev server can. It stamps each
 * replay with the commit at the moment of saving: a value built in at startup goes wrong when the server outlives a commit.
 */
export function replayStore(dir: string): Plugin {
  return jsonFileStore(dir, '/api/replays', { ...REPLAYS, stamp: () => gitBuild(dirname(dir)) });
}

/** `worlds/` at /api/worlds: Save terrain writes here, `?world=name` reads. */
export function worldStore(dir: string): Plugin {
  return jsonFileStore(dir, '/api/worlds', WORLDS);
}

/** `behaviors/` at /api/behaviors (M16): the shelf of shared behaviors, read only. Read from disk on every ask, so a file an agent just wrote is there. */
export function behaviorShelf(dir: string): Plugin {
  return {
    name: 'robots-behavior-shelf',
    configureServer(server) {
      server.middlewares.use('/api/behaviors', (req, res) => {
        const r = handleShelfRequest(req.method ?? 'GET', req.url ?? '/', {
          list: () => (existsSync(dir) ? readdirSync(dir) : []),
          read: (f) => (existsSync(join(dir, f)) ? readFileSync(join(dir, f), 'utf8') : undefined),
        });
        res.statusCode = r.status;
        res.setHeader('content-type', 'application/json');
        res.end(r.body);
      });
    },
  };
}
