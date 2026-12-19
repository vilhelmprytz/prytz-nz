# prytz.nz

A private, photo-first travel journal for family and friends. Readers enter one shared family password; the admin posts from a phone after signing in with Google. Posts show up in a feed next to a map of the route, in satellite or street view. Readers see the site in Swedish, as *Villes resa runt jorden* (the name lives in [`src/site.ts`](src/site.ts)); the admin pages stay in English.

- **Next.js 16** (App Router, standalone output), one container on **Dokploy**
- **PostgreSQL** via Drizzle (migrations run automatically on startup)
- **Better Auth** with Google sign-in (admin, plus readers who want to react or comment)
- **nodemailer** over SMTP for new-post emails
- **Cloudflare R2** for photos and clips (private bucket; everything is served through the app)
- **Mediabunny** (WebCodecs) to compress clips on the phone before upload

Design and plan: [`docs/superpowers/specs`](docs/superpowers/specs) and [`docs/superpowers/plans`](docs/superpowers/plans).

## Local development

```bash
docker compose -f docker-compose.dev.yml up -d db   # Postgres on localhost:5433 (dbs: prytz, prytz_e2e)
cp .env.example .env.local                          # then fill it in (see below)
npm install
npm run dev                                         # http://localhost:3000
```

For local work, set `STORAGE_DRIVER=fs` in `.env.local`: photos are stored in `.storage/` and no R2 account is needed. To see new-post emails locally, run `docker compose -f docker-compose.dev.yml up -d mailpit`, set the Mailpit block from `.env.example`, and open the inbox at http://localhost:8025. Without `SMTP_HOST`, publishing works and no email is sent. Google sign-in works locally once the OAuth client below lists the localhost redirect URI.

Tests:

```bash
npm test            # unit + database tests (Vitest, in-memory PGlite)
npm run test:e2e    # browser tests (Playwright) against a production build; needs the compose db running
npm run lint
```

The e2e suite builds the standalone server, resets the `prytz_e2e` database, and uses a test-only email/password login (`E2E_TEST_AUTH=1`) so it never needs Google.

## Google OAuth client

In Google Cloud Console → APIs & Services → Credentials, create an **OAuth client ID** of type *Web application*:

- Authorized JavaScript origins: `https://prytz.nz`, `http://localhost:3000`
- Authorized redirect URIs:
  - `https://prytz.nz/api/auth/callback/google`
  - `http://localhost:3000/api/auth/callback/google`

Put the client ID and secret in `GOOGLE_CLIENT_ID` / `GOOGLE_CLIENT_SECRET`. Only the account in `ADMIN_EMAIL` can post; anyone else who signs in can react and comment.

## Cloudflare R2

1. Create a bucket (for example `prytz-nz-photos`). Leave **public access off** and don't enable the `r2.dev` URL.
2. Create an **R2 API token** scoped to that bucket with **Object Read & Write**. Copy the access key ID and secret.
3. Set:
   - `STORAGE_DRIVER=s3`
   - `S3_ENDPOINT=https://<ACCOUNT_ID>.r2.cloudflarestorage.com`
   - `S3_BUCKET`, `S3_ACCESS_KEY_ID`, `S3_SECRET_ACCESS_KEY`
4. Add a CORS policy to the bucket (Settings → CORS) so the phone can upload straight to R2:

```json
[
  {
    "AllowedOrigins": ["https://prytz.nz", "http://localhost:3000"],
    "AllowedMethods": ["PUT"],
    "AllowedHeaders": ["Content-Type"],
    "MaxAgeSeconds": 3600
  }
]
```

## Deploying on Dokploy

1. **Database:** create a PostgreSQL service. Copy its internal connection URL into `DATABASE_URL`.
2. **Backups:** under the database's Backups tab, add an S3 destination (R2 works: same endpoint, a separate bucket or prefix) and schedule daily backups.
3. **Application:** create an application from this repository, build type **Dockerfile**. Add the domain `prytz.nz` with HTTPS (Let's Encrypt) on container port `3000`.
4. **Environment:** set every variable from [`.env.example`](.env.example):
   - `BETTER_AUTH_URL=https://prytz.nz`
   - `BETTER_AUTH_SECRET`: at least 32 random characters (`openssl rand -base64 48`)
   - `FAMILY_PASSWORD`: the password you give family and friends
   - `ADMIN_EMAIL=vilhelm@prytznet.se`
   - `SMTP_HOST`, `SMTP_PORT`, `SMTP_SECURITY`, `SMTP_USER`, `SMTP_PASSWORD`, `SMTP_FROM`: see [Email](#email)
   - Never set `E2E_TEST_AUTH` in production.
5. Deploy. Migrations run when the container starts.

### DNS

Point `prytz.nz` (an `A` record, plus `AAAA` if the server has IPv6) at the Dokploy host.

### First-deploy checks

- **Email:** the application log should show `[smtp] ok` shortly after startup. If it shows `[smtp] check failed`, fix the SMTP settings before publishing: a post's emails go out once, when it's first published, and aren't retried. Then press **Send test email** on `/admin`: it emails only you and shows the SMTP server's answer. Don't publish a test post to check, since it would email everyone.
- **Visitor IP:** from your phone (on mobile data, not the server's network), enter a wrong password once. The application logs should show a line like `[unlock] ip=<your phone's public IP> key=...`. If it shows a Docker or Traefik address instead, everyone would share one rate-limit bucket: adjust `TRUSTED_PROXY_HOPS` (the number of proxies in front of the app that append to `X-Forwarded-For`; `1` for plain Dokploy/Traefik) and check again.
- **Clips on an iPhone:** open a post with a clip on an iPhone (Safari), play it and drag the scrubber. iPhones only play video from servers that answer byte-range requests, which the app does; this confirms nothing in front of it (Traefik, a CDN) strips them.
- **Photo location on Android:** create a test post from your phone. If the Location section says `From photo GPS`, the phone keeps location data on upload. If it never does, the browser's photo picker is stripping it: use `Use my current location` while you're at the place, or drop a pin.

## Email

When you publish a post for the first time, everyone who has ever reacted to or commented on a post gets a short email in Swedish ("Nytt inlägg: …") with a link to it. You're always on the list too, so your own copy shows that sending works. There are no photos in the email, and readers without the family password go through the password page first. Unpublishing and publishing again doesn't send a second email, and posts that were already up when emails were added never send.

- **Sending** happens right after Publish returns, one email per person, over regular SMTP (any provider). Failures are logged as `[notify] post <id>: …` and aren't retried.
- **Replies** go to `ADMIN_EMAIL`. The sender is `SMTP_FROM`.
- **Test email:** the **Send test email** button on `/admin` sends a short Swedish test message to `ADMIN_EMAIL` and shows whether it was accepted. It doesn't touch the list.
- **Unsubscribing:** every email to readers has a link to `/unsubscribe`, which works without the family password and can be undone. It stops new-post emails and the emails about reactions and replies to their comments. Mail apps that support one-click unsubscribe (Gmail, Apple Mail) show their own button. Reacting or commenting again doesn't resubscribe anyone.
- **The list:** `/admin/subscribers` (linked from `/admin`) shows everyone on the list and everyone who has left. **Add** someone by email address and an optional name, for people who asked to be told but won't sign in with Google. They need no account, get no welcome email, and their emails say they asked for them ("eftersom du har bett om att få mejl …") instead of that they reacted or commented. If they later sign in with Google using the same address, they keep one entry and get one email per post. **Remove** marks someone unsubscribed (reacting or commenting doesn't put them back; the "Ångra" button behind an old email's link can). **Turn back on** works for anyone, including people who unsubscribed themselves.
- **Emails to you:** you get a short English email each time someone else adds a reaction (one per reaction; your own don't count), each time someone else comments (with the comment in it; a reply says whom it answers, "replied to you" when it's your comment; your own don't count, and deleting sends nothing), each time someone else reacts to a comment (quoting the comment; your own don't count, and taking a reaction back sends nothing), and each time someone unsubscribes themselves (not when you remove someone, and not for your own unsubscribe). Replying goes to that person. They all go to `ADMIN_EMAIL` even if you've unsubscribed from new-post emails, and are sent right after the reaction, comment, comment reaction or unsubscribe, like new-post emails. Reaction emails stop at 10 an hour per person (reactions on posts and on comments together, including the emails to commenters below); their reactions still count, nobody is emailed about the rest. Your own reactions have no limit. That count is kept in memory, so a restart or deploy starts it over.
- **Emails to commenters:** when someone reacts to a comment, its author gets a short Swedish email ("Erik Prytz reagerade 😂 på din kommentar om …") quoting the comment, with a link to the post. Not when people react to their own comment, not for your comments (you get the English email above instead), and not when a reaction is taken back. Your reactions to a reader's comment email them too. Only people still on the list get these, with the same unsubscribe link as new-post emails. The email shows the reactor's name but never their address, and replies go to `ADMIN_EMAIL`. Likewise, when someone replies to a comment with **Svara**, its author gets a Swedish email ("Vilhelm Prytz svarade på din kommentar om …") quoting the reply and their comment, with a link that opens the post at the reply. Your replies to readers email them; replies to your comments don't (your English comment email says "replied to you" instead). Same list and unsubscribe rules, and never the replier's address.
- **Comments:** signed-in readers can write plain-text comments under a post; they show straight away. You can delete any comment from the feed (**Ta bort**), and people can delete their own. Deleting is permanent. Anyone signed in can react to a comment with the same five emoji as posts: tap ☺ under it, which also shows who reacted. To answer someone, tap **Svara** on their comment: the new comment goes at the bottom of the same flat list, starting with "@Name", and pings them by email. There are no threads, one person per reply, and no **Svara** on your own comments.
- **Comment limit:** each reader can post 5 comments in any 10 minutes and 50 in any 24 hours; you have no limit. Past that, the box says "Vänta en stund innan du kommenterar igen." and keeps their text. Deleting a comment doesn't give the slot back. This keeps a script (or a leaked password plus any Google account) from flooding the feed and your inbox.
- **Spam folders:** set up SPF and DKIM for the domain in `SMTP_FROM` as your SMTP provider describes, or the emails are likely to land in spam.

## Map imagery

The maps use Esri's World Imagery (satellite) and World Street Map tiles, both keyless and with the required attribution, set in [`src/geo/tiles.ts`](src/geo/tiles.ts). Readers switch between them with the Satellit / Karta toggle, and each browser remembers its choice; the editor's location picker has the same toggle, labelled Satellite / Map. Esri licenses the tiles under its Master License Agreement; for a small private site this works today, but if Esri ever starts requiring a key, swap the URLs in that file for another provider with a free tier (for example MapTiler, which needs a free API key). CARTO's basemaps were considered for the street map, but they now require an API key too.

## Day-to-day

- **Posting:** go to `https://prytz.nz/admin`, sign in with Google, tap **New post**, add photos. Date and location fill in from the photos; drafts autosave; **Publish** when ready. You can backfill older stops: posts are ordered by when the photos were taken.
- **Clips:** add them with the same **Add photos** picker. Each clip (up to 2 minutes) is compressed on your phone to 1080p before it uploads, about 6 MB per 10 seconds, so keep the page open while a clip shows `Compressing`. Clips sit among the photos and play when tapped; the headline is always a photo, so a post needs at least one photo.
- **Changing the family password:** update `FAMILY_PASSWORD` and redeploy. This signs every reader out; they enter the new password once.
- **Unfinished uploads** (photos uploaded but never attached) are cleaned up automatically at startup after 24 hours.
