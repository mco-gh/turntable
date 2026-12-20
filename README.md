# Turntable

Play any Spotify album on a retro record player. Search for an album and click it:
the sleeve flies over, the record slides out, drops onto the platter, the tone arm
swings over and the needle comes down, and the music streams from Spotify while the
record turns and the arm creeps toward the middle, groove by groove.

A fully static, installable progressive web app: no server code, no build step.

## Features

- Album search (Spotify Web API) and your saved albums, with All / Albums / Singles / EPs
  filters under the search bar (Spotify calls EPs singles; 4 or more tracks counts as an EP),
  and a track list button on every record to see what's on it before you play it
- Playback in the browser (Spotify Web Playback SDK), or remote control of any
  Spotify Connect device
- The record-changing animation; a tone arm that tracks how far through the album
  you are, with real gaps in the grooves where each track starts
- Synced lyrics from [LRCLIB](https://lrclib.net) (click a line to jump there)
- Click the record to stop it or start it again
- Album info, track list, seek, volume, repeat the album or one song, full screen for the turntable and speakers, keyboard shortcuts (Space, ←/→, R, F, L, E, /)
- Singles and short EPs come on an old-school 7-inch 45, spider adapter and all
- Real record labels: a photo of the actual label from the
  [Cover Art Archive](https://coverartarchive.org) (found through
  [MusicBrainz](https://musicbrainz.org)) when there is one, and otherwise a drawn
  label with the real record company on it
- Settings: walnut / teak / mod white / midnight finish; black, colored, splatter or
  clear vinyl; 33⅓ / 45 / automatic; animation speed; what to do at the end of the
  album; synthesized vinyl crackle; speaker motion; auto-lyrics; real record labels; screen wake lock;
  light / dark / system
- Demo records that really play, with no Spotify account: public-domain recordings of
  Bach (Kimiko Ishizaka's Open Goldberg Variations), Chopin nocturnes, 1906–1924 ragtime
  and jazz, and a Caruso 45, with drawn covers. The speakers move to their actual sound.
  Sources and licenses are in [music/SOURCES.md](music/SOURCES.md)

## Spotify setup (each person uses their own Client ID)

Nothing secret lives in this repo. Turntable signs in with Authorization Code + PKCE,
which needs only a Client ID, and each person pastes their own in Settings:

1. At https://developer.spotify.com/dashboard, create an app (needs Spotify Premium).
2. Add the Redirect URI Settings shows: `https://mco.dev/turntable/` live, or
   `http://127.0.0.1:4174/turntable/` locally (Spotify rejects `localhost`).
3. Agree to the terms, press Save, then paste the Client ID into Settings.
4. In Development Mode, add other users (up to five) under User Management.

Tokens and settings are kept in the browser's localStorage (`turntable:*`).

Spotify's February 2026 API changes: search returns at most 10 results a page, so
"More albums" pages through; the batch album endpoint is gone, so albums load one at a
time with `GET /albums/{id}`.

## Where it lives

Published at https://mco.dev/turntable/. This repo is mounted in
[mco-gh/mco.dev](https://github.com/mco-gh/mco.dev) (a Hugo site) as a git submodule at
`static/turntable`, so **everything in this repo is public** at `https://mco.dev/turntable/...`.

## Run it locally

From a checkout of mco.dev, serve the site's `static/` folder so URLs match production:

    python3 -m http.server 4174 --directory static

Then open http://127.0.0.1:4174/turntable/. The service worker isn't registered on
127.0.0.1 or localhost, so reloads always get fresh files.

## Files

| File | What it does |
|---|---|
| `index.html`, `styles.css` | the page, the turntable and speaker drawings, and their look |
| `app.js` | the glue: putting records on, controls, now playing, search, lyrics, settings |
| `deck.js` | the platter, tone-arm geometry and motion, speakers, the sleeve/record animation |
| `spotify.js` | PKCE sign-in, the Web API, and the browser (SDK) and Connect playback engines |
| `demo.js` | the demo records, their SVG covers, and a player for their audio files |
| `music/` | the demo records' audio (AAC), and `SOURCES.md` with where each came from |
| `lyrics.js` | LRCLIB lookup and LRC parsing |
| `labels.js` | real record labels: MusicBrainz search, Cover Art Archive photos, finding the label in the photo |
| `sound.js` | Web Audio crackle, needle drop and tick |
| `store.js` | settings and localStorage |
| `languages/`, `i18n.js` | all the text, in English, French, Spanish and German, and what puts it on the page |
| `build/check-i18n.mjs` | finds missing or mismatched translations; run it after changing any text |
| `sw.js`, `manifest.webmanifest`, `icons/` | offline support and installing |

Icons are rendered from `icons/icon.svg` and `build/icons/full-bleed.svg` with
`bash build/icons/render.sh` (headless Chrome).

## Notes

Spotify's audio is DRM-protected and can't be analyzed in the browser (and its
audio-analysis API is closed to new apps), so the speakers move to a stand-in groove
rather than the actual music. The demo records are our own files, so with those the
speakers follow the real sound.

## License

Code by Marc Cohen is licensed under the [Apache License 2.0](LICENSE). If you
redistribute it or build on it, keep the [NOTICE](NOTICE) file with your copy, as the
license requires. I'd also appreciate a credit in your README and on any website or app
you make from it, such as: *Based on [Turntable](https://github.com/mco-gh/turntable) by Marc Cohen.*
Third-party code and data keep their own licenses, as noted above and in `vendor/`.
