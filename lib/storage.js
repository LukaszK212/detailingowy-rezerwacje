// Magazyny danych. Interfejs: read() -> {db, version} | null; write(db, version) -> true | false (konflikt).
import { readFileSync, writeFileSync, renameSync, mkdirSync, existsSync } from 'node:fs';
import { dirname } from 'node:path';
import { createHash } from 'node:crypto';

const KEY = 'db';

/** Netlify Blobs — produkcja na Netlify. Zapis warunkowy po ETag chroni przed podwójną rezerwacją. */
export async function blobsStorage(storeName = 'rezerwacje') {
  const { getStore } = await import('@netlify/blobs');
  const store = getStore({ name: storeName, consistency: 'strong' });
  return {
    async read() {
      const r = await store.getWithMetadata(KEY, { type: 'json', consistency: 'strong' });
      return r ? { db: r.data, version: r.etag } : null;
    },
    async write(db, version) {
      const res = version
        ? await store.setJSON(KEY, db, { onlyIfMatch: version })
        : await store.setJSON(KEY, db, { onlyIfNew: true });
      return res.modified;
    },
  };
}

/** Plik JSON — do uruchomienia lokalnego (npm start). */
export function fileStorage(file) {
  mkdirSync(dirname(file), { recursive: true });
  const hash = (s) => createHash('sha1').update(s).digest('hex');
  return {
    async read() {
      if (!existsSync(file)) return null;
      const text = readFileSync(file, 'utf8');
      return { db: JSON.parse(text), version: hash(text) };
    },
    async write(db, version) {
      // fs jest synchroniczny, więc sprawdzenie + zapis nie przeplatają się z innymi żądaniami
      const current = existsSync(file) ? hash(readFileSync(file, 'utf8')) : null;
      if (current !== version) return false;
      const tmp = `${file}.tmp`;
      writeFileSync(tmp, JSON.stringify(db, null, 1));
      renameSync(tmp, file);
      return true;
    },
  };
}
