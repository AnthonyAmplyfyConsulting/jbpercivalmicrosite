import test from 'node:test';
import assert from 'node:assert/strict';
import { backgroundSheetSync, drainSheetOutbox } from '../lib/sheet-outbox.js';

function memoryOutbox() {
  const entries=[];
  let lock;
  return {
    entries,
    enqueue:async event=>entries.push(JSON.stringify(event)),
    acquire:async owner=>lock ? null : (lock=owner),
    head:async()=>entries[0],
    ack:async(owner,raw)=>lock===owner && entries[0]===raw ? entries.shift() : null,
    release:async owner=>{if(lock===owner)lock=undefined;}
  };
}

test('registration acknowledges durable storage without waiting for Sheets',async()=>{
  const outbox=memoryOutbox(), tasks=[];
  let release;
  const google=new Promise(resolve=>{release=resolve;});
  const sync=backgroundSheetSync({},p=>tasks.push(p),outbox,async()=>google);
  await sync({}, {action:'guest',phone:'+12035550199',smsConsent:false});
  assert.equal(outbox.entries.length,1);
  assert.equal(JSON.parse(outbox.entries[0]).smsConsent,false);
  assert.equal(tasks.length,1);
  release();await Promise.all(tasks);
  assert.equal(outbox.entries.length,0);
});

test('a storage failure prevents registration acknowledgement',async()=>{
  let scheduled=false;
  const sync=backgroundSheetSync({},()=>{scheduled=true;},{enqueue:async()=>{throw new Error('offline');}});
  await assert.rejects(()=>sync({}, {action:'guest'}));
  assert.equal(scheduled,false);
});

test('delivery is ordered, retries use the same event, and only confirmed events leave the queue',async()=>{
  const outbox=memoryOutbox();
  await outbox.enqueue({action:'guest',eventId:'a'});
  await outbox.enqueue({action:'wallet-request',requestId:'stable-request'});
  const seen=[];
  await drainSheetOutbox(outbox,async event=>{
    seen.push(event);
    if(seen.length===1)throw new Error('temporary Google error');
  });
  assert.deepEqual(seen.map(e=>e.action),['guest','guest','wallet-request']);
  assert.deepEqual(seen[0],seen[1]);
  assert.equal(outbox.entries.length,0);
});

test('failed or interrupted delivery remains durable and retries on a later visit',async()=>{
  const outbox=memoryOutbox();await outbox.enqueue({eventId:'a'});
  await assert.rejects(()=>drainSheetOutbox(outbox,async()=>{throw new Error('Google unavailable');}));
  assert.equal(outbox.entries.length,1);
  await drainSheetOutbox(outbox,async()=>{});
  assert.equal(outbox.entries.length,0);
});

test('concurrent workers cannot overtake registration or acknowledge another worker’s event',async()=>{
  const outbox=memoryOutbox();await outbox.enqueue({eventId:'a'});
  await outbox.acquire('first');
  let delivered=false;
  await drainSheetOutbox(outbox,async()=>{delivered=true;},{owner:'second'});
  assert.equal(delivered,false);
  assert.equal(await outbox.ack('second',outbox.entries[0]),null);
  await outbox.release('first');
  await drainSheetOutbox(outbox,async()=>{});
  assert.equal(outbox.entries.length,0);
});
