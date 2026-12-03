# Document Tracker – Web Viewer

A **view-only** web app for the Document Submission & Response Tracker.

- **Excel is the source of truth.** Owners keep editing the Excel file as usual.
- An **admin uploads the updated Excel** in the app (Admin → Upload Excel). The app checks the file, shows a preview of what will change, and only then replaces the data.
- Everyone else (internal team and external users) can only **view**: Dashboard, Documents, printable Report, and links to the Excel file and folder.
- Up to **5 active admins**. Admins invite users **by email** and choose which projects each person can see. There is no public sign-up.

The data is **not real-time**. It is as fresh as the last upload.

## What you need

| Service | Used for | Cost |
|---|---|---|
| [Supabase](https://supabase.com) | Login + database (access rules are enforced here) | Free tier is enough to start |
| [Netlify](https://netlify.com) | Hosts the website and one small server function | Free tier is enough to start |
| GitHub | Netlify deploys from this repo | Free |

## Setup (about 30 minutes)

### 1. Supabase

1. Create a new project. Save the **database password** somewhere safe.
2. Open **SQL Editor** and run these files **in order** (copy, paste, Run):
   1. `supabase/migrations/0001_schema.sql`
   2. `supabase/migrations/0002_seed_projects.sql`
   3. `supabase/migrations/0003_import_tracker.sql`
3. **Authentication → Providers → Email:** turn **OFF "Allow new users to sign up"**. This is important: it makes the app invite-only.
4. **Authentication → URL Configuration:** set **Site URL** to your Netlify URL (you get it in step 2), and add the same URL under **Redirect URLs**.
5. **Authentication → Users → Add user:** create **your own** account (email + password, tick *Auto confirm*).
6. Back in **SQL Editor**, open `supabase/bootstrap_first_admin.sql`, put your email in it, and run it. This makes you the first admin.
7. **Project Settings → API:** copy the **Project URL**, the **anon public** key, and the **service_role** key.

> The **service_role** key is a master key. It goes only into Netlify's server settings. Never put it in the browser code or in GitHub.

### 2. Netlify

1. **Add new site → Import from Git** and pick this repository.
2. Build settings:
   - **Base directory:** `tracker-app`
   - **Build command:** `npm run build`
   - **Publish directory:** `tracker-app/dist` (already set in `netlify.toml`)
3. **Site configuration → Environment variables**, add:

   | Name | Value | Visible to browser? |
   |---|---|---|
   | `VITE_SUPABASE_URL` | Project URL | yes (public) |
   | `VITE_SUPABASE_ANON_KEY` | anon public key | yes (public, safe) |
   | `SUPABASE_URL` | Project URL | no (server only) |
   | `SUPABASE_SERVICE_ROLE_KEY` | service_role key | no (server only) |
   | `SITE_URL` (optional) | your site URL, used in invite emails | no |

4. Deploy, then go back to Supabase step 4 and paste the final site URL.

### 3. First use

1. Sign in with the account from Supabase step 5.
2. **Admin → Upload Excel:** choose `Document_Submission_Tracker.xlsx`. Read the preview, then confirm. The first upload is a baseline, so it records no status history.
3. **Admin → Projects:** add the **Excel link** and **Folder link** for each project. Tick *Visible to external users* only where you want externals to see the links.
4. **Admin → Users → Invite:** enter the email, choose internal or external, and tick the projects they may see. They get an email to set a password.

## Daily workflow

1. Owners update the Excel file as usual (OneDrive / SharePoint).
2. An admin downloads the latest file and uploads it in **Admin → Upload Excel**.
3. The app shows added, changed, and removed rows. Status changes are written to the history automatically.

## Things to know

- **Links vs. permissions:** the app only *shows* the Excel/folder links. Whether someone can open them is controlled by **OneDrive/SharePoint sharing**, which is separate. Sharing a link in the app does not give file access by itself.
- **Admin limit:** a maximum of 5 active admins, and there can never be zero. This is enforced in the database.
- **Deactivating a user** blocks their login immediately.
- **File rules:** the importer expects the tracker's layout (Log header on row 5, data from row 6; Projects tab; Lists tab). An empty file or a file with unknown projects/statuses is rejected and nothing is changed.
- **Delay logic** (overdue, due soon, whose court) is the same as the Excel dashboard. "Due soon" days come from the Excel *Lists* tab.

## Local development

```bash
cd tracker-app
cp .env.example .env     # fill in your Supabase values
npm install
npm run dev              # http://localhost:5173
npm test                 # unit tests (delay logic, Excel parser)
npx tsc --noEmit         # type check
```

Database tests (needs a local Postgres):

```bash
cd supabase/tests && sudo ./run_tests.sh
```
