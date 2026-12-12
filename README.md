# My day

A calm start page: today's calendar, a gentle nudge about projects, new email explained in plain words, a quick-email button limited to family, and a helper you can talk to or show a photo.

Runs on Vercel. Uses Google sign-in for Gmail and Calendar, and the Claude API for answers.

## How it fits together

- `public/index.html` is the page. `public/shim.js` connects it to the server.
- `api/` holds the server functions: sign-in, calendar and email (`google.js`), Claude (`claude.js`), saved projects, contacts and notes (`data.js`).
- Saved data lives in one encrypted file in a private Vercel Blob store.
- Email can only be sent to people on the "People he can email" list in Settings. The server checks this, not just the page.

## Settings in Vercel (Environment Variables)

| Name | What it is |
| --- | --- |
| `GOOGLE_CLIENT_ID` | From Google Cloud, see below |
| `GOOGLE_CLIENT_SECRET` | From Google Cloud, see below |
| `ANTHROPIC_API_KEY` | From console.anthropic.com |
| `ALLOWED_EMAILS` | Google accounts allowed to sign in, comma separated |
| `SESSION_SECRET` | Long random text. Already set. Changing it signs everyone out |
| `BLOB_READ_WRITE_TOKEN` | Added automatically when the Blob store is connected |

After changing any of these, redeploy (Deployments, three dots on the latest, Redeploy).

## Google Cloud setup (about 20 minutes, once)

1. Go to console.cloud.google.com and sign in with the Google account whose email and calendar the app should use.
2. Top bar: project picker, then **New project**. Name it `My day`. Create, then make sure it's selected.
3. Search bar: **Gmail API**, then **Enable**. Do the same for **Google Calendar API**.
4. Left menu: **Google Auth Platform** (or APIs & Services, OAuth consent screen). Click **Get started**.
   - App name `My day`, your email as support email. Audience: **External**. Contact email: yours. Agree, Create.
5. **Data access**, then **Add or remove scopes**. Tick or paste these, then Update and Save:
   - `.../auth/userinfo.email`, `.../auth/userinfo.profile`, `openid`
   - `.../auth/calendar.readonly`
   - `.../auth/gmail.readonly`
   - `.../auth/gmail.send`
6. **Audience**: under Test users, add every Google account that will sign in.
   Then click **Publish app** so it's "In production". If you leave it in Testing, Google signs the app out every 7 days.
   Google will say the app isn't verified. That's fine for a family app: when signing in, click **Advanced**, then **Go to My day**.
7. **Clients**, then **Create client**. Type: **Web application**. Name `My day web`.
   - Authorised redirect URI: `https://YOUR-APP.vercel.app/api/auth/callback` (use the real address from Vercel).
   - Create. Copy the **Client ID** and **Client secret** into Vercel as `GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET`.

## Claude API key

1. console.anthropic.com, sign in, add a payment method under Billing.
2. Set a monthly spend limit (Limits). AU$20 is plenty for one person.
3. API Keys, Create Key, name it `my-day`, copy it into Vercel as `ANTHROPIC_API_KEY`.

## Using it on an iPhone

Open the address in Safari, sign in, then Share, **Add to Home Screen**. It opens like an app.
