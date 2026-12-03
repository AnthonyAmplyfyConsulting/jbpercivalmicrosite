import { createPrivateKey, sign } from 'node:crypto';
import { rewardOffers } from '../worker/wallet-config.js';

const api='https://walletobjects.googleapis.com/walletobjects/v1/';
const tokenEndpoint='https://oauth2.googleapis.com/token';
const localized=value=>({defaultValue:{language:'en-US',value}});
let cachedToken;
export function googleIdentity(env) {
  const account=JSON.parse(env.GOOGLE_WALLET_SERVICE_ACCOUNT_JSON);
  if(account.type!=='service_account' || !/^[^\s@]+@[^\s@]+\.iam\.gserviceaccount\.com$/.test(account.client_email || '') || !/^\d+$/.test(env.GOOGLE_WALLET_ISSUER_ID || ''))throw new Error('Invalid Google Wallet identity.');
  const key=createPrivateKey(account.private_key);
  if(key.asymmetricKeyType!=='rsa' || key.asymmetricKeyDetails.modulusLength<2048)throw new Error('Invalid signing key.');
  return {email:account.client_email,key,keyId:account.private_key_id,issuer:env.GOOGLE_WALLET_ISSUER_ID};
}
export function signGoogleJWT(payload,identity) {
  const encode=value=>Buffer.from(JSON.stringify(value)).toString('base64url');
  const input=encode({alg:'RS256',typ:'JWT',...(identity.keyId?{kid:identity.keyId}:{})})+'.'+encode(payload);
  return input+'.'+sign('RSA-SHA256',Buffer.from(input),identity.key).toString('base64url');
}
export function googlePass(coupon,identity,origin) {
  const offer=rewardOffers[coupon.reward];
  if(!offer)throw new Error('Unknown reward.');
  const classId=identity.issuer+'.jbpercival_'+coupon.reward+'_v1';
  const redeemUrl=origin+'/redeem.html?coupon='+coupon.id;
  return {
    passClass:{id:classId,issuerName:'J.B. Percival Co.',provider:'J.B. Percival Co.',title:offer.title+' · '+offer.detail,
      reviewStatus:'UNDER_REVIEW',redemptionChannel:'INSTORE',hexBackgroundColor:'#203555',countryCode:'US',
      titleImage:{sourceUri:{uri:origin+'/logo.jpg'},contentDescription:localized('J.B. Percival Co.')},
      details:offer.detail,finePrint:'Valid for 14 days. One coupon per check. Classics and espresso martinis excluded. Must be 21 or older.',
      merchantLocations:[{latitude:41.1420044,longitude:-73.2572346}]},
    passObject:{id:identity.issuer+'.jbpercival_'+coupon.id.replaceAll('-','_'),classId,
      state:coupon.redeemedAt?'COMPLETED':coupon.expiresAt<=Date.now()?'EXPIRED':'ACTIVE',
      validTimeInterval:{start:{date:new Date(coupon.issuedAt).toISOString()},end:{date:new Date(coupon.expiresAt).toISOString()}},
      barcode:{type:'QR_CODE',value:redeemUrl},
      textModulesData:[{id:'guest',header:'Guest',body:coupon.name}],
      heroImage:{sourceUri:{uri:origin+'/cocktail.webp'},contentDescription:localized('House cocktails at J.B. Percival Co.')},
      appLinkData:{displayText:localized('Redeem reward'),webAppLinkInfo:{appTarget:{targetUri:{uri:redeemUrl,description:'Redeem reward'}}}},
      linksModuleData:{uris:[{id:'redeem',uri:redeemUrl,description:'Redeem reward'}]}}
  };
}
async function accessToken(identity,fetcher) {
  const now=Math.floor(Date.now()/1000);
  if(cachedToken?.email===identity.email && cachedToken.keyId===identity.keyId && cachedToken.expires>now+60)return cachedToken.value;
  const assertion=signGoogleJWT({iss:identity.email,scope:'https://www.googleapis.com/auth/wallet_object.issuer',aud:tokenEndpoint,iat:now,exp:now+3600},identity);
  const response=await fetcher(tokenEndpoint,{method:'POST',headers:{'content-type':'application/x-www-form-urlencoded'},body:new URLSearchParams({grant_type:'urn:ietf:params:oauth:grant-type:jwt-bearer',assertion}),signal:AbortSignal.timeout(12000)});
  if(!response.ok)throw new Error('Google authentication failed: '+response.status);
  const token=await response.json();
  if(!token.access_token)throw new Error('Missing access token.');
  cachedToken={email:identity.email,keyId:identity.keyId,value:token.access_token,expires:now+Number(token.expires_in || 3600)};
  return token.access_token;
}
async function googleRequest(path,identity,fetcher,method='GET',body) {
  const token=await accessToken(identity,fetcher);
  return fetcher(api+path,{method,headers:{authorization:'Bearer '+token,'content-type':'application/json'},...(body?{body:JSON.stringify(body)}:{}),signal:AbortSignal.timeout(12000)});
}
export async function saveGooglePass(coupon,identity,origin,{fetcher=fetch}={}) {
  const {passClass,passObject}=googlePass(coupon,identity,origin);
  let response=await googleRequest('offerclass/'+passClass.id,identity,fetcher);
  if(response.status===404) {
    response=await googleRequest('offerclass',identity,fetcher,'POST',passClass);
    if(response.status===409)response=await googleRequest('offerclass/'+passClass.id,identity,fetcher);
  }
  if(!response.ok)throw new Error('Google offer class failed: '+response.status);
  const cls=await response.json();
  if(cls.reviewStatus==='REJECTED')throw new Error('Google offer class rejected.');
  response=await googleRequest('offerobject',identity,fetcher,'POST',passObject);
  if(response.status===409)response=await googleRequest('offerobject/'+passObject.id,identity,fetcher,'PATCH',passObject);
  if(!response.ok)throw new Error('Google offer failed: '+response.status);
  const now=Math.floor(Date.now()/1000);
  const jwt=signGoogleJWT({iss:identity.email,aud:'google',typ:'savetowallet',iat:now,exp:now+3600,origins:[origin],payload:{offerObjects:[{id:passObject.id}]}},identity);
  return 'https://pay.google.com/gp/v/save/'+jwt;
}
export async function completeGooglePass(couponId,env,{fetcher=fetch}={}) {
  const identity=googleIdentity(env);
  const id=identity.issuer+'.jbpercival_'+couponId.replaceAll('-','_');
  const response=await googleRequest('offerobject/'+id,identity,fetcher,'PATCH',{state:'COMPLETED'});
  if(!response.ok && response.status!==404)throw new Error('Google pass update failed: '+response.status);
}
