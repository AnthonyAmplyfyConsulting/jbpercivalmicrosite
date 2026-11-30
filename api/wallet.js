import { handleWallet } from '../lib/wallet-api.js';
import { couponStore } from '../lib/coupon-store.js';
import { identityFromEnv, signPass } from '../lib/apple-pass.js';

export default {
  fetch(request) {
    const env=process.env;
    return handleWallet(request,env,{store:couponStore(env),identity:()=>identityFromEnv(env),sign:signPass});
  }
};
