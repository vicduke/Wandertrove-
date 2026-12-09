# WanderTrove

Plan trips, add stops, see them on a map, and come back to them. React + TypeScript + Vite, with Supabase (Postgres + Auth + Storage) and Leaflet/OpenStreetMap for the map.

## Setup

1. Create a project at supabase.com.
2. In its SQL editor, run the files in `supabase/migrations/` in order (0001 to 0010), then the files in `supabase/tests/` (every line should say PASS).
3. In Authentication settings, decide whether email confirmation is on (the sign-up page handles both). Under Authentication -> URL Configuration, set the Site URL to where the app runs and add `<that address>/reset-password` to the redirect URLs, or password-reset emails will not link back to the app.
4. `cp .env.example .env` and fill in the project URL and the **public** anon key. Never use the `service_role` key here.
5. `npm install`, then `npm run dev`.
6. Regenerate types: `npx supabase gen types typescript --project-id <ref> > src/lib/database.types.ts`

## Scripts

`npm run dev` · `npm run typecheck` · `npm run lint` · `npm test` (unit and component tests) · `npm run build` · `npm run e2e` (end-to-end)

## What it does

- **Trips**: create, edit, duplicate and delete trips. Dates are optional, so a trip can be shared as an idea before it has any. "My trips" is split into Upcoming and Past, ten per page.
- **Stops**: each has a name and a type (pick one or type your own), and optionally a day (Day 1, Day 2), a note and up to 6 pictures. Reorder by dragging the handle, with the Up/Down buttons, or with the keyboard (focus the handle, Space, arrow keys, Space).
- **Map**: put a stop on the map by name ("Find on map") or by tapping the map ("Place by hand"). Finding a place fills in a short two-part name. A trip can also have a start point and an end point; the form shows the route so far with the total distance at the bottom, and the trip page shows the whole route (start, stops, end) with straight-line distances. The route map can be opened full screen and can show where you are and how far you are from the nearest place on the route. Explore and My trips both have a Map view with one pin per trip. Maps open on Kenya and place search looks in Kenya first.
- **Sharing**: make a trip public (listed on Explore), or create a share link that lets anyone with the link view it without it being listed. Turning the link off kills it for good.
- **Explore (the feed)**: trips people have posted, newest first. Each post shows who posted it, a preview of the notes, and buttons to like, comment, share the link, or send it to a connection. Search by trip name, place or stop name; sort (including "Most liked"); filter by date or to "only people I am connected with". "Post a trip" publishes one of your private trips. Anyone can save a copy of a public trip to their own list.
- **Comments**: on every posted trip. You can delete your own; a trip's owner can delete any comment on their trip.
- **Connections and messages**: ask to connect from someone's page (`/u/<username>`); once they accept, the two of you can message each other at `/messages`. A message can carry one of your trips. Sending a *private* trip lets that one person open it (not edit it) until you unsend the message. Either person can end the connection, which stops further messages. New messages are picked up by checking every few seconds while the page is open (no realtime setup needed).
- **Limits**: 10 comments, 30 messages and 20 connection requests per person per minute, enforced by the database.
- **Profiles**: every user has a public page at `/u/<username>` listing their public trips.
- **Account**: sign up, log in, reset a forgotten password by email, change password, upload a picture, delete the account and everything in it.
- **Offline**: once visited, the app opens without a connection and shows the trips you have already opened. Changes need a connection. On a phone it can be installed to the home screen.
- **Safe editing**: if a trip is changed in another tab or device while you are editing it, your save is refused with an explanation instead of overwriting the other change.

## Map

On the trip form, "Find on map" looks a stop up by name with OpenStreetMap's free Nominatim search and saves its position; the trip page then shows the pinned stops on a Leaflet map. No API key is needed. Nominatim's usage policy allows light use only (about one search a second, no search-as-you-type), which is how the app uses it. If the app gets busy, switch `src/lib/geocode.ts` to a paid or self-hosted geocoder.

## Database tests without Docker

`supabase/local_stub.sql` fakes just enough of Supabase for the migrations and SQL tests to run on a plain Postgres. The commands are at the top of that file. `avatars_test.sql` still needs a real local Supabase.

## Offline copies and privacy

Your own trip lists and trip pages are kept in the browser's storage so they can be shown offline. They are wiped when you log out or when a different person logs in. On a shared computer, log out when you are done.

## Deploying

Vercel (`vercel.json`) and Netlify (`public/_redirects`) are both set up to send every address to the app, so links like `/trips/<id>` work when opened directly. Set `VITE_SUPABASE_URL` and `VITE_SUPABASE_ANON_KEY` in the host's environment settings, and add the deployed address under Authentication -> URL Configuration in Supabase.

## End-to-end tests

The Playwright tests in `e2e/` drive a real browser against a real Supabase, so they need a database that is safe to fill with test users.

1. Install Docker, then run `npx supabase start` (it applies the migrations). Email confirmation is off in `supabase/config.jsonc`, which the tests rely on.
2. `cp .env.e2e.example .env.e2e` and paste in `API_URL` and `ANON_KEY` from `npx supabase status -o env`.
3. `npx playwright install chromium`, then `npm run e2e` (or `npx playwright test --ui` to watch).

Never point `.env.e2e` at your real project: each run creates users and trips.

What they cover: sign-up, login, logout and route guards; creating, reordering, editing and deleting trips; that private trips stay private (including direct API calls as another user); public sharing, Explore search and paging; profile, password and picture upload; the stop map; share links, copying, stop details, Upcoming/Past, two-tab editing; password reset pages and account deletion; liking, commenting and posting on Explore; connecting, messaging and sharing a private trip between two people; and a phone-sized smoke test.

GitHub Actions (`.github/workflows/ci.yml`) runs the checks, the SQL security tests and the end-to-end tests on every push and pull request.

## Status

- [x] Phase 0: project setup
- [x] Phase 1: database and security rules
- [x] Phase 2: sign-up, login, logout, protected routes
- [x] Phase 3: trips (list, create with stops, detail, edit, delete)
- [x] Phase 4: Explore, public/private toggle, profile (details, avatar, password)
- [x] Phase 5a: unit, component and end-to-end tests; CI
- [x] Phase 5b: mobile and accessibility pass, stop map
- [x] Phase 5c: password reset, hand-placed pins, safe editing, account deletion, stop details, better Explore, public profiles, copy, share links, distances, drag to reorder, Upcoming/Past, offline
- [x] Phase 5d: social feed (post, like, comment, share), connections, private messages with trip sharing
- [x] Phase 5e: start and end points, route map while editing, custom stop types, Done/Planned badges on Explore
- [x] Phase 5f: trips without dates, Day numbers, stop pictures, full-screen map with live position, trips-on-a-map views, Kenya-first maps, new look, faster loading
- [ ] Phase 6: deploy, production Supabase project
