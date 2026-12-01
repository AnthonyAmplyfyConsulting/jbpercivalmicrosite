import test from 'node:test';
import assert from 'node:assert/strict';
import forge from 'node-forge';
import { unzipSync } from 'fflate';
import { mkdtempSync,writeFileSync,rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { importIdentity,signPass,passDefinition } from '../lib/apple-pass.js';
import { handleWallet } from '../lib/wallet-api.js';
import { handleRedeem } from '../lib/redeem-api.js';
import { signGuest,verifyGuest } from '../worker/guest-api.js';
import { passType } from '../worker/wallet-config.js';

const couponId='11111111-1111-4111-8111-111111111111';
const handId='22222222-2222-4222-8222-222222222222';
const requestId='33333333-3333-4333-8333-333333333333';
const secret='test-only-secret-not-a-real-credential';
const now=Date.now();
const coupon={id:couponId,handId,name:'Test Guest',reward:'blackjack',issuedAt:now,expiresAt:now+14*86400000};
const env={APPLE_WALLET_P12_BASE64:'test',APPLE_WALLET_P12_PASSWORD:'test',COUPON_REDEMPTION_PIN:'4826',GUEST_TOKEN_SECRET:secret,GOOGLE_SHEETS_WEBHOOK_URL:'https://example.test',GOOGLE_SHEETS_WEBHOOK_SECRET:'test',UPSTASH_REDIS_REST_URL:'https://redis.test',UPSTASH_REDIS_REST_TOKEN:'test'};
function post(body,origin='https://example.test',path='wallet') {
  return new Request('https://example.test/api/'+path,{method:'POST',headers:{origin,'content-type':'application/json'},body:JSON.stringify(body)});
}

test('a PKCS12 identity signs a valid detached CMS manifest and branded pass',()=>{
  // Synthetic test-only identity. No Apple or user signing credentials are needed.
  const caKeys=forge.pki.rsa.generateKeyPair(2048);
  const ca=forge.pki.createCertificate();ca.publicKey=caKeys.publicKey;ca.serialNumber='01';
  ca.validity.notBefore=new Date(now-86400000);ca.validity.notAfter=new Date(now+365*86400000);
  ca.setSubject([{name:'commonName',value:'Test authority'}]);ca.setIssuer(ca.subject.attributes);
  ca.setExtensions([{name:'basicConstraints',cA:true},{name:'keyUsage',keyCertSign:true}]);ca.sign(caKeys.privateKey,forge.md.sha256.create());
  const keys=forge.pki.rsa.generateKeyPair(2048);
  const cert=forge.pki.createCertificate();cert.publicKey=keys.publicKey;cert.serialNumber='02';
  cert.validity.notBefore=new Date(now-86400000);cert.validity.notAfter=new Date(now+100*86400000);
  cert.setSubject([{name:'commonName',value:'Test Pass Certificate'},{name:'organizationalUnitName',value:'TESTTEAM01'},{type:'0.9.2342.19200300.100.1.1',value:passType}]);
  cert.setIssuer(ca.subject.attributes);cert.setExtensions([{name:'basicConstraints',cA:false},{name:'keyUsage',digitalSignature:true}]);cert.sign(caKeys.privateKey,forge.md.sha256.create());
  const password='test-export-password';
  const p12=Buffer.from(forge.asn1.toDer(forge.pkcs12.toPkcs12Asn1(keys.privateKey,[cert,ca],password,{algorithm:'3des'})).getBytes(),'binary');
  const intermediate=forge.pki.certificateToPem(ca);
  const identity=importIdentity(p12,password,{intermediate});
  assert.equal(identity.teamId,'TESTTEAM01');
  assert.throws(()=>importIdentity(p12,'wrong',{intermediate}));
  assert.throws(()=>importIdentity(p12,password,{intermediate,expectedPassType:'pass.com.wrong'}));
  assert.throws(()=>importIdentity(p12,password,{intermediate,now:new Date(now+101*86400000)}));
  const bytes=signPass(coupon,identity,'https://example.test',{intermediate});
  const files=unzipSync(bytes);
  const pass=JSON.parse(Buffer.from(files['pass.json']).toString());
  const manifest=JSON.parse(Buffer.from(files['manifest.json']).toString());
  assert.equal(pass.passTypeIdentifier,passType);assert.equal(pass.organizationName,'J.B. Percival Co.');
  assert.equal(pass.serialNumber,'JBP-'+couponId);assert.equal(pass.coupon.primaryFields[0].value,'50% off');
  assert.equal(pass.barcodes[0].message,'https://example.test/redeem.html?coupon='+couponId);
  assert.equal(pass.featuredActions[0].type,'viewOffersRewards');
  assert.equal(pass.featuredActions[0].url,pass.barcodes[0].message);
  assert.deepEqual(pass.locations,[{latitude:41.1420044,longitude:-73.2572346,relevantText:'Nearby on Donnelly Walk.'}]);
  assert.equal(pass.maxDistance,100);
  assert.equal(pass.expirationDate,new Date(coupon.expiresAt).toISOString());
  for(const [name,digest] of Object.entries(manifest)) assert.equal(forge.md.sha1.create().update(Buffer.from(files[name]).toString('binary')).digest().toHex(),digest);
  for(const value of Object.values(files)) assert.equal(Buffer.from(value).includes(Buffer.from('PRIVATE KEY')),false);
  const dir=mkdtempSync(join(tmpdir(),'jbp-pass-test-'));
  try {
    writeFileSync(join(dir,'signature'),files.signature);writeFileSync(join(dir,'manifest.json'),files['manifest.json']);writeFileSync(join(dir,'ca.pem'),intermediate);
    const result=spawnSync('openssl',['cms','-verify','-binary','-inform','DER','-in',join(dir,'signature'),'-content',join(dir,'manifest.json'),'-CAfile',join(dir,'ca.pem'),'-purpose','any','-out',join(dir,'verified')],{encoding:'utf8'});
    assert.equal(result.status,0,result.stderr);
  }finally{rmSync(dir,{recursive:true,force:true});}
  assert.equal(passDefinition({...coupon,redeemedAt:now},identity,'https://example.test').voided,true);
  assert.deepEqual(passDefinition({...coupon,redeemedAt:now},identity,'https://example.test').locations,[]);
});

test('wallet issuance verifies the guest, counts requests, and re-downloads the same coupon',async()=>{
  const guest={purpose:'guest',phone:'+12035550123',name:'Test Guest',handId,reward:'blackjack',exp:now+86400000};
  const guestToken=await signGuest(guest,secret);
  const syncs=[];let proposed;
  const options={store:{issue:async(g,p)=>{proposed??=p;return proposed;},read:async()=>proposed},identity:async()=>({}),sign:async()=>new Uint8Array([80,75,3,4]),sync:async(e,p)=>syncs.push(p),now};
  let first;
  for(let i=0;i<2;i++){
    const response=await handleWallet(post({guestToken,handId,platform:'apple',requestId}),env,options);
    assert.equal(response.status,200);
    const body=await response.json();first??=body;
    const payload=await verifyGuest(new URL(body.url).searchParams.get('token'),secret);
    assert.equal(payload.couponId,proposed.id);assert.equal(payload.purpose,'wallet-download');
  }
  assert.equal(syncs.length,2);assert.equal(syncs[0].requestId,syncs[1].requestId);
  const download=await handleWallet(new Request(first.url),env,options);
  assert.equal(download.status,200);assert.equal(download.headers.get('content-type'),'application/vnd.apple.pkpass');
  assert.equal(syncs.length,2); // Download retries never increment the count again.
  const forged=await handleWallet(post({guestToken:guestToken+'x',handId,platform:'apple',requestId}),env,options);
  assert.equal(forged.status,403);
  assert.equal((await handleWallet(post({guestToken,handId,platform:'apple',requestId},'https://foreign.test'),env,options)).status,403);
});

test('expired links, expired rewards and missing settings cannot deliver a pass',async()=>{
  const options={store:{read:async()=>({...coupon,expiresAt:now-1})},identity:async()=>({}),sign:async()=>assert.fail('Do not sign expired rewards'),now};
  const expired=await signGuest({purpose:'wallet-download',couponId,exp:now-1},secret);
  assert.equal((await handleWallet(new Request('https://example.test/api/wallet?token='+expired),env,options)).status,403);
  const token=await signGuest({purpose:'wallet-download',couponId,exp:now+10000},secret);
  assert.equal((await handleWallet(new Request('https://example.test/api/wallet?token='+token),env,options)).status,410);
  assert.equal((await handleWallet(post({}),{},options)).status,503);
});

test('redemption requires the staff code and blocks a second redemption',async()=>{
  let redeemedAt;
  const store={read:async()=>({...coupon,redeemedAt}),allowRedemptionAttempt:async()=>true,redeem:async()=>redeemedAt?{status:'redeemed'}:(redeemedAt=now,{status:'success',redeemedAt})};
  const data={coupon:couponId,pin:env.COUPON_REDEMPTION_PIN};
  assert.equal((await handleRedeem(post({...data,pin:'wrong'},undefined,'redeem'),env,store,now)).status,403);
  assert.equal((await handleRedeem(post(data,undefined,'redeem'),{...env,COUPON_REDEMPTION_PIN:' '+env.COUPON_REDEMPTION_PIN+'\n'},store,now)).status,200);
  assert.equal((await handleRedeem(post(data,undefined,'redeem'),env,store,now)).status,409);
  const status=await handleRedeem(new Request('https://example.test/api/redeem?coupon='+couponId),env,store,now);
  assert.equal((await status.json()).status,'redeemed');
  assert.equal((await handleRedeem(post(data,undefined,'redeem'),env,{...store,allowRedemptionAttempt:async()=>false},now)).status,429);
});

test('Wallet refuses an older coupon that would change this hand’s reward',async()=>{
  const guest={purpose:'guest',phone:'+12035550123',name:'Test Guest',handId,reward:'win',exp:now+86400000};
  const guestToken=await signGuest(guest,secret);
  const response=await handleWallet(post({guestToken,handId,platform:'apple',requestId}),env,{
    store:{issue:async()=>({...coupon,handId:'old-hand',reward:'loss'})},
    identity:async()=>({}),sign:async()=>assert.fail('Never sign the wrong reward'),
    sync:async()=>assert.fail('Never count the wrong reward'),now
  });
  assert.equal(response.status,503);assert.equal((await response.json()).url,undefined);
});
