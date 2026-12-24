# Changelog

All notable changes to Crumbs for Chrome. The format follows
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and versions follow
[Semantic Versioning](https://semver.org/).

Each version is published as a release with an installable zip:
https://github.com/reapertakumi/Crumbs-Extension/releases

## [Unreleased]

## [1.2.0] - 2026-12-24

### Added
- **Save without the popup.** Alt + Shift + S saves the page to your last folder and
  shows a small message with **Undo**.
- **Save when the Pi is off.** The crumb waits in Chrome with its picture and is sent
  once Crumbs answers again. The settings page lists what is waiting.
- The popup says so when a bookmark has 20 tags, the most Crumbs allows.

### Fixed
- **No more double saves on a slow Pi.** If the answer comes too late, the popup
  checks whether the bookmark was saved before it tries again.
- **Updating could overwrite another bookmark.** Pages that differ only after
  `#/` or in `?ref=` were taken for the same page. They are now separate.
- Updating a saved page keeps its saved address, including a `#section`.
- **Save a copy** includes the picture and favicon.
- Saving before your folders have loaded uses your last folder and notices pages
  that are already saved. If the list can't load, the popup tries again and tells
  you, instead of saving to Uncategorized.
- Saving waits up to 10 seconds for a picture that is still loading.
- A picture you add yourself is no longer replaced by the page's picture.
- A saved picture that fails to load is no longer replaced when you update.
- A name or note you type while the popup is loading stays.
- Pressing Escape while a folder is being created no longer hides where the crumb
  will be saved.
- In the settings, **Switch account** and **Disconnect** work while the connection
  is being checked.
- Disconnecting or switching accounts clears the old ✓ marks.

## [1.1.0] - 2026-12-24

### Added
- **Rename a tag.** Open **All** tags and click the pen next to one. The new name
  is used on every bookmark with that tag. If the name already exists, the popup
  asks before merging the two.

### Changed
- **A new popup.** The page's picture fills the top, with the buttons floating
  over it, and the name, address and note read like the finished crumb. Open
  Crumbs is an icon at the top, and the server address shows when you point at
  your profile picture.
- **Folders in one click.** The folders you used last are buttons. **All** opens
  the whole list, where you can find or create one. The button says where the
  crumb goes, like **Save to Recipes**.
- **Tags work like folders.** The tags you use most are buttons, and the ones you
  pick turn black. **All** opens the whole list, where you can find or create one.
- The thumbnail buttons are always visible, not only when you point at them.
- On a page that's already saved, a label on the picture shows its folder, and
  the trash button is separate from **Update**.
- **A new settings page.** The popup is in the middle, and each switch sits next
  to the part it changes. Your account is at the top, and the shortcuts show the
  keys you have set. A faint cookie pattern fills the top. Connecting and signing in get a page of their own.

### Fixed
- **Save** is always on screen. Chrome cuts popups off at 600 pixels, and the
  popup was taller than that.

## [1.0.5] - 2026-12-05

### Added
- **Ctrl+Enter** (Cmd+Enter on a Mac) saves from anywhere in the popup, so you
  don't have to scroll down to **Save**. It also works while the folder or tag
  menu is open.
- A **trash button** on the right end of **Update** on a page that's already saved. Click it
  twice to remove the bookmark; it goes to the Trash in Crumbs, so you can
  restore it there.

## [1.0.4] - 2026-11-28

### Added
- A shortcut to open the Crumbs bookmark manager. Set a key for **Open the
  Crumbs bookmark manager** on `chrome://extensions/shortcuts`. It switches to
  a Crumbs tab that's already open, or opens a new one.

### Fixed
- Clicking a section title (Name, URL, Folder, Description) no longer jumps
  back into that field, and no longer reopens the folder menu right after it
  closed.

## [1.0.3] - 2026-11-22

### Added
- **Tags.** A tag icon left of the folder opens a menu to add tags as chips.
  Enter or a comma adds one, Backspace removes the last. A small number on the
  icon shows how many a crumb has. Tags of an already saved page are shown and
  can be changed.
- **Suggested tags** from the tags you already use, most used first. Turn them
  off with **Suggest tags** in the settings.
- **Find or create a folder.** Click the folder and type to find one by name,
  including subfolders (shown with their path). A name that doesn't exist yet
  offers **Create "name"**.
- The **✓** on the toolbar button now also shows on any page that's already
  in Crumbs, not only right after saving it. This needs the new `tabs`
  permission, so Chrome asks you to accept it when updating.
- Works with the encrypted Crumbs database: when Crumbs is locked after a
  restart, the popup and the settings say so and link to Crumbs to unlock it.
- Works with Crumbs over HTTPS as well as HTTP. Connecting asks for both on
  your Crumbs host, and a self-signed certificate or a Crumbs that now only
  answers on https:// gets a clear message with what to do.

### Changed
- The thumbnail preview is back to its full 16:9 size. The popup can scroll a
  little when the "already saved" notice is showing.
- The **+** button and the separate new-folder field are replaced by
  **Create** in the folder menu.

## [1.0.2] - 2026-11-22

### Added
- Your Crumbs profile picture and name in the popup header: your uploaded photo,
  one of the 28 built-in Crumbs icons, or the first letter of your name, the same
  as in Crumbs. It updates when you change it in Crumbs.
- The server address, centered at the bottom of the popup.
- A **Cancel** button for a new folder. Escape or **+** also closes it.
- In the settings, a refresh icon next to the connection status to check the
  connection again, and an ✕ icon to disconnect.

### Changed
- The big **Disconnect** button in the settings is replaced by the ✕ icon.
- **Open Crumbs** and **Sign in as someone else** moved lower, below a divider.

### Removed
- The notice on pages Crumbs can't save (like `chrome://` pages).

## [1.0.1] - 2026-11-22

### Fixed
- Updating a page you already saved no longer clears its tags. Crumbs replaces
  every field on update, so the popup now sends the saved tags back.

## [1.0.0] - 2026-11-22

### Added
- Save the current page to Crumbs from a toolbar popup, with its thumbnail,
  favicon, name, URL, folder and description filled in.
- Thumbnails from the page's preview image, the real YouTube thumbnail or the
  biggest image on the page, with a screenshot as a fallback. Flip through the
  choices, take a screenshot, upload, paste or drop your own, or remove it.
- Text you select on the page becomes the description.
- Folder picker with subfolders, remembers the last folder, and can create a
  new folder.
- Pages you already saved are spotted, and saving updates them instead of
  making a copy.
- Tracking parameters like `utm_source` are removed from saved links.
- Right-click menu: save the page, save a link, or save the page with the
  right-clicked image as its thumbnail.
- Keyboard shortcut **Alt + Shift + C**.
- A ✓ on the toolbar icon after saving a page.
- Settings page: connect to your Crumbs address, sign in with a token (or use
  your Crumbs sign-in in Chrome, or no sign-in when login is off), and switches
  for filling in the description, picking a thumbnail, remembering the last
  folder and closing after saving. All are on by default.
- Black and white look matching Crumbs, with light and dark mode.

[Unreleased]: https://github.com/reapertakumi/Crumbs-Extension/compare/v1.2.0...HEAD
[1.2.0]: https://github.com/reapertakumi/Crumbs-Extension/compare/v1.1.0...v1.2.0
[1.1.0]: https://github.com/reapertakumi/Crumbs-Extension/compare/v1.0.5...v1.1.0
[1.0.5]: https://github.com/reapertakumi/Crumbs-Extension/compare/v1.0.4...v1.0.5
[1.0.4]: https://github.com/reapertakumi/Crumbs-Extension/compare/v1.0.3...v1.0.4
[1.0.3]: https://github.com/reapertakumi/Crumbs-Extension/compare/v1.0.2...v1.0.3
[1.0.2]: https://github.com/reapertakumi/Crumbs-Extension/compare/v1.0.1...v1.0.2
[1.0.1]: https://github.com/reapertakumi/Crumbs-Extension/compare/v1.0.0...v1.0.1
[1.0.0]: https://github.com/reapertakumi/Crumbs-Extension/releases/tag/v1.0.0
