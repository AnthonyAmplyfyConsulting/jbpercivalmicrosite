import { handleWallet } from '../lib/wallet-api.js';
import { couponStore } from '../lib/coupon-store.js';
import { googleIdentity, saveGooglePass } from '../lib/google-wallet.js';
import { waitUntil } from '@vercel/functions';
import { backgroundSheetSync } from '../lib/sheet-outbox.js';

export default {
  fetch(request) {
    const env=process.env;
    return handleWallet(request,env,{platform:'google',store:couponStore(env),identity:()=>googleIdentity(env),sign:saveGooglePass,sync:backgroundSheetSync(env,waitUntil)});
  }
};
