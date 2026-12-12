// Wspólna konfiguracja aplikacji (Netlify i lokalnie).
import business from '../config/business.json' with { type: 'json' };
import services from '../config/services.json' with { type: 'json' };
import { createApi } from './api.js';

export function buildApi(storage, env = process.env) {
  return createApi({
    business,
    services,
    storage,
    ownerPassword: env.OWNER_PASSWORD && env.OWNER_PASSWORD.length >= 8 ? env.OWNER_PASSWORD : null,
    sessionSecret: env.SESSION_SECRET || null,
  });
}
