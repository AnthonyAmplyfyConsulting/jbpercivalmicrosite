import { randomUUID } from 'node:crypto';
import { sheetsEvent } from '../worker/guest-api.js';

const queueKey = 'jbpercival:sheet-outbox';
const lockKey = queueKey + ':lock';

export function redisSheetOutbox(env) {
  const configured = env.UPSTASH_REDIS_REST_URL && env.UPSTASH_REDIS_REST_TOKEN;
  const url = configured ? env.UPSTASH_REDIS_REST_URL : env.KV_REST_API_URL;
  const token = configured ? env.UPSTASH_REDIS_REST_TOKEN : env.KV_REST_API_TOKEN;
  async function command(args) {
    if (!url || !token) throw new Error('Registration storage is unavailable.');
    const response = await fetch(url, {
      method:'POST', headers:{authorization:`Bearer ${token}`,'content-type':'application/json'},
      body:JSON.stringify(args), signal:AbortSignal.timeout(6000)
    });
    if (!response.ok) throw new Error('Registration storage is unavailable.');
    const body = await response.json();
    if (body.error) throw new Error('Registration storage is unavailable.');
    return body.result;
  }
  return {
    // No expiration: an interrupted Google request must never discard a guest.
    enqueue: event => command(['RPUSH',queueKey,JSON.stringify(event)]),
    acquire: owner => command(['SET',lockKey,owner,'NX','PX',120000]),
    head: () => command(['LINDEX',queueKey,0]),
    ack: (owner,event) => command(['EVAL',"if redis.call('GET',KEYS[1])==ARGV[1] and redis.call('LINDEX',KEYS[2],0)==ARGV[2] then return redis.call('LPOP',KEYS[2]) end; return nil",2,lockKey,queueKey,owner,event]),
    release: owner => command(['EVAL',"if redis.call('GET',KEYS[1])==ARGV[1] then return redis.call('DEL',KEYS[1]) end; return 0",1,lockKey,owner])
  };
}

export async function drainSheetOutbox(outbox, send, {now=Date.now, owner=randomUUID()}={}) {
  if (!await outbox.acquire(owner)) return;
  const started = now();
  try {
    // Keep guest registration before its Wallet events, even across instances.
    for (let count=0; count<8 && now()-started<50000; count++) {
      const raw = await outbox.head();
      if (!raw) return;
      const event = JSON.parse(raw);
      try { await send(event); }
      catch {
        if (now()-started>=50000) throw new Error('Sheet delivery pending.');
        await send(event); // Same immutable request ID makes retries idempotent.
      }
      if (!await outbox.ack(owner,raw)) return;
    }
  } finally { await outbox.release(owner); }
}

export function backgroundSheetSync(env, waitUntil, outbox=redisSheetOutbox(env), send=event=>sheetsEvent(env,event)) {
  const schedule = () => waitUntil(drainSheetOutbox(outbox,send).catch(()=>{
    // Pending entries stay in Redis and are retried on subsequent visits.
    console.error('Google Sheet delivery pending; durable outbox retained.');
  }));
  const sync = async (_env,payload) => {
    await outbox.enqueue({eventId:randomUUID(),...payload});
    schedule();
  };
  sync.schedule = schedule;
  return sync;
}
