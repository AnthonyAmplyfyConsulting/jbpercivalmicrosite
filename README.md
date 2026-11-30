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
name, phone, event preference, age confirmation and affirmative SMS consent.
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

## Wallet integration boundary

Pass signing, Google Wallet and redemption are deliberately unfinished in this
phase. `/api/wallet` returns 501 and `/api/guest` advertises
`appleWalletEnabled: false`. The prepared official, unmodified Apple badge stays
hidden until there is a compatible signed pass to deliver. Do not expose a fake
success state or fabricate a redeemable coupon/QR.

Next phase: sign and persist a pass associated with the verified guest/hand,
then call `sheetsEvent` with `action: 'wallet-request'`, normalized phone,
platform (`apple` or `google`), hand ID and a server-generated stable request UUID.
Retry a failed sync with the same UUID. Re-adding an existing valid pass must
remain allowed. WalletEvents is a hidden idempotency ledger, and the Guests tally
is recomputed under the same lock. An issued pass request is not proof of a
successful Wallet save. Apple registration callbacks can be tracked separately
when pass web services are implemented.

Before launch, enforce the one-play-per-phone-per-week policy on the server,
issue 14-day expiry, and implement authenticated staff redemption with atomic
single-use status. This phase shows the coupon design only. Do not treat the
preview reward code as a live redeemable coupon.

## Development

`npm test` checks gameplay, hand isolation, registration validation and sync logic.
`npm run build` bundles the Worker preview. `npm run dev` runs its local preview.
Vercel serves `public/` and `api/` directly with the existing Redis integration.

Logos: client-supplied RGB brand assets. Cocktail cutout retained from the original microsite.
Apple badge source: https://developer.apple.com/assets/elements/badges/add-to-apple-wallet/add-to-apple-wallet.svg
Apple badge: unmodified Apple-provided artwork. Badge guidelines:
https://developer.apple.com/wallet/add-to-apple-wallet-guidelines/
