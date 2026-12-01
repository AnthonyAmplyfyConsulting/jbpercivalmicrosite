export const passType = 'pass.com.amplyfyconsulting.jbpercival';
export const rewardOffers = {
  blackjack: { title: '50% off', detail: 'One house original or draft.' },
  twentyone: { title: '50% off', detail: 'Buy any drink, get 50% off one house original or draft.' },
  win: { title: '$4 off', detail: 'One house original or draft.' },
  loss: { title: '$2 off', detail: 'One house original or draft.' }
};
function sharedConfigured(env) {
  return !!(
    env.GUEST_TOKEN_SECRET && env.GOOGLE_SHEETS_WEBHOOK_URL && env.GOOGLE_SHEETS_WEBHOOK_SECRET &&
    env.COUPON_REDEMPTION_PIN?.length>=4 && ((env.UPSTASH_REDIS_REST_URL && env.UPSTASH_REDIS_REST_TOKEN) ||
    (env.KV_REST_API_URL && env.KV_REST_API_TOKEN)));
}

export function walletConfigured(env) {
  return !!(sharedConfigured(env) && env.APPLE_WALLET_P12_BASE64 && env.APPLE_WALLET_P12_PASSWORD);
}
export function googleWalletConfigured(env) {
  return !!(sharedConfigured(env) && env.GOOGLE_WALLET_ENABLED === 'true' &&
    /^\d+$/.test(env.GOOGLE_WALLET_ISSUER_ID || '') && env.GOOGLE_WALLET_SERVICE_ACCOUNT_JSON);
}
