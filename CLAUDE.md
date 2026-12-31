# Nightwatch

A self-hosted web app that suggests astrophotography targets for tonight. One user, running in Docker on a Synology NAS, opened from a phone or desktop browser. It should look great and feel smooth on both.

## House rules
- Do not use em dashes, en dashes or stand-ins for them, in the app, docs, commits or chat.
- Never recommend nano as a text editor.
- Write interface text in plain words. Say what things mean, with units in °F, mph and hours.
- This repository is public. Keep keys, addresses, exact home coordinates, emails and other personal details out of it.
- Work on `main` and push there. No pull requests unless asked.
- Ask before building large features. The owner likes to agree on a plan first.

## Layout
- `app/main.py`: FastAPI routes, settings, log, sky image proxy. Changes need the header `x-nightwatch: 1`.
- `app/engine.py`: night geometry, sky brightness, exposure estimates, scoring.
- `app/access.py`: decides who is home, and shuts everything else. `app/public.py`: the outside view, shown by `public.html`.
- `app/glow.py`: how colorful sunset and sunrise may be. The numbers in `rate()` are judgment, not measured.
- `app/newpassword.py`: sets a random password from the NAS. Never add a default one, since this code is public.
- `app/login.py`: password, sessions and guess limits. Its page parts are `login.js` and the form in `public.html`.
- `app/kit.py`: equipment library and rigs. `resolve()` turns a rig into the numbers the engine uses.
- `app/weather.py`: Open-Meteo forecast, 7Timer for seeing, transparency and backup.
- `app/library.py`: reads FITS and XISF headers in the read-only image folder to total exposure time.
- `app/static/`: plain JavaScript modules and CSS, no build step. `gear.json` is the equipment catalog.
- `app/data/targets.json`: target list, built by `tools/build_catalog.py` from `tools/curated.txt`. The outside catalog files it needs are not in the repo, so for small changes edit both files by hand.
- Data lives in `/data` (SQLite, cached weather, cached sky photos in `images`, the owner's finished pictures in `photos`). Images mount at `/images`.

## Working on it
Python 3.13 matches the container.

```bash
pip install -r requirements.txt pytest
python -m pytest
```

```bash
python tools/dev.py
```

That creates a local `data` folder, which git ignores. Set `DATA_DIR` or `IMAGES_DIR` to use other folders.

- Check interface changes at 1440 px and 390 px wide, and look at them.
- After changing anything in `app/static`, raise the cache version in `sw.js`. Add new files to its `SHELL` list.
- Saved settings must keep loading after an update. `load_settings()` converts older shapes, with tests.
- `compose.yaml` on the NAS is customized and updates skip it. If it must change, tell the owner exactly what to edit.

## Updating the NAS
Push to `main`, then over SSH in the project folder:

```bash
curl -fsSL https://codeload.github.com/lukearens/nightwatch/tar.gz/refs/heads/main | sudo tar xz --strip-components=1 --exclude='*/compose.yaml' && sudo docker compose up -d --build
```

Logs: `sudo docker logs --tail 200 nightwatch`. Rebuilding clears them.

## Things worth knowing
- Estimates are good to about a factor of two. A test pins the standard rig: M101 needs about 31.3 hours from the home site. Do not shift that by accident.
- `name` is the common name and `cat` the designations shown beside it (`names.js`). `id` never changes, since lists, logs and photos point at it.
- In `targets.json`, `w` is always the long side and `pa` its position angle. `engine.framing()` picks the camera angle: level if it fits, then upright, then an odd angle. `rough` targets have no clear edge, so no outline is drawn. Coordinates are the center of the framing, not always the catalog position.
- Each target is scored with the best filter that is turned on. Narrow filters lose light on fast lenses, and `filter_pass()` estimates it.
- Without a filter wheel on the rig, `kit.resolve()` leaves one filter on. Targets that do not suit the filters in use get `fits_filter: false`, are planned with the filter that would suit them, and stay out of the list and the run. Accessories with a `role` of `wheel` or `rotator` change the plan.
- The night rolls over at 7 am local time. `/api/tonight?day=` for any other night never uses the forecast.
- Captured time counts every raw sub once, even if copied or later deleted. Applied time comes from stacks or manual entry.
- Database writes must stay short. Reading files inside a transaction once made saves fail.
- Open-Meteo limits requests by address, so shared cloud machines can get refused while the NAS is fine.
- Many catalog numbers for gear and target brightness are typical values or estimates, not measurements.
- The app is public through DSM's reverse proxy. Home needs no login. Away, `app/login.py` checks one password and keeps a session cookie that counts only over https through the proxy. `app/access.py` wraps the whole app and lets only a short list through from outside the home subnet. New routes are shut from outside by default, and `tests/test_access.py` checks every route. Never widen the list, trust a new header or turn on uvicorn's proxy headers without asking.
- `POST /api/public/here` and `POST /api/login` are the only things a visitor can send. `access.py` caps its size, `public.Limit` caps how often, and the position must never be saved, logged or put in an address.
- `app/public.py` builds the outside answer from rounded facts. Never add locations, site names, gear, times to the minute or log data to it.

## Ideas, not started
- Astrospheric for seeing and transparency. Its paid plan includes API access, and the key must be stored only on the NAS.
- Mosaic planner. The owner asked to hold off.
- Targets that are not in the catalog.
- An option for the All list to hide targets already on My list.
