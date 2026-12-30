# Study Nook

Study Nook is a group study app for BAMS and MBBS students built with Vite, JavaScript and Supabase.

## Database setup

For a fresh Supabase project, open the SQL Editor and run each file in [sql/](sql/) once, in order. Stop if any script fails. If you already applied these scripts under their original names, skip them. Renaming a file requires no database changes.

1. [01_study.sql](sql/01_study.sql)
2. [02_leaderboard.sql](sql/02_leaderboard.sql)
3. [03_rooms.sql](sql/03_rooms.sql)
4. [04_subtopics.sql](sql/04_subtopics.sql)
5. [05_profile.sql](sql/05_profile.sql)
6. [06_progress.sql](sql/06_progress.sql)
7. [07_student_profiles.sql](sql/07_student_profiles.sql)

## Local setup

1. Install Node.js 24 LTS. Open the folder containing package.json.
2. Copy .env.example to .env.local (PowerShell command below).
3. In Supabase, open your project’s Connect dialog. Paste the project URL and publishable key into the two corresponding lines of .env.local. Use only the public browser key. Never use service_role or a secret key. Vite embeds VITE_ values in the browser bundle.
4. Set VITE_SITE_URL to the live HTTPS site address. Run the install and dev commands below. Restart the server after changing .env.local.

```powershell
Copy-Item .env.example .env.local
# Fill in .env.local before starting Vite.
npm ci
npm run dev
```

Open http://localhost:5173/ for login or http://localhost:5173/#signup to create an account.

## Deploy

- Commit the extracted project files, including .gitignore, .env.example and package-lock.json, to your GitHub repository. Keep .env.local out of Git.
- Import the repository in Vercel. Choose Vite, with the root set to the folder containing package.json. The build command is npm run build and output directory is dist.
- Add VITE_SUPABASE_URL, VITE_SUPABASE_PUBLISHABLE_KEY and VITE_SITE_URL in Vercel's project environment variables for Production and any Preview environments you want to use. Deploy again after changes.
- In Supabase Authentication, enable email/password and allow new signups. Under URL Configuration, set Site URL to your production address. Add the exact production URL and http://localhost:5173/ to Redirect URLs, including the trailing slash. Add any other trusted deployment origins individually if you test confirmation emails there.
- Test signup with a fresh email address. If email confirmation is enabled, follow the link before logging in. Check Authentication → Users, refresh the app to verify the session, then log out and log in again.
