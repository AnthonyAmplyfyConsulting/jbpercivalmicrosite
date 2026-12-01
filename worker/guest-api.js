import { publicHand } from './game.js';
import { walletConfigured, googleWalletConfigured } from './wallet-config.js';

export const consentVersion = 'jbp-sms-optional-2026-12-01';
export const events = ['Vinyl Night', 'House Happy Hour', 'Karaoke', 'Other'];
const headers = {'cache-control':'no-store','x-content-type-options':'nosniff'};
const json = (body, status = 200) => Response.json(body, {status, headers});

export function normalizePhone(value) {
  const digits = String(value || '').replace(/\D/g, '');
  const national = digits.length === 11 && digits[0] === '1' ? digits.slice(1) : digits;
  if (!/^[2-9]\d{2}[2-9]\d{6}$/.test(national)) throw new Error('Enter a valid US mobile number.');
  return '+1' + national;
}

export function validateGuest(data) {
  const name = typeof data?.name === 'string' ? data.name.trim().replace(/\s+/g, ' ') : '';
  if (name.length < 2 || name.length > 80 || /[\x00-\x1f]/.test(name)) throw new Error('Please enter your name.');
  if (!events.includes(data.event)) throw new Error('Please choose an event.');
  if (data.ageConfirmed !== true) throw new Error('Please confirm you’re 21 or older.');
  if (data.smsConsent != null && typeof data.smsConsent !== 'boolean') throw new Error('Please review the text consent option.');
  return {name, phone:normalizePhone(data.phone), event:data.event, smsConsent:data.smsConsent === true, consentVersion};
}

function base64url(bytes) {
  return btoa(String.fromCharCode(...bytes)).replace(/\+/g,'-').replace(/\//g,'_').replace(/=+$/,'');
}
function decode(value) {
  return Uint8Array.from(atob(value.replace(/-/g,'+').replace(/_/g,'/')), c=>c.charCodeAt(0));
}
async function key(secret) {
  return crypto.subtle.importKey('raw',new TextEncoder().encode(secret),{name:'HMAC',hash:'SHA-256'},false,['sign','verify']);
}
export async function signGuest(payload, secret) {
  const body = base64url(new TextEncoder().encode(JSON.stringify(payload)));
  const signature = await crypto.subtle.sign('HMAC',await key(secret),new TextEncoder().encode(body));
  return body + '.' + base64url(new Uint8Array(signature));
}
export async function verifyGuest(token, secret) {
  try {
    const [body, signature, extra] = token.split('.');
    if (extra || !await crypto.subtle.verify('HMAC',await key(secret),decode(signature),new TextEncoder().encode(body))) return null;
    const payload = JSON.parse(new TextDecoder().decode(decode(body)));
    return payload.exp > Date.now() ? payload : null;
  } catch { return null; }
}

export async function sheetsEvent(env, payload) {
  const response = await fetch(env.GOOGLE_SHEETS_WEBHOOK_URL, {
    method:'POST',headers:{'content-type':'application/json'},
    body:JSON.stringify({...payload,secret:env.GOOGLE_SHEETS_WEBHOOK_SECRET}),
    signal:AbortSignal.timeout(25000)
  });
  if (!response.ok || !(await response.json()).ok) throw new Error('Sheet sync failed.');
}

export async function handleGuest(request, store, env, sync = sheetsEvent) {
  const session = request.headers.get('cookie')?.match(/(?:^|;\s*)jbp_hand=([a-f0-9-]{36})(?:;|$)/)?.[1];
  if (request.method === 'GET') {
    try {
      const remembered=session && store.readGuest ? !!await store.readGuest(session) : false;
      return json({appleWalletEnabled:walletConfigured(env),googleWalletEnabled:googleWalletConfigured(env),remembered});
    } catch { return json({appleWalletEnabled:walletConfigured(env),googleWalletEnabled:googleWalletConfigured(env),remembered:false}); }
  }
  if (request.method !== 'POST') return json({error:'Method not allowed.'},405);
  if (request.headers.get('origin') && request.headers.get('origin') !== new URL(request.url).origin) return json({error:'Invalid request origin.'},403);
  if (!env.GOOGLE_SHEETS_WEBHOOK_URL || !env.GOOGLE_SHEETS_WEBHOOK_SECRET || !env.GUEST_TOKEN_SECRET) {
    return json({error:'Guest registration is being connected. Please check back soon.'},503);
  }
  const raw = await request.text();
  if (raw.length > 4096) return json({error:'Request too large.'},413);
  let data, guest;
  try { data=JSON.parse(raw); if(data.remembered!==true)guest=validateGuest(data); }
  catch(error) { return json({error:error.message || 'Please check your details.'},400); }
  try {
    const hand = session ? publicHand(await store.read(session)) : null;
    if (!hand || hand.id !== data.handId || hand.revision !== data.revision || !hand.outcome || hand.outcome === 'push') return json({error:'Finish your hand before saving a reward.'},409);
    if(data.remembered===true) {
      const saved=store.readGuest ? await store.readGuest(session) : null;
      if(!saved)return json({error:'Please enter your guest details once for this browser.'},401);
      guest=validateGuest({...saved,ageConfirmed:true});
    }
    const recordedAt = new Date().toISOString();
    // Returning guests retain their original consent choice and timestamp.
    // Their new hand/reward and Wallet count are updated by wallet-request.
    if(data.remembered!==true)await sync(env,{action:'guest',...guest,handId:hand.id,reward:hand.outcome,recordedAt});
    if(store.saveGuest)await store.saveGuest(session,guest);
    const guestToken = await signGuest({purpose:'guest',phone:guest.phone,name:guest.name,handId:hand.id,reward:hand.outcome,exp:Date.now()+86400000},env.GUEST_TOKEN_SECRET);
    const response=json({ok:true,guestToken,remembered:!!store.saveGuest,appleWalletEnabled:walletConfigured(env),googleWalletEnabled:googleWalletConfigured(env)});
    const secure=new URL(request.url).protocol==='https:'?'; Secure':'';
    response.headers.set('set-cookie',`jbp_hand=${session}; Path=/; Max-Age=2592000; HttpOnly; SameSite=Lax${secure}`);
    return response;
  } catch {
    return json({error:'We couldn’t save your details. Please try again.'},503);
  }
}
