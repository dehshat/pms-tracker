# Setup

Do this once. Use the Google account that should own the claim sheet and photos. Engineers never get access to that account or its files.

You need: this project on a computer, and [Node.js](https://nodejs.org).

## 1. The server (Apps Script)

1. Open <https://script.google.com> and choose **New project**. Name it `PMS Tracker`.
2. Delete what is in `Code.gs` and paste all of `apps-script/Code.gs`.
3. Open **Project Settings** (gear). Tick **Show "appsscript.json" manifest file in editor**.
4. Back in **Editor**, open `appsscript.json` and replace it with `apps-script/appsscript.json`. Save.
5. Choose the function `setup` in the toolbar and press **Run**.
6. Google asks for permission. It warns that the app is not verified, because you just wrote it yourself. Choose **Advanced**, then **Go to PMS Tracker**, then **Allow**.

Your Drive now has a folder `PMS Tracker (private)`. Do not share it.

## 2. Sign-in and hosting (Firebase)

1. Open <https://console.firebase.google.com> and create a project. Turn Google Analytics off. Stay on the free **Spark** plan.
2. **Authentication** > **Get started**. Under **Sign-in method** turn on **Google**, and **Email/Password**.
3. **Project settings** (gear) > **Your apps** > web icon `</>`. Register an app named `PMS Tracker`.
4. Copy `apiKey`, `authDomain`, `projectId` and `appId` into `web/js/config.js`.

## 3. Connect the two

1. In Apps Script, **Project Settings** > **Script properties** > add `FIREBASE_API_KEY` with the same `apiKey`.
2. **Deploy** > **New deployment** > type **Web app**.
   - Execute as: **Me**
   - Who has access: **Anyone**. This only lets the app reach the server. The server still refuses everyone who is not signed in and approved.
3. Copy the web app URL (ends in `/exec`) into `apiUrl` in `web/js/config.js`.

## 4. Put the website online

In the project folder:

```
npx firebase-tools@16 login
npx firebase-tools@16 deploy --only hosting --project YOUR-PROJECT
```

The address is `https://YOUR-PROJECT.firebaseapp.com`.

## 5. First sign-in

1. Sign in with the same Google account as step 1. It is the owner and admin.
2. **Team** > **Add from claim Excel**. Pick last month's claim workbook. The app learns every machine in it, so it can fill in customer details, installation dates and addresses.
3. Send engineers the address. They sign in, and you approve them under **Team**.

Test with a few real reports before telling everyone.

## 6. The Android app

Needs JDK 17 and the Android SDK (platform 36), or Android Studio.

1. Set `pmsHost` in `android/gradle.properties` to `YOUR-PROJECT.firebaseapp.com`.
2. Keep `android/release.jks` and `android/keystore.properties` in place. They are not in git.
3. Run `gradle :app:assembleRelease` in `android/`.
4. Send `android/app/build/outputs/apk/release/app-release.apk` to engineers, for example by Drive link. Android asks them to allow installing from that app.

**Back up `release.jks` and `keystore.properties` somewhere private.** Without them you cannot update the app on phones that already have it. If you make a new key, put its SHA-256 fingerprint in `web/.well-known/assetlinks.json` and deploy again. If the fingerprint is wrong, the app shows a browser bar at the top.

Website changes reach the app at once. You rebuild it only if the address, name or icon changes.

## Reading handwriting better

The app reads reports on the phone, and asks Google Drive's text recognition when unsure. Both are free and private. What helps most:

- **Load the machine list** (Team screen, from past claim workbooks). Known machines fill in the whole customer, spelled as in your sheet.
- Lay the report flat, in good light, with the whole form in the photo.

The first time, the app downloads about 10 MB for the reader, once per phone. Phones that cannot run it use Google Drive's reader alone.

Google's Gemini may read names and addresses better still, but the free version is not private. To use it in place of Drive, create a key at <https://aistudio.google.com/apikey> and add it as the script property `GEMINI_API_KEY`. Remove the property to switch back.

Read this first: the reports contain customer names and phone numbers.

- **Free key**: Google uses what you send to improve its products, and staff may read it. [Its terms](https://ai.google.dev/gemini-api/terms) say not to send personal information.
- **Key with billing turned on**: Google does not use the data that way. It costs a little per report.

## Changing the server later

Paste the new `Code.gs`, then **Deploy** > **Manage deployments** > edit > Version: **New version**. This keeps the same URL. A *new* deployment gets a new URL and the app would not find it.

## Good to know

- **AMOUNT** is left empty for you. Editing a report in the app never changes what you typed there.
- You can add a totals row under the reports. New rows go in above it.
- Do not change the **Report ID** column in the claim sheet. The app finds rows by it.
- Edit reports in the app, not in the sheet. Changes typed in the sheet do not reach the database or the downloaded Excel.
- Deleting a report removes its row from the claim sheet. The photo and database record stay.
- Free limits that matter: 250 documents a day for Google Drive's reader (after that the phone's own reader works alone), 360 MB a day of website traffic (about 30 new phones a day), 15 GB of Drive space. A report takes roughly 1 MB.
