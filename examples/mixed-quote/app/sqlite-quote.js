import { Buffer } from 'node:buffer';
import { randomUUID } from 'node:crypto';
import { renderTimeoutMs } from './quote-snapshot.js';

// The Node host owns the DatabaseSync connection and immutable build identifier.
export function sqliteQuote(db, build) {
  if (typeof build !== 'string' || !build.trim()) throw Error('A quote build ID is required');
  return (url) => {
    db.exec(`CREATE TABLE IF NOT EXISTS quotes (
      build TEXT, url TEXT, revision INTEGER NOT NULL DEFAULT 0,
      body BLOB, type TEXT, time INTEGER, PRIMARY KEY(build, url)
    ) STRICT`);
    // A restarting reader needs no write lock. Two first boots can still race.
    if (!db.prepare('SELECT 1 FROM quotes WHERE build=? AND url=?').get(build, url)) {
      db.prepare('INSERT OR IGNORE INTO quotes(build, url) VALUES (?, ?)').run(build, url);
    }
    const read = db.prepare(
      `SELECT revision, CASE WHEN revision != ? THEN body END AS body, type, time
       FROM quotes WHERE build=? AND url=?`,
    );
    // A separate table keeps existing snapshots usable across upgrades. Never
    // hold a database transaction while a supplier is producing the stream.
    db.exec(`CREATE TABLE IF NOT EXISTS quote_refresh (
      build TEXT, url TEXT, revision INTEGER, owner TEXT, expires INTEGER,
      PRIMARY KEY(build, url)
    ) STRICT`);
    // Most stale hits can stay read-only. The conditional write still has to
    // check the revision and expiry for hosts that race after this read.
    const held = db.prepare(`SELECT 1 FROM quote_refresh
      WHERE build=? AND url=? AND revision=? AND expires>?`);
    const claim = db.prepare(`INSERT INTO quote_refresh
      SELECT build, url, revision, ?, ? FROM quotes WHERE build=? AND url=? AND revision=?
      ON CONFLICT(build, url) DO UPDATE SET
        revision=excluded.revision, owner=excluded.owner, expires=excluded.expires
      WHERE quote_refresh.revision != excluded.revision OR quote_refresh.expires <= ?`);
    const release = db.prepare('DELETE FROM quote_refresh WHERE build=? AND url=? AND owner=?');
    const publish = db.prepare(`UPDATE quotes SET revision=revision+1, body=?, type=?, time=?
      WHERE build=? AND url=? AND revision=? AND (? IS NULL OR EXISTS (
        SELECT 1 FROM quote_refresh WHERE build=quotes.build AND url=quotes.url AND owner=?
      ))`);
    // Keep the revision through a purge so an older writer cannot restore the row.
    const purge = db.prepare(`UPDATE quotes SET revision=revision+1, body=NULL, type=NULL, time=NULL
      WHERE build=? AND url=?`);
    return {
      read(current) {
        const { revision, body, type, time } = read.get(current.revision ?? -1, build, url);
        if (revision === current.revision) return current;
        return { revision, body, type, time };
      },
      claimRefresh(revision, time) {
        if (held.get(build, url, revision, time)) return null;
        const owner = randomUUID();
        const expires = time + renderTimeoutMs;
        return claim.run(owner, expires, build, url, revision, time).changes
          ? { owner, expires }
          : null;
      },
      releaseRefresh(owner) {
        release.run(build, url, owner);
      },
      publish(revision, chunks, type, time, owner = null) {
        publish.run(Buffer.concat(chunks), type, time, build, url, revision, owner, owner);
      },
      invalidate() {
        purge.run(build, url);
      },
    };
  };
}
