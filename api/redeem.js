import { handleRedeem } from '../lib/redeem-api.js';
import { couponStore } from '../lib/coupon-store.js';
import { completeGooglePass } from '../lib/google-wallet.js';
import { googleWalletConfigured } from '../worker/wallet-config.js';
import { waitUntil } from '@vercel/functions';
export default {fetch(request){
  const env=process.env;
  return handleRedeem(request,env,couponStore(env),Date.now(),id=>{
    if(googleWalletConfigured(env))waitUntil(completeGooglePass(id,env).catch(()=>console.error('Google Wallet redemption display update failed.')));
  });
}};
