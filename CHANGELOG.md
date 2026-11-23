# Changelog

Changes are grouped by implementation version. These entries describe local
development history, not previously published GitHub releases or certification.
The first public release is pending ownership/licence approval and acceptance.

## 0.1.17

- Verify saved payments for other carts instead of triggering the native generic
  order-error screen. Keep cart mismatch and confirmed expiration warnings inline.
- Offer explicit reset only for another cart's server-verified `EXPIRED` payment
  with zero money received and shopper confirmation that no money left their bank.
  Reverify on reset and retain the record if it changes or verification fails.
  Reset does not create payment or place an order. Paid, pending, unknown and
  older status responses remain blocked; native order failures still propagate.
- Deploy the updated payment-status backend and separately upgrade/publish the
  merchant browser bundle. Support hash-verified upgrades through 0.1.16.

## 0.1.16

- Surface server-confirmed payment expiration instead of describing it as a
  verification outage. Close the expired modal and stop its iframe/polling while
  retaining the signed receipt and outstanding-payment cart lock. Do not create
  another payment or place an order.
- Rebuild and separately upgrade/publish the merchant browser bundle. Support
  hash-verified upgrades from 0.1.0 through 0.1.15, preserving merchant checkout
  source. No backend deployment is required for this browser-only fix.

## 0.1.15

- Show only the active environment/payment-method credential trio in the
  Sales-menu configuration editor, including the combined PayID/PayTo profile.
  Update visibility immediately for dropdown and inheritance changes; retain
  hidden saved values and unsaved profile edits. Show production approval only
  for Production. Rebuild/deploy the admin UI; no storefront update is needed
  for this display-only change.
- Open saved-payment iframes alongside server verification rather than after
  it. Reuse the fresh create-session `WAITING` response instead of immediately
  rereading status; persisted browser status never skips verification. Payment
  after opening still requires the final native order-confirmation click.
- Reuse validated cart/store endpoint metadata for up to one minute, sharing
  discovery between branding and payment. Use complete OOPE metadata already
  returned by Commerce without another query. Failed lookups are not cached;
  method removal invalidates the entry. No credentials or payment status are
  cached.
- Cache successful CORS preflights for ten minutes while keeping payment
  responses `no-store`. Avoid Commerce client authentication on status-only
  requests. Pause hidden-tab polling and abort in-flight modal status reads on
  close without cancelling the payment.
- Rebuild/deploy backend actions and explicitly upgrade/publish the storefront
  browser bundle. The installer supports hash-verified upgrades from 0.1.0
  through 0.1.14 to 0.1.15; existing merchant checkout handlers are preserved.

- Load store-scoped configuration alongside owned-cart binding and totals,
  verifying the live store-code mapping against the canonical quote before
  creating a payment. Preserve both marker saves and all payment checks.
  Add stage timings to payment-status responses and logs.
- Use the profile's SECR `API_KEY` for PaymentRequest creation and matching DIST
  `DISTRIBUTABLE_KEY` for reads, including payment verification and reconciliation.
  Add `DISTRIBUTABLE_KEY` for each configured profile before rebuilding and
  deploying. Both keys remain server-side; missing or swapped keys fail
  explicitly. No storefront changes or merchant reinstall required.

## 0.1.14

- Support automatic installation into B2C checkouts without B2B purchase-order
  variables. Preserve the guard on B2B layouts and reject incomplete B2B inputs
  before writing any files. Rebuild the installer for new B2C installations;
  existing browser bundles and installations are unchanged.
- Install an Azupay-only Place Order content slot when the checkout uses the
  native default button, including compatible boilerplate 11.x B2C layouts with
  Checkout 3.4.0. Preserve native localized labels for other payment methods,
  existing slots and validation/order handlers. Rebuild the installer for new
  installations; existing installed files do not need an upgrade.
- Discover every active, non-admin Commerce store-view code when registering
  Azupay, instead of hard-coding `default`. Installation, the introducing upgrade and the
  Sales editor's **Sync Commerce scopes** operation use the same registration
  logic; no script edits are needed when a store view is added.
- Refresh only the existing OOPE store assignments. Preserve its active state,
  title, integration URLs, order status, country/currency filters and custom
  configuration, and leave all scoped payment settings unchanged. A missing
  registration is created with the existing AUD/Australia defaults.
- Require valid live discovery, explicit API success and verified readback.
  Accept validated direct ACCS registration objects as well as Adobe's documented
  response envelope; verify the saved state in both cases.
  Treat combined scope/registration failures as unconfirmed, explain possible
  partial completion and allow idempotent retry. Uninstall deactivates the
  existing method without requiring store discovery.
- No storefront browser changes or merchant reinstall required.
- Give the installation step a new stable name so Adobe's append-only custom-step
  reconciliation runs it on the introducing upgrade. Later upgrades do not rerun
  an unchanged named step; use **Sync Commerce scopes** after store changes.

## 0.1.13

- Add **Sync Commerce scopes** to the embedded Sales-menu configuration editor.
  Fetch fresh websites, stores and store views using Adobe's scope-sync library,
  the stored Commerce association and the signed-in admin's menu permission.
  Do not accept browser-supplied targets or technical-account auth fallback.
- Update the dropdown and reload settings, preserving selection and inherited
  values. Block sync during edits, saves or ambiguous-save recovery; report
  cached fallback and failures explicitly rather than claiming success.
- Clarify that Reload configuration reads settings only and that the separate
  generic App Management page need not offer scope synchronization.
- No storefront browser changes. Existing 0.1.12 storefronts do not need an
  update; optional reviewed installer upgrades through 0.1.12 update the manifest.

## 0.1.12

- Apply Azupay UX feedback: white-label shopper messages and payment modal;
  retain the Azupay name in administration and technical integration identifiers.
  Recommended title/byline are Pay by Bank and Fast and secure. Saved custom
  settings are preserved and should be reviewed before publishing.
- Add an optional scoped, plain-text checkout badge (32 characters, blank by
  default). Enhance only the existing bank radio label with approved logos,
  byline and badge; preserve native ordering, selection and keyboard handling.
  Disconnect the container-scoped observer and branding subscription on unmount.
- Put manual status verification and same-payment full-page recovery in a
  secondary help disclosure. Expand it automatically on embedding/verification
  failure, polling pause or unsupported dialogs. Payment trust checks and the
  final native order-completion click are unchanged.
- Reviewed installer upgrades from 0.1.0 through 0.1.11. Deploy updated App
  Builder assets and publish all upgraded storefront outputs for these changes.
- Hosted merchant identity and internal PayTo terms still require Azupay
  configuration; no merchant terms URL or legal acceptance is invented.

## 0.1.11

- Remove the five legacy PayID education and PayTo bank-approval URL/label
  pairs from the shared admin schema, editor validation and public branding.
  Previously stored legacy values are ignored rather than blocking checkout.
- Keep the combined tooltip textarea/label and merchant PayTo terms URL/label.
  Actual bank authorisation, payment flow and saved current settings are unchanged.
- Reviewed installer migrations through 0.1.10. This backend/admin cleanup does
  not change the 0.1.10 browser payload or require a storefront reinstall.

## 0.1.10

- Replace expanded checkout instructions and external education links with one
  combined, scoped instruction popover, using a configurable label and plain-text
  textarea. Preserve line breaks and numbered lines without rendering HTML.
- Open on hover, keyboard focus or tap; support Escape and focus dismissal
  without trapping checkout focus. Keep merchant PayTo terms separately visible
  when instructions are hidden.
- Retain legacy education settings and accept older branding responses. Hosted
  Azupay pages, payment processing and Commerce payment ordering are unchanged.
- Reviewed installer upgrades through 0.1.9; the updated schema/backend and
  storefront bundle are both required for custom tooltip content.

## 0.1.9

- Shopper default title is Pay by Bank; the app/menu name and merchant-customized
  checkout titles are unchanged.
- Store-scoped education URLs and labels for PayID information, steps, benefits
  and further reading, PayTo bank approval help and merchant PayTo terms.
- Method-aware instructions distinguish recipient PayID transfers from PayTo
  agreements and bank authorisation. Missing merchant terms/mark approval is
  flagged in the embedded admin editor.
- Preserve Commerce's returned method order without a frontend priority
  override. Current ACCS OOPE APIs do not expose native Azupay numeric sort order.
- Reviewed portable installer migrations through 0.1.8; deploy the backend/schema
  and publish the updated storefront bundle for the new guidance.

## 0.1.8

- Constrain official and custom checkout logos to 100 x 48 CSS-pixel boxes with
  preserved image proportions and wrapping, overriding generic storefront image
  sizing that previously expanded the logos to their intrinsic dimensions.
- Reviewed installer upgrades through 0.1.7 to 0.1.8. Existing storefronts must
  install and publish the updated browser bundle; App Builder deployment alone
  does not update EDS.

## 0.1.7

- Explicit Adobe `auto` lifecycle upgrades after versioned deployments, so the
  SDK executes the upgrade rather than leaving an unapplied manual plan.
- Sales menu opens an embedded Configuration tab, retaining Commerce Admin
  navigation; the existing setup/operations content moves into Documentation.
- Reuses Adobe's native configuration and scope handlers/storage behind a
  signed-in-user menu ACL check, with scope inheritance, minimal patch saves,
  explicit errors and retained drafts when switching tabs.
- Reviewed installer upgrades through 0.1.6 to 0.1.7. The storefront browser
  payload is unchanged; no EDS reinstall is required for the admin configuration tabs.

## 0.1.6

- ACL-protected V2 Sales menu with Azupay setup, operations and UAT resources;
  editable settings remain in native scoped App Management configuration.
- App, menu and payment defaults renamed to Azupay Real Time Payments, retaining
  existing app/payment identities and merchant-customized checkout titles.
- Documented PHP-extension feature comparison, including online refund,
  sort-order and debug-toggle gaps without enabling unsupported behavior.
- Reviewed installer upgrades through 0.1.5 to 0.1.6; the 0.1.5 storefront browser
  payload is unchanged, so the new admin menu does not require a storefront update.
- Standardized merchant installation guide, contributor and security policies.
- Public-repository checks, credential-free CI and draft release preparation.
- App Builder metadata uses the same version as the package and EDS installer.
- Project licence explicitly pending approval; public release checks block it.

## 0.1.5

- Optional store-scoped modal checkout, retaining full redirect as the default.
- Same-payment full-page escape, retained sessions on close, server-verified
  status checks and an explicit final native order-confirmation click.
- Accessible dialog/focus restoration and mobile layout; automated tests use
  mocked provider/server boundaries, not a certified real-bank modal journey.
- Reviewed EDS upgrades from 0.1.0 through 0.1.4. Intermediate 0.1.3/0.1.4
  builds were local modal validation iterations.

## 0.1.2

- Store-scoped checkout title, byline and up to three custom hosted images.
- Permission-gated official PayID/PayTo image references.
- GraphQL branding hook and reviewed EDS initializer migration.

## 0.1.1

- Persistent five-minute invoice reconciliation timer and rule.
- Clearer Complete your order messaging for returning payment sessions.
- Reviewed upgrade from the initial EDS installation.

## 0.1.0

- Initial App Builder/ACCS PayID and one-off PayTo integration.
- Trusted Commerce quote binding, provider verification and signed receipts.
- Native configuration, hosted redirect checkout and reusable EDS installer.
- Manual/optional scheduled offline invoicing and operational runbooks.
