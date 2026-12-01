# J.B. Percival Co. Blackjack

Mobile blackjack with the client's original logos, navy/white Art Deco styling,
cocktail imagery, and server-authoritative rewards.

## Rewards

| Result | Reward |
| --- | --- |
| Opening blackjack | 50% off one house original or draft |
| Non-blackjack 21 that beats the dealer | Buy any drink, get 50% off one house original or draft |
| Other win | $4 off one house original or draft |
| Loss | $2 off one house original or draft |
| Push, including matching blackjacks | Free redeal, no coupon |

Dealer stands on every 17. Each hand uses a fresh uniformly shuffled 52-card deck.
Rewards do not discount classics such as the Espresso Martini.

## Google Sheet

https://docs.google.com/spreadsheets/d/1PyRmuGcBvvKyXtDJOcXeDAkrVJu0gdWkLJ8v9HoLtZI/edit

The Guests tab has one row per normalized US phone number. The form collects
name, phone, event preference, age confirmation and optional SMS consent.
The server verifies the current session's completed hand and derives the reward
from stored game state. Client-supplied rewards are never trusted.

To connect live registration:

1. Open Extensions > Apps Script from the Sheet. Paste `integrations/google-sheets.gs`.
2. Set Script Property `WEBHOOK_SECRET` to a random secret. Deploy as a web app,
   executing as the owner. Allow unauthenticated calls so the server can call it;
   the script rejects requests without the secret. The Sheet itself stays private.
3. Set Vercel `GOOGLE_SHEETS_WEBHOOK_URL` to the `/exec` URL and
   `GOOGLE_SHEETS_WEBHOOK_SECRET` to that matching secret. Set `GUEST_TOKEN_SECRET`
   to a separate random secret of at least 32 bytes. Redeploy.
4. Verify two form submissions using differently formatted versions of the same
   test phone produce one Guests row. Delete only your own test data afterward.

Concurrent writes use a ScriptLock. Name and phone cells are written as literal
text to prevent formula injection. SMS consent has a timestamp and copy version.
No guest data or credentials belong in Git or browser local storage.

A first-party Secure/HttpOnly/SameSite=Lax cookie stores only a random browser
identifier for 30 days. Its matching private Redis guest profile remembers the
validated contact details and optional SMS choice, so subsequent hands skip the
form without a login. Repeated claims do not refresh the Sheet consent timestamp.
Clearing the cookie starts a new browser identity, as requested. Cooldowns run on
the server, survive refreshes, and are independent of the Sheet phone deduplication.

## Apple Wallet and redemption

Apple Wallet uses the registered identifier `pass.com.amplyfyconsulting.jbpercival`.
The signing service reads the certificate and private key from the private Vercel
variables `APPLE_WALLET_P12_BASE64` and `APPLE_WALLET_P12_PASSWORD`. It verifies
that the certificate has the correct Pass Type ID, matches its private key,
is current, and chains to Apple's bundled public WWDR G4 certificate.
The Team ID comes from the signing certificate.

Set `COUPON_REDEMPTION_PIN` to the four-digit staff passcode.
Wallet availability remains false until signing, storage, Sheet sync, guest-token
and redemption settings are all present. The official Apple badge then appears
after the guest saves their details. Google Wallet is independently gated by its own settings; see below.

`POST /api/wallet` accepts a signed guest token and issues a durable coupon in
Redis. The reward comes from server-authoritative game state captured in that
token. Each completed eligible hand gets its own coupon and 14-day expiration;
retries and re-adds for that same hand return its original coupon. No phone-based
or nightly issuance limit applies. The browser has a server-enforced 20-minute
cooldown after a completed non-push hand; pushes redeal immediately. The Sheet keeps one guest row and counts separate pass preparation requests.
Keep the request UUID unchanged when retrying a failed request so the Sheet
ledger does not double-count retries. These are issuance-request counts, not
proof that the visitor completed the Apple Wallet save dialog.

`GET /api/wallet?token=...` returns a signed `.pkpass` using a purpose-specific,
one-hour download token. The pass has native fields for the reward, guest name
and expiration plus the client's logo and an HTTPS redemption QR. No guest phone
number is put in the QR or public redemption response. Keep the certificate and
password out of chat, Library uploads, Git, logs and public assets.

The QR opens `/redeem.html`. Staff apply the discount at the POS and enter their
four-digit code; the fourth digit submits automatically and a successful
redemption turns the screen green. `POST /api/redeem` checks that code and atomically marks the coupon
used in Redis. Retries cannot redeem it twice. Ten staff authorization attempts
are allowed per coupon per 15 minutes. Expiration is checked on the server.
Re-adding a redeemed pass delivers its voided state. Automatic push updates to
passes already saved on devices require Apple's pass web-service/APNs phase;
redemption status is always checked live at the QR destination.

Before enabling production, redeploy the current Apps Script source, configure
its matching private Vercel settings, then test one real Apple-signed pass on an
iPhone. Tests use a synthetic signing identity and verify the detached CMS
signature with OpenSSL. They do not substitute for the on-device Apple test.

## Development

`npm test` checks gameplay, hand isolation, registration validation and sync logic.
`npm run build` bundles the Worker preview. `npm run dev` runs its local preview.
Vercel serves `public/` and `api/` directly with the existing Redis integration.

Logos: client-supplied RGB brand assets. Cocktail cutout retained from the original microsite.
Apple badge source: https://developer.apple.com/assets/elements/badges/add-to-apple-wallet/add-to-apple-wallet.svg
Apple badge: unmodified Apple-provided artwork. Badge guidelines:
https://developer.apple.com/wallet/add-to-apple-wallet-guidelines/

## Wallet location relevance

Wallet passes include J.B. Percival's venue coordinates (41.1420044,
-73.2572346), verified against the map embedded on the official contact page,
and a maximum relevance distance of 100 meters. iOS controls whether the pass
appears on the Lock Screen; this is passive location relevance, not an APNs
push alert. Redeemed passes downloaded again omit location relevance. Guests
must re-add previously saved passes to receive new metadata until the pass
update web service/APNs integration is implemented. Test proximity on a real
iPhone at the venue; Simulator cannot verify the Lock Screen suggestion.

## Fast registration and Sheet delivery

Production saves each registration and Wallet request to a durable Redis outbox
before responding. Google Sheets delivery runs with Vercel waitUntil, outside
the guest-facing response. A single owner drains events in order, so the guest
row always precedes its Wallet tally. Entries have no expiry and are removed
only after Google confirms success; interrupted deliveries retry with the same
Wallet request ID. Both functions allow 120 seconds for background work.
Failed deliveries remain queued and are retried on subsequent registration,
Wallet, or configuration requests. Monitor the server log for "Google Sheet
delivery pending"; a persistent Google outage can delay Sheet updates but does
not discard saved registrations. The Sheet is an eventually consistent view;
Redis acknowledges the saved registration before the Wallet button appears.

## Google Wallet

Use the AMPLYFY Google Pay & Wallet issuer. Enable Google Wallet API in Google
Cloud, create a dedicated service account, and authorize its email as Developer
in the issuer console. In Vercel set GOOGLE_WALLET_ISSUER_ID and
GOOGLE_WALLET_SERVICE_ACCOUNT_JSON (full service account key JSON, private).
Set GOOGLE_WALLET_ENABLED=true only for a deliberate test deployment or after
Google grants publishing access. Redeploy. The generic class is provisioned
automatically by the server. Google Wallet uses the same Redis coupon ID and
14-day expiry as Apple Wallet; the staff QR and redemption PIN remain unchanged.
The Google Sheets ledger already accepts platform 'google'. The pass does not
contain phone numbers. A redeemed pass is marked inactive when prepared again;
already-saved passes are not pushed an update automatically, and their QR always
checks the authoritative live redemption record. Test both wallet buttons on
real devices and verify that redeeming in one blocks the other before launch.
Official Google button source:
https://developers.google.com/static/wallet/images/branding/temp-wallet-primary.png
