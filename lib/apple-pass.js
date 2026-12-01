import forge from 'node-forge';
import { zipSync } from 'fflate';
import { readFileSync } from 'node:fs';
import { passType, rewardOffers } from '../worker/wallet-config.js';

const intermediatePem = readFileSync(new URL('./apple-wwdr-g4.pem',import.meta.url),'utf8');
const images = JSON.parse(readFileSync(new URL('./wallet-images.json',import.meta.url),'utf8'));
// Venue marker from the Google Map embedded at https://jbpercival.com/contact/.
// Wallet relevance uses coordinates, rather than a Google/Toast location ID.
const venueLocation = {latitude:41.1420044,longitude:-73.2572346,relevantText:'Nearby on Donnelly Walk.'};
let cached;

export function importIdentity(p12Bytes,password,{now=new Date(),intermediate=intermediatePem,expectedPassType=passType}={}) {
  let p12;
  try { p12=forge.pkcs12.pkcs12FromAsn1(forge.asn1.fromDer(Buffer.from(p12Bytes).toString('binary')),false,password); }
  catch { throw new Error('The Wallet certificate or export password is invalid.'); }
  const bag = type => p12.getBags({bagType:type})[type] || [];
  const keys = [...bag(forge.pki.oids.pkcs8ShroudedKeyBag),...bag(forge.pki.oids.keyBag)].map(x=>x.key).filter(Boolean);
  const certificates = bag(forge.pki.oids.certBag).map(x=>x.cert).filter(Boolean);
  const authority = forge.pki.certificateFromPem(intermediate);
  if (authority.validity.notBefore>now || authority.validity.notAfter<=now) throw new Error('The Apple intermediate certificate has expired.');
  for (const cert of certificates) {
    const uid = cert.subject.getField({type:'0.9.2342.19200300.100.1.1'})?.value;
    if (uid !== expectedPassType) continue;
    if (cert.validity.notBefore>now || cert.validity.notAfter<=now) throw new Error('The Wallet signing certificate is expired or not yet valid.');
    if (!authority.verify(cert)) throw new Error('The Wallet signing certificate does not match Apple’s certificate authority.');
    const key = keys.find(item=>item.n?.compareTo(cert.publicKey.n)===0 && item.e?.compareTo(cert.publicKey.e)===0);
    if (!key || key.n.bitLength()<2048) throw new Error('The .p12 must contain the matching private key (2048 bits or stronger).');
    const teamId = cert.subject.getField('OU')?.value;
    if (!teamId) throw new Error('The Wallet certificate has no Apple Team ID.');
    return {privateKey:forge.pki.privateKeyToPem(key),certificate:forge.pki.certificateToPem(cert),passType:uid,teamId,expires:cert.validity.notAfter.getTime()};
  }
  throw new Error('Use the certificate for pass.com.amplyfyconsulting.jbpercival.');
}

export function identityFromEnv(env) {
  if (cached?.source === env.APPLE_WALLET_P12_BASE64 && cached.password === env.APPLE_WALLET_P12_PASSWORD && cached.identity.expires>Date.now()) return cached.identity;
  if (!env.APPLE_WALLET_P12_BASE64 || !env.APPLE_WALLET_P12_PASSWORD) throw new Error('Wallet signing is not connected.');
  const identity = importIdentity(Buffer.from(env.APPLE_WALLET_P12_BASE64,'base64'),env.APPLE_WALLET_P12_PASSWORD);
  cached={source:env.APPLE_WALLET_P12_BASE64,password:env.APPLE_WALLET_P12_PASSWORD,identity};
  return identity;
}

export function passDefinition(coupon,identity,origin) {
  const offer=rewardOffers[coupon.reward];
  if (!offer) throw new Error('Unknown reward.');
  return {
    formatVersion:1,passTypeIdentifier:identity.passType,teamIdentifier:identity.teamId,
    serialNumber:'JBP-'+coupon.id,organizationName:'J.B. Percival Co.',
    description:'J.B. Percival Co. — '+offer.title+' a house original or draft',
    foregroundColor:'rgb(255,255,255)',backgroundColor:'rgb(32,53,85)',labelColor:'rgb(207,225,229)',
    sharingProhibited:true,voided:!!coupon.redeemedAt,expirationDate:new Date(coupon.expiresAt).toISOString(),
    locations:coupon.redeemedAt?[]:[{...venueLocation}],maxDistance:100,
    barcodes:[{format:'PKBarcodeFormatQR',message:origin+'/redeem.html?coupon='+encodeURIComponent(coupon.id),messageEncoding:'iso-8859-1',altText:'Staff: scan to redeem'}],
    // iOS 27+ presents this native action below the pass. Older devices keep
    // the QR and Pass Details link; opening either never redeems by itself.
    featuredActions:[{identifier:'redeem-reward',type:'viewOffersRewards',url:origin+'/redeem.html?coupon='+encodeURIComponent(coupon.id)}],
    coupon:{
      primaryFields:[{key:'reward',label:'A LITTLE SOMETHING FROM THE HOUSE',value:offer.title}],
      secondaryFields:[{key:'offer',label:'YOUR REWARD',value:offer.detail}],
      auxiliaryFields:[{key:'guest',label:'GUEST',value:coupon.name},{key:'expiry',label:'VALID UNTIL',value:new Date(coupon.expiresAt).toISOString(),dateStyle:'PKDateStyleShort',timeStyle:'PKDateStyleNone',ignoresTimeZone:true}],
      backFields:[
        {key:'terms',label:'Reward terms',value:'Age 21+. One eligible drink. One coupon per check. House originals and draft beer only. Classics, including Espresso Martinis, are excluded. Valid for 14 days from issue. No cash value. Show the QR to your bartender; staff must validate and redeem it.'},
        {key:'address',label:'Find us',value:'63 Unquowa Road, Donnelly Walk, Fairfield, CT 06824'},
        {key:'contact',label:'J.B. Percival Co.',value:'info@jbpercival.com · (203) 292-6301'},
        {key:'issuer',label:'Pass support — Amplyfy',value:'https://amplyfyconsulting.com'},
        {key:'redemption',label:'Redeem reward',value:origin+'/redeem.html?coupon='+encodeURIComponent(coupon.id)}
      ]
    }
  };
}

export function signPass(coupon,identity,origin,{intermediate=intermediatePem,now=new Date()}={}) {
  if (identity.expires<=now.getTime()) throw new Error('The Wallet signing certificate has expired.');
  if (coupon.expiresAt<=now.getTime()) throw new Error('This coupon has expired.');
  const files={'pass.json':Buffer.from(JSON.stringify(passDefinition(coupon,identity,origin)))};
  for (const [name,value] of Object.entries(images)) files[name]=Buffer.from(value,'base64');
  const manifest={};
  for (const [name,value] of Object.entries(files)) manifest[name]=forge.md.sha1.create().update(Buffer.from(value).toString('binary')).digest().toHex();
  const manifestText=JSON.stringify(manifest);
  files['manifest.json']=Buffer.from(manifestText);
  const cms=forge.pkcs7.createSignedData();
  cms.content=forge.util.createBuffer(manifestText,'utf8');
  cms.addCertificate(identity.certificate);cms.addCertificate(intermediate);
  cms.addSigner({key:identity.privateKey,certificate:identity.certificate,digestAlgorithm:forge.pki.oids.sha256,authenticatedAttributes:[{type:forge.pki.oids.contentType,value:forge.pki.oids.data},{type:forge.pki.oids.messageDigest},{type:forge.pki.oids.signingTime,value:now}]});
  cms.sign({detached:true});
  files.signature=Buffer.from(forge.asn1.toDer(cms.toAsn1()).getBytes(),'binary');
  return zipSync(files,{level:6});
}
