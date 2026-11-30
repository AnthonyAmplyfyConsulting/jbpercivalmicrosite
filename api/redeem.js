import { handleRedeem } from '../lib/redeem-api.js';
import { couponStore } from '../lib/coupon-store.js';
export default {fetch(request){return handleRedeem(request,process.env,couponStore(process.env));}};
