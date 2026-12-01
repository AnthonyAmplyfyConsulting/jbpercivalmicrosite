import test from 'node:test';
import assert from 'node:assert/strict';
import { generateKeyPairSync, verify } from 'node:crypto';
import { googlePassObject, googleSave } from '../lib/google-pass.js';
import { googleWalletConfigured, walletConfigured } from '../worker/wallet-config.js';
const now=Date.now(), origin='https://example.com';
const coupon={id:'12345678-1234-1234-1234-123456789012',reward:'win',issuedAt:now,expiresAt:now+14*86400000,name:'Test Guest'};
test('Google pass shares coupon redemption URL and expiry, omits contact data',()=>{
 const p=googlePassObject(coupon,'123',origin);
 assert.equal(p.id,'123.jbp_'+coupon.id);
 assert.equal(p.barcode.value,origin+'/redeem.html?coupon='+coupon.id);
 assert.equal(p.header.defaultValue.value,'$4 off');
 assert.equal(p.validTimeInterval.end.date,new Date(coupon.expiresAt).toISOString());
 assert.equal(p.state,'ACTIVE');
 assert.equal(googlePassObject({...coupon,redeemedAt:now},'123',origin).state,'INACTIVE');
 assert.ok(!JSON.stringify(p).includes(coupon.name));
});
test('Google signing is independently gated from Apple',()=>{
 const env={GOOGLE_WALLET_ENABLED:'true',GOOGLE_WALLET_ISSUER_ID:'123',GOOGLE_WALLET_SERVICE_ACCOUNT_JSON:'{}',GUEST_TOKEN_SECRET:'secret',GOOGLE_SHEETS_WEBHOOK_URL:'x',GOOGLE_SHEETS_WEBHOOK_SECRET:'x',COUPON_REDEMPTION_PIN:'1234',UPSTASH_REDIS_REST_URL:'x',UPSTASH_REDIS_REST_TOKEN:'x'};
 assert.equal(googleWalletConfigured(env),true);
 assert.equal(walletConfigured(env),false);
 assert.equal(googleWalletConfigured({...env,GOOGLE_WALLET_ENABLED:'false'}),false);
});
test('Google save creates class/object and returns a valid short signed JWT',async()=>{
 const {privateKey,publicKey}=generateKeyPairSync('rsa',{modulusLength:2048});
 const env={GOOGLE_WALLET_ISSUER_ID:'123',GOOGLE_WALLET_SERVICE_ACCOUNT_JSON:JSON.stringify({type:'service_account',client_email:'test@example.com',private_key:privateKey.export({type:'pkcs8',format:'pem'})})};
 const calls=[];
 const fetcher=async(url,opts)=>{calls.push([url,opts.method]);return url.includes('oauth2')?Response.json({access_token:'mock'}):opts.method==='GET'?new Response(null,{status:404}):Response.json({});};
 const url=await googleSave(coupon,env,origin,{fetcher,now});
 const [h,p,s]=url.split('/').at(-1).split('.');
 assert.ok(verify('RSA-SHA256',Buffer.from(h+'.'+p),publicKey,Buffer.from(s,'base64url')));
 assert.equal(JSON.parse(Buffer.from(p,'base64url')).payload.genericObjects[0].id,'123.jbp_'+coupon.id);
 assert.deepEqual(calls.map(c=>c[1]),['POST','GET','POST','POST']);
});
