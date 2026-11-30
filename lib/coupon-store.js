import { createHmac } from 'node:crypto';

const claim = `
local hand = redis.call('GET', KEYS[1])
if hand then
  local current = redis.call('GET', ARGV[3] .. cjson.decode(hand).id)
  if current then return current end
end
local previous = redis.call('GET', KEYS[2])
if previous then
  local coupon = redis.call('GET', ARGV[3] .. cjson.decode(previous).id)
  if coupon then return coupon end
end
redis.call('SET', KEYS[1], ARGV[1], 'EX', 1209600)
redis.call('SET', KEYS[2], ARGV[1], 'EX', 604800)
redis.call('SET', KEYS[3], ARGV[1], 'EX', 1209600)
return ARGV[1]
`;
const redeem = `
local raw = redis.call('GET', KEYS[1])
if not raw then return cjson.encode({status='missing'}) end
local coupon = cjson.decode(raw)
if tonumber(coupon.expiresAt) <= tonumber(ARGV[1]) then return cjson.encode({status='expired'}) end
if coupon.redeemedAt then return cjson.encode({status='redeemed',redeemedAt=coupon.redeemedAt}) end
coupon.redeemedAt = tonumber(ARGV[1])
redis.call('SET', KEYS[1], cjson.encode(coupon), 'KEEPTTL')
return cjson.encode({status='success',redeemedAt=coupon.redeemedAt})
`;

export function couponStore(env) {
  const upstash = env.UPSTASH_REDIS_REST_URL && env.UPSTASH_REDIS_REST_TOKEN;
  const url = upstash ? env.UPSTASH_REDIS_REST_URL : env.KV_REST_API_URL;
  const token = upstash ? env.UPSTASH_REDIS_REST_TOKEN : env.KV_REST_API_TOKEN;
  const prefix = 'jbpercival:coupon:';
  async function command(args) {
    if (!url || !token) throw new Error('Coupon storage is not connected.');
    const response = await fetch(url, {method:'POST',headers:{authorization:`Bearer ${token}`,'content-type':'application/json'},body:JSON.stringify(args),signal:AbortSignal.timeout(6000)});
    if (!response.ok) throw new Error('Coupon storage is unavailable.');
    const body = await response.json();
    if (body.error) throw new Error('Coupon storage is unavailable.');
    return body.result == null ? null : JSON.parse(body.result);
  }
  return {
    read: id => command(['GET',prefix+id]),
    issue: (guest,coupon) => command(['EVAL',claim,3,
      'jbpercival:claim:'+guest.handId,
      'jbpercival:weekly:'+createHmac('sha256',env.GUEST_TOKEN_SECRET).update(guest.phone).digest('hex'),
      prefix+coupon.id,JSON.stringify(coupon),Date.now(),prefix]),
    redeem: (id,now=Date.now()) => command(['EVAL',redeem,1,prefix+id,now]),
    async allowRedemptionAttempt(id) {
      const attempts = await command(['EVAL',"local n=redis.call('INCR',KEYS[1]); if n==1 then redis.call('EXPIRE',KEYS[1],900) end; return n",1,'jbpercival:staff-attempts:'+id]);
      return attempts<=10;
    }
  };
}
