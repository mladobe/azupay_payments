# Installing the Azupay app for Adobe Commerce

## Overview

This guide takes a merchant from account access to a tested Azupay checkout on
Adobe Commerce as a Cloud Service (ACCS). The payment backend runs in Adobe
App Builder; its storefront adapter is installed separately into the merchant's
EDS/headless project.

> **Before distribution:** the project licence is pending approval. Obtain the
> owner's permission before publishing or redistributing it. This is not a
> certified or production-approved payment product.

## Contents

1. [Supported platforms and payment flows](#supported-platforms-and-payment-flows)
2. [Before you begin](#before-you-begin)
3. [Obtain the application](#obtain-the-application)
4. [Create the Adobe project](#create-the-adobe-project)
5. [Configure private credentials](#configure-private-credentials)
6. [Build and deploy](#build-and-deploy)
7. [Associate and install in Commerce](#associate-and-install-in-commerce)
8. [Configure payment settings](#configure-payment-settings)
9. [Install and publish the storefront integration](#install-and-publish-the-storefront-integration)
10. [Verify payments and invoicing](#verify-payments-and-invoicing)
11. [Upgrade or roll back](#upgrade-or-roll-back)
12. [Troubleshooting and support](#troubleshooting-and-support)

## Supported platforms and payment flows

| Area | Support |
| --- | --- |
| Commerce | ACCS; no Composer or Luma installation |
| Currency and country | AUD with Australian billing/shipping; virtual products need no shipping address |
| Payment | One-off PayID, one-off PayTo, or both |
| Environments | Azupay Staging/UAT and separately provisioned production |
| Checkout presentation | Full redirect by default; optional modal with same-payment full-page escape |
| Order placement | Synchronous, after verified completed payment and final shopper confirmation |
| Invoicing | Optional full offline invoice on the next five-minute reconciliation run |
| EDS installer | Checkout drop-in 3.x with the Commerce boilerplate 6.x-style split layout |
| Other headless layouts | Manual integration using the same documented adapter |

Subscriptions, saved bank accounts, automatic refunds, partial invoices,
multi-currency, B2B purchase-order approval and AsyncOrder are not implemented.
Separate Azupay client profiles may be needed for each payment-method choice.

## Before you begin

Have the following ready:

- An ACCS tenant and an Adobe organization entitled to App Builder/Runtime.
- Adobe Developer access and Commerce Admin permission to manage applications.
- A merchant-owned storefront repository and an authorized publication process.
- Azupay UAT onboarding, a client ID, a SECR key for PaymentRequest creation and
  matching DIST key for reads with least-privilege access, hosted checkout enabled, and confirmed
  checkout hostnames.
- One-off PayTo approval if offering PayTo. Selecting PayTo in Commerce does
  not provision it with Azupay.
- Node 24, npm and Git. The project also tests Node 22.
- Permission to use any logos, plus an operational owner for paid-cart recovery.

Production additionally requires Azupay commercial, due-diligence, UX and UAT
approval, separate credentials and the [production checklist](OPERATIONS.md#production-release).
Do not send real funds to UAT or guess test bank credentials.

**Checkpoint:** you can access the Adobe and Azupay consoles, Commerce Admin and
the merchant's UAT storefront.

## Obtain the application

Use a reviewed source revision or, once the maintainer has approved distribution,
a source archive attached to a GitHub release. Download release assets only from
the repository owner you trust. Verify `SHA256SUMS` before extracting them.

```sh
# After downloading the source archive and SHA256SUMS to a separate directory:
shasum -a 256 -c SHA256SUMS
mkdir azupay-commerce
tar -xzf azupay-commerce-source-<version>.tgz -C azupay-commerce
cd azupay-commerce
nvm install
nvm use
npm ci
npm run verify
```

The checksum file covers both source and EDS assets; download both before running
the command. Hashes detect corruption, not a compromised publisher. Do not install
another application's workspace exports or credentials.

The repository is already an implemented App Builder application. Do not run
`aio app init` over it.

## Create the Adobe project

1. In [Adobe Developer Console](https://developer.adobe.com/console/), select the
   correct organization and create an App Builder project.
2. Use a dedicated UAT workspace. Keep production in a separate workspace with
   separate secrets where possible.
3. Add I/O Management API and Adobe Commerce as a Cloud Service with an OAuth
   Server-to-Server credential authorized for the intended Commerce tenant.
4. Install Adobe's CLI and required plugins, authenticate, and select/import the
   intended workspace:

   ```sh
   npm install --global @adobe/aio-cli
   aio plugins:install @adobe/aio-cli-plugin-app
   aio plugins:install @adobe/aio-cli-plugin-runtime
   aio login
   aio app use /absolute/secure/path/to/workspace.json
   ```

5. Keep the workspace export outside the repository. Protect `.aio`, which can
   contain Runtime credentials.

Use the [detailed setup guide](SETUP.md#4-create-your-app-builder-project) for
entitlements, service selection and SDK credential formats. Enabling API Mesh
does not deploy a mesh; this backend does not require one.

**Checkpoint:** the selected workspace has Runtime access and a Commerce OAuth
credential in the same organization.

## Configure private credentials

```sh
cp .env.example .env
chmod 600 .env
node -e "console.log(require('node:crypto').randomBytes(32).toString('hex'))"
```

Store the generated value as `AZUPAY_SIGNING_SECRET`; keep it stable across
normal deployments. Never paste it into issues or commit it.

| Setting | What to supply |
| --- | --- |
| `AIO_runtime_*` and `AIO_COMMERCE_AUTH_IMS_*` | Values from the selected Adobe workspace/OAuth credential |
| `AZUPAY_UAT_PAYID_*`, `AZUPAY_UAT_PAYTO_*` or `AZUPAY_UAT_BOTH_*` | Provisioned `CLIENT_ID`, SECR `API_KEY` for creation and matching DIST `DISTRIBUTABLE_KEY` for reads |
| `AZUPAY_STOREFRONT_ORIGINS` | Exact HTTPS UAT/preview origins; no wildcard, path or trailing slash |
| `AZUPAY_CHECKOUT_HOSTS` | Exact provider checkout hostnames confirmed by Azupay |
| `AZUPAY_ALLOW_PRODUCTION` | Keep `false` during UAT |

Add `DISTRIBUTABLE_KEY` when upgrading existing profiles, including those used
by outstanding orders, then rebuild and deploy. Alternatively, provision a
stable `AIO_COMMERCE_CONFIG_ENCRYPTION_KEY` with
`npx aio-commerce-lib-config encryption setup` and enter complete profiles in
the [masked, encrypted admin fields](ADMIN.md#sub-account-credentials).
Unused profiles should remain empty. No private key belongs in ordinary text
settings, EDS JavaScript, API Mesh shopper responses or screenshots.
See [private configuration](SETUP.md#5-populate-the-ignored-secrets-file).

**Checkpoint:** the selected profile is populated, production is blocked and
private files are ignored.

## Build and deploy

From the application directory:

```sh
npm run verify
aio app build --force-build
aio app deploy --no-build --force-deploy
```

The npm checks/build need no credentials. The `aio` commands require the selected
workspace and private deployment values. Confirm actual deployed action URLs;
some CLI flows can report success while skipping an already-published workspace.
Do not treat exit status alone as evidence of an update.

A full deployment also provisions the private reconciliation action, five-minute
timer and rule. An action-only deployment will not create a missing schedule.
Never deploy the repository's GitHub CI job directly into a production tenant.

**Checkpoint:** actions were actually deployed in the intended namespace.

### Updating to 0.1.15

Deploy all App Builder extensions together for the encrypted credential schema,
backend credential handling, checkout timings and filtered Sales-menu editor.
Keep the existing signing secret and configuration encryption key unchanged.
Do not enable real-money payments merely because the Developer Console workspace
is named Production; the configured UAT/production payment profile and production
approval gates still apply.

After deployment, hard-refresh Commerce Admin. Select the intended scope,
environment and payment methods: the Sales-menu editor should show only the
matching client ID, SECR key and DIST key. Switching selections retains hidden
saved values and unsaved edits; saving includes all pending profile edits.
Existing generic App Management forms are not dynamically filtered.

The checkout-loading improvements also require the separately upgraded
[merchant browser bundle](STOREFRONT.md#upgrade-an-unchanged-010-through-0116-installation).
An App Builder deployment or GitHub source push does not update the merchant's
storefront repository or AEM Code Sync publication. Until that separate upgrade,
the existing storefront remains compatible but keeps its previous loading flow.
Verify both fresh UAT checkout and saved-session resume after publishing the
storefront; do not clear paid sessions just to measure performance.

### Updating to 0.1.16

Rebuild and upgrade/publish the merchant browser bundle for explicit expiration
handling. Server-confirmed expired payments close the modal and show a checkout
warning, preserving the receipt and cart lock. No backend deployment is needed.
See the [hash-verified upgrade commands](STOREFRONT.md#upgrade-an-unchanged-010-through-0116-installation).

### Updating to 0.1.17

Deploy the updated App Builder payment-status backend and separately
upgrade/publish the merchant browser bundle for
[guarded old-cart recovery](STOREFRONT.md#a-saved-payment-belongs-to-another-cart).
Reset requires server-confirmed expiration with zero received and explicit
shopper confirmation; paid, pending and unverifiable records remain blocked.
Keep the signing/encryption keys and production gates unchanged.

## Associate and install in Commerce

1. Open **Apps > App Management** in the matching Commerce organization.
   Some Admin navigation places **Apps** under **System**.
2. Associate the deployed Azupay application with the intended Commerce instance.
3. Install it and complete its payment-method and webhook registration steps.
4. Confirm **Installed**, not **Partially Installed**.
5. In **Sales > Azupay Real Time Payments > Configuration**, select
   **Sync Commerce scopes** if needed, then inspect the effective storefront store
   view. Save or discard drafts first. This button requires version 0.1.13;
   **Reload configuration** only rereads settings, not the Commerce hierarchy.
6. Verify all three installed webhook subscriptions and Adobe authentication.
   Settlement validation must remain required; forged receipts must fail.

From 0.1.14, the installation/introducing-upgrade registration step discovers
all active, non-admin Commerce store views automatically. After adding views,
**Sync Commerce scopes** refreshes both the hierarchy and OOPE store assignments,
preserving all scoped settings and the existing method's other registration
fields. No hard-coded `stores` list needs editing. Deploy the updated backend
and admin UI first: 0.1.13 only registers `default` and its sync button only
refreshes the hierarchy. See [adding store views](ADMIN.md#adding-websites-stores-or-store-views).

**Known limitation:** some sandbox tenants persist the cart-capture subscription
as required even though the declaration requests otherwise. An unavailable
capture action can then affect other cart saves. Verify the actual subscription
and resolve or explicitly accept this availability dependency before production.
See [webhook details](SETUP.md#6-build-deploy-and-install).

**Checkpoint:** association and installation are complete, the method exists and
all three subscriptions have the intended live settings.

## Configure payment settings

The V2 **Sales > Azupay Real Time Payments** menu opens the **Configuration**
tab inside Commerce Admin, retaining its left navigation. The **Documentation**
tab contains setup, operations and UAT resources. It edits the same scoped settings
as **Apps > App Management > Azupay Real Time Payments > Configure**, whose
separate Experience Cloud page does not include the Commerce sidebar.
See [admin menu installation and permissions](ADMIN.md).

Open the app's native configuration, select the intended scope, unlock inherited
**From Default** values where needed, and save.
In the embedded editor, clear **Use inherited / default value** to make an
explicit override. Check it again to reset that field to inheritance on save.

| Setting | Initial UAT value or action |
| --- | --- |
| Enable Azupay | Enable when the storefront adapter and profile are ready |
| Azupay environment | Staging / UAT |
| Payment methods | The provisioned PayID, PayTo or both profile |
| Production approval completed | Off |
| Payment request expiry | A whole number from 5 to 120 minutes |
| Automatically invoice paid orders | Enable only after verifying reconciliation |
| Checkout experience | Full redirect initially; opt into modal after bank/browser UAT |
| Checkout payment title / byline | Pay by Bank / Fast and secure recommended; review saved provider attribution; blank byline hides it |
| Checkout payment badge | Optional plain text, up to 32 characters; blank by default; needs 0.1.12 storefront adapter |
| Show payment instructions tooltip | On to show one compact popover below the logos |
| Payment instructions tooltip label | Default: How do I pay by bank?; up to 100 characters |
| Payment instructions | One plain-text textarea, up to 4,000 characters; line breaks preserved; blank hides it |
| PayTo terms and conditions URL / link text | Your merchant-specific HTTPS terms URL and label; separate from the tooltip |
| Merchant PayTo terms are available in hosted checkout | Confirm only after Azupay has configured your terms there |
| Checkout logos | Official marks with permission, custom hosted images, or none |
| Official logo permission | Confirm only when your agreement grants permission |
| Custom image URLs / descriptions | Up to three public HTTPS images with accessible descriptions |

Images are uploaded to your existing media library, not App Management. Allow
their hosts in `img-src`. Modal mode needs the actual Azupay checkout origins
allowed in `frame-src`; it always offers a same-payment full-page escape.
Reload checkout after saving branding. Presentation changes apply only to new
payment sessions.

Use the [illustrated configuration walkthrough](ADMIN.md#illustrated-configuration-walkthrough)
for numbered screenshots of scope selection, the tooltip textarea, terms,
branding and save controls. Use the Sales menu for multiline editing; the
separate native App Management page uses host-managed text controls.

The tooltip opens on hover, keyboard focus or click/tap and closes with Escape.
Its plain text does not render HTML or Markdown or replace legal acceptance.
PayTo terms remain separately accessible when their URL is set and PayTo is
enabled, even if the tooltip is hidden. The legacy PayID education and PayTo
bank-approval link fields are no longer configured; 0.1.11 removes those ten
URL/text fields. Existing tooltip text, terms, payment profiles and titles are
not reset.

The default checkout title is **Pay by Bank**; the app/menu name remains
**Azupay Real Time Payments**. Existing saved
titles are not overwritten; set an explicit scoped title if upgrading from the
old label. See [name migration](ADMIN.md#app-and-checkout-names).

See [branding](STOREFRONT.md#configure-the-checkout-title-byline-and-logos) and
[modal configuration](STOREFRONT.md#embeddedmodal-checkout).

## Install and publish the storefront integration

Follow Adobe's [EDS integration guide](https://developer.adobe.com/commerce/extensibility/starter-kit/checkout/eds)
and this project's [storefront instructions](STOREFRONT.md).

From the built application:

```sh
node dist/eds/bin/install.js --target /absolute/path/to/merchant-storefront --dry-run
node dist/eds/bin/install.js --target /absolute/path/to/merchant-storefront
```

An approved EDS release archive also contains a self-contained installer; it does
not need the App Builder application's npm dependencies. Existing installations
must use the reviewed `--upgrade` path, not overwrite managed files manually.

Run the merchant's lint/tests, review only the installer outputs and publish
through its feature-branch/review/Code Sync process. Keep the installation
manifest with the changes. The adapter discovers Runtime URLs from the cart's
OOPE configuration; do not embed a merchant namespace in storefront code.

An existing 0.1.10 storefront already supports the current tooltip and terms
display. The 0.1.11 schema/admin cleanup does not change that browser bundle or
require a reinstall. Older bundles need the reviewed upgrade for the popover;
Version 0.1.12 does require upgrading and publishing the storefront for
white-label copy, selector branding and simplified modal controls;
see [storefront version compatibility](STOREFRONT.md#upgrade-an-unchanged-010-through-0116-installation).

**App Builder deployment does not publish the merchant's storefront.** The normal
EDS installation returns to the same checkout path; no new CMS return page is
required. A manually integrated standalone checkout has different return-page
requirements, described in the storefront guide.

## Verify payments and invoicing

1. Use an eligible UAT cart and complete addresses, shipping and required terms.
2. Select Azupay and continue through the chosen presentation.
3. Follow the [PayID Test Bank and PayTo test-account walkthrough](OPERATIONS.md#demo-and-uat-with-the-azupay-test-bank).
   For PayID, simulate payment to the displayed recipient PayID and exact amount
   in the [Azupay Test Bank](https://staging-testbank.nonprod.azupay.au/). For
   PayTo, enter a documented fictitious payer account in hosted checkout; no
   separate Test Bank transfer is needed. See Azupay's
   [Testing the Pay by Bank App guide](https://developer.azupay.com.au/docs/test-accounts-1-click-checkout)
   for current accounts and exception scenarios. Never use real funds in UAT.
4. Return to checkout or wait for server verification to close the modal.
5. Review the checkout and select **Complete your order**.
6. Confirm the order, payment totals and required settlement checks.
7. With autoInvoice enabled, wait for the next five-minute reconciliation run.
   Verify one full offline invoice and monitor failures; never collect a second
   bank debit to invoice an already-paid order.

Closing a modal does not cancel payment. A saved session is not proof of payment.
Pending, expired, failed and mismatched payments must not place an order or create
an invoice. If money has left the bank but no order is confirmed, follow the
[paid-cart recovery runbook](OPERATIONS.md#payment-without-an-order).

Complete the full [UAT matrix](OPERATIONS.md#uat-acceptance-checklist), including
guest, signed-in, store scope, mobile bank handoff, PayTo, modal close/reopen,
full-page escape and verification failures. Automated stubs are not a substitute.

## Upgrade or roll back

Read the [changelog](../CHANGELOG.md), confirm the installed EDS version and review
the supported migration before deploying. Back up private configuration securely
and record Runtime, schema and storefront versions without copying secrets into
Git. An app metadata version change can invoke Commerce's upgrade lifecycle.

Disable new sessions and drain/reconcile outstanding payments before changing
profiles, signing keys, association or environments. Keep receipt verification
and existing credential profiles available during a rollback. Do not unassociate
a configured production app as a generic troubleshooting step.

The backend, Commerce installation and merchant storefront are separate release
surfaces. Restore only a compatible, previously verified revision. See
[maintainer release steps](PUBLISHING.md) and
[operations](OPERATIONS.md#keys-and-environment-changes).

## Troubleshooting and support

| Symptom | First check |
| --- | --- |
| Admin fields are disabled | Unlock inherited From Default values at an editable scope |
| Association returns HTTP 500 | Follow the narrow discovery compatibility instructions; never bypass Adobe authentication |
| Checkout initialization fails | Inspect authenticated availability/capture webhook responses and Commerce Webhook Logs |
| Method is absent | Enabled/profile settings, AUD/AU eligibility and OOPE store registration |
| Clicking Place Order skips bank checkout | Publish the EDS adapter; backend deployment alone cannot wire the shopper UI |
| A paid order remains pending | Effective autoInvoice scope, actual five-minute timer/rule, reconciliation failures and existing invoices |
| Modal is blank or a bank handoff fails | CSP/browser/provider restrictions; use Need help with your payment? > Open payment in full page for the same payment |
| Branding has not changed | Save an explicit override and reload checkout; verify the new storefront bundle was published |
| New website/store view missing from Active scope | Save/discard drafts and use Sync Commerce scopes in the Sales-menu editor (0.1.13+). Reload configuration and browser refresh do not synchronize Commerce. A sync failure must be resolved, not treated as an empty successful result. |
| Retired education/approval fields still appear | Reload the admin page and verify the deployed configuration schema/admin version is 0.1.11 or newer |
| Tooltip is absent | Check effective scope, Show payment instructions tooltip, nonblank instruction text and a 0.1.10-or-newer storefront |
| Payment is complete but no order exists | Stop; do not pay again. Use the paid-cart recovery runbook |

Use public issues only for redacted software defects. Send account provisioning
questions to Azupay and Adobe service/entitlement issues through your authorized
support channels. Vulnerability reports belong in a private channel, not a public
issue. See [security reporting](../SECURITY.md) and
[contribution guidelines](../CONTRIBUTING.md).
