# Vertiv Package Tracker

The site now has a Cloudflare Workers backend scaffold. When deployed behind
Cloudflare Access, authenticated users share package records in D1. Photo
uploads are disabled until an approved storage option is available. The public
website files are in `public/`.

**Do not use real package or employee information until Cloudflare is deployed,
the Access policy is tested, and Vertiv IT/security has approved the setup.**
Never put Cloudflare API tokens, passwords, or other credentials in this
repository or in browser JavaScript.

## What this setup does

- D1 saves package details, PO/serial numbers, and user-attributed history.
- Package photo uploads are currently disabled; no R2 bucket or payment method
  is needed for the package tracker.
- Manual pickup records the collector's name; kiosk pickup records the
  self-entered email and drawn signature. Both record the authenticated
  operator and server time. Kiosk emails are not independently verified.
- Cloudflare Access signs users in. The Worker verifies the Access JWT on
  every request, including requests for website assets.
- Every user allowed by the Access application can view and update all package
  records. Limit the Access policy to the approved package-operations group.
  The dedicated kiosk identity is restricted to kiosk-only access; other
  per-role or recipient-only access is not implemented.

## Checkout kiosk

The separate `public/kiosk.html` page is designed for an iPad. It searches only
available packages, collects a typed email and drawn signature, and marks the
selected package **Picked Up** in the same D1 record used by the staff site.
The package history records the email entered, the authenticated kiosk account,
and server time. The staff site can display the saved signature.

The kiosk remains behind Cloudflare Access; it does not create a public access
bypass. Before enabling it, add a dedicated Access email to the approved Access
policy and store it as the Worker secret `KIOSK_ACCESS_EMAIL` using
`npx wrangler secret put KIOSK_ACCESS_EMAIL`. Do not commit the email address
to the repository. The Worker restricts that identity to the kiosk page and
kiosk APIs; it cannot use the normal package-management APIs. Other allowlisted
staff continue to use the main site. Do not use the same email for kiosk and
package management.

People picking up packages do not sign in to Access. They type their email,
confirm the package, and draw a signature. The typed email is **not verified**
and the drawn signature does not independently prove identity. The iPad's
dedicated Access session should be kept active and the device locked to the
kiosk. Do not enter real employee signatures until Vertiv IT/security approves
the data handling and retention.

## Set up the Cloudflare resources

Use the Cloudflare account and a domain that Vertiv has approved for this
application. In Cloudflare, the domain must be active in the account so you
can attach a custom hostname to the Worker.

1. Install a supported Node.js LTS release, open PowerShell in this project
   folder, then install the project tool:

   ```powershell
   npm install
   npx wrangler login
   ```

   `wrangler login` opens Cloudflare's sign-in/authorization flow. Do not copy
   credentials or API tokens into this chat or source files.

2. Create the D1 database:

   ```powershell
   npm run db:create
   ```

   Copy the D1 `database_id` printed by the first command into
   `wrangler.jsonc`, replacing `REPLACE_WITH_D1_DATABASE_ID`.

3. Enable Cloudflare's **One-time PIN** identity provider in Zero Trust:
   **Integrations** > **Identity providers** > **Add new** > **One-time PIN**.
   Cloudflare emails a code that expires after 10 minutes. It is not a
   permanent password. This sign-in option does not require an Entra app
   registration, Microsoft Graph permissions, or M365 admin consent.

   Choose a hostname under the approved domain, such as
   `packages.example.com`. Create a **self-hosted Access application** for
   that hostname, then add a policy that includes only the approved users'
   exact email addresses. To provision or disable a user, add or remove their
   address from this Access policy. Do not allow the entire `vertiv.com`
   domain unless every mailbox on that domain should have access. Do not
   choose an “Everyone”/public policy.

   This verifies mailbox access rather than using Vertiv single sign-on.
   Cloudflare handles the one-time code and session; the tracker does not
   create or store passwords or maintain its own user directory. If your email
   gateway blocks PIN delivery, follow Cloudflare's [OTP email allowlist
   guidance](https://developers.cloudflare.com/cloudflare-one/integrations/identity-providers/one-time-pin/#allow-otp-emails-through-your-email-gateway).

   From the Access application, copy its **Application Audience (AUD) Tag**.
   In Zero Trust settings, find the team's `*.cloudflareaccess.com` team
   domain. Replace `REPLACE_WITH_TEAM_NAME.cloudflareaccess.com` and
   `REPLACE_WITH_ACCESS_APPLICATION_AUD_TAG` in `wrangler.jsonc` with those
   values.

   For kiosk use, create a dedicated Access email for the iPad and add it to
   the same approved Access policy. After logging in to Wrangler, set it as a
   Worker secret with `npx wrangler secret put KIOSK_ACCESS_EMAIL`. Do not
   reuse a staff member's admin email: the Worker intentionally limits this
   identity to kiosk-only routes.

4. In `wrangler.jsonc`, replace the example route
   `packages.example.com` (if not already updated) with the hostname from
   step 3. Attach that hostname to this Worker as a custom domain and confirm
   Cloudflare Access protects the same hostname.

5. Apply the database schema and deploy:

   ```powershell
   npm run db:migrate:remote
   npm run deploy
   ```

   If prompted, review the Cloudflare account and resource names carefully.
   Do not deploy the site to an unprotected `workers.dev` URL.

6. Before entering real data, test with approved test accounts. Confirm that
   unauthenticated visitors are sent to sign-in/denied; allowlisted users can
   create a package and see it after reloading or signing in from another
   device; package history records the authenticated email; and a user outside
   the Access policy cannot read the app or call its API directly. Confirm the
   dedicated kiosk identity can only open the kiosk and that a signed checkout
   changes the same package to **Picked Up** in the staff site.

Cloudflare account-specific setup, organization policy, and sign-in cannot be
completed from this repository. Do not share account credentials or tokens to
have someone else deploy it.

## Local checks

```powershell
npm run db:migrate:local
node --check src\worker.js
node --check public\js\package-tracker.js
node --check public\js\kiosk.js
npm test
```

The local website needs a valid Cloudflare Access JWT to use the API. Do not
add an authentication bypass for local or production use.

## Files

- `public/index.html` — package tracker interface.
- `public/kiosk.html` — restricted iPad checkout interface.
- `public/js/package-tracker.js` — browser-side UI and authenticated API calls.
- `public/js/kiosk.js` — kiosk package search, signature capture, and checkout.
- `public/css/package-tracker.css` — responsive interface styles.
- `src/worker.js` — Access JWT verification and package API.
- `migrations/` — D1 schema, pickup-accountability, and kiosk-signature migrations.
- `wrangler.jsonc` — Worker, D1, Access, and custom-domain configuration.
- `power-apps/` — earlier SharePoint setup notes, not used by this Cloudflare
  deployment.
