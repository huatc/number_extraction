# Money Scanner

A mobile web app (PWA) that scans an image with your phone's camera, extracts every
money amount (any number with exactly two decimal digits after a period or comma,
e.g. `3.49`, `12,50`, `1,234.56`, `1.234,56`), and shows you the total.

Everything runs **on-device** — images are never uploaded anywhere.

## How it works

1. The app opens straight into a **full-screen live camera** (Snapchat-style). Tap the shutter to scan, the gallery button to pick an existing image, or the chart button for insights.
2. The image is read by [Tesseract.js](https://tesseract.projectnaptha.com/) OCR in **two passes**: a printed-text pass (grayscale + contrast boost) and a handwriting pass (Otsu binarization + sparse-text mode). Results are merged.
3. All numbers with two decimal places are extracted; plain integers (phone numbers, zip codes, quantities, item codes) are ignored.
4. The sum is displayed and the scan is **saved to history** (date, time, day of week, hour, amounts) in the browser's localStorage — on-device only.
5. The **Insights** screen (Garmin-style) shows Today / 7-day / All-time summary cards and bar charts of money scanned by day of week, the last 7 days, and time of day, plus a recent-scans list with per-scan delete and a clear-all option.

## Files

| File | Purpose |
|---|---|
| `index.html` | App structure — camera view, results view, insights view |
| `app.js` | Logic — camera, dual-pass OCR, money extraction, history storage, SVG charts |
| `styles.css` | Styling — Snapchat-style camera UI, light results theme, dark Garmin-style insights |
| `manifest.json` | PWA manifest so the app can be installed to the home screen |
| `sw.js` | Service worker — caches the app + OCR engine for offline use after first run (bump `CACHE` version on every deploy) |
| `icon.svg`, `icon-maskable.svg` | App icons |
| `test_receipt.png`, `test_handwritten.png` | Generated test images used to verify the OCR pipeline |

## Run it locally (desktop)

```powershell
python -m http.server 8765 --directory C:\Users\htchi\Documents\number_extraction_app
```

Then open http://localhost:8765 — use **Choose from Gallery** with `test_receipt.png` to try it.

## Get it on your phone (recommended: GitHub Pages — free)

The camera and PWA install require HTTPS, which GitHub Pages provides for free:

```powershell
cd C:\Users\htchi\Documents\number_extraction_app
git init
git add index.html manifest.json sw.js icon.svg icon-maskable.svg README.md
git commit -m "Money Scanner PWA"
# create a repo on github.com, then:
git remote add origin https://github.com/<your-username>/money-scanner.git
git push -u origin main
```

Then on GitHub: **Settings → Pages → Deploy from branch → main → Save**.
After a minute your app is live at `https://<your-username>.github.io/money-scanner/`.

On your phone, open that URL in Chrome (Android) or Safari (iPhone) and choose
**Add to Home Screen** — it then launches full-screen like a native app and works
offline after the first scan.

## Notes & limits

- First scan needs internet to download the OCR engine (~15 MB, cached afterward).
- OCR accuracy depends on the photo: good lighting, sharp focus, and shooting straight-on help a lot.
- Handwriting recognition is **best-effort**: neat handwriting usually works, but digits can
  occasionally be misread (e.g. 8 → 9). Check the detected list and tap to exclude mistakes.
- The app assumes the **last** period/comma is the decimal separator, so both
  `1,234.56` (US) and `1.234,56` (EU) parse correctly.
- All history lives in the browser's localStorage on your device — clearing site data deletes it.
- Open with `?nocam` in the URL to skip the live camera (desktop debugging).
