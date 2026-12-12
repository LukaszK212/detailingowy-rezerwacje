// Netlify Function obsługująca całe /api/* (Functions v2).
import { buildApi } from '../../lib/app.js';
import { blobsStorage } from '../../lib/storage.js';

let handle;

export default async (req) => {
  if (!handle) handle = buildApi(await blobsStorage(), process.env);
  return handle(req);
};

export const config = { path: '/api/*' };
