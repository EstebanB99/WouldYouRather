# Would You Rather

The HTML game runs locally from a `file://` URL with simulated data. The Node
server serves the same page and provides a same-origin API backed by TiDB when
deployed to Render.

## Local setup

1. Create a TiDB Cloud database and run [`schema.sql`](./schema.sql) against it.
   The schema seeds the seven themed questions.
2. Copy `.env.example` to `.env` and set the TiDB host, port, user, password,
   and database. Add a PEM certificate to `TIDB_SSL_CA` only if your cluster
   requires a custom CA.
3. Run `npm ci`, then `npm start`.
4. Open `http://localhost:3000`. To use the local browser mock instead, open
   `Would You Rather.html` directly from disk.

## Render deployment

1. Push this project to a Git provider connected to Render and create a
   Blueprint from `render.yaml`.
2. Set the prompted TiDB environment variables in Render. Never commit database
   credentials or place them in the HTML.
3. In TiDB Cloud, allow the outbound IP ranges for the Render service's region
   and plan, and require TLS.
4. Render builds with `npm ci`, starts with `npm start`, and checks `/healthz`.

The frontend and API are served from one Render web service, so no CORS
configuration or browser-exposed database credentials are needed.
The server accepts either a `sessions.day` column or the earlier
`sessions.submitted_at` schema and validates required table columns at startup.

## Judgement scenes

Each round starts on Earth. The player's rounded share of their chosen answer
moves the scene one step up when above 50%, one step down when below 50%, and
not at all at 50%. The seven-step paths end at Heaven or Hell. Background
scenes use cross-faded CSS gradient backgrounds. Earth uses the supplied
walking-tiger Lottie animation, Sky uses two Lottie-hosted bird animations, and
Moon uses a Lottie-hosted moon-and-astronaut animation. Mercury uses a
Lottie-hosted starfield with an animated UFO. The Lottie player is loaded only
when an animated scene is first shown; animation JSON is fetched from Lottie
Host.

## API and query shape

- `GET /api/game?limit=7` returns active questions and today's first-visitor
  status in one indexed TiDB query.
- `GET /api/stats/:questionId` reads that question's current daily totals.
- `POST /api/sessions` atomically deduplicates the session and increments every
  answer in one multi-row upsert.

That is one startup read, up to one current-count read per answer for
non-Deciders, and two SQL statements in one final transaction. The per-question
reads preserve the existing live-results behavior; a shared cache can be added
later if traffic justifies the small freshness trade-off it introduces.
