import test from 'node:test';
import assert from 'node:assert/strict';
import { handleHand } from '../worker/hand-api.js';
import { act, deal } from '../worker/game.js';

const browser='aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const start=1700000000000;
const cooldown=20*60*1000;
const cards=(...draws)=>deal(draws.reverse());
function memory(round) {
  const rows=new Map(round?[[browser,{revision:1,state:JSON.stringify(round)}]]:[]);
  return {
    rows,
    read:async id=>structuredClone(rows.get(id)||null),
    write:async(id,revision,state)=>{
      const current=rows.get(id);
      if((current?.revision||0)===revision)rows.set(id,{revision:revision+1,state});
      return structuredClone(rows.get(id));
    }
  };
}
function request(action,revision=1,cookie=browser) {
  return new Request('https://example.test/api/hand',{
    method:action?'POST':'GET',headers:{...(cookie?{cookie:'jbp_hand='+cookie}:{}),'content-type':'application/json'},
    ...(action?{body:JSON.stringify({action,revision})}:{})
  });
}

test('the cookie cooldown survives reloads, denies an early hand, and permits exactly 20 minutes',async()=>{
  const round=cards('AS','9D','KD','6S');round.completedAt=start;
  const store=memory(round);
  const loaded=await (await handleHand(request(),store,{now:start+1})).json();
  assert.equal(loaded.nextPlayAt,start+cooldown);
  const denied=await handleHand(request('deal'),store,{now:start+cooldown-1000});
  assert.equal(denied.status,429);assert.equal(denied.headers.get('retry-after'),'1');
  assert.equal((await denied.json()).hand.id,round.id);
  assert.equal(store.rows.get(browser).revision,1);
  const allowed=await handleHand(request('deal'),store,{now:start+cooldown});
  assert.equal(allowed.status,200);
  assert.notEqual((await allowed.json()).id,round.id);
  assert.match(allowed.headers.get('set-cookie'),/Max-Age=2592000; HttpOnly; SameSite=Lax; Secure/);
});

test('completion starts the timer; a push can redeal immediately',async()=>{
  const round=cards('10S','9D','8C','8D');const store=memory(round);
  const finished=await (await handleHand(request('stand'),store,{now:start})).json();
  assert.equal(finished.outcome,'win');assert.equal(finished.nextPlayAt,start+cooldown);
  const tied=cards('AS','AH','KD','QS');tied.completedAt=start;
  const response=await handleHand(request('deal'),memory(tied),{now:start+1});
  assert.equal(response.status,200);assert.notEqual((await response.json()).id,tied.id);
});

test('an unfinished hand resumes, concurrent deals converge, and a cleared cookie starts fresh',async()=>{
  const round=cards('10S','9D','8C','8D');const store=memory(round);
  const resumed=await (await handleHand(request('deal'),store,{now:start})).json();
  assert.equal(resumed.id,round.id);assert.equal(store.rows.get(browser).revision,1);
  const done=cards('AS','9D','KD','6S');done.completedAt=start;
  store.rows.set(browser,{revision:1,state:JSON.stringify(done)});
  const responses=await Promise.all([handleHand(request('deal'),store,{now:start+cooldown}),handleHand(request('deal'),store,{now:start+cooldown})]);
  const hands=await Promise.all(responses.map(r=>r.json()));
  assert.equal(hands[0].id,hands[1].id);assert.equal(hands[0].revision,2);
  const fresh=await handleHand(request('deal',undefined,null),store,{now:start+cooldown+1});
  assert.equal(fresh.status,200);assert.notEqual((await fresh.json()).id,hands[0].id);
});

test('there is no nightly cap: successive eligible hands continue past three plays',async()=>{
  const store=memory();
  for(let i=0;i<7;i++){
    const round=cards('AS','9D','KD','6S');round.completedAt=start+i*cooldown;
    store.rows.set(browser,{revision:i+1,state:JSON.stringify(round)});
    const response=await handleHand(request('deal',i+1),store,{now:start+(i+1)*cooldown});
    assert.equal(response.status,200);
  }
});
