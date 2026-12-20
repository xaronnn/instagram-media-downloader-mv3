# Instagram Media Downloader for Chrome & Chromium

[![Extension checks](https://github.com/xaronnn/instagram-media-downloader-mv3/actions/workflows/checks.yml/badge.svg)](https://github.com/xaronnn/instagram-media-downloader-mv3/actions/workflows/checks.yml)
![Manifest V3](https://img.shields.io/badge/Manifest-V3-6750a4)
![Languages](https://img.shields.io/badge/languages-EN%20%C2%B7%20TR%20%C2%B7%20DE%20%C2%B7%20ES-16765b)

Save Instagram photos, videos, Reels, Stories, Highlights and profile pictures directly from the web interface. This Manifest V3 Chrome extension supports single downloads and batch downloads. Use the arrow on a post or open the media list to review available files before downloading.

**English** is the default. Choose **Türkçe**, **Deutsch**, or **Español** from the gear menu on Instagram or the extension popup. The setting applies to both interfaces, including download progress and error messages. The browser controls the language of its native Save dialog.

## Install from source

1. [Download and extract the source](https://github.com/xaronnn/instagram-media-downloader-mv3/archive/refs/heads/main.zip) or the extension ZIP.
2. Open `chrome://extensions` in Chrome 116 or later, or the extensions manager in a compatible Chromium browser.
3. Enable **Developer mode** and select **Load unpacked**.
4. Select the directory containing `manifest.json`. Refresh any existing Instagram tabs.

There is no build step. After updating the files, reload the extension and refresh Instagram. Browser compatibility depends on support for Manifest V3, offscreen documents and the downloads API.

## Save media

- Use the arrow on a profile picture, grid tile, open post, Reel or story. A carousel tile targets its first available item. Open a slide to select it individually.
- Open **Media** to review thumbnails, owners, media types and available dimensions. The list displays up to ten rows before scrolling.
- **Download all** queues the media discovered on the current page. Scroll to load more items first. A batch does not crawl an entire account.
- Use **Settings** to choose the interface language, folder and parallel download limit (1–8, default 3). Use the toolbar popup to turn the extension back on after disabling the overlay.

### Download location

Enter a subfolder such as `Media/Instagram`. Press Enter to save, Escape to revert an edit or Reset to restore `Instagram`. Windows separators also work. The browser requires paths relative to its download directory. Change that base directory in browser settings.

The preview starts with `Downloads`. After a successful save that matches the suggested folders, the extension can show the last confirmed absolute base path. This value stays in local extension storage on that device. A custom Save As location or a change to browser settings may make the preview differ from the final destination.

The suggested path is `Downloads/Instagram/<account>/<account>_<filename>`. The browser may change the path or append a number to avoid overwriting files. An unknown owner falls back to `instagram`.

Canceling a save ends that file's job. Other queued files continue. The batch summary separates saved, canceled and failed files.

## Quality and limitations

The resolver compares available image and video variants by pixel area and uses reported bitrate to break video ties. Profile photos may use an additional same-origin profile request. If HD data is unavailable, the extension can fall back to the image delivered to the page. It cannot guarantee original upload quality.

Instagram can change its page structure, restrict requests or expire media links. Refresh the page for expired links and wait before retrying rate-limited requests. The queue lives in service-worker memory. Browser restarts or worker suspension can interrupt queue tracking.

## Privacy and permissions

| Access | Purpose |
| --- | --- |
| Instagram pages | Identify media in the page and inspect media metadata from page responses. |
| Instagram and Meta CDN hosts | Retrieve selected files and previews. |
| `downloads` | Suggest filenames, start saves and report results. |
| `storage` | Store preferences in browser sync storage. They may sync across signed-in devices. |
| `offscreen` | Create temporary blob URLs for selected network failures. |

The extension uses your existing browser session. It has no separate analytics service or developer-operated download server. Instagram and its media hosts receive requests. Page scripts can see data exchanged through the page bridge. Never share signed media URLs or session cookies in issues.

Only save material you have permission to use. This project is independent of Instagram and Meta.

## Development

Run `node --test` with Node.js 24. The tests use built-in Node modules and simulated browser events. See [Contributing](CONTRIBUTING.md) for browser checks and [Security](SECURITY.md) for private reporting.

| File | Responsibility |
| --- | --- |
| `page-hook.js` | Page-world media discovery and variant selection |
| `content.js` | Overlay, list, settings and download feedback |
| `folders.js` | Folder validation and destination preview |
| `i18n.js` | Shared interface messages and error mapping |
| `background.js` | Queue, filenames, retries and cancellation |
| `offscreen.js` | Temporary blob lifecycle |
| `popup.*` | Toolbar controls and counters |

GitHub Actions checks syntax, runs tests and produces a runtime-only ZIP artifact. Extract the artifact until you reach the directory containing `manifest.json`. The workflow does not publish to a browser store.
