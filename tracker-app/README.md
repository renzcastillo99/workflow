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
   | `SETUP_KEY` | Any secret word. Used to create the first admin (and for **Forgot password** if `RECOVERY_KEY` is not set). |
   | `RECOVERY_KEY` | Optional. Another secret word for **Forgot password** on the login page. Keep it, do not delete it. |
   | `SITE_URL` | Optional. Your site address (e.g. `https://my-tracker.netlify.app`), used inside invite links. |

4. **Deploy.** Open the site. On the very first visit you see **First-time setup**: enter the `SETUP_KEY`, your name, email and a password. That is your admin account.
5. Setup is refused once a user exists. Keep `RECOVERY_KEY` (or `SETUP_KEY`) in Netlify so you can reset a forgotten password. Delete both only if you accept that a lost password then needs an admin's help.

### First use

1. **Admin → Upload Excel:** choose `Document_Submission_Tracker.xlsx`, read the preview, confirm. The first upload is a baseline, so it records no status history.
2. **Admin → Projects & links:** add the **Excel link** and **Folder link** per project. Tick *Show these links to external users* only where you want that.
3. **Admin → Users & access → Invite user:** enter the email, choose internal or external, tick the projects they may see. The app shows a **one-time link**. **Send that link to the person** (copy it, or use the *Open email draft* button). They open it and choose their password.

> Upload the Excel first, then invite. The project list comes from the Excel file.

## Daily workflow

1. Owners update the Excel file as usual (OneDrive / SharePoint).
2. An admin downloads the latest file and uploads it in **Admin → Upload Excel**.
3. The preview shows new, changed and removed rows. Status changes are written to each document's history automatically.

## Create the tracker from a folder (Admin → Create tracker)

The tracker can be built from the files themselves, with no Excel file. Choose the main folder; the app reads every file in every subfolder (names, folder path and last-modified date only, **nothing is uploaded**).

- **Folder that carries the status:** type its name (for example `Document Transmittal`; the number in front, like `2. `, does not matter). If the scanned folder contains one, the box is filled in automatically. Only files **inside** that folder become tracker rows and get a status. **All other files are only counted** (shown on the Dashboard, grouped by folder). Leave the box empty to track every file.
- **The scan shows three steps so the numbers can be checked** against Windows Explorer: **1.** every file in the chosen folder, **2.** the files inside the status folder (all its subfolders, with the matched folder paths), **3.** the status of the tracked files. A check line shows *tracked + counted only + skipped = total*. Skipped files are temporary/hidden ones (`~$…`, `Thumbs.db`, names starting with a dot); they are still included in Step 1.
- **Dashboard:** *Number of documents by status and discipline*, a table of counts. Rows can be switched between *Discipline / sub-area* (the first folder below the status folder, or the Sub Area column of an Excel file) and *Document type*. It follows the Project / Person filter.
- **Status** is read, in this order, from: **your status rules**, then the **file name**, then the **nearest folder**, then the folders above it. Built-in words: `Approved`, `Approved with comments`, `Not approved` / `Rejected` / `For revision`, `Cancelled` / `Superseded`. Anything else is `Submitted`. Add your own rules in *Status rules*, one per line, for example `AWC = Approved with comments`; the words must appear as whole words in a file or folder name. The scan lists the most common words in the names to help you write them. Untick *Also read the status from the file name* to use folders only.
- **Other columns:** project = the chosen folder name (or each subfolder, if ticked); sub-project and type = the first and second folder below the status folder; reference, revision and title from the file name (`MLFF-NLEX-ELC-001_RevA_Title.pdf`); date = file last modified.
- Scan the folder again to update it. A file moved into `Approved` is recorded as a status change in the document's history.
- The preview shows how the first files were read. Excel import still exists under *Advanced*.
- **Delete:** Admin → Projects & links → Delete removes a project with its documents and history (your real files are never touched).
- **Delete everything:** Admin → Create tracker → *Delete all data* (type `DELETE`) empties the tracker: projects, documents, status history, counts and upload history. Users and logins are kept.

## Folder check (compare a whole folder with the tracker)

Instead of checking files one by one, pick the **main folder**. The app reads **every subfolder** too.

1. Open **Folder check** (visible to admins and internal users).
2. Click **Choose folder** and pick the main folder (for example the project's document folder).
3. The app matches each file to the tracker by the **Document Ref. No. in the file name** (case, `-` and `_` do not matter; `DOC-1` is not confused with `DOC-10`). If the name has no ref, it tries the **document title** (tick box, on by default); those matches are tagged *matched by title* so they can be double-checked. If the same ref has several revisions, it uses the revision in the name (`_RevA`, `_B`), otherwise it lists the file under *Needs checking*.
4. **Print / Save as PDF** gives the result as a PDF. Long lists show the first 300 rows, and the full list can be downloaded as CSV.

The report lists: **A.** tracker rows with no file found, **B.** files not in the tracker, **C.** files that need a manual check (same ref, several revisions), **D.** matched documents with their **status from the tracker** and where the file is.

**Nothing is uploaded.** Only file and folder names are read, in the browser. The app does not move or change files.

## Things to know

- **No automatic emails.** The app does not send email. Invitations and password resets are links that an admin sends (WhatsApp, Teams, email…). A link works for 7 days and only once. Anyone holding the link can set that account's password, so send it only to the right person.
- **Forgot password:** on the login page click **Forgot password?**, enter your email, the recovery key (`RECOVERY_KEY`, or `SETUP_KEY` if that is not set) and a new password. You are signed in right away and all older sessions are signed out. Five wrong keys lock the page for 15 minutes. People who do not have the key ask an admin to click **New sign-in link** next to their name and send it.
- **Links vs. permissions:** the app only *shows* the Excel/folder links. Whether someone can open them is controlled by **OneDrive/SharePoint sharing**, which is separate.
- **Admin limit:** at most 5 active admins, and never zero.
- **Disabling a user** signs them out immediately.
- **Status history lives in the app.** If the Netlify storage were ever wiped, a new Excel upload restores all documents, but the status history, users, access and links would need to be redone.
- **Two admins at the exact same second:** the last save wins. Admin edits are rare, so this is unlikely to matter.
- **Size:** an upload travels in one request (about 6 MB maximum), which is several thousand document rows.
- **Security:** passwords are stored hashed (scrypt), logins use an HttpOnly signed cookie, 5 wrong passwords lock the account for 15 minutes, and the server checks every request. To sign **everyone** out, change `SESSION_SECRET`.
- **Documents without a status** (not submitted yet) are accepted. They show as *No status* in the tables and *(No status yet)* in the status chart.
- **How the Excel file is read:** the app finds the document list by its **column headings**, not by position. The tab can be called "Log", "Outgoing" or anything else, and the headings can be on any of the first 25 rows. It looks for headings such as *Document Ref. No.*, *Document Title*, *Revision*, *Status*, *Transmittal No.*, *Submission Date*, *Comments Due Date*, *Response Date*, *Reply Due Date*, *Reply Date*, *Owner*, *Members* and *Remarks*. Only *Document Ref. No.* is required. After choosing a file, "How the file was read" shows which column was used for what.
- **One file per project:** if the file has no *Project* column, the app asks which project the rows belong to (use the same name each time). A file only replaces the projects it contains, so you can upload the project files one after the other without losing the others.
- **Statuses:** if the file has no *Lists* tab, new status names are added automatically and the app guesses whose turn they are from the name (for example "Not approved" counts as waiting on EGIS). The preview shows these. A date it cannot read becomes empty and is listed as a note. A row without a Document Ref. No. is skipped (and listed).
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
