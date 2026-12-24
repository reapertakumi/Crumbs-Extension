<div align="center">

<img src="icons/icon128.png" width="88" alt="">

# Crumbs for Chrome

Save the page you're on to your own [Crumbs](https://github.com/reapertakumi/Crumbs),
the tiny bookmark manager for your Raspberry Pi.

[**Download**](https://github.com/reapertakumi/Crumbs-Extension/releases/latest) ·
[Install](#install) · [Saving a page](#saving-a-page) · [Settings](#settings) · [Changelog](CHANGELOG.md)

<img src="docs/popup.png" alt="The Crumbs popup: saving a new page, updating one that is already saved, and dark mode">

</div>

- **One click.** The picture, name, address and description are filled in for you.
- **Folders and tags as buttons.** The ones you use most are right there; **All** has the rest.
- **Knows what you saved.** On a page that's already in Crumbs you update it instead of making a copy.
- **Private.** Your bookmarks stay on your own server.

Works in Chrome, Edge, Brave and other Chromium browsers.

## Install

1. Download `crumbs-extension-vX.Y.Z.zip` from the
   [latest release](https://github.com/reapertakumi/Crumbs-Extension/releases/latest) and unzip it
   somewhere it can stay (Chrome loads it from that folder).
   Or clone this repo.
2. Open `chrome://extensions`, switch on **Developer mode** (top right), click
   **Load unpacked** and pick the unzipped folder.
3. The settings page opens. Type your Crumbs address, for example
   `192.168.1.20:9099` or `raspberrypi.local:9099`, and click **Connect**.
   Chrome asks you to let the extension talk to that address.
4. Sign in with your Crumbs account. If you're already signed in to Crumbs in
   Chrome, or login is turned off on your Crumbs, you can skip that.
5. Pin the cookie icon in the toolbar (the puzzle piece, then the pin).

## Saving a page

Click the cookie icon or press **Alt + Shift + C**, check what's filled in, and
click **Save** (or press **Ctrl + Enter**).

| Field | Where it comes from |
| --- | --- |
| **Thumbnail** | The page's preview image (`og:image`, `twitter:image`, the real YouTube thumbnail, or the biggest image on the page). If the page has none, a screenshot of what you see. |
| **Favicon** | The page's own icon, the one in the tab, or Chrome's cached one. |
| **Name** | The page's title, without the "- YouTube" style suffixes. |
| **URL** | The page address, with tracking junk like `?utm_source=` removed. |
| **Description** | Text you selected on the page, or else the page's description. |

The extension reads the page in your browser first, so it also works on pages
you're signed in to. When the page gives too little, it asks your Pi
(`/api/meta`), like the Crumbs web app does.

### Folders and tags

<img src="docs/lists.png" alt="All folders, all tags, and renaming a tag">

- Your recent folders and most used tags are buttons. Pick one folder and as
  many tags as you like.
- **All** opens the whole list. Type to find one, or to create a new one.
- **Rename a tag** with the pen in the list of all tags. It changes on every
  bookmark that uses it, right away. If the new name already exists, you're
  asked before the two are merged.

### Thumbnails

Flip through the page's images (‹ ›), take a **screenshot**, **upload** your
own, or **remove** it. You can also paste (**Ctrl + V**) or drop an image onto it.
Images are made into the same 640×360 JPEG and 64×64 PNG favicon the web app
makes, then uploaded to the Pi.

### Pages you already saved

The popup shows what you saved and which folder it's in. **Update** changes that
bookmark, **Save a copy** makes a second one, and the trash button (click it
twice) moves it to the Trash in Crumbs. Saved pages get a ✓ on the toolbar icon
until you leave the page.

### Right-click menu

- **Save page to Crumbs**
- **Save link to Crumbs** saves the link without opening it. The Pi fetches
  its title, description and images.
- **Save page to Crumbs with this image** uses the image you right-clicked as
  the thumbnail.

### Save without the popup

Press **Alt + Shift + S**. The page goes straight to your last folder, and a small
message on the page offers **Undo** for 6 seconds. If the page is already saved, the
message says where.

### When the Pi is off

The popup's button says **Save for later**, and the crumb waits in Chrome with its
picture. It is sent once Crumbs answers again: Chrome tries every five minutes
while it's open. The settings page lists what is waiting, with **Try now**.

## Settings

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/settings-dark.png">
  <img src="docs/settings-light.png" alt="The settings page: each switch sits next to the part of the popup it changes">
</picture>

Each switch sits next to the part of the popup it changes. They are all on to
begin with. The title and favicon are always filled in, and with the description
or thumbnail switched off the popup still offers **Fill from page** and
**Find preview**.

### Shortcuts

| Keys | What it does |
| --- | --- |
| **Alt + Shift + C** | Opens the popup |
| **Alt + Shift + S** | Saves the page without the popup |
| **Ctrl + Enter** (Cmd + Enter on a Mac) | Saves from anywhere in the popup |
| **Ctrl + V** | Uses the image you copied as the thumbnail |
| Not set | Opens the Crumbs bookmark manager |

Change them, or set the last one, with **Change shortcuts** in the settings.

## Permissions

| Permission | Why |
| --- | --- |
| Your Crumbs address (asked when you connect) | To save bookmarks. Nothing else is ever contacted, except image downloads for thumbnails. |
| `activeTab`, `scripting` | To read the title, description and images of the page you're saving, only when you click the button or press a shortcut, and to show the message after saving without the popup. |
| `favicon` | To use Chrome's own copy of a site's icon. |
| `tabs` | Reading the address of the page you're on, to show ✓ on the toolbar button when it's already in Crumbs. |
| `contextMenus` | The right-click entries. |
| `storage` | Your Crumbs address, sign-in, settings, folder and tag names, and crumbs waiting for the Pi, stored on this computer. |
| `alarms` | Trying again every five minutes while a crumb is waiting. |

## Sign-in and the server

The extension signs in with its own token (`POST /api/token`), kept on this
computer. It lasts a year; **Disconnect** in the settings or changing your
Crumbs password ends it. Every request carries an `X-Crumbs-Client` header,
which is how Crumbs lets the extension past its cross-site protection while
still blocking other websites.

Update Crumbs on your Pi to a version with extension support. With an older
Crumbs the extension falls back to your normal Crumbs sign-in cookie, and
saving may fail with "Your Crumbs server blocked the extension".

**HTTP or HTTPS.** Crumbs answers on `http://<pi>:9099` and `https://<pi>:9443`;
the extension works with either. Connecting asks Chrome for both on your Crumbs
host. With Crumbs' own self-signed certificate, open the `https://` address in a
tab once and choose *Advanced → Continue*, then connect. If Crumbs is set to send
`http://` to `https://` (`HTTP_REDIRECT=1`), use the `https://` address.

**Encrypted database.** After a restart Crumbs stays locked until someone enters
the database key. Until then the popup and the settings say "Crumbs is locked";
open Crumbs, unlock it, and save again.

## Releasing a new version

Add the changes under a new `## [x.y.z] - date` heading in
[CHANGELOG.md](CHANGELOG.md), bump `version` in `manifest.json`, commit, then
tag and push:

```sh
git tag v1.0.1
git push origin v1.0.1
```

GitHub Actions builds the zip and publishes the release, with that version's
changelog section as the release notes.

## Files

```
manifest.json   Chrome extension manifest (Manifest V3)
popup.*         the save popup
options.*       the settings page
background.js   right-click menu, first-run setup, ✓ badge
quick.js        saving without the popup
toast.js        the message it shows on the page
waiting.js      crumbs waiting for the Pi
lib.js          talking to Crumbs, reading pages, making thumbnails
avatars.js      Crumbs' profile picture icons, so your avatar looks the same
ui.css          shared black & white styles
icons/          toolbar icons
docs/           the pictures in this README
store/          texts and pictures for the Chrome Web Store
.github/        the release workflow
```
