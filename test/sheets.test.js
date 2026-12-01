import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

function sheet(name) {
  const rows = name === 'Guests' ? [Array(12).fill('Header')] : [];
  const literal = value => typeof value === 'string' && value.startsWith("'") ? value.slice(1) : value;
  const item = {
    rows,
    getLastRow:()=>rows.length,
    getRange:(row,column,height=1,width=1)=>({
      getValues:()=>Array.from({length:height},(_,r)=>Array.from({length:width},(_,c)=>rows[row+r-1]?.[column+c-1]??'')),
      getDisplayValues:()=>Array.from({length:height},(_,r)=>Array.from({length:width},(_,c)=>String(rows[row+r-1]?.[column+c-1]??''))),
      setValues:values=>values.forEach((values,r)=>values.forEach((value,c)=>{rows[row+r-1]??=[];rows[row+r-1][column+c-1]=literal(value);})),
      setNumberFormat:()=>{}
    }),
    appendRow:values=>rows.push(values.map(literal)), hideSheet:()=>{}
  };
  return item;
}

test('Sheet upserts phone identities, retains first registration, counts repeats and ignores retry UUIDs',()=>{
  const sheets={Guests:sheet('Guests')};
  let locked=false;
  const context=vm.createContext({
    ContentService:{MimeType:{JSON:'json'},createTextOutput:text=>({setMimeType:()=>JSON.parse(text)})},
    PropertiesService:{getScriptProperties:()=>({getProperty:()=> 'test-secret'})},
    LockService:{getScriptLock:()=>({waitLock:()=>{assert.equal(locked,false);locked=true;},releaseLock:()=>{locked=false;}})},
    SpreadsheetApp:{openById:()=>({getSheetByName:name=>sheets[name],insertSheet:name=>(sheets[name]=sheet(name))}),flush:()=>{}}
  });
  vm.runInContext(readFileSync(new URL('../integrations/google-sheets.gs',import.meta.url),'utf8'),context);
  const send=data=>context.doPost({postData:{contents:JSON.stringify({secret:'test-secret',...data})}});
  const guest={action:'guest',phone:'+12035550123',name:'Guest',event:'Vinyl Night',smsConsent:true,handId:'hand-1',reward:'win',consentVersion:'test'};
  assert.equal(send(guest).ok,true);
  const first=sheets.Guests.rows[1][5];
  assert.equal(send({...guest,name:'=IMPORTXML("attack")',event:'Karaoke'}).ok,true);
  assert.equal(sheets.Guests.rows.length,2);
  assert.equal(sheets.Guests.rows[1][5],first);
  assert.equal(sheets.Guests.rows[1][7],0);
  assert.equal(send({...guest,smsConsent:false}).ok,true);
  assert.equal(sheets.Guests.rows[1][3],false);
  const request={action:'wallet-request',phone:guest.phone,platform:'apple',handId:'hand-1',requestId:'11111111-1111-1111-1111-111111111111'};
  assert.equal(send(request).ok,true);
  // Historical Sheets rows can contain a numeric phone after +1 coercion.
  sheets.WalletEvents.rows[1][1]=Number(guest.phone);
  assert.equal(send(request).ok,true);
  assert.equal(send({...request,requestId:'22222222-2222-2222-2222-222222222222'}).ok,true);
  assert.equal(sheets.Guests.rows.length,2);
  assert.equal(sheets.Guests.rows[1][7],2);
  assert.equal(sheets.Guests.rows[1][8],0);
  assert.equal(sheets.WalletEvents.rows.length,3);
  assert.equal(send({...request,secret:'wrong'}).ok,false);
  assert.equal(locked,false);
});
