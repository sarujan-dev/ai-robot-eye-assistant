# Android tablets as robot devices (kiosk setup)

Goal: each tablet shows only the robot: no address bar, tabs or browser menus. There are three levels. They can
be combined (level 1 + 2 is the recommended setup for the four robots).

| Level | What it hides | What it cannot stop | Needs |
|---|---|---|---|
| **1. Installed app** (PWA, fullscreen) | Address bar, tabs, toolbar, menus, Android status and navigation bars | Swiping from the screen edge shows Android's bars for a moment; Home/Back/Recents still work | Chrome, one tap per tablet |
| **2. Screen pinning** | Leaving the app: Home and Recents are blocked | Anyone who knows the unpin gesture (+ PIN) can leave | Android setting, no extra app |
| **3. Lock Task Mode** (dedicated device) | Leaving the app at all; notifications, status bar, power-menu items as configured | — (only the administrator can exit) | A device-owner management app, factory-reset tablet |

**A web page cannot control Android.** The robot app can only ask the browser for fullscreen after a tap, keep
the screen on while it is visible, and lay itself out for the way the tablet is held. Hiding Android's own
controls for good, blocking Home/Back, or starting at boot are Android features (levels 2 and 3), not something
the app does.

## What the app does (frontend)

- **Web app manifest** (`frontend/public/manifest.webmanifest`): name "AI Robot Assistant", `display:
  fullscreen` (fallback `standalone`), dark Stitch colours, icons 192/512 px PNG plus a 512 px maskable icon for
  Android's adaptive icon shapes (`frontend/public/icons/`). Chromium confirms the app is installable
  (`node scripts/kiosk-check.mjs`).
- **In a normal Chrome tab:** on touch devices the first tap anywhere switches to fullscreen (browsers allow this
  only inside a tap, so the very first screen still shows the address bar until it is touched). If fullscreen is
  left (Back gesture), the next tap returns to it. As an installed app this is not needed and not done.
- **Screen stays on** while the app is visible (Screen Wake Lock), and the lock is taken again when the tablet
  wakes up. Charging tablets therefore do not go dark between visitors.
- **Touch device polish:** pinch-zoom works (two fingers); no pull-to-refresh, no double-tap zoom on buttons, no text-selection handles or long-press menus on the
  interface (the login form fields still work).
- Unchanged: login, robot selection, microphone permission prompts, audio playback, the voice pipeline. Each
  tablet keeps its own login, chosen robot and orientation in its own browser storage. Reconnecting after Wi-Fi
  drops or the tablet sleeps is automatic (existing).

Settings (frontend, applied at build time: `./start.sh --rebuild`):

| Variable | Default | Meaning |
|---|---|---|
| `NEXT_PUBLIC_KIOSK_FULLSCREEN` | `touch` | `touch`: taps on touch devices go fullscreen; `always`: also on laptops; `off`: never |
| `NEXT_PUBLIC_KEEP_SCREEN_ON` | on | `off` lets the screen sleep as usual |

## Set up the four tablets

On the laptop:

```bash
cd ~/ai-robot-eye-assistant
./start.sh                      # if not already running
./tablet.sh list                # tablet-1 already exists
./tablet.sh add tablet-2        # prints that tablet's login link and code; repeat for tablet-3, tablet-4
```

Keep each printed link/code for its tablet only. Give the laptop a fixed IP address (router DHCP reservation) so
the links keep working.

On **each** tablet (same Wi-Fi as the laptop):

1. **Trust the laptop once** (docs/DEPLOYMENT.md §3): open `http://<laptop-ip>:4080`, download the certificate,
   install it as a CA certificate.
2. **Log in:** open that tablet's own link in **Chrome** (`https://<laptop-ip>:4443/#pair=tablet-N.…`), or open
   `https://<laptop-ip>:4443` and type its tablet ID and code. The robot selection screen appears.
3. **Install the app:** Chrome menu ⋮ → **Install app** (or **Add to Home screen** → Install). An "AI Robot"
   icon appears on the home screen.
4. **Open it from the home-screen icon.** It opens without any browser bars. (Installed apps share Chrome's
   storage for the site, so the tablet stays logged in.) Choose Boy Robot or Girl Robot; allow the microphone
   when asked on the first question.
5. **Tablet settings** (names vary by maker):
   - Display → Screen timeout: anything (the app keeps the screen on while open); **Auto-rotate on** if the robot
     should turn with the tablet (the robot follows the way the tablet is held), off to keep one position.
   - Battery → Chrome → **Unrestricted / not optimised**, so Android does not pause the app.
   - Sound: media volume up; Do Not Disturb on, so notifications do not interrupt.
   - Keep the tablet on its charger.
6. **Pin it** (level 2, recommended): Settings → Security (→ More security settings) → **App pinning** (or
   "Screen pinning"/"Pin windows") → On, and turn on **Ask for PIN/pattern before unpinning**. Open the robot app,
   open **Recents**, tap the app's icon at the top of its card → **Pin**.
   To unpin (staff only): hold **Back + Recents** (3-button navigation) or swipe up and hold (gestures), then
   enter the PIN.

Check each tablet: robot screen without browser bars, ask one question, the answer plays from that tablet only.

## Level 3: Lock Task Mode (true dedicated device)

Lock Task Mode is Android's real kiosk mode. It can only be started by a **device-owner** app (a device
management / kiosk app), not by a website and not by the user:

1. Factory-reset the tablet (device-owner provisioning requires a tablet without accounts).
2. Provision a management app as device owner: either an MDM/EMM service (for example Google's Android Management
   API through a management provider) or a kiosk launcher app, following that product's instructions (QR code at
   the setup screen, or `adb shell dpm set-device-owner <its admin component>` for apps that support it).
3. In that tool, allow-list **Chrome** (and/or the installed "AI Robot" web app), set it as the single kiosk app,
   start URL `https://<laptop-ip>:4443/`, and choose what stays available (status bar, notifications, power key).
4. Install the laptop's CA certificate through the same tool, so it is trusted for the web app.

No root is needed and Android security features stay on. This is more work and ties the tablets to a management
tool, so it is worth it only if visitors must not be able to leave the robot at all.

## Trusted Web Activity or an Android wrapper app?

- **Trusted Web Activity (TWA)** packages the web app as an Android app (e.g. with Bubblewrap). Chrome then shows it
  without browser UI **only if it can verify Digital Asset Links** for the site. That requires a proper host name
  with a certificate trusted by Chrome and reachable for verification; with the laptop's private address and its
  own CA this is not expected to verify, and an unverified TWA shows a browser bar. **Not appropriate** for this
  setup unless the app gets a real domain name.
- **A custom WebView app** would avoid browser UI, but needs native code for microphone permission and audio,
  its own updates and certificate handling, and still needs Lock Task Mode (level 3) to keep visitors in.
  Not needed: the installed web app (level 1) already removes the browser interface.

## Limits (Android)

- The first page opened in a normal Chrome tab shows the address bar until the first tap; the installed app does
  not have this.
- In fullscreen, a swipe from the screen edge shows Android's bars briefly; Back/Home/Recents still work unless
  the app is pinned (level 2) or in Lock Task Mode (level 3).
- Chrome normally installs a full app (WebAPK). With a laptop address on a private network and a private
  certificate, some Chrome versions may only create a home-screen shortcut; it should still open without browser
  bars. **Check this on the first tablet** before setting up the others.
- iPad/iPhone: "Add to Home Screen" in Safari gives a similar standalone app; Guided Access is Apple's equivalent
  of pinning. Rotation locking is not available there.
- The screen wake lock is released by Android when the app is hidden or battery saver is very aggressive; it is
  taken again when the app is visible.

## Tested (December 2026, laptop)

`node scripts/kiosk-check.mjs` (headless Chromium 159, touch emulation): manifest without errors; Chromium reports
the app **installable**; first touch tap → fullscreen while still selecting the robot; after leaving fullscreen
the next tap returns to it; the robot follows the tablet turning between portrait and landscape; recording works in fullscreen; screen wake lock held and taken again after
a simulated sleep/wake; reopening keeps the same login and robot; as an installed app no fullscreen request is
made. `scripts/ui-e2e.mjs` (Firefox): login, robot selection, Boy/Girl questions with male/female voices and the
error state unchanged.

**Not tested here:** installing on the real Android tablets, screen pinning and Lock Task Mode, which need the
devices.
