# Money Scanner

A mobile web app (PWA) that scans an image with your phone's camera, extracts every
money amount (any number with exactly two decimal digits after a period or comma,
e.g. `3.49`, `12,50`, `1,234.56`, `1.234,56`), and shows you the total.

Everything runs **on-device** — images are never uploaded anywhere.

## How it works

1. **Take Photo** opens your phone's rear camera (or **Choose from Gallery** picks an existing image).
2. The image is preprocessed (grayscale + contrast boost) and read by [Tesseract.js](https://tesseract.projectnaptha.com/) OCR.
3. All numbers with two decimal places are extracted; plain integers (phone numbers, zip codes, quantities, item codes) are ignored.
4. The sum is displayed. Tap any amount to include/exclude it from the total, and expand "Show raw text" to see everything the OCR read.

## Files

| File | Purpose |
|---|---|
| `index.html` | The entire app — UI, camera input, OCR, money extraction, totaling |
| `manifest.json` | PWA manifest so the app can be installed to the home screen |
| `sw.js` | Service worker — caches the app + OCR engine for offline use after first run |
| `icon.svg`, `icon-maskable.svg` | App icons |
| `test_receipt.png` | Generated test image used to verify the OCR pipeline |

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
- Handwriting is not supported — printed text only.
- The app assumes the **last** period/comma is the decimal separator, so both
  `1,234.56` (US) and `1.234,56` (EU) parse correctly.
