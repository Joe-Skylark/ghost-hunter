# Ghost Hunter

A ghost-hunting page for Chrome on an Android phone. It listens through the microphone, draws a live rainbow spectrum, shows a loudness number, records EVP clips on the phone, and reads the magnetic field when Chrome allows it.

Published site: [https://joe-skylark.github.io/ghost-hunter/](https://joe-skylark.github.io/ghost-hunter/)

## Hunt

1. Open the site and tap **START HUNT**.
2. Allow the microphone. Nothing listens until you tap.
3. Watch the spectrum (low tones on the left, high tones on the right) and the loudness number. The strongest tone is shown in hertz.
4. Tap the red **RECORD** button to capture an EVP clip. Tap it again to stop. Clips are listed with the time they were recorded. Play or delete them on the page. They stay on the phone after a reload.
5. The magnetic-field dial shows strength in microtesla. Tap **CALIBRATE / ZERO** to mark the current reading. A clear jump above that baseline makes the meter glow and the phone vibrate.

## Add to the home screen

Ghost Hunter is an installable app. In Chrome on Android, open the site, tap the Chrome menu, and choose **Install app** or **Add to Home screen**. It opens full screen, without the address bar, in portrait. After the first visit the screen still loads with no signal. The microphone and sensors still need the phone.

The install files are `manifest.webmanifest`, `sw.js`, and the icons in `icons/`.

## Magnetic field

The meter uses Chrome’s magnetometer, which is off unless you turn it on:

1. Open `chrome://flags` and enable **Experimental Web Platform features**.
2. Relaunch Chrome.
3. Allow **Motion sensors** for this site (Chrome settings → Site settings → Motion sensors, or the lock icon in the address bar).
4. Reload Ghost Hunter and tap **START HUNT**.

Listening, the spectrum, loudness, and recording keep working even if the meter does not. The page explains these steps when the sensor is missing.

## Files

This is a plain static site. Open `index.html` from the repo root. There is no build step.

- `index.html` — page
- `styles.css` — layout and the dark neon look
- `app.js` — microphone, spectrum, recorder, and magnetometer
- `manifest.webmanifest` — home-screen install details
- `sw.js` — offline copy of the page
- `icons/` — home-screen icons
- `.nojekyll` — tells GitHub Pages not to run Jekyll
- `.github/workflows/pages.yml` — publishes the site with GitHub Actions

The title font is Creepster and the readouts use Share Tech Mono. Both are under the SIL Open Font License. Copies of the licenses are in `fonts/`.

## Try it on a computer

From this folder:

```bash
python3 -m http.server 8080
```

Open `http://localhost:8080`. Use localhost or HTTPS. The microphone will not start on a plain `http://` address that is not localhost.

## GitHub Pages

The site is meant to be served from the `main` branch.

1. Open the repository **Settings → Pages**.
2. Under **Build and deployment**, set **Source** to **GitHub Actions**.

That source uses the workflow in `.github/workflows/pages.yml`. Pages has to be turned on in Settings before the first deploy. GitHub does not enable it automatically.

You can instead set **Source** to **Deploy from a branch**, branch `main`, folder `/ (root)`. `index.html` and `.nojekyll` are already at the root for that option.
