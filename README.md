# Nightwatch

Suggests what to photograph tonight from your gear, sky, Moon, horizon and forecast.

## Install on a Synology NAS
1. In File Station, create `docker/nightwatch` and extract this folder's contents there, so `compose.yaml` sits directly inside it.
2. Make sure `data` and `images` folders sit next to `compose.yaml`. Create them if they are missing.
3. In Container Manager, open Project, then Create. Pick that folder and use the existing `compose.yaml`. The first build takes a few minutes.
4. Open `http://NAS-ADDRESS:8474`.
5. In your reverse proxy, add a host that points to `http://localhost:8474`. HTTPS is needed for offline use, "Use my location" and copying coordinates.

Devices on your home network get the full app without a password. Away from home you can sign in for the full app, and everyone else gets a page with tonight's conditions and a few suggested targets. See Home and outside below. Everything you enter lives in `data/`, so back that folder up.

## Home and outside
The server decides for every request, and anything unclear gets the limited page.

- `HOME_SUBNET` in `compose.yaml` says who is home. `auto` uses the subnet the NAS is on. Or list it, like `192.168.1.0/24`. `NOT_HOME` lists addresses in it that never count. The router, the NAS itself and Docker's own addresses are always left out, since outside traffic can seem to come from them.
- The container must use `network_mode: host`. With mapped ports, Docker can hide who is connecting, and then everyone gets the limited page.
- DSM's reverse proxy has to send `X-Real-IP` and `X-Forwarded-For` with the address it saw. Check with `sudo grep -rh -A 30 "server_name YOUR-ADDRESS" /etc/nginx/ | grep -i "x-real-ip\|x-forwarded-for"`. You want `$remote_addr` and `$proxy_add_x_forwarded_for`. If `X-Real-IP` is missing, add a custom header with that name and the value `$remote_addr` to the proxy entry.
- Do not forward port 8474 on your router. Only the reverse proxy should face the internet.
- The outside page has a Use my location button. It shows tonight's conditions and targets for where the visitor is. The position is rounded to 0.1 degrees before it is sent, passed to the weather services, kept in memory for about 10 minutes and never saved or logged. Lookups are limited to 20 an hour for each visitor and 60 in all. Browsers only share a location over HTTPS.
- To use the public address at home with the full app, your local DNS must point it at the NAS. Open `/api/access` at that address: it says `home` or `outside`, and which address it saw.
- To use the full app away from home, set a password under Away from home in Settings, at the https address on your home network. Then choose Sign in at the top of the limited page. A device stays signed in until it goes unused for 90 days. You can change the password at home, or on a signed in device by giving the current one. Signing other devices out and turning sign in off only work at home. Five wrong guesses from one visitor in 15 minutes, or fifty from everyone in an hour, block more tries for a while. Devices already signed in keep working.
- No password yet, or forgot it? Set one at home, or run `sudo docker exec nightwatch python -m app.newpassword` on the NAS. It makes a random one and shows it once. Both sign every device out.
- `sudo docker logs nightwatch 2>&1 | grep access` shows the home network it found and who got which view.

To update, replace the files (keep `data/`), then in Container Manager choose the project, Action, Build.

## Install as an app
Open the https address on your phone or computer, then use the button under Install as an app in Settings, or your browser's own menu: Install, Add app to Home screen or Add to Home Screen. It opens without browser bars. Away from home, the same icon opens the limited page.

## Exposure time from your image files
Nightwatch can read the headers of your FITS files and add up exposure time by target, filter and night. It opens the folder read only.

1. In `compose.yaml`, change `./images` to your photo folder, for example `/volume1/astro:/images:ro`.
2. In Container Manager, stop the project, then choose Action, Build.
3. Open Log in the app. It checks for new files when the app starts and every 6 hours after that, or when you choose Check now.

- **Captured** is every raw light frame ever seen. Copies and calibrated versions count once, and subs you later delete stay counted.
- **Applied** is what went into your finished stack. It is read from Siril FITS stacks and PixInsight XISF masters (named `master...` or `integration...`) saved in the folder, or you can enter it on the target's page. The newest stack for each filter counts.
- The filter is only recorded if the capture software knows it. Otherwise, put the filter's name in a folder name, such as `M31/L-Ultimate/`.

## Sites
Use the site menu at the top to switch, add or compare. Set a position by tapping the map, using your phone's location, or pasting coordinates or a full map link (short `goo.gl` links hide the position). The first site in Settings is your home base, and Compare sites shows what each site is worth tonight in hours at home. Archived sites keep their log entries.

The map loads tiles from OpenStreetMap in your browser while the site form is open. Elevation and time zone come from Open-Meteo.

## Gear
Under Settings, **Equipment** holds everything you own, saved once: scopes and lenses, reducers, cameras, filters, mounts and accessories. **Rigs** are built from it, and you switch rigs there or in the menu at the top. Correct a number on one item and every rig that uses it follows.

- Each rig carries the filters that fit it, and "No filter" is always one of them. On the Tonight page, turn filters on or off for what you have with you. Nightwatch recommends the best one for each target, and the choice stays until you change it.
- For a camera lens, set the f-stop you shoot at, and the focal length if it zooms. Cameras a lens cannot reach are not offered.
- For a DSLR or mirrorless camera, choose its astro mod: stock, astro modified or full spectrum. That sets how much hydrogen red it lets in, which changes hours and scores for red nebulas. You can save a stock and a modified version of the same camera.
- Narrow filters lose signal on very fast lenses. The hours include a rough estimate of that.
- Catalog numbers in `app/static/gear.json` are typical published values, so check them. Mono estimates assume time split between filters.

## Targets
The Targets page lists the whole catalog and your own list. Tap the plus on any target to add it. Your list is grouped by what is well placed now and what is coming up at the current site, and the My list button on Tonight ranks only those targets.

When you mark a target Done, you can add your own finished picture. It replaces the sky survey photo everywhere in the app. Export a JPG or PNG from your editor first, since browsers cannot open FITS, XISF or most TIFF files. Pictures are stored in `data/photos`, scaled down, without their location or camera details. To keep them with your images, mount `nightwatch/photos` inside your image folder at `/data/photos`. The scan skips folders with that name.

## How the numbers work
For every 10 minutes of the night, the app estimates signal and sky background for each target, including moonlight, height and light pollution. "Hours to goal" is the time to reach a signal to noise ratio of 20 in 4x4 pixel blocks. Emission line strengths and dust brightness in `tools/curated.txt` are hand estimates, so treat hours as good to about a factor of two. Tune `SNR_GOAL` in `app/engine.py` if your results differ.

Moonlight counts twice for targets shot without a narrow filter. It slows them in the hours estimate, and it also lowers their score, because gradients and washed out color cost more than the signal math shows. The penalty starts when the Moon is about a third lit and grows with its brightness, its height and the share of the target's time it is up. It reaches 45% (25% for star clusters). Tune `MOON_COST` in `app/engine.py`.

Good company raises a score a little. Other targets that fit in the same picture add up to 10%, and similar ones within 8° add up to 5%, depending on how well they score themselves. Only targets that are up tonight and suit the filter in use count, and pieces of a bigger target do not. The names are shown on the card. Tune `FRAME_BONUS` and `NEARBY_BONUS` in `app/engine.py`.

## Tonight's sky and list
Click a target in the sky, the list or the suggested run to focus it everywhere. It gets a gold ring, its path across the sky, and its height and direction, which follow along while the night plays. Click it again for details. Press Escape or click empty sky to let go. On a phone, tapping the list opens details right away, and tapping the sky shows a card below it.

The weather under the timeline lines up with it hour by hour. Click an hour to move the whole page to that time.

The strip above the hours shows cloud at three heights, high at the top and low at the bottom, brighter where there is more. High cloud is often thin haze, while low cloud usually blocks the sky. These heights come from the main forecast, since the other models only give a total.

Each hour shows total cloud, temperature, wind with an arrow for the way it blows, and humidity. A drop or snowflake marks an hour when dew or frost is likely (air within 2.5 °C of its dew point), or possible if it is faint (within 5 °C).

Each bar under the hours covers the whole time a target is well placed. The bright part is when to shoot it in the suggested run. A star marks the prime target, the best pick of the night, which gets the main slot. Bars with no bright part are the next best targets for the same hours. Bars that overlap are stacked, and ones that do not share a row. Targets that would be tiny in your frame, under 8% of its width or height, are never suggested, so late hours can stay open when nothing bigger is up. They stay in the list with a low score, and you can still pick them yourself.

The colored tiles at the ends of the timeline are sunset and sunrise, with a guess at how colorful each will be. Tap one for the reason. The brighter the tile, the better the chance. It looks for high or middle cloud to light up, little low cloud, and a gap in the cloud up to 200 miles out toward the Sun. It cannot see haze or smoke, so treat it as a hint to look outside.

To plan another night, use the arrows or tap the date above the summary. The plan, scores and times are worked out for that night at the selected site, up to five years ahead. Weather is always left out, even when there is a forecast, so everything assumes a clear sky. **Shoot that night** saves a pick for that date.

The list sorts by best score, rise time or set time. Rise and set are when a target clears and drops behind the selected site's horizon, which is its lowest useful height plus anything you traced under Horizon and city glow. Sorting by time leaves out targets scoring less than half of the best one.

Under the verdict, one line gives the earliest time you can expect to polar align, and the first target to schedule with its start time, so you can set up early and leave it to run. The polar align time is an estimate of when a short exposure (2 seconds, or 10 if it has to be) with your scope, camera and filter shows about 20 stars against the twilight and the site's sky brightness, which is what plate solving needs. A narrow filter or a small field pushes it later, and so do clouds and haze.

To decide the night yourself, open a target and press **Shoot tonight**. You can pick up to six. Picks go first in the plan and share the night by when each is highest, and they get a flag. Their neighbors move to the top of the list as things you could also shoot, and get first claim on any time left over. The card says what to switch to when a pick is done. Picks are saved on the NAS and last until the next night starts at 6 am.

Below it, one line says whether four cloud models agree: HRRR (NOAA, detailed, two days), RDPS (Canada, regional, three days), ECMWF (Europe, global) and GFS (NOAA, global). It lists the clear hours each expects while it is dark. Click it to see them hour by hour. A model that does not reach the end of the night is left out. The verdict and target scores still use Open-Meteo's own pick, which is HRRR for the next two days in the United States.

## Filter wheel and rotator
Add these to a rig under "Mount and accessories" and the plan changes to match.

- **No filter wheel:** you pick the one filter on the camera. Targets that would take over 2.5 times longer with it than with your best filter are left out of the list, the sky and the suggested run. A note above the list says how many, and names the best one.
- **Filter wheel:** several filters can be on at once, each target uses the best of them, and the run may switch.
- **No rotator:** the run prefers targets that share a camera angle. When a switch needs the camera turned by hand, a note above the list says when and which way, and whether the next target still fits if you leave the camera alone.
- **Rotator:** every target gets its best angle.

The Outlook page always shows both kinds of target, since you can change filters between nights.

## Camera angle
Each target shows the camera angle that fits it best in your frame, and the picture at the top is turned to match. Nightwatch says to keep the camera level when that already fits, since turning it by hand means new flats. Angles are for the long side of the sensor, measured from north toward east, and 180° more gives the same framing. Your plate solving app may count angles differently, so compare its picture with this one the first time.

## Changing the target list
Edit `tools/curated.txt`, then run `tools/build_catalog.py` with OpenNGC's `NGC.csv` and `addendum.csv` and Stellarium's `catalog.txt`.

## Tests
`pip install -r requirements.txt pytest && python -m pytest`

## Credits
Positions and sizes from OpenNGC (CC BY-SA 4.0) and Stellarium. Stars from d3-celestial (BSD). Font Instrument Sans (OFL). Maps: OpenStreetMap contributors, shown with Leaflet (BSD). Survey images: DSS via CDS hips2fits. Weather: Open-Meteo and 7Timer.
