# PMS Tracker

Private app for collecting preventive maintenance (PMS) service reports. Engineers photograph a report, check the details the app read from it, and save. Each report becomes one row, with its photo, in a claim sheet that only the owner can open.

- **Website**: works on any computer or phone.
- **Android app**: the same website as an installable app (Android 7 or newer, needs Chrome).
- **Cost**: runs on the free plans of Firebase and Google Apps Script. No card needed.

## What it does

| | Engineer | Admin |
|---|---|---|
| Sign in with Google or email and password | Yes | Yes |
| Take one photo, or pick many photos and PDFs | Yes | Yes |
| Check and correct every field before saving | Yes | Yes |
| See and edit reports | Own only | All |
| Numbers: totals, per month, doubts | Own only | Whole team |
| Approve, block or promote people | | Yes |
| Download the claim Excel with photos | | Yes |
| Open the Google Sheet and photo folder | | Owner account only |

New sign-ups can do nothing until an admin approves them.

## How it fits together

```
web/           the website (Firebase Hosting), sign-in by Firebase Authentication
apps-script/   the server (Google Apps Script), runs in the owner's Google account
  -> "PMS Database" spreadsheet   reports, people, machine list, change log
  -> "PMS Claims" spreadsheet     one tab per month, same columns as the claim workbook
  -> "Report photos" folder       full-size photos
android/       the Android app, which opens the website full screen
```

Every request carries a sign-in token. The server checks it with Google, then checks that the person is approved and allowed to do what they ask.

**Reading the report.** The app reads the photo on the phone itself (`web/reader/`): it finds the printed form, straightens it, cuts out each answer and reads it knowing what it must look like (a phone number has 10 digits, a complaint number contains a date, and so on). When it is unsure about something, Google Drive's text recognition, inside the owner's account, gives a second opinion. The machine list then fills in the customer and fixes near misses in the serial number. Fields that are still doubtful turn yellow, and tapping a field shows that spot on the photo. Everything is free, and photos go to nobody outside your Google account. See [docs/SETUP.md](docs/SETUP.md#reading-handwriting-better).

**Which month a report goes in.** The month inside the complaint number (`PM2610...` is October 2026). If the number has another format, the TSR date decides.

## Set it up

Follow [docs/SETUP.md](docs/SETUP.md). About 30 minutes, once.

## Work on the code

```
npm test       # server tests, run against stand-ins for the Google services
npm run dev    # whole app on http://localhost:5173 with fake data, nothing is sent anywhere
```

There is nothing to install for either one. Node 22 or newer.
