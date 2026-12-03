import { createHash, timingSafeEqual } from 'node:crypto';
import { rewardOffers } from '../worker/wallet-config.js';

const json=(body,status=200)=>Response.json(body,{status,headers:{'cache-control':'no-store','x-content-type-options':'nosniff','referrer-policy':'no-referrer'}});
const uuid=/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/;
export async function handleRedeem(request,env,store,now=Date.now(),onRedeemed=()=>{}) {
  const url=new URL(request.url);
  if (!['GET','POST'].includes(request.method)) return json({error:'Method not allowed.'},405);
  if (request.method==='POST' && request.headers.get('origin') && request.headers.get('origin')!==url.origin) return json({error:'Invalid request origin.'},403);
  let data;
  if (request.method==='POST') {
    try {const raw=await request.text();if(raw.length>1024)return json({error:'Request too large.'},413);data=JSON.parse(raw);}
    catch {return json({error:'Invalid request.'},400);}
  }
  const id=data?.coupon || url.searchParams.get('coupon');
  if (!uuid.test(id || '')) return json({error:'This reward link is invalid.'},400);
  try {
    const coupon=await store.read(id);
    if (!coupon || !rewardOffers[coupon.reward]) return json({error:'This reward could not be found.'},404);
    if (request.method==='GET') return json({reward:rewardOffers[coupon.reward],expiresAt:coupon.expiresAt,status:coupon.redeemedAt?'redeemed':coupon.expiresAt<=now?'expired':'valid'});
    const staffPin=env.COUPON_REDEMPTION_PIN?.trim();
    if (!staffPin || staffPin.length<4) return json({error:'Staff redemption is not connected.'},503);
    if (!await store.allowRedemptionAttempt(id)) return json({error:'Too many authorization attempts. Please try again in 15 minutes.'},429);
    const hash=value=>createHash('sha256').update(value).digest();
    if (typeof data.pin!=='string' || data.pin.length>128 || !timingSafeEqual(hash(data.pin),hash(staffPin))) return json({error:'Staff authorization failed.'},403);
    const result=await store.redeem(id,now);
    if (result.status==='success') {
      try { onRedeemed(id); } catch { /* The canonical coupon has already been redeemed. */ }
      return json({status:'redeemed',redeemedAt:result.redeemedAt});
    }
    return json({error:result.status==='redeemed'?'This reward has already been redeemed.':'This reward is no longer valid.'},409);
  } catch {return json({error:'Reward validation is temporarily unavailable.'},503);}
}
