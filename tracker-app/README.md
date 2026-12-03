# Document Tracker – Web Viewer

A **view-only** web app for the Document Submission & Response Tracker. **No database service and no Supabase.** Just Netlify.

- **Excel is the source of truth.** Owners keep editing the Excel file as usual.
- An **admin uploads the updated Excel** in the app (Admin → Upload Excel). The app checks the file, shows a preview of what will change, and only then updates.
- Everyone else (internal team and external users) can only **view**: Dashboard, Documents, printable Report, and links to the Excel file and folder.
- Up to **5 active admins**. Admins create invitations and choose which projects each person can see. There is no public sign-up.

The data is **not real-time**: it is as fresh as the last upload.

## What it runs on (all inside Netlify)

| Part | What it is |
|---|---|
| Website | The React app (`src/`), built by Netlify |
| Backend | One Netlify Function (`netlify/functions/api.ts`, logic in `netlify/lib/`) |
| Storage | **Netlify Blobs**: built into every Netlify site, nothing to create or pay for separately |

## Deploy (about 15 minutes)

1. Push this repo to GitHub (already done if you are reading this there).
2. In Netlify: **Add new site → Import from Git**, pick the repo, and set:
   - **Base directory:** `tracker-app`
   - **Build command:** `npm run build`
   - **Publish directory:** `dist` (already in `netlify.toml`)
3. **Site configuration → Environment variables**, add:

   | Name | Value |
   |---|---|
   | `SESSION_SECRET` | **Required.** A long random text (at least 16 characters). Signs the login cookies. |
   | `SETUP_KEY` | Any secret word. Only used once, to create the first admin. |
   | `SITE_URL` | Optional. Your site address (e.g. `https://my-tracker.netlify.app`), used inside invite links. |

4. **Deploy.** Open the site. On the very first visit you see **First-time setup**: enter the `SETUP_KEY`, your name, email and a password. That is your admin account.
5. You can now delete `SETUP_KEY` from Netlify (it is not used again, and setup is refused once a user exists).

### First use

1. **Admin → Upload Excel:** choose `Document_Submission_Tracker.xlsx`, read the preview, confirm. The first upload is a baseline, so it records no status history.
2. **Admin → Projects & links:** add the **Excel link** and **Folder link** per project. Tick *Show these links to external users* only where you want that.
3. **Admin → Users & access → Invite user:** enter the email, choose internal or external, tick the projects they may see. The app shows a **one-time link**. **Send that link to the person** (copy it, or use the *Open email draft* button). They open it and choose their password.

> Upload the Excel first, then invite. The project list comes from the Excel file.

## Daily workflow

1. Owners update the Excel file as usual (OneDrive / SharePoint).
2. An admin downloads the latest file and uploads it in **Admin → Upload Excel**.
3. The preview shows new, changed and removed rows. Status changes are written to each document's history automatically.

## Folder check (compare a whole folder with the tracker)

Instead of checking files one by one, pick the **main folder**. The app reads **every subfolder** too.

1. Open **Folder check** (visible to admins and internal users).
2. Click **Choose folder** and pick the main folder (for example the project's document folder).
3. The app matches each file to the tracker by the **Document Ref. No. in the file name** (case, `-` and `_` do not matter; `DOC-1` is not confused with `DOC-10`). If the name has no ref, it tries the **document title** (tick box, on by default); those matches are tagged *matched by title* so they can be double-checked. If the same ref has several revisions, it uses the revision in the name (`_RevA`, `_B`), otherwise it lists the file under *Needs checking*.
4. It checks the **Approved folder** rule: a tracker status that means approved (default: *Approved* and *No revision needed*; you can tick others) should have its file in a folder whose name contains `approved`.
5. **Print / Save as PDF** gives the result as a PDF.

The report lists: **A.** approved in the tracker but the file is still outside the Approved folder (move it), **B.** file already in the Approved folder but the tracker says not approved, **C.** tracker rows with no file, **D.** files not in the tracker, **E.** files that need a manual check, **F.** all good.

**Nothing is uploaded.** Only file and folder names are read, in the browser. The app does not move files for you, because a web page cannot change your folders. It tells you what to move.

## Things to know

- **No automatic emails.** The app does not send email. Invitations and password resets are links that an admin sends (WhatsApp, Teams, email…). A link works for 7 days and only once. Anyone holding the link can set that account's password, so send it only to the right person.
- **Forgot password:** an admin clicks **New sign-in link** next to the user and sends it.
- **Links vs. permissions:** the app only *shows* the Excel/folder links. Whether someone can open them is controlled by **OneDrive/SharePoint sharing**, which is separate.
- **Admin limit:** at most 5 active admins, and never zero.
- **Disabling a user** signs them out immediately.
- **Status history lives in the app.** If the Netlify storage were ever wiped, a new Excel upload restores all documents, but the status history, users, access and links would need to be redone.
- **Two admins at the exact same second:** the last save wins. Admin edits are rare, so this is unlikely to matter.
- **Size:** an upload travels in one request (about 6 MB maximum), which is several thousand document rows.
- **Security:** passwords are stored hashed (scrypt), logins use an HttpOnly signed cookie, 5 wrong passwords lock the account for 15 minutes, and the server checks every request. To sign **everyone** out, change `SESSION_SECRET`.
- **Documents without a status** (not submitted yet) are accepted. They show as *No status* in the tables and *(No status yet)* in the status chart.
- **File rules:** the importer expects the tracker's layout (Log header on row 5, data from row 6; Projects tab; Lists tab). An empty file, or one with unknown projects/statuses/dates, is rejected and nothing is changed.
- **Delay logic** (overdue, due soon, whose court) is the same as the Excel dashboard. The "due soon" days come from the Excel *Lists* tab.

## Local development

```bash
cd tracker-app
npm install
npm run dev:api    # terminal 1: the backend on :8888 (setup key: dev-setup, data in .dev-data.json)
npm run dev        # terminal 2: the website on :5173 (sends API calls to :8888)
```

Checks:

```bash
npm test           # unit + backend tests (delay logic, Excel parser, logins, access rules, import)
npx tsc --noEmit   # type check
npm run build && npm run e2e   # full browser test of the real app (needs Playwright + Chromium)
```
