import { randomUUID } from 'node:crypto';
import { verifyGuest, signGuest, sheetsEvent, normalizePhone } from '../worker/guest-api.js';
import { rewardOffers, walletConfigured, googleWalletConfigured } from '../worker/wallet-config.js';

const uuid=/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/;
const json=(body,status=200)=>Response.json(body,{status,headers:{'cache-control':'no-store','x-content-type-options':'nosniff'}});

export async function handleWallet(request,env,{store,identity,sign,googleSave,sync=sheetsEvent,now=Date.now()}={}) {
  const url=new URL(request.url);
  if (request.method==='GET') {
    if (!walletConfigured(env)) return json({error:'Apple Wallet is unavailable.'},503);
    const payload=await verifyGuest(url.searchParams.get('token') || '',env.GUEST_TOKEN_SECRET);
    if (payload?.purpose!=='wallet-download' || !uuid.test(payload.couponId || '')) return json({error:'This download link has expired. Open your reward and try again.'},403);
    try {
      const coupon=await store.read(payload.couponId);
      if (!coupon || coupon.expiresAt<=now) return json({error:'This reward has expired.'},410);
      const bytes=await sign(coupon,await identity(),url.origin);
      return new Response(bytes,{headers:{'content-type':'application/vnd.apple.pkpass','content-disposition':'attachment; filename="JB-Percival-Reward.pkpass"','cache-control':'private, no-store','x-content-type-options':'nosniff','referrer-policy':'no-referrer'}});
    } catch { return json({error:'The Wallet pass could not be delivered. Please try again.'},503); }
  }
  if (request.method!=='POST') return json({error:'Method not allowed.'},405);
  if (request.headers.get('origin') && request.headers.get('origin')!==url.origin) return json({error:'Invalid request origin.'},403);
  let data;
  try { const raw=await request.text(); if (raw.length>4096) return json({error:'Request too large.'},413);data=JSON.parse(raw); }
  catch { return json({error:'Invalid request.'},400); }
  if (!['apple','google'].includes(data.platform) || !uuid.test(data.requestId || '')) return json({error:'Invalid wallet request.'},400);
  if (data.platform==='apple' ? !walletConfigured(env) : !googleWalletConfigured(env)) return json({error:'This Wallet is temporarily unavailable.'},503);
  const guest=await verifyGuest(data.guestToken || '',env.GUEST_TOKEN_SECRET);
  if (guest?.purpose!=='guest' || guest.handId!==data.handId || !rewardOffers[guest.reward] || !guest.name) return json({error:'Please save your guest details again before adding your reward.'},403);
  try { if (normalizePhone(guest.phone)!==guest.phone) return json({error:'Invalid guest details.'},403); }
  catch { return json({error:'Invalid guest details.'},403); }
  try {
    const signer=data.platform==='apple'?await identity():null;
    const proposed={id:randomUUID(),handId:guest.handId,name:guest.name,reward:guest.reward,issuedAt:now,expiresAt:now+14*86400000};
    const coupon=await store.issue(guest,proposed);
    if (!coupon || coupon.expiresAt<=now) return json({error:'This reward has expired.'},410);
    if(coupon.handId!==guest.handId || coupon.reward!==guest.reward)throw new Error('Coupon does not match this hand.');
    let saveUrl;
    if (data.platform==='apple') await sign(coupon,signer,url.origin);
    else saveUrl=await googleSave(coupon,env,url.origin);
    await sync(env,{action:'wallet-request',phone:guest.phone,handId:coupon.handId,reward:coupon.reward,platform:data.platform,requestId:data.requestId});
    if (data.platform==='google') return json({url:saveUrl,reward:coupon.reward,reused:coupon.id!==proposed.id});
    const token=await signGuest({purpose:'wallet-download',couponId:coupon.id,exp:Math.min(now+3600000,coupon.expiresAt)},env.GUEST_TOKEN_SECRET);
    return json({url:url.origin+'/api/wallet?token='+encodeURIComponent(token),reward:coupon.reward,reused:coupon.id!==proposed.id});
  } catch { return json({error:'Your pass could not be prepared. Please try again shortly.'},503); }
}
