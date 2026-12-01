# Vertiv Package Tracker

The site now has a Cloudflare Workers backend scaffold. When deployed behind
Cloudflare Access, authenticated users share package records in D1 and package
photos in a private R2 bucket. The public website files are in `public/`.

**Do not use real package or employee information until Cloudflare is deployed,
the Access policy is tested, and Vertiv IT/security has approved the setup.**
Never put Cloudflare API tokens, passwords, or other credentials in this
repository or in browser JavaScript.

## What this setup does

- D1 saves package details, PO/serial numbers, user-attributed history, and
  photo metadata.
- R2 stores JPEG, PNG, and WebP package photos, up to 5 MB each. The bucket is
  not made public; photos are served through the authenticated Worker.
- Pickup requires the collector's name and records the authenticated operator
  and server time. Package details show all three for accountability.
- Cloudflare Access signs users in. The Worker verifies the Access JWT on
  every request, including requests for website assets.
- Every user allowed by the Access application can view and update all package
  records. Limit the Access policy to the approved package-operations group.
  Per-role or recipient-only access is not implemented.

## Future checkout kiosk

The current app is for allowlisted package-operations users, not a public
recipient kiosk. A kiosk should be a separate, restricted experience: it should
look up only the package being collected, avoid exposing the full package
directory, and retain the current pickup audit fields: collector's name,
authenticated operator, and server time. Keep it behind an approved Access
policy and add an inactivity timeout on the shared device. Decide how
recipients or staff will verify the pickup before implementing kiosk mode.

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

2. Create the D1 database and private R2 bucket:

   ```powershell
   npm run db:create
   npm run photos:create
   ```

   Copy the D1 `database_id` printed by the first command into
   `wrangler.jsonc`, replacing `REPLACE_WITH_D1_DATABASE_ID`. Keep the R2
   bucket private; do not enable public development URLs or attach a public
   domain to it.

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
   device; package history records the authenticated email; photos remain
   private and can only be viewed by allowed users; and a user outside the
   Access policy cannot read the app or call its API directly.

Cloudflare account-specific setup, organization policy, and sign-in cannot be
completed from this repository. Do not share account credentials or tokens to
have someone else deploy it.

## Local checks

```powershell
npm run db:migrate:local
node --check src\worker.js
node --check public\js\package-tracker.js
```

The local website needs a valid Cloudflare Access JWT to use the API. Do not
add an authentication bypass for local or production use.

## Files

- `public/index.html` — package tracker interface.
- `public/js/package-tracker.js` — browser-side UI and authenticated API calls.
- `public/css/package-tracker.css` — responsive interface styles.
- `src/worker.js` — Access JWT verification, package API, and private photo
  handling.
- `migrations/` — D1 schema and pickup-accountability migrations.
- `wrangler.jsonc` — Worker, D1, R2, Access, and custom-domain configuration.
- `power-apps/` — earlier SharePoint setup notes, not used by this Cloudflare
  deployment.
