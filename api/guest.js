import { handleGuest } from '../worker/guest-api.js';
import { redisHandStore } from '../worker/redis-store.js';
import { waitUntil } from '@vercel/functions';
import { backgroundSheetSync } from '../lib/sheet-outbox.js';

export default {
  fetch(request) {
    const env = process.env;
    const url = env.UPSTASH_REDIS_REST_URL || env.KV_REST_API_URL;
    const token = env.UPSTASH_REDIS_REST_TOKEN || env.KV_REST_API_TOKEN;
    const sync = backgroundSheetSync(env,waitUntil);
    if (request.method==='GET') sync.schedule();
    return handleGuest(request, redisHandStore(url, token), env, sync);
  }
};
