export const passType = 'pass.com.amplyfyconsulting.jbpercival';
export const rewardOffers = {
  blackjack: { title: '50% off', detail: 'One classic cocktail or draft.' },
  twentyone: { title: '50% off', detail: 'Buy any drink, get 50% off one classic cocktail or draft.' },
  win: { title: '$4 off', detail: 'One classic cocktail or draft.' },
  loss: { title: '$2 off', detail: 'One classic cocktail or draft.' }
};
export function walletConfigured(env) {
  return !!(env.APPLE_WALLET_P12_BASE64 && env.APPLE_WALLET_P12_PASSWORD &&
    env.GUEST_TOKEN_SECRET && env.GOOGLE_SHEETS_WEBHOOK_URL && env.GOOGLE_SHEETS_WEBHOOK_SECRET &&
    env.COUPON_REDEMPTION_PIN?.length>=4 && ((env.UPSTASH_REDIS_REST_URL && env.UPSTASH_REDIS_REST_TOKEN) ||
    (env.KV_REST_API_URL && env.KV_REST_API_TOKEN)));
}

export function googleWalletConfigured(env) {
  return !!(/^\d+$/.test(env.GOOGLE_WALLET_ISSUER_ID || '') && env.GOOGLE_WALLET_SERVICE_ACCOUNT_JSON &&
    env.GUEST_TOKEN_SECRET && env.GOOGLE_SHEETS_WEBHOOK_URL && env.GOOGLE_SHEETS_WEBHOOK_SECRET &&
    env.COUPON_REDEMPTION_PIN?.length>=4 && ((env.UPSTASH_REDIS_REST_URL && env.UPSTASH_REDIS_REST_TOKEN) ||
    (env.KV_REST_API_URL && env.KV_REST_API_TOKEN)));
}
