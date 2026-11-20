# Operations, UAT and release

Start with [Installing the Azupay app](README.md). Source publication is covered
separately in [Repository publication and releases](PUBLISHING.md).

## Normal order lifecycle

1. Azupay receives exactly the fixed AUD amount on a single-use PaymentRequest.
2. Only `PaymentRequestStatus.status === "COMPLETE"` is accepted. PayTo agreement
   approval alone is not settlement. `COMPLETED`, `WAITING`, expiry and return
   states never count as paid.
3. The before-order webhook checks the signed receipt, quote ID, store, order
   currency/amount, Azupay client, request, transaction ID, amount received and
   `settledBy` rail.
4. Commerce persists the order as `pending`, with its signed receipt.
5. When automatic invoicing is enabled, the private reconciliation action
   independently rereads Azupay and creates a **single full offline invoice**.
   `capture:false` does not initiate a second bank debit.

Test actual Commerce invoice/payment state and order progression on your tenant.
If autoInvoice is off, use the normal Commerce offline invoice workflow only
after verifying the matching settled transaction in Azupay.

## Set up the reconciliation schedule

The deployment manifest now includes an interval feed and rule:
`reconcile-timer` invokes private `azupay/reconcile` every five minutes
through `reconcile-rule`. The per-store `autoInvoice` setting controls
whether eligible orders are invoiced; it does not invoke the action immediately.
Deploy the full extensibility extension when installing the timer, not only
individual actions. A backend deployment without the timer cannot automatically
invoice orders.

First create a UAT paid order. In Admin, enable Automatically invoice paid orders
for its store scope, then invoke:

```sh
aio runtime action invoke azupay/reconcile --blocking --result
```

Expected result: a positive `invoiced` count and `failures: []`. Verify the order
has exactly one invoice, the right amount, no second bank debit and the expected
Commerce state. Invoke again: no second invoice should be created.

After deployment, verify the declared alarm in the same workspace:

```sh
aio runtime trigger get reconcile-timer
aio runtime rule get reconcile-rule
```

See Adobe's [alarm-feed deployment guide](https://developer.adobe.com/app-builder/docs/resources/cron-jobs/lesson2).
If alarm feeds are unavailable in your organization,
configure your existing authenticated scheduler to invoke the private Runtime
action every five minutes. Do not make reconciliation a public web action.

Verify readiness rather than merely assuming the schedule exists:

```sh
aio runtime trigger get reconcile-timer
aio runtime rule get reconcile-rule
aio runtime activation list --limit 10
```

Inspect its first scheduled activation/result. Configure monitoring for failed
activations, an `error` result, non-empty `failures`, repeated pending Azupay orders
and `RECONCILIATION_BACKLOG`. Do not log/export entire activation input payloads;
Runtime inputs contain secrets.

Disable/delete the schedule before uninstalling or retiring the workspace:

```sh
aio runtime rule disable reconcile-rule
aio runtime rule delete reconcile-rule
aio runtime trigger delete reconcile-timer
```

## Retry behavior and scale

- Azupay documents idempotency for `clientTransactionId`. For a given
  quote/store/amount/environment/experience the extension deterministically uses
  the same value. A lost HTTP response does not justify a new payment.
- Successful invoices leave the `pending` scan. Failed invoices remain available
  for the next run; a partially failed batch returns an action error plus the
  failed order IDs/codes.
- Commerce is the authority for remaining invoice quantities. Concurrent/ambiguous
  invoice responses must be checked against Commerce before manual retry.
- Existing partial payments/invoices are deliberately rejected for manual review.
  This is not a split-invoicing implementation.
- The action collects the pending order scan before it starts changing status,
  so its own updates do not shift pagination. It processes at most 2,000 pending
  orders and has a five-minute execution limit. Busy merchants need a durable,
  per-order queue/event integration with alerting before production.
- Newly created orders or other processes can still change a scan while it is
  running; later scheduled runs recover missed pending orders. Do not rely on the
  scan as a transactionally consistent financial ledger.
- Signed browser receipts last seven days. Trusted persisted orders can be
  reconciled after that; server signatures and all payment/order checks still
  apply. Keep credentials and the signing key available for old orders.

## Slow hosted-checkout opening

In the browser Network panel, inspect the `create-session` request. Long
**Waiting** time is backend time, not modal rendering or response download.
The `create-session` and `payment-status` responses' `Server-Timing` headers and
Runtime `CHECKOUT_TIMING` logs record
milliseconds for these stages, including on failure:

| Metric | Work measured |
| --- | --- |
| `commerce_client` | Associated Commerce client and authentication setup |
| `commerce_store` | Live store-view lookup used to resolve configuration in parallel with cart binding |
| `cart_ownership` | Shopper-scoped GraphQL ownership check |
| `state_init`, `cart_state_write`, `cart_state_read` | Cart-binding State access |
| `cart_bind_first`, `cart_bind_commit` | Two sequential GraphQL marker saves, including quote-save callbacks |
| `commerce_quote`, `commerce_totals` | Canonical REST quote and current totals |
| `configuration` | Scoped settings retrieval and credential decryption |
| `azupay_create` | Azupay PaymentRequest creation/readback response |
| `azupay_read` | Azupay PaymentRequest status lookup |
| `total` | Measured handler duration |

These records contain only fixed stage names and durations, never cart IDs,
tokens, receipts, credentials or provider bodies. `total` starts inside the
handler; Runtime cold start, queueing and module loading can add time before it.
Metrics omitted on a failure were not reached. A resumed saved session can also
make a separate `payment-status` request before opening hosted checkout; inspect
it separately rather than attributing all time to the modal.

Session creation loads scoped configuration concurrently with the owned-cart
binding and trusted totals. It resolves the supplied store code through live
Commerce store views, then requires that native store ID to match the canonical
quote before creating a payment. This adds a store-view read but removes
configuration loading from the serial path when cart binding takes longer.
No decrypted credentials or payment results are cached by the extension.
Overlapping metrics must not be added together to calculate `total`.

The 20 November 2026 HAR measured 18.565 seconds for `create-session`, with
18.483 seconds inside the handler: 5.419 seconds in Azupay, 5.155 seconds in
the two marker saves, 3.799 seconds loading configuration, and the remainder
in ownership, State, quote/totals and setup. That sample is not explained by
modal rendering or a large unmeasured Runtime cold start. Hiding configuration
behind cart work would remove about 3.8 seconds under the same timings, not
make the remaining external calls instantaneous. Verify the deployed change
with a new eligible UAT checkout and compare `total` and the individual stages.

Do not remove the two committed cart saves or use shopper-supplied amounts to
hide latency. Preserve cart ownership, authenticated callback binding and trusted
totals. Compare the same stages across normal UAT attempts before changing the
flow. Do not clear an outstanding payment session or pay again just to benchmark.

### Full checkout and iframe waterfall

The full 20 November HAR contains 256 requests and a **saved-session resume**,
not session creation. Initial endpoint discovery took 1.078 seconds, followed by
1.501 seconds for branding. On the payment click, endpoint discovery repeated
(1.351 seconds), then a 3.582-second status call blocked iframe navigation.
The iframe document started 19.026 seconds after the checkout document; Azupay's
payment-data response finished at 22.843 seconds. These timestamps include
shopper idle time and are not measurements of visual readiness.

Version 0.1.15 reuses validated endpoint metadata for up to one minute and opens
saved-payment frames alongside status verification. Under those timings, about
4.9 seconds of discovery/verification need no longer precede iframe loading.
This is a critical-path projection, not a measured deployed improvement.
Fresh session creation also avoids a duplicate status read when the server's
live response reports WAITING. An older backend still works, with a status read.

Successful preflights can be reused for ten minutes; payment responses remain
`no-store` and the actual action still checks the exact origin on every request.
Status actions no longer initialize an unused Commerce client. Modal polling
pauses while hidden, coalesces in-flight checks and aborts status reads on close.
Receipts, order-validation checks and provider idempotency are unchanged.

The sample also loads PayPal, Apple Pay and Google Pay outside this extension.
Review duplicate SDK initialization in the merchant storefront separately;
do not disable other payment methods as an Azupay optimization. Azupay owns the
cross-origin hosted app, its assets, GraphQL calls and Amplitude scripts. This
HAR shows their ordering, not proof that analytics blocks payment UI. Ask Azupay
to profile/defer nonessential hosted initialization; do not strip or proxy its
scripts, preload a payment before shopper intent, or weaken settlement checks.

Deploy the backend and upgrade/publish the 0.1.15 browser bundle separately.
Measure cold and warm eligible UAT sessions and saved-session resumes. Capture
click-to-dialog, iframe navigation and provider-visible readiness with browser
performance tools alongside HAR/Server-Timing; HAR alone cannot measure when
the provider UI becomes usable. Verify close/reopen, hidden-tab resume and
already-paid completion without duplicate payment creation.

## Payment without an order

This is an explicit risk of Adobe's payment-before-order session pattern.

1. Tell the shopper **do not pay again**.
2. Look up the transaction in Azupay using the request ID or the
   `commerce-<hash>` client transaction ID and match the Commerce quote/amount.
   Transaction descriptions include the internal quote ID.
3. Check Commerce first: the order may exist even when its browser response
   failed. Search using the quote ID with authorized backend tooling.
4. If the original cart is active and unchanged, restore its saved session and
   retry **order placement**, not bank payment. Confirm stock, shipping, tax,
   guest email and customer login.
5. If order recovery is impossible, refund in the Azupay dashboard under your
   authorized operational process. Record the financial reconciliation.
6. Only clear/restart the shopper session once an operator has reconciled funds.

No background worker can automatically place the shopper's cart because this
app intentionally does not persist shopper login tokens or invent consent.

## Expired, incorrect or returned payments

- A closed PaymentRequest is not silently replaced. Contact support and inspect
  Azupay before starting a fresh cart.
- Underpayment/overpayment behavior is managed by the fixed-amount Azupay product.
  The extension still requires exact `amountReceived`.
- A PayTo-only profile settled by PayID (or vice versa) is rejected. This indicates
  the profile/dashboard settings do not match; do not work around the check.
- A return detected before order placement/invoicing blocks that operation.
- Returns after an order leaves pending, and bank disputes after fulfillment,
  need a separate operational process. This release does not synchronize
  post-invoice returns, disputes or cancellations.

## Refunds and credit memos

Automated refunds are **not implemented** and the method does not advertise
`can_refund`. Do not use a Commerce online refund expecting a bank transfer.

Use the Azupay dashboard to perform an authorized refund, then create the matching
offline Commerce credit memo and update your accounting ledger. Confirm final
refund status; creating a credit memo is not proof the bank refund completed.
Do not refund twice from Commerce and Azupay.

## Keys and environment changes

- Disable new sessions, drain payments and reconcile orders before changing the
  selected environment, methods, signing key, credentials or app association.
- Keep the signing key stable across normal deploys. Rotation invalidates old
  receipts; inventory and reconcile them first. A dual-key migration is not
  implemented.
- Disablement hides/prevents new sessions but does not prevent valid already-paid
  receipts being checked with their original profile.
- The deployment production gate also applies to receipt verification. Do not
  turn it off while production orders still require reconciliation unless you are
  intentionally stopping all production processing.
- Use separate workspaces and secret sets; keep production profiles absent in a
  UAT workspace where possible.
- Add gateway rate limits/abuse monitoring for public create/status endpoints.
  CORS is not authentication. A masked cart ID and signed receipt are bearer
  capabilities; never leak them to analytics, URLs or logs.
- Runtime code logs only error codes and, for reconciliation, numeric order IDs.
  Restrict Adobe operator access to action parameters and activation metadata.

## Demo and UAT with the Azupay test bank

Use Azupay's [Testing the Pay by Bank App guide](https://developer.azupay.com.au/docs/test-accounts-1-click-checkout)
as the authority for current test accounts and expected outcomes. The
[Azupay Test Bank](https://staging-testbank.nonprod.azupay.au/) simulates the
customer's bank payment for the PayID flow. PayTo uses the fictitious accounts
below inside hosted checkout; the documented happy-path agreements are approved
automatically, without a separate Test Bank transfer.

### Prepare the demo

1. Use an isolated UAT storefront/cart and UAT Azupay credentials. In Commerce,
   select **Staging / UAT** and a provisioned PayID, PayTo or both profile. Keep
   production approval off; never send real money or use real bank credentials.
2. Complete the AUD cart, addresses, shipping and required terms. Select Azupay
   and continue into full-page or modal checkout.
3. Use a fresh cart for each independent scenario. Once a payment has completed,
   finish or reconcile its order before starting another test; do not pay twice
   or clear a paid session to repeat a demo.

### PayID: simulate the bank transfer

1. Choose **PayID** in Azupay hosted checkout, if the profile offers both methods.
2. Copy the **payment's displayed recipient PayID and exact AUD amount**. This is
   the PayID generated for this payment, not one of the PayTo customer test PayIDs
   below.
3. Open the [Test Bank](https://staging-testbank.nonprod.azupay.au/) in a separate
   tab. Follow its payment form to simulate a transfer to that recipient PayID
   for the exact amount, using any reference/instructions shown by the checkout
   and requested by the form. Submit the simulated payment once.
4. Return to the original Azupay checkout and wait for payment confirmation.
   In modal mode, wait for server verification to close the dialog; use its
   manual status check if needed. In redirect mode, follow the return to the
   original Commerce checkout.
5. Select **Complete your order** in Commerce. Confirm the order and, if enabled,
   its single offline invoice after the next reconciliation run.

### PayTo: use a simulated payer account

1. Choose **PayTo** in Azupay hosted checkout.
2. Enter a documented fictitious payer PayID: `0400123123` or `0400123456`.
   If checkout offers BSB/account entry, use BSB `939300` and account `123456`.
3. Follow the hosted agreement/authorization prompts. For these happy-path
   accounts, Azupay automatically approves the agreement to `ACTIVE`. If
   passkeys are enabled, follow the additional passkey flow presented.
4. Wait for the **payment** to complete. Agreement approval alone is not proof
   of settlement, and a PayTo happy-path test does not require sending a separate
   PayID transfer from the Test Bank.
5. Return to Commerce (or wait for the verified modal to close), select
   **Complete your order**, and check the order and optional offline invoice.

For a successful PayTo demo, avoid an $88.88 cart when using `0400123123`:
Azupay reserves that combination for a payment-processing failure.

### PayTo exception scenarios

Use the following cases from Azupay's guide. Amounts refer to the final
PaymentRequest total, including shipping, tax and discounts.

| Payer PayID | Payment amount | Documented outcome |
| --- | --- | --- |
| `0444222333` | Any | PayID is not registered |
| `0454444555` | Any | PayID does not support PayTo |
| `0400123123` | $88.88 | Payment cannot be processed |
| `0472345678` | Any | Agreement remains `CREATED`; authorization expires |
| `0400111222` | Any | Payment initiation fails with insufficient funds |

Verify the provider displays the expected failure and Commerce creates neither
an order nor an invoice for that failed/unsettled attempt. Do not bypass the
server's `COMPLETE`, amount or settlement-rail checks to make a demo succeed.
If Azupay changes its simulator, follow the linked current guide or confirm the
scenario with Azupay rather than guessing credentials.

Record the scenario, presentation mode, final amount, provider outcome and
Commerce order/invoice result in restricted UAT evidence. Do not publish
credentials, signed receipts or customer/cart payloads. These simulations do not
replace real supported-bank, mobile handoff and passkey acceptance testing.

## UAT acceptance checklist

Run the [Test Bank and PayTo demo scenarios](#demo-and-uat-with-the-azupay-test-bank)
first, using Azupay's current linked instructions for your client. Do not guess
test bank credentials or send real funds to UAT.

| Test | Expected result |
| --- | --- |
| All provisioned UAT profiles | PayID-only, PayTo-only and both show exactly the configured hosted choices |
| Missing selected profile | Visible configuration error; no fallback or new payment |
| Disabled extension | Hidden in payment methods; create-session rejects; existing paid receipt remains verifiable |
| AUD/Australia guest cart | Correct amount, shipping/tax/discounts and quote binding |
| Signed-in and virtual carts | Correct authorization/scope; virtual cart needs no shipping address |
| USD or non-AU cart, zero total | Rejected before creating a request |
| Repeated/simultaneous create, lost create response | Same clientTransactionId and PaymentRequest; no duplicate request |
| Provider host differs | Explicit allowlist error; verify hostname with Azupay before allowing it |
| Wrong origin/return URL | Rejected |
| PayTo approved but unpaid | Cannot place order |
| WAITING, expired and returned states | Cannot place order or invoice |
| Exact completed PayID and PayTo | Place order succeeds with server settlement checks |
| Forged/edited/missing receipt | Required webhook rejects order |
| Another quote/store/amount/currency | Required webhook rejects replay |
| Reprice cart after payment | No order acceptance for a mismatched amount; recovery/refund required |
| Customer closes tab / login expires / stock disappears | No automatic second payment; operator recovery works |
| Lost placeOrder response | Find existing order; no duplicate debit |
| Required webhook timeout/API failure | Fail closed with useful message |
| AutoInvoice off/on | Off does not invoice; on creates one full offline invoice |
| Repeat/concurrent reconciliation | No duplicate invoice; inspect ambiguous failures |
| Refund | Dashboard refund plus matching offline credit memo |
| Alarm first and subsequent runs | Visible successful activations and failure alerts |
| Multi-store configuration | Correct store scope and explicit OOPE store registration |
| Doc/tooltips | Admin can follow profile, UAT and production guidance |
| Current admin configuration | Retired education/approval URL/text fields absent; combined tooltip and PayTo terms fields present |
| Commerce scope synchronization | Add a website/store/store view, then Sync Commerce scopes from the Sales-menu editor; new scopes appear, selected UUID and existing overrides survive; drafts/ambiguous saves block sync; failure is explicit and retryable; denied roles cannot synchronize |
| Dynamic payment-store registration (0.1.14+) | Install/apply the introducing upgrade or Sync Commerce scopes; active non-admin store codes, including new `b2b`, appear in the confirmed OOPE store list; scoped settings and existing registration fields/active state survive; inactive/deleted views are removed; invalid/empty discovery never clears registration; write failures or mismatched readback report unconfirmed completion and support safe retry; later unchanged installation steps do not rerun |
| White-label selector | Pay by Bank and merchant benefit text; permitted logos sized at most 100 x 48 CSS pixels; optional badge blank by default; no changed method ordering or keyboard selection |
| Selector lifecycle | Bank branding appears even when another method is selected; native rerenders do not duplicate it; unmount disconnects observer/subscription; another cart never inherits this cart's branding |
| Modal help | Provider-neutral heading; recovery controls under Need help with your payment?; help opens on frame/verification failure and polling pause; status check never charges and full-page link reuses the saved payment |
| Scoped instruction editing | Multiline textarea saves/reads back; Enter inserts a new line; inherited and overridden values resolve correctly |
| Shopper instructions popover | Hover/focus/click/tap open it; Enter/Space and Escape work; no focus trap or mobile overflow; HTML/Markdown stay plain text |
| Hidden instructions and PayTo terms | Blank text/toggle off hides only instructions; configured terms remain separate for PayTo, open safely and are not shown for PayID-only |
| Modal close/Escape/reopen and full-page escape | Same payment/receipt retained; closing is not cancellation; no duplicate request |
| Modal PayTo/mobile bank/passkeys | Supported browsers complete the bank journey or use the explicit same-payment full-page escape |
| Forged iframe COMPLETE or wrong message origin/source | Never proof of payment; native placement still requires server verification |

Also verify the real API response includes `PaymentRequest.checkoutUrl`,
`PaymentRequestStatus.paymentRequestId`, `status`, `amountReceived` and `settledBy`,
and that webhook fields and Commerce REST quote/invoice shapes match the
documented contracts. Resolve discrepancies with Adobe/Azupay; do not weaken the
checks.

## Production release

- [ ] Azupay commercial/due-diligence/UX/UAT approvals complete.
- [ ] Separate production clients configured for selected hosted experiences.
- [ ] Production secrets and confirmed checkout hostnames in a production workspace.
- [ ] All applicable UAT cases above passed and evidence retained.
- [ ] Storefront integration tested in a real browser and on mobile bank handoff.
- [ ] Payment-before-order abandonment/refund runbook staffed.
- [ ] Native help descriptions inspected in your tenant's Admin UI.
- [ ] Merchant PayTo terms URL supplied, or hosted merchant terms confirmed with Azupay; tooltip text is not a substitute for terms acceptance.
- [ ] Hosted merchant identity/logo confirmed with Azupay for each client profile; Adobe Council is the requested identity for that installation, not proof it has been changed. Review saved title/byline/instructions for old provider attribution.
- [ ] Required Commerce webhook authenticated and impossible to bypass.
- [ ] Invoice scheduler tested, monitored and within volume/time limits.
- [ ] No secrets in Git, storefront assets, error output, URLs or analytics.
- [ ] `AZUPAY_ALLOW_PRODUCTION=true` deployed, Admin environment set to Production,
  and Production approval completed checked.
- [ ] Controlled low-value real transaction and, where appropriate, refund verified.
- [ ] Rollback plan: disable new sessions, preserve existing profiles, drain/reconcile.

The local suite uses stubs at external boundaries. It does not replace any of
these live-account acceptance tests.

Use the [annotated settings walkthrough](ADMIN.md#illustrated-configuration-walkthrough)
to configure these controls. Its screenshot shows an unsaved example draft,
not a verified deployment or production-ready settings. Real-device touch and
bank handoff testing are still required.
