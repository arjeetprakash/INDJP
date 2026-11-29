# INDJP dynamic website

A bilingual Hindi/English site for indjp.in, built with Node.js, Express, EJS and MongoDB. The orange-themed homepage includes the party's purpose, commitments, ideology, Janata Party history, a national-president biography and shared media stored in MongoDB GridFS. News, events, page content, images and form submissions are managed through the protected `/admin` area.

## What is included

- Responsive public homepage with an editable five-image slideshow, party purpose, commitments, ideology, party history and national-president biography. Events remain available from the Events page, without a homepage upcoming-events section.
- Hindi and English page copy and content entries, with a persistent language selector.
- Admin sign-in, grouped Hindi/English homepage editors, a shared Media & Gallery with image previews and in-place selection, slideshow controls, a bilingual join-form builder for custom sections and required/optional fields, and draft/publish workflows for news and events.
- Membership and contact forms saved to the admin inbox, including a snapshot of custom membership answers.
- CSRF protection, secure sessions stored in MongoDB, login/form rate limits, password hashing, output escaping and image re-encoding.
- Uploaded images are stored in MongoDB GridFS in production and served from the app, so they are available across devices and Render instances. Local preview continues to use the local uploads directory.
- MongoDB result sets are capped to keep memory predictable; public news and events show the latest 50, while admin article/event lists and the media gallery show up to 100 recent records.
- `/health` endpoint for hosting health checks.

## Run locally

Requirements: Node.js 24.x. By default, local preview uses an embedded PostgreSQL-compatible database and does not require Atlas credentials. That local database is stored on the current computer and is not shared with visitors or other devices. Production uses MongoDB Atlas.

1. Install dependencies and start:

   ```sh
   npm run dev
   ```

On first run, the development command creates a private `.env` file with a random admin password and stores preview data in `.local-data`. The initial Hindi/English page content, join forms and database schema are created automatically. The homepage copy, commitments, ideology and slogans can be updated under **Page text**. Use **Join form** to add bilingual sections and fields, set answer types, and mark fields required or optional; consent to the privacy notice remains required. Choose images from **Media & gallery**, where uploaded and built-in site images are available to reuse. Commitment cards use one `heading|description` pair per line; principles and slogans use one line each. Keep the printed admin password private; it is also saved in `.env`. Visit `http://localhost:3000/admin/login`.

The local embedded database and in-memory sessions are for preview only. Local preview explicitly sets `NODE_ENV=development`. To use the shared Atlas database from local development, add `MONGODB_URI` and `MONGODB_DB` to the private `.env`; do not commit or share that file. Production requires `NODE_ENV=production`, `MONGODB_URI`, and optionally `MONGODB_DB`; without Atlas credentials the app fails fast instead of loading the local database. Application content, uploaded images and sessions are stored in MongoDB Atlas when the app is configured for it. Existing local preview data is not automatically transferred to Atlas; local edits must be made again in the hosted admin panel or migrated separately. Export and migrate any separately hosted PostgreSQL data before switching a live site.

To rotate an existing admin password, change `ADMIN_EMAIL` and `ADMIN_PASSWORD` in the environment and run `npm run admin:reset` against the same database. Do not commit `.env` or paste secrets into chat.

## Deploy to Render

1. Push this project to a private GitHub repository and create a MongoDB Atlas cluster and database user. In Atlas Network Access, allow connections from your hosting provider using its documented outbound IP addresses or another appropriately restricted configuration. Do not expose database credentials or use an unrestricted IP allowlist unless you understand the risk.
2. Create a Render Web Service from that repository. Set the build command to `npm ci` and the start command to `npm start`.
3. Add these environment variables in Render:
   - `NODE_ENV=production`
   - `MONGODB_URI` set to the Atlas connection string; URL-encode special characters in the database username or password
   - `MONGODB_DB=indjp` (or your chosen database name)
   - `SESSION_SECRET` set to a newly generated random value of at least 32 characters
   - `ADMIN_EMAIL` and `ADMIN_PASSWORD` set to a dedicated admin account; the password must be at least 14 characters
4. Uploaded images are stored in the Atlas GridFS bucket, so a Render persistent disk is not needed for new uploads. Set `MONGODB_DB` to the same database name used in the Atlas connection string; the app stores image files in its `media_uploads.files` and `media_uploads.chunks` collections.
5. Test the Render `onrender.com` address first: check `/health`, public pages in both languages, admin sign-in, a draft/published article and event, image upload, and form submissions.
6. Only after testing, add `indjp.in` and `www.indjp.in` as custom domains in the Render service settings. Copy the exact DNS records Render displays into the domain registrar's DNS panel, then wait for Render's TLS verification. Do not replace existing DNS records until you are ready to move the live site.

Render manages the service and database; this project does not access or modify your Render account or DNS. Never share credentials. Back up the database, including its `media_uploads.files` and `media_uploads.chunks` GridFS collections, and agree on a retention process for membership/contact submissions before launch. Images uploaded before this change may exist only on the previous host's filesystem; re-upload any that no longer load. The privacy notice is a starter and must be reviewed and completed by the party before collecting real submissions.

## Tests

```sh
npm test
```
