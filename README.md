# Local Events Near Our Restaurants

A dashboard of concerts, sports, theater and other ticketed events near each Jersey Mike's location, so marketing can plan around big crowds.

- **Dashboard:** `index.html` reads `data/events.json`. Pick a location, filter by date window and category, click a day on the chart, export a CSV.
- **Any address:** type an address in the search box. `api/events.js` (a Vercel function) geocodes it and pulls live events within 10 miles.
- **Daily refresh:** `.github/workflows/refresh.yml` runs `scripts/refresh.js` every day at 10:00 UTC and commits the new `data/events.json`.
- **Data sources:** [Ticketmaster Discovery API](https://developer.ticketmaster.com/products-and-docs/apis/discovery-api/v2/) (free key, 5,000 calls/day), plus the public city, tourism and community calendar feeds listed in `feeds.json`. Geocoding uses the US Census geocoder, falling back to OpenStreetMap.
- **Weather:** a 7-day National Weather Service forecast per location (`lib/weather.js`).
- **School calendars:** district calendars (breaks, early dismissals, games) are in `feeds.json` with `"school": true`.
- **Local news:** newspaper RSS feeds in `news.json`, shown as a news panel per location. Google News and Google Alerts feeds are not used by default; their terms limit them to personal, non-commercial use.
- **Road work & closures:** Alabama (ALGO) and Maryland (CHART) public feeds, within 5 miles of each store. North Carolina needs a free DriveNC developer key as the `DRIVENC_API_KEY` secret. Virginia, Tennessee and Georgia 511 data need accounts and aren't wired yet.
- **Finding more calendars:** add domains to `scripts/probe-domains.txt` and run the "Probe calendar feeds" workflow; it reports which sites publish a usable feed. Eventbrite is not used: it has no public search API and its terms forbid scraping.

## Team tools

- **Weekly digest** (`?view=digest`): next 7 days of opportunities for every store, printable and exportable.
- **Action tracker** (`?view=tracker`): click "Track" on any opportunity; set status, owner and notes. Stored in a private Vercel Blob (`lib/store.js`, `api/tracker.js`).
- **Sources** (`?view=sources`): add an iCal, calendar or news feed for chosen stores (`api/feeds.js`); the daily refresh picks it up.
- Editing needs the team passcode, set as the `TRACKER_PASSCODE` environment variable in Vercel.

## Setup

1. Get a free key at developer.ticketmaster.com (My Apps → Consumer Key).
2. In GitHub: Settings → Secrets and variables → Actions → New secret `TICKETMASTER_API_KEY`.
3. In Vercel: add the same `TICKETMASTER_API_KEY` environment variable (used by the address search).
4. Run the workflow once from the Actions tab ("Refresh local events" → Run workflow).

## Editing locations

Edit `locations.json`. Each location takes an `address` and a `group` (state), and optionally `geocodeAddress` (a cleaner address for map lookup), `radiusMiles`, or `lat`/`lng` to skip geocoding. The "Crowd draw" score (1–5) is a rough ranking from event category, venue type, distance and ticket price.

## Tests

`npm test`
