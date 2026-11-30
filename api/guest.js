import { handleGuest } from '../worker/guest-api.js';
import { redisHandStore } from '../worker/redis-store.js';

export default {
  fetch(request) {
    const env = process.env;
    const url = env.UPSTASH_REDIS_REST_URL || env.KV_REST_API_URL;
    const token = env.UPSTASH_REDIS_REST_TOKEN || env.KV_REST_API_TOKEN;
    return handleGuest(request, redisHandStore(url, token), env);
  }
};
