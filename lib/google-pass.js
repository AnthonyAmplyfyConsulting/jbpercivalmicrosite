import { createPrivateKey, sign } from 'node:crypto';
import { rewardOffers } from '../worker/wallet-config.js';

const api='https://walletobjects.googleapis.com/walletobjects/v1';
const enc=value=>Buffer.from(JSON.stringify(value)).toString('base64url');
const localized=value=>({defaultValue:{language:'en-US',value}});
function jwt(claims,key) {
  const input=enc({alg:'RS256',typ:'JWT'})+'.'+enc(claims);
  return input+'.'+sign('RSA-SHA256',Buffer.from(input),key).toString('base64url');
}
function identity(env) {
  const account=JSON.parse(env.GOOGLE_WALLET_SERVICE_ACCOUNT_JSON);
  if(account.type!=='service_account' || !account.client_email || !account.private_key || !/^\d+$/.test(env.GOOGLE_WALLET_ISSUER_ID)) throw Error('Invalid Google Wallet identity.');
  const key=createPrivateKey(account.private_key);
  if(key.asymmetricKeyType!=='rsa' || key.asymmetricKeyDetails.modulusLength<2048) throw Error('Invalid signing key.');
  return {email:account.client_email,key,issuer:env.GOOGLE_WALLET_ISSUER_ID};
}
async function accessToken(account,fetcher,now) {
  const assertion=jwt({iss:account.email,scope:'https://www.googleapis.com/auth/wallet_object.issuer',aud:'https://oauth2.googleapis.com/token',iat:now,exp:now+3600},account.key);
  const response=await fetcher('https://oauth2.googleapis.com/token',{method:'POST',headers:{'content-type':'application/x-www-form-urlencoded'},body:new URLSearchParams({grant_type:'urn:ietf:params:oauth:grant-type:jwt-bearer',assertion}),signal:AbortSignal.timeout(10000)});
  if(!response.ok)throw Error('Google Wallet authentication failed.');
  const data=await response.json();
  if(!data.access_token)throw Error('Missing Google access token.');
  return data.access_token;
}
export function googlePassObject(coupon,issuer,origin) {
  const offer=rewardOffers[coupon.reward];
  if(!offer)throw Error('Unknown reward.');
  const redeem=origin+'/redeem.html?coupon='+encodeURIComponent(coupon.id);
  return {
    id:issuer+'.jbp_'+coupon.id,
    classId:issuer+'.jbpercival_rewards_v1',
    state:coupon.redeemedAt?'INACTIVE':'ACTIVE',
    cardTitle:localized('J.B. Percival Co.'),
    header:localized(offer.title),
    subheader:localized('Your reward'),
    hexBackgroundColor:'#203555',
    wideLogo:{sourceUri:{uri:origin+'/logo.jpg'},contentDescription:localized('J.B. Percival Co.')},
    barcode:{type:'QR_CODE',value:redeem,alternateText:'Staff: scan to redeem'},
    validTimeInterval:{start:{date:new Date(coupon.issuedAt).toISOString()},end:{date:new Date(coupon.expiresAt).toISOString()}},
    textModulesData:[{id:'reward',header:'Reward',body:offer.detail},{id:'terms',header:'Terms',body:'One coupon per check. Valid for 14 days. Staff must verify redemption.'}],
    linksModuleData:{uris:[{id:'redeem',uri:redeem,description:'Redeem reward'}]}
  };
}
export async function googleSave(coupon,env,origin,{fetcher=fetch,now=Date.now()}={}) {
  if(coupon.expiresAt<=now)throw Error('Expired reward.');
  if(!/^https:\/\//.test(origin))throw Error('HTTPS is required.');
  const account=identity(env), seconds=Math.floor(now/1000);
  const token=await accessToken(account,fetcher,seconds);
  const object=googlePassObject(coupon,account.issuer,origin);
  async function request(path,method='GET',body) {
    return fetcher(api+path,{method,headers:{authorization:'Bearer '+token,'content-type':'application/json'},...(body?{body:JSON.stringify(body)}:{}),signal:AbortSignal.timeout(10000)});
  }
  const classPath='/genericClass/'+encodeURIComponent(object.classId);
  let response=await request(classPath);
  if(response.status===404) {
    response=await request('/genericClass','POST',{id:object.classId});
    if(!response.ok && response.status!==409)throw Error('Google Wallet class could not be created.');
  } else if(!response.ok)throw Error('Google Wallet class unavailable.');
  response=await request('/genericObject','POST',object);
  if(response.status===409) {
    // Never reset an existing redeemed object to active on a stale request.
    if(coupon.redeemedAt) {
      response=await request('/genericObject/'+encodeURIComponent(object.id),'PATCH',{state:'INACTIVE'});
      if(!response.ok)throw Error('Google Wallet status could not be updated.');
    }
  } else if(!response.ok)throw Error('Google Wallet object could not be created.');
  const signed=jwt({iss:account.email,aud:'google',typ:'savetowallet',iat:seconds,origins:[origin],payload:{genericObjects:[{id:object.id}]}},account.key);
  return 'https://pay.google.com/gp/v/save/'+signed;
}
