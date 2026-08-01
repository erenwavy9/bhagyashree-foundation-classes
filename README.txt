BHAGYASHREE FOUNDATION CLASSES — WEBSITE + ADMIN PANEL

WHAT IS INCLUDED
- Responsive website for PC, tablet and phone
- Live IST clock and configurable batch timing
- Fees for Classes 8th, 9th, 10th and 11th
- Notice board
- Board / annual result cards
- Class-test result cards
- Demo-class and admission WhatsApp forms
- Admin panel with password login
- JSON backup/import
- Server-backed saving to data/site-data.json

HOW TO RUN ON WINDOWS
1. Install Node.js if it is not already installed.
2. Extract the ZIP.
3. Double-click start-windows.bat.
4. Website opens at: http://localhost:3000
5. Admin panel: http://localhost:3000/admin
6. Keep the black server window open.

HOW TO RUN ON MAC / LINUX
1. Open Terminal inside this folder.
2. Run: ./start-mac-linux.sh
3. Open http://localhost:3000
4. Admin panel: http://localhost:3000/admin

ADMIN PANEL
Use the password requested by the owner. From the dashboard you can change:
- Institute details, phone, WhatsApp and address
- Daily start/end timing
- Admissions open/closed
- Class fees
- Notice-board items
- Verified board results with subject-wise marks
- Class-test results

IMPORTANT
Opening index.html directly will show the website, but real admin saving needs server.js to be running.
For a public online website, deploy the complete folder to a Node.js host with persistent storage. Hosts that erase local files after restart may also erase data/site-data.json.

PASSWORD SECURITY
For deployment, you can set an ADMIN_PASSWORD environment variable to replace the built-in initial password without editing the code.

BACKUP
Use Admin Panel > Backup & Reset > Download Backup regularly.


ADMIN ACCESS UPDATE
- A very small “Rahul” link appears below the footer copyright.
- Tap “Rahul” to open admin.html.
- The password works both in the preview link and when the Node server is running.
- Preview-link changes are stored in that browser using localStorage.
- Server-hosted changes are stored in data/site-data.json and are visible to all visitors.
- The login includes Show/Hide password and a clear wrong-password message.


LATEST ADMIN UPDATE
- Separate timing and admission switch for every class
- Save/Cancel popup appears only after edits

- Footer admin link changed to animated 'Made By Aryan Raj' developer credit.

- Removed developer-credit box/cursor; letters now fall from top one by one.

- Hero admissions badge now lists only classes whose admin switch is ON.
- Returning from Admin Panel refreshes the website admission status automatically.

- Learning Journey cards now grow, lift and glow when hovered with a mouse.


NPM START FIX
package.json has been added.
Open a terminal in this folder and run: npm start
No npm install is required because the server uses only built-in Node.js modules.
You can also double-click start-windows.bat.

- Admission OFF no longer dims or marks the class timing as Closed. Timing remains visible; only admission availability changes.

- Added a subtle repeating glitch animation to the class-wise main timing and live IST digital clock.

- Added an automatic subtle RGB glitch animation to the main timing heading and live clock.

- Removed the timing glitch animation and restored the clean timing design.

- Added a clean flip-number animation to the live clock.
- Added a subtle periodic golden shine across the main timing heading.

- Replaced the flip clock with a clean digital time.
- Live Batch Status now shows separate cards for Classes 8th, 9th, 10th and 11th.
- Removed the current IST time from the status progress area.
- When no class is running, the top status shows the full daily time window.


ADVANCED EXPERIENCE PACK
- Animated BFC loading screen
- Active sticky navigation
- Admin-managed parent/student review slider
- Class/year/type/search results filters
- Latest notice ticker
- Desktop cursor glow and mobile touch ripple
- Dynamic timetable image download/share
- Installable PWA with manifest and service worker
- Scroll progress bar
- Back-to-top button


CLEAN ADVANCED UPDATE
- Removed the extra advanced-pack features.
- Kept the animated welcome screen.
- Kept the Latest updates ticker.
- Rebuilt Feedback as a premium centered carousel with verified badges, stars, swipe and auto-slide.


CAR INTRO + NOTICE UPDATE
- Latest ticker label changed to Notice.
- Notice ticker now shows the saved notice title and full notice text.
- Welcome screen begins with a fast animated car carrying the institute name.
- Original car engine/whoosh sound added with mobile autoplay fallback.
- The advanced BFC reveal appears after the car passes.

- Removed the complete opening Bhagyashree Foundation Classes welcome/car intro.
- Notice ticker and advanced Feedback section remain unchanged.

- Fixed Notice ticker movement on wide PC screens.
- Removed old sample notices; empty state now shows 'No new notice'.
- Added migration so old browser-preview sample notices are cleared automatically.


PARENT REVIEW SYSTEM
- Parents submit Parent Name, Student Name, Class, review and 1-5 star rating from the website.
- Maximum two submissions per browser/device; second submission requires confirmation.
- Duplicate student names are blocked.
- Human check, honeypot and short rate limit reduce automated spam.
- Reviews remain pending until approved in Admin Panel.
- Admin can approve, reject or delete a submission record; manual Add Review was removed.
