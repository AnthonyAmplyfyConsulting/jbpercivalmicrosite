import { googleSave } from '../lib/google-pass.js';
import { handleWallet } from '../lib/wallet-api.js';
import { couponStore } from '../lib/coupon-store.js';
import { identityFromEnv, signPass } from '../lib/apple-pass.js';
import { waitUntil } from '@vercel/functions';
import { backgroundSheetSync } from '../lib/sheet-outbox.js';

export default {
  fetch(request) {
    const env=process.env;
    const sync = backgroundSheetSync(env,waitUntil);
    if (request.method==='GET') sync.schedule();
    return handleWallet(request,env,{store:couponStore(env),identity:()=>identityFromEnv(env),sign:signPass,googleSave,sync});
  }
};
