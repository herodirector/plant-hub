# Plant Hub online (for customers)

One Cloudflare Worker, one D1 database and one R2 bucket, all within the free plan. The page is the same index.html as at home, marked by build.mjs. The household version on Home Assistant does not use anything in this folder.

- Sign-in: Google. The app opens the phone's browser and comes back with a one-time code (planthub://signin).
- Limits per person and per day are in `LIMITS`, the levels (trial, free, Plus, Pro) in `PLANS`, both in worker.js. Prices are set in Play Console; the ones the first screen shows are `PRICES` in index.html.
- Payment: Google Play subscriptions `plus_year` and `pro_year`. The app hands over the purchase token, the server asks Google Play.
- Test: `node test.mjs` (needs wrangler and playwright-core, see the top of that file).

## Going live, once

1. `npx wrangler d1 create plant-hub-cloud`, put the id in wrangler.toml, then `npx wrangler d1 execute plant-hub-cloud --remote --file schema.sql`
2. `npx wrangler r2 bucket create plant-hub-photos`
3. Google Cloud: an OAuth client of type Web application, redirect address `https://planthub.designhero.shop/auth/callback`, consent screen published. It only asks for the email address.
4. `npx wrangler secret put` for GOOGLE_ID, GOOGLE_SECRET, SIGN_KEY (`openssl rand -hex 32`, never change it later), PLAY_ACCOUNT, HOME_EMAILS and AI_KEY (an OpenRouter key with its own money limit, for Sprout)
5. In Play Console: subscriptions `plus_year` and `pro_year`, each with one yearly auto-renewing base plan and no offers. The app only sells that shape
6. `node build.mjs && npx wrangler deploy`, then add planthub.designhero.shop as the Worker's custom domain

Later updates: `node build.mjs && npx wrangler deploy`.
