import test from 'node:test';
import assert from 'node:assert/strict';
import { normalizePhone, validateGuest, handleGuest, signGuest, verifyGuest } from '../worker/guest-api.js';
import { deal, act } from '../worker/game.js';

const secret='test-only-secret-with-at-least-32-bytes';
const env={GOOGLE_SHEETS_WEBHOOK_URL:'https://example.test/sync',GOOGLE_SHEETS_WEBHOOK_SECRET:secret,GUEST_TOKEN_SECRET:secret};
const valid={name:'Test Guest',phone:'(203) 555-0123',event:'Vinyl Night',smsConsent:true,ageConfirmed:true};
const request = (body, cookie='jbp_hand=12345678-1234-1234-1234-123456789012', origin='https://example.test') => new Request('https://example.test/api/guest',{method:'POST',headers:{'content-type':'application/json',cookie,origin},body:JSON.stringify(body)});

test('phone formats normalize to one identity; invalid and foreign inputs fail',()=>{
  assert.equal(normalizePhone(valid.phone),'+12035550123');
  assert.equal(normalizePhone('+1 203-555-0123'),'+12035550123');
  for (const phone of ['123','+44 20 7946 0123','1111111111']) assert.throws(()=>normalizePhone(phone));
});
test('guest validation allows no SMS consent but requires age, name and a real event',()=>{
  assert.equal(validateGuest(valid).smsConsent,true);
  assert.equal(validateGuest({...valid,smsConsent:false}).smsConsent,false);
  assert.equal(validateGuest({...valid,smsConsent:undefined}).smsConsent,false);
  for (const change of [{smsConsent:'true'},{ageConfirmed:false},{name:''},{event:'Unknown'}]) assert.throws(()=>validateGuest({...valid,...change}));
});
test('guest tokens reject edits and expiry',async()=>{
  const token=await signGuest({phone:'+12035550123',exp:Date.now()+10000},secret);
  assert.equal((await verifyGuest(token,secret)).phone,'+12035550123');
  assert.equal(await verifyGuest(token+'x',secret),null);
  assert.equal(await verifyGuest(await signGuest({exp:0},secret),secret),null);
});
test('server saves the reward from the session and permits repeat phone submissions',async()=>{
  const round=deal(['AS','9D','KD','6S'].reverse());
  const store={read:async()=>({revision:1,state:JSON.stringify(round)})};
  const calls=[];const sync=async(env,data)=>calls.push(data);
  for (const phone of [valid.phone,'+1 203-555-0123']) {
    const response=await handleGuest(request({...valid,phone,smsConsent:false,handId:round.id,revision:1,reward:'forged'}),store,env,sync);
    assert.equal(response.status,200);
    assert.ok((await response.json()).guestToken);
  }
  assert.equal(calls.length,2);
  assert.equal(calls[0].phone,calls[1].phone);
  assert.equal(calls[0].reward,'blackjack');
  assert.equal(calls[0].action,'guest'); // No wallet tally before pass issuance.
  assert.equal(calls[0].smsConsent,false);
});
test('unfinished, pushed, foreign-session, forged-revision and cross-origin claims fail',async()=>{
  const round=deal(['10S','10H','8C','8D'].reverse());
  const store={read:async()=>({revision:1,state:JSON.stringify(round)})};
  const data={...valid,handId:round.id,revision:1};
  const sync=async()=>assert.fail('Should not sync');
  assert.equal((await handleGuest(request(data),store,env,sync)).status,409);
  act(round,'stand');assert.equal(round.outcome,'push');
  assert.equal((await handleGuest(request(data),store,env,sync)).status,409);
  assert.equal((await handleGuest(request(data,''),store,env,sync)).status,409);
  assert.equal((await handleGuest(request(data,undefined,'https://other.test'),store,env,sync)).status,403);
});
test('sync failure never returns a success token; unconfigured registration is explicit',async()=>{
  const round=deal(['AS','9D','KD','6S'].reverse());
  const store={read:async()=>({revision:1,state:JSON.stringify(round)})};
  const data={...valid,handId:round.id,revision:1};
  const response=await handleGuest(request(data),store,env,async()=>{throw new Error('offline');});
  assert.equal(response.status,503);assert.equal((await response.json()).guestToken,undefined);
  assert.equal((await handleGuest(request(data),store,{})).status,503);
});

test('a browser remembers details and binds a new guest token to each new hand without repeating consent',async()=>{
  let round=deal(['AS','9D','KD','6S'].reverse()),profile;
  const store={read:async()=>({revision:1,state:JSON.stringify(round)}),readGuest:async()=>profile,saveGuest:async(id,value)=>{profile=value;}};
  const syncs=[];
  const first=await handleGuest(request({...valid,smsConsent:false,handId:round.id,revision:1}),store,env,async(e,d)=>syncs.push(d));
  assert.match(first.headers.get('set-cookie'),/Max-Age=2592000; HttpOnly; SameSite=Lax; Secure/);
  assert.equal(first.status,200);assert.equal((await first.json()).remembered,true);
  const config=await handleGuest(new Request('https://example.test/api/guest',{headers:{cookie:'jbp_hand=12345678-1234-1234-1234-123456789012'}}),store,env);
  assert.equal((await config.json()).remembered,true);
  round=deal(['AS','9D','KD','6S'].reverse());
  const again=await handleGuest(request({remembered:true,handId:round.id,revision:1}),store,env,async(e,d)=>syncs.push(d));
  const result=await again.json();assert.equal(again.status,200);
  assert.equal((await verifyGuest(result.guestToken,secret)).handId,round.id);
  assert.equal(profile.smsConsent,false);assert.equal(syncs.length,1);
  profile=null;
  assert.equal((await handleGuest(request({remembered:true,handId:round.id,revision:1}),store,env,async()=>{})).status,401);
});
