# Tailon

Ship animal related projects, get animal related prizes. A Hack Club YSWS.

Live at https://tailon.hackclub.com (pawgrammed.hackclub.com and paw.hackclub.com redirect there). Deploys from `main` on Orchard.

## Stack

SvelteKit 3 (Svelte 5, TypeScript), Postgres with Drizzle, zod, Vitest.

- `src/lib/server/db/schema.ts`: tables. Migrations are in `drizzle/` and run on startup.
- `src/lib/server/services/`: the rules (projects, review, paws, shop, Airtable submissions, Hackatime).
- `src/lib/server/integrations/`: Hack Club Auth, Hackatime, Airtable, Unified YSWS, Slack.
- `src/routes/`: pages and form actions. Admin pages are under `dashboard/admin/`.

A few rules the code sticks to:

- Paws are a ledger. A balance is always the sum of `paws_ledger`, and every spend or refund locks the
  user's row first, so nothing can be spent twice.
- OAuth tokens are encrypted at rest (`TOKEN_ENCRYPTION_KEY`), and session tokens are only stored hashed.
- Nothing incomplete or ineligible is sent to Airtable. Such records are held as `blocked` with the reason.
- Eligibility comes from Hack Club Auth (`ysws_eligible`: verified and 18 or under), checked again when a
  project ships and when it is approved. Hackatime time only counts from the event start date.
- Hackatime accounts flagged `red` are refused when connecting and checked every 5 minutes after.

## Running it locally

```sh
docker run -d --name pawgrammed-pg -e POSTGRES_PASSWORD=postgres -e POSTGRES_DB=pawgrammed -p 5432:5432 postgres:17-alpine
cp .env.example .env   # fill in TOKEN_ENCRYPTION_KEY (openssl rand -base64 32) and the OAuth apps
npm install
npm run dev
```

Both OAuth apps need `<PUBLIC_URL>/auth/callback` as a redirect URI.

## Checks

```sh
docker run -d --rm --name pawgrammed-test-pg -e POSTGRES_PASSWORD=test -e POSTGRES_DB=pawgrammed_test -p 127.0.0.1:55433:5432 postgres:17-alpine
npm run verify   # prettier, eslint, svelte-check, tests
```

Tests run against that real Postgres (see `.env.test`), including the concurrent order and refund cases.

## Changing the database

Edit `schema.ts`, then `npm run db:generate -- --name what_changed` and commit the new file in `drizzle/`.
