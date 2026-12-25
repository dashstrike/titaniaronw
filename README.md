# Titania Guild Management

Guild management tools for Titania on the Ragnarok Online World Dark Lord server: member records, event lineups, attendance, guild runs, battle statistics, and auctions.

[Published site](https://dashstrike.github.io/titaniaronw/)

## Architecture

Laravel 13 and Blade render the pages using the Darkone Bootstrap 5 template. Browser JavaScript connects directly to the existing Supabase backend for authentication, profiles, permissions, planner state, and feature data. Laravel does not proxy those data requests.

The same views support two deployment modes:

- **Laravel hosting:** PHP serves pages from `public/`.
- **GitHub Pages:** `php artisan pages:export` renders HTML ahead of time. GitHub Pages serves the generated pages and browser assets; Supabase remains the runtime backend.

No local application database or Laravel migration step is required. Defaults use file sessions/cache and synchronous queues. Page rendering alone does not grant access to guild data; Supabase policies and database functions enforce access.

Browser libraries, fonts, and UI icons are served locally from `public/vendor/`; pages do not require a CDN. This includes SweetAlert2, Select2, Supabase JS, Chart.js, Font Awesome, Play fonts, and the Iconify icons used by the interface. Pinned versions, download sources, and checksums are recorded in `public/vendor/browser-assets.json`; licenses and icon attribution are alongside the assets. When updating a library, replace its local files and update the manifest. Additional Iconify icons must also be added to the bundled collections and preload. Supabase authentication and guild data still require an internet connection.

## Features

| Area | Functionality |
| --- | --- |
| Dashboard and members | Guild statistics, class and Gear Rating summaries, profiles, membership history, active/inactive status, and attendance summaries. The compact summary cards appear in this order: Active Members, Healers, Discord Attendance, Active Average GR. The **Discord Attendance** card replaces Active Total GR with the most recently captured Discord voice snapshot across attendance events. It uses the same card and icon block, with purple Main (or Siege), green Sub, and unmatched counts above the Malaysia date and time (GMT+8); its labels and date use smaller text. It shows an empty or unavailable message when no snapshot can be read. |
| Member CSV review | Preview and reconcile updates before saving. CSV-only players become new members; active members missing from the CSV are marked inactive. |
| Guild League and Siege | Drag-and-drop or tap-to-place lineups, slot swapping, raid/team organization, party pools, public publishing, name search, and print/share exports. |
| Party management | 30 reusable reference parties with five member slots each. Saved member names/classes refresh automatically; inactive members are removed. |
| Attendance | Events, planned and actual attendance, notes, roster refresh, completion, cancellation, and member history. The **+ Create Attendance** button at the top opens one SweetAlert2 form for event type and date; the duplicate expandable creation section has been removed. The event selector shows attendance history. The purple-outline **Copy Names** button sits immediately before Refresh Members and copies every No Response member name for the selected event, one name per line, in roster display order; search and status filters do not limit the list. It uses the same clipboard fallback as Auction and is disabled when nobody is waiting to respond. Refresh Members uses a blue outline, Finish Attendance a green outline, and Delete Attendance a red outline; the event action buttons have equal 8px gaps. Note controls use blue outlines while notes with text use a yellow button. Summary figures are grouped into Pre Attendance, Actual Attendance, and Overview (members and attendance rate), with 16px between page sections. Finish, cancel, delete, and note editing use SweetAlert2; if it fails to load, those actions stop without saving. The roster uses compact desktop rows and two-column status controls on phones, with centered icons and labels. |

| Guild runs | Time Echo, Mirage, and Calamity Zone runs; public registration, registration controls, status updates, and run history. |
| Guild League battle data | CSV imports retaining both guilds, date/session/battlefield filters, and searchable player statistics. Battle times use GMT+8. |
| Auctions | Public registration for eight Mirage cards, 14 level-90 Royal accessories, 12 Relic choices (six stats each for Bane and Guard), and three Ymir items, with duck counts, receipt history, and administrator controls. |
| Duck Race | Administrators can randomize duck lanes before starting a race. Each duck gets a random color and accessory; 16 accessory designs are used before any design repeats. The Randomize Ducks button aligns its icon and label on the same line. |
| User access and activity | Approved profiles, role management, and restricted online-user/activity views. |

On a member profile, moving over Gear Rating Progress shows the nearest recorded date and Gear Rating; its points can also be focused with a keyboard. Member Attendance loads all recorded Guild League and Siege events in pages and displays the newest first. It uses compact event tiles with the full date including year, event type, status, and Discord voice snapshot presence. A purple Discord icon means the member was in the saved voice snapshot; a red ban icon means they were absent; a question icon means no voice snapshot exists. Each Discord icon has its own tooltip. Font Awesome circle icons identify Present, Absent, Excused, AFK, Going, Not going, and No response in the tiles and legend, without square icon backgrounds; icon and label boxes share the same vertical alignment. Present and Going use the success green; the other status colors follow the existing palette. Only events whose saved roster lists the member, or whose older unrefreshed roster has an attendance record for them, count toward the percentage; earlier events where they were not listed do not lower a new member's rate. The roster has no reliable join-date field, so this history does not infer one from the first attendance record. The attendance percentage is green at 80–100%, yellow at 50–79%, red below 50%, and neutral when no eligible events exist. The legend has no aggregate counts, and hovering or focusing outside the tile footer shows only the event type and date.

Cancelled events remain visible in member history and are excluded from member attendance percentages and dashboard attendance charts.

Check the member profile tooltips locally with `node --test tests/js/member-chart-tooltips.test.cjs`.

The optional `/discord-attendance` command offers only the latest `open` or `upcoming` attendance event **dated today in Malaysia**. Older unclosed and closed events are excluded; if none exists today, the event picker is empty. It captures the latest Discord voice snapshot, then marks linked members Present in ACTUAL attendance. The event view shows a compact Discord voice snapshot panel with its Malaysia capture time and counts ordered Main (or Siege), Sub when available, Unmatched, then Total (matched voice members); a pending notice appears until the attendance update is applied. A Discord voice column appears immediately after Party. The Dashboard attendance chart adds a Discord voice view with teal Main and amber Sub stacked counts for GL and one bar for Siege. Its legends identify colors without aggregating event counts; hovering or focusing a colored bar segment shows only that event's count for that status. Events without voice snapshots have empty bars. Repeated captures replace bot-set Present marks while preserving manual statuses; PRE and notes are unaffected. This requires the reviewed `supabase/migrations/20261207153613_discord_voice_attendance.sql` and `supabase/migrations/20261207164740_current_discord_voice_event.sql` upgrades, the separate Discord Worker deployment/command registration, then the website publish, in that order. No live project is changed by local tests. See [Discord attendance setup](discord/README.md) for command use, matching, limitations, and validation.

Check the dashboard chart tooltip locally with `node --test tests/js/dashboard-attendance-tooltip.test.cjs`.

Both Discord voice attendance SQL upgrades were applied on 8 December 2026 to Titania Guild Management (`dczcesmpbfurpllqpkml`) after authorization. The `actual_source` column, snapshot table, RLS, and service-role-only invoker functions were verified. The Worker was separately deployed and `/discord-attendance` registered on 8 December 2026. The GitHub Pages website publish is separate.

Before deploying the updated auction pages, apply `sql/auction_registration_switch.sql` after the Discord registration and Ymir auction SQL. Verify with `select public.auction_registration_open();` (initially true). Approved admins use the **Auction registration** On/Off toggle at the far right above the full action row (Public Registration, Ban List, Duck Results, Duck). The registration status sits directly below the Auction heading. The switch controls the IGN and item pickers and Register button across all four categories on both pages. When closed, each disabled **Register** button turns gray. Reopening restores its category color. Existing lists and auction management stay available. The public auction page shows a dismissible SweetAlert when it first detects closed registration. Dismissing it allows browsing until the next closure or page visit. Open pages check on focus and every 30 seconds while visible. Supabase checks every submission immediately.

The Public Pages sidebar labels these links Runs Registration and Auction Registration, using the corresponding Runs and Auction icons.

All 39 jobs in the verified SEA reference catalog are supported in Members. Job icons use the reference's exact assets, including a dedicated Scholar icon. See [job catalog notes](docs/job-catalog.txt) for sources and future updates.

Members uses explicit saves: class selection uses an inline searchable Select2 dropdown, and class/GR edits remain local drafts until Save in Actions (or Save all changes) is confirmed with SweetAlert2. Bulk class/GR tools also stage drafts. Member forms, status changes, and deletions require a confirmation; leaving with drafts offers Save, Discard, or Keep editing. Reloading/closing the browser uses its built-in unsaved-change warning.

Party Management stores reusable templates independently of event lineups. Editing or saving a template does not change an existing GL/Siege roster. Reload GL/Siege to load the latest templates into its Party Pool, then drag a template onto a team to apply it. With `sql/party_inactive_cleanup.sql` installed, inactive members are removed from saved templates at the database level and cannot be restored by stale saves.

Guild League supports dragging whole parties between raids directly on the roster, like Siege. Drop one party onto another in the same raid to swap their positions. Each battlefield allows 1-5 raids, each raid 1-8 parties, and each party five players. Main is limited to 12 parties/60 players; Sub to 18 parties/90 players. Drag a party onto **Add raid** to create a raid. Moving the last party to another raid removes its empty source raid. Moves and swaps save automatically; removing a raid requires confirmation. Public view, member placement, exports, and A4 landscape printing follow the saved grouping; wholly empty raids are hidden publicly. Manage Party and Siege organization remain independent. See [Guild League layout deployment and rollback](docs/guild-raid-layout.md).

**Current limitations:** Siege battle statistics (`/pvp-siege`) is a "Coming soon" page awaiting a Siege CSV format. Polarity Zone code and saved data remain present, but its UI/public access is hidden by `TITANIA_FEATURES.polarityZone: false` in `public/js/config.js`.

Siege raid organization uses one roster with no Main/Sub sections. Its 30 five-player parties can be arranged into 1-10 raids, with 1-8 parties per raid. Drag a party onto another raid to move it, onto another party in the same raid to swap positions, or onto **Add raid** to create a raid. Tap a party handle then its destination for touch use. Moving the last party into an existing raid removes its empty source raid. **Remove raid** asks for confirmation and returns its players to the pool without deleting members. **Add raid** uses an unallocated empty party; when all parties are allocated, drag an existing party onto that area. Saves, public views, sequential party numbering, exports, and printing follow the saved layout. Existing lineups retain their grouping until edited. Deploy the management and public assets together and refresh existing browser tabs before editing; older clients do not support the new Siege layouts. This feature reuses the existing `siegeRaidGroups` field and backend functions, with no schema change.

Offline Siege checks: `node --test tests/js/siege-raid-layout.test.cjs`, `node tests/browser/siege-raid-drag.cjs`, and `node tests/browser/siege-raid-drag.cjs --mobile`.

### Saving and concurrent edits

Raid objectives, commanders, and leaders use the same revision-controlled planner save as lineup edits. Background synchronization discards responses if local edits or another state load occurred during the request. Failed saves retain the local draft and stop automatic retries; after resolving the error, another edit retries the save. Export the draft before reloading if needed. Revision conflicts still use the existing bounded merge attempts.

**Finish Attendance** closes the event, keeps its records, and requests the next Discord RSVP. **Delete Attendance** is available to approved admins for open or upcoming events. It permanently removes the event, records, and voice snapshot, then removes its linked Discord RSVP post. **Cancel Event** keeps the event and its records in history, closes RSVPs, and marks its linked Discord post Cancelled. If Discord cleanup fails, the website reports that the database change succeeded and Discord needs attention. Delete and Cancel leave the next event to management. Use **+ Create Attendance** to add it on the website, or use `/attendance post` in Discord to create or reuse the event and post the RSVP.

For this workflow, manually apply `sql/attendance_event_lifecycle.sql` after the attendance setup and admin deletion SQL on the intended Supabase project. Then deploy the Discord Worker and publish the website, in that order. No new configuration or Discord command registration is required. The SQL was applied to production Titania Guild Management (`dczcesmpbfurpllqpkml`) as migration `20261220051639`. Production checks confirmed the status constraint, enabled record guard, and RPC grants. The security advisor flags the existing authenticated-callable admin deletion RPC, which checks for an approved admin internally. No attendance event was changed during verification. Verify on a safe test event that Cancel preserves records and rejects new RSVPs, Delete removes the event and its records, and unrelated Discord posts stay untouched. See [Discord attendance setup](discord/README.md).

Attendance actual-status and note saves update only the selected field, preserving newer Discord responses and other auditors' unrelated edits. If another writer creates the attendance record concurrently, the website retries only that field update.

Guild Runs and run history paginate their database queries and fetch registrations only for the relevant run IDs, including when the API returns fewer rows than requested. These fixes use existing tables and permissions; no SQL or configuration changes are required. Refresh existing browser tabs after publishing the website. Deploy the Discord receipt-reconciliation fix separately, before the website release; see `discord/README.md`. No deployment surface is updated by running local tests.

### Access roles

Management data requires an approved Supabase profile. Main capabilities:

| Role | Capabilities |
| --- | --- |
| Viewer | Read management data available to approved users. |
| Attendance Auditor | Manage attendance. |
| Party Organizer | Edit lineups, parties, members/CSV updates, attendance, and guild runs. |
| Admin | Full management access, including user access, public lineup publishing, battle imports, and auction administration. |

Public lineups, run registration, and auction registration use dedicated Supabase functions. Public run and auction registration select a player from the active roster. Activity-history access has additional backend permission checks.

## Routes

| Route | Purpose |
| --- | --- |
| `/dashboard`, `/login` | Dashboard and authentication shell; `/` redirects to `/dashboard`. |
| `/members` | Member management. |
| `/member?id=<member-id>` | Individual member profile. |
| `/member-import-preview` | Member CSV review. |
| `/guild-league`, `/siege` | Management lineup planners. |
| `/parties`, `/attendance` | Reusable parties and attendance management. |
| `/guild-runs`, `/guild-runs-history` | Run management and history. |
| `/pvp-guild-league`, `/pvp-siege` | Guild League statistics and Siege placeholder. |
| `/auction`, `/users`, `/help` | Auction management, user access, and planner usage guide. |
| `/duckrace?race=<id>`, `/duckresult`, `/duckresult?race=<id>` | Admin-only race control with a visible animation timer, auction-style item image header, colored duck racers on a full-width responsive water track, and a button to randomize lane positions before starting. All ducks appear on the track without a separate participant list or lane controls; public results show item and winner details. |
| `/public/guild-league/{15-character-code}`, `/public/siege/{15-character-code}` | Published lineups. Each gets a new code when hidden and published again. |
| `/titaniaruns`, `/titaniaauction` | Public runs/auctions and registration. |
| `/public/polarity-zone` | Retained page, subject to the feature flag. |

`/index` and `/home` redirect to the dashboard. Compatibility redirects exist for selected original `.html` URLs and retain query parameters. Static redirects also preserve fragments for recovery callbacks. Laravel's legacy Guild League/Siege `.html` URLs target public lineups; static exports target the management paths to accommodate GitHub Pages URL resolution.

## Local setup

### Requirements

- PHP **8.3+** and extensions required by the locked Composer dependencies.
- Composer.
- An existing Supabase project with the application's schema, policies, and functions.
- Node.js for JavaScript tests only. There is no npm/Vite build step; supplied template assets are already compiled.

For a new checkout:

```sh
composer install
```

Copy `.env.example` to `.env` if it does not already exist, then configure:

```dotenv
APP_URL=http://127.0.0.1:8015
SUPABASE_URL=https://your-project.supabase.co
SUPABASE_PUBLISHABLE_KEY=your-publishable-key
```

Generate an application key and start the server:

```sh
php artisan key:generate
php artisan serve --host=127.0.0.1 --port=8015
```

Open `http://127.0.0.1:8015`. Preserve `APP_KEY` on subsequent deployments.

### Laragon on Windows

Set the virtual host document root to `C:\laragon\www\titaniaronw\public` and `APP_URL` to the configured hostname, for example `http://titaniaronw.test`.

If PHP and Composer are not on `PATH`, invoke the installed binaries directly:

```powershell
& C:\laragon\bin\php\php-8.3.30-Win32-vs16-x64\php.exe C:\laragon\bin\composer\composer.phar install
& C:\laragon\bin\php\php-8.3.30-Win32-vs16-x64\php.exe artisan key:generate
& C:\laragon\bin\php\php-8.3.30-Win32-vs16-x64\php.exe artisan serve --host=127.0.0.1 --port=8015
```

Adjust paths for your installation.

For local testing, use **Titania Development** (`vgrsehzavllbohqxsxqf`): set `APP_ENV=local`, `SUPABASE_URL=https://vgrsehzavllbohqxsxqf.supabase.co`, its own publishable key in `SUPABASE_PUBLISHABLE_KEY`, and `TITANIA_DEVELOPMENT_PROJECT=vgrsehzavllbohqxsxqf`. Run `php artisan config:clear` after changing these settings and refresh the local website. The project pin rejects a different Supabase hostname locally and prevents exporting this testing connection. The testing database must be healthy; changing the connection does not copy production data or schema. GitHub Pages production configuration remains separate.

On 7 December 2026, the authorized live snapshot from **Titania Guild Management** (`dczcesmpbfurpllqpkml`) was restored into Titania Development: all 29 application tables, 42 public functions, 10 private functions, indexes, constraints, triggers, 44 RLS policies, effective grants, and data from 26 Auth tables, including 13 login accounts. Production received read-only queries. Use the copied live email/password to sign in at `http://titaniaronw.test/login`; the previous synthetic development accounts were replaced. This is a point-in-time copy, not continuous synchronization. Later testing activity changes only testing's database.

Verification included a rolled-back restore rehearsal, row counts and content checksums for all 55 copied tables before commit, matching application schema/security definitions after commit, and successful HTTP calls to the testing Card, Accessory and Relic public auction RPCs. A subsequent testing login added its own session, presence and login-history records; those are expected differences after copying. The security advisor retains the source's RPC/security-definer and `touch_updated_at` search-path warnings, plus disabled leaked-password protection; the copy did not change those controls. Browser appearance was not tested.

Recovery material is retained only in testing: `titania_before_copy_20261207` holds the old public objects, `titania_private_before_copy_20261207` holds the old private functions, and `titania_copy_20261207.snapshots` holds the source snapshot, previous testing data and schema metadata. All three schemas deny access to `PUBLIC`, `anon`, `authenticated` and `service_role`; the snapshot table has RLS with no API policies. The exact one-time restore SQL and grant reconciliation SQL are local, ignored artifacts under `storage/app/private/database-copy/`; they contain no account-row exports and must not be rerun as general setup scripts. Supabase-managed service schemas/migration history, project keys, email/OAuth settings and the separately deployed Discord Worker were not replaced. Both projects had zero Storage buckets/objects. No frontend or Worker deployment was performed.

## Configuration

| Variable | Purpose / default |
| --- | --- |
| `APP_NAME` | Application name; `Titania Guild Management` in `.env.example`. |
| `APP_URL` | Local or deployed base URL. Include the repository path for static hosting. |
| `SUPABASE_URL` | Browser-accessible Supabase project URL. |
| `SUPABASE_PUBLISHABLE_KEY` | Public client key; static export also accepts a legacy `anon` key. |
| `TITANIA_DEVELOPMENT_PROJECT` | Optional development project reference. In `local`, page rendering returns HTTP 503 unless the Supabase hostname matches `<reference>.supabase.co`. Export refuses this development connection. |
| `TITANIA_AUCTION_WORKFLOW` | Advanced auction controls; defaults to `false` locally. The Pages workflow defaults to `true` unless its Actions variable overrides it. |
| `TITANIA_ASSET_VERSION` | Asset version setting in `config/titania.php`; defaults to `laravel-1`. Many feature assets also use modification times for cache busting. |

The layout exposes the Supabase URL, public key, application name, auction flag, and local-development flag through `window.TITANIA_CONFIG`. **Never use a service-role key, secret key, or database password in browser configuration.** Laravel rendering returns HTTP 503 for nonempty keys that are neither publishable keys nor legacy JWTs with the `anon` role, matching the static export restriction. An empty key still renders the setup shell but cannot connect to Supabase; export requires a valid public key.

Supabase sessions are browser-local and specific to the site's origin; changing hostname requires signing in again. Configure Supabase email-confirmation and recovery redirects for the actual local/deployed URLs, including the site root and `/dashboard`. Hosted Supabase Auth sends its own emails; Laravel mail settings do not configure Supabase email delivery.

To connect local Laravel to production when explicitly intended, set `SUPABASE_URL=https://dczcesmpbfurpllqpkml.supabase.co`, use Titania Guild Management's publishable key in `SUPABASE_PUBLISHABLE_KEY`, and leave `TITANIA_DEVELOPMENT_PROJECT=` empty. Keep the local application environment and run `php artisan config:clear`, then refresh the site and sign in to production. Local website actions now use live production data. This connection was selected on 7 December 2026; the development snapshot remains separate. This does not deploy GitHub Pages or the Discord Worker.

### Database SQL

`sql/` contains feature setup scripts, upgrades, historical references, and SQL tests. It is **not a complete, ordered migration system** for provisioning a new backend. Some scripts create objects without replacement guards; some upgrades modify existing data. Review prerequisites against the target schema instead of running the directory wholesale. Laravel and GitHub Pages deployment do not apply SQL.

| Files in `sql/` | Area |
| --- | --- |
| `supabase_setup.sql`, `titania_setup.sql` | Historical planner/auth setup references. |
| `public_view_setup.sql`, `siege_public_setup.sql`, `raid_team_names.sql` | Public lineups and raid/team naming. |
| `attendance_setup.sql`, `admin_delete_attendance_event.sql`, `attendance_event_lifecycle.sql` | Attendance, administrator deletion, and cancelled events. |
| `party_inactive_cleanup.sql` | Remove inactive members from saved parties and prevent stale saves from restoring them. Requires existing planner and party tables. |
| `pvp_data_setup.sql`, `pvp_battle_time.sql`, `pvp_gl_gmt8_correction.sql` | Battle imports and existing-data time upgrades/corrections. |
| `guild_league_mvp.sql` | Guild League MVP support. |
| `user_activity_*.sql`, `admin_delete_user.sql` | Activity tracking, access restrictions, and user deletion. |
| `card_auction_*.sql`, `accessory_auction_setup.sql`, `auction_*.sql` | Auction setup, receipt history, and workflow upgrades. |

### Advanced auction workflow

#### Duck races

On the auction list, Selected badges reflect the current open batch with a finished race. All badges for that batch clear when the last copy is recorded, including when the final receipt is an outbid win. Race and receipt history remain available.

The administrator auction page adds **Duck Race**, with the locally bundled Font Awesome checkered-flag icon and the same centered flex alignment as Copy All Names, before **Copy All Names** for each Card, Accessory, Relic, and Ymir item. SweetAlert2 asks how many copies are available before opening `/duckrace/?race=<id>` in the current tab; a second confirmation starts the race. Duck Race Results opens in a new tab. Existing duck allocations are used exactly (two ducks means two entries for that name). Zero-duck registrations do not enter; existing NEXT BIDDER priority blocks a new race. Admins record receipts manually. Carry Forward and Outbid Again are available between batches, and duck adjustments remain manual.

`/duckrace` requires an approved administrator and a saved race ID. The Auction header links to `/duckresult` beside Ban List when the auction workflow is enabled. `/duckresult` is a public page like the auction: it lists completed results in a responsive grid of up to four cards per row, with the completion date below each item name, and supports individual result links with the same enlarged text sizing as the auction and a larger winner name and icon. The public RPC returns completed item and winner details, saved finishing order with each finisher's current roster job icon when available, counts, and completion time; participant snapshots and unfinished races remain private. Bare URLs cannot create a race.

The database snapshots participants at entry and checks the auction revision again at start. Any intervening auction change requires re-entry. Starting chooses one duck server-side with UUID randomness and rejection sampling; the 30-second countdown and canvas animation reveals that saved outcome. Each duck gets its own randomized color and accessory. Ducks keep moving forward until they cross the finish line. Their pace varies, with a challenger leading late and the winner overtaking near the finish when there are at least two ducks. The 16 accessory designs (cap, crown, party hat, glasses, bow, top hat, halo, headphones, flower, pirate hat, beanie, visor, helmet, antenna, monocle, and wizard hat) are shuffled and assigned without repeating a design until all 16 have been used. Larger races use another shuffled set with distinct accent colors. Looks stay with their ducks when lanes are randomized, but are generated again when the page reloads; they are not saved with race results. All ducks cross the finish line before the countdown ends. The server-selected winner crosses first. The responsive track shows every duck (maximum 10,000 ducks). Refreshing or reopening a running race resumes the same outcome; failed result saves can be retried. Keep/reopen the race page to complete it: there is no background worker to finish abandoned races. Approved admins can inspect the selected outcome in API responses; this is not a cryptographic commitment system.

Completion remains on the admin race page and shows the winner with the animation finishing order beside the track on wide screens and below it on smaller screens. The winner remains the server-selected result. After completion the admin page saves the visual finishing order for public display; older races show only the winner. The public results page uses the same logo, Discord button, and theme header as the public auction page. Each batch ranks a player by their first duck across the line. The auction list shows Selected for the top names up to the copy count until the batch closes.

Deployment order: review and manually apply **`sql/auction_duck_race.sql` once** after the existing workflow, Add Duck, and typed Relic upgrades below; then publish the website assets and both routes together with `TITANIA_AUCTION_WORKFLOW=true`. No Discord Worker or configuration-variable additions are needed. The SQL adds `auction_duck_races`, admin-only SELECT RLS, checked `auction_duck_race` writes, and invoker-rights `auction_duck_results`. Apply `sql/auction_duck_public_results.sql` for the public completed-results RPC, then manually apply `sql/auction_duck_placements.sql` and `sql/auction_duck_result_job_icons.sql` in that order before publishing the updated website assets. The placements upgrade adds the placements column and admin save RPC; the job icon upgrade adds each finisher's current roster class to public results without exposing participant snapshots. Results created before placements were saved have no finisher list, and roster entries without a class show no icon. Verify with `select public.get_public_auction_duck_results(null);` and review Supabase security advisors after applying SQL. Direct API writes are revoked; the write function deliberately uses definer rights because the registration tables are RPC-only. Until the SQL is installed, race controls stay unavailable and existing auction actions continue working. Applied on 7 December 2026 with user authorization to Titania Guild Management (`dczcesmpbfurpllqpkml`), the backend used by the local `titaniaronw.test` site. Entry/start/finish, repeat-call behavior, admin result access, non-admin denial, and direct-write restrictions were verified with rolled-back database tests. No test race was retained. The placements and job-icon SQL upgrades were subsequently applied to that production project; metadata checks confirmed the `jsonb` column, both functions, their intended execute grants, and continued RLS with no direct `anon` or `authenticated` UPDATE grant. No production rows were read or changed for this upgrade. The security advisor flags the intentionally authenticated-callable definer function; its explicit approved-admin check was verified. Website deployment remains separate and was not performed.

If a completed race has no saved standings, open its original admin race URL and select **Retry saving result**. The page keeps the recorded winner and generates the missing order for the remaining ducks from a new animation setup. The retry control and the fix to use the server-selected winner when setting up the animation are website changes with no additional SQL or Worker deployment.

Offline verification: `node --test tests/js/duckrace.test.cjs tests/js/auction-copy.test.cjs tests/js/auction-dropdown.test.cjs tests/js/auction-discord-label.test.cjs`, `node tests/browser/duckrace.cjs`, `node tests/browser/auction-dropdown.cjs`, and `php artisan test` (includes `pages:export` using fake public configuration). The Chromium checks use only local assets and synthetic data. After the separately authorized database installation, verify admin entry/start/finish, non-admin denial, repeated start/finish idempotency, stale-revision rejection, Carry Forward/undo badge colours, and interrupted-race recovery against the chosen safe project. Run Supabase security advisors there; local tests do not validate deployed SQL or RLS. The access design follows the current [Supabase RLS](https://supabase.com/docs/guides/database/postgres/row-level-security) and [function permissions](https://supabase.com/docs/guides/database/functions) guidance.

#### Existing workflow setup

Adds carry-forward/NEXT BIDDER status, later-round outbid handling, duck adjustments, withdrawals, receipt recording, temporary bans across categories, action history, and undo for the latest eligible action. Request/revision checks protect against stale updates. Administrative actions require an approved admin profile.

For a backend with the existing card/accessory registration and receipt-history setup, apply reviewed upgrades in this order:

1. `sql/auction_last_received.sql`
2. `sql/auction_workflow.sql`
3. `sql/auction_add_duck.sql`
4. `supabase/migrations/20261101160042_relic_auction.sql` (adds Relic to the shared workflow)
5. `supabase/migrations/20261101162131_relic_types.sql` (separates Bane and Guard; copies existing untyped registrations into both, preserving ducks and status)

Relic has Bane and Guard sections, each ordered STR, AGI, VIT, DEX, INT, LUK at +10. Registration selects a type first; card headers include it, such as `STR Relic (Bane)`. Bane and Guard use their own transparent local icons, with red, yellow, green, orange, cyan, and purple stat borders/glows respectively. The tab and Register button are gold. Each type/stat has independent registrations, ducks, NEXT BIDDER priority, receipts, and undo. Global bans still cover all categories. Existing historical receipts are retained without duplication; the type split invalidates older action snapshots to prevent undo from restoring untyped registrations. These upgrades require the existing Card/Accessory workflow; they are not a fresh database bootstrap.

The auction tabs on `/auction` and `/titaniaauction` use the local Card, Equipment (Accessory), Relic, and Ymir icons in `public/images/etc/`; CSS masks tint each icon to match its tab label. On small screens the four tabs form two rows. YMIR is the blue (`info`) fourth tab on both pages. It offers Ymir Crystal (`11035024`), Ymir's Radiant Orange Chest (`11700035`), and Ymir's Amethyst Chest (`11700034`), using local icons under `public/images/ymir/`. Each item has independent registration, duck count, receipt history, NEXT BIDDER status, race results, admin actions, ban handling, and undo. Member profiles show Ymir history. The two chests share the source icon. Ymir Crystal and the Radiant Orange Chest names are orange; the 100-Starstone Amethyst Chest name is purple. Every auction card shows the local Starstone icon and its display value above Last received: 3,500 for each Card, 5,000 for each Accessory, 400 for each Relic, and 2,000/400/100 for Ymir Crystal/Radiant Orange Chest/Amethyst Chest respectively. The shared category values are in `public/js/auction.js`, and the Ymir item values are in `config/ymir.php`. These display values do not set bids or change database behavior. The reviewed `supabase/migrations/20261213092721_ymir_auction_20261213.sql` was applied to Titania Guild Management (`dczcesmpbfurpllqpkml`) on 13 December 2026 as migration `20261213092721_ymir_auction_20261213`. Apply it to any other intended Supabase PostgreSQL project **before** publishing the updated website there. Apply it only after the existing auction workflow, typed Relic, Discord-link requirement (`sql/auction_require_discord.sql`), and duck race upgrades. The auction inactive-member cleanup in `supabase/migrations/20261213160335_auction_inactive_cleanup_all.sql` was applied to Titania Guild Management (`dczcesmpbfurpllqpkml`) on 14 December 2026 after the Ymir migration. Apply it separately to any other intended Supabase project after the Ymir migration. It immediately removes pending Card, Accessory, Relic, and Ymir entries (including their ducks and NEXT BIDDER status) for all currently inactive members, and removes future entries when a member becomes inactive. Other players gain no ducks; past receipt history stays. Inactive members cannot register. Reactivating a member does not restore entries or ducks; they can register again as a fresh entry. The migration invalidates earlier auction undo snapshots. This is a Supabase-only change; no website or Worker deployment is needed. Production verification found the roster cleanup trigger, all four registration guards, zero pending entries for inactive members, and no direct execute permission on the private cleanup functions for browser roles. The rollback-only behavior test `tests/auction_inactive_cleanup.sql` has not been run against a safe development project. Security advisors were checked; existing auction tables still have RLS enabled with no direct-access policies. This SQL creates two RLS-enabled tables with no direct API table access, adds checked Ymir RPCs, and extends the shared workflow and race functions. No new configuration variable or Discord Worker change is needed. Production verification confirmed the public YMIR RPC returns 147 active roster members and zero registrations, the shared workflow returns an empty YMIR list, and both new tables have RLS enabled with no direct `anon` or `authenticated` SELECT grants. No registration or admin action was performed. Security issues still include the intentionally public auction RPC definer warnings; these match the existing public Card/Accessory/Relic pattern. Verify registration and admin actions with a safe target before relying on them. Website publishing remains separate; this database migration did not deploy the website.

#### Card, Accessory, and Relic batches

Enter the number of copies before starting the Duck Race. The auction card shows Race Results, the receipt count, and Record bid outcome when the standings are saved. Use Received for a race participant or Record bid outcome for the actual winner, including an active roster member who did not register or a player who received another copy in the same batch. Each confirmation records one copy in the corresponding item history. The final receipt closes the batch and awards one duck to each still-registered player who received no copy. Action History can undo the final receipt, reopen the batch, and reverse that bonus. Between batches, ordinary Received actions for Card, Accessory, and Relic still use the existing single-receipt workflow.

Apply [the item batch SQL](sql/auction_item_batches.sql) after the Ymir batch and Duck Race job-icon upgrades on the intended Supabase project. Then publish GitHub Pages with the existing auction workflow enabled. The upgrade adds an RLS-protected batch table, receipt metadata in each category history table, and approved-admin RPCs. Public results receive the batch copy count for completed races. No Discord Worker or configuration update is needed. The [rollback-only verification](tests/auction_item_batches.sql) passed in disposable local PostgreSQL. Applied to Titania Guild Management production (`dczcesmpbfurpllqpkml`) on 20 December 2026 as migration `20261220135310_auction_item_batches`. Production checks confirmed RLS, RPC grants, receipt columns, and the public results response. The security advisor flags the authenticated-callable definer RPCs, which check approved administrator access in their function bodies. No live test receipts were recorded. GitHub Pages publishing remains separate.

#### Ymir batches

On the admin Auction page, choose **Duck Race** for the Crystal, Radiant Orange Chest, or Amethyst Chest, enter the number of copies available, and run one race. The race and **Ymir Batch** dialog list each player once, using their first duck across the finish line. The top names up to the copy count show the item picture in race results and on their auction registrations. Ymir race standings show the item picture without a trophy beside the first name. Ymir uses a **Selected** badge with the item picture on the auction list. If someone passes, invite the next name in your chat app using the same list.

Tick **Received** once for each player who actually gets a copy. For three copies, the first two ticks only record receipts, and the third closes the batch and gives one extra duck to each player still registered for the item who received nothing from the batch. This includes players who passed. While the batch is open, the card shows the receipt count and links to the race results. Eligible receipt actions can be undone through Action History. Undoing the final receipt reopens the batch and reverses the bonus. Prior balances and receipts are preserved.

After a Ymir race finishes, admins can use the gavel button **Record bid outcome** immediately before **Race Results** on the item card and open the themed Select2 picker, which shows the same job icons as auction registration in both search results and the selected IGN. Auction registration rows and player pickers use the same 8px gap between the job icon and IGN. Type an IGN to select the actual winner from the active roster, including someone who never registered. The race awards at most one copy per player. Record each actual outbid win separately, even when the same player wins multiple copies in the batch. A registered winner leaves that item's list. The final receipt closes the batch and awards the existing waiting-player bonus. The winner's Ymir Auction History shows **Won by outbidding**, the receipt date, and a link to the batch results. Action History treats the win as a receipt, including undo of the final bonus.

The organizer page shows a SweetAlert2 reminder when a completed Duck Race has no recorded receipts and its batch is still open. The reminder lists each pending item's category and name, points admins to **Record bid outcome**, and appears once per pending batch per page load.

For Ymir, Card, Accessory, and Relic, **ITEM UNBID** appears with a Font Awesome ban icon above the players in **Record bid outcome**. Record any actual wins first. Select **ITEM UNBID**, click **Mark unbid**, then confirm **Close batch** to close the batch with all remaining copies unbid. Existing receipts and registrations are retained. Closing this way creates no player receipt or bonus ducks and cannot be undone in Action History.

Apply [the unbid batch SQL](sql/auction_batch_unbid.sql) after the item batch and repeat outbid winner upgrades, then publish the website. The SQL was applied to Titania Guild Management production (dczcesmpbfurpllqpkml) as migration 20261224151852. Production checks confirmed the execution grants and rejection of unauthenticated calls. The security advisor flags the authenticated-callable definer function, which checks for approved administrator access before writing. On an authorized development project, verify the option with a single-copy batch and a multi-copy batch with one receipt already recorded. Confirm the batch closes, the existing receipt remains, registrations and duck counts stay the same, and a new race can be started. Verify that an anonymous or non-admin caller cannot close a batch and that a stale revision is rejected.

Apply [the repeat outbid winner SQL](sql/ymir_repeat_outbid_winner.sql) after the outbid receipt SQL to allow the same player to receive several outbid copies in one batch. The existing picker records one receipt per confirmation and the final available copy still closes the batch. Applied to Titania Guild Management production (`dczcesmpbfurpllqpkml`) on 20 December 2026 as migration `20261220134020_ymir_repeat_outbid_winner`. Production checks confirmed the replacement indexes, batch capacity guard, and RPC execution grants. No test receipt was recorded. No website publish or Worker deployment is required for repeat receipts. On an authorized development project, record two outbid copies for one player in a two-copy batch, retry the same request ID, and undo the final receipt to verify the counts, closure, and waiting-player bonus.

Production Titania Guild Management (`dczcesmpbfurpllqpkml`) received migration `20261218081421_ymir_outbid_winner` on 18 December 2026. Verified the updated profile function, history RLS, and RPC grants. The security advisor flags authenticated execution of the definer RPC, which checks approved administrator status. Website publishing is separate. For other environments, apply [the outbid receipt SQL](sql/ymir_outbid_winner.sql) after the Ymir batch migration and before publishing the website. It extends the existing protected history table and approved-member history function and adds an approved-admin receipt RPC. No configuration or Worker change is needed. In an authorized development project, verify a registered and an unregistered winner in separate batches, the final bonus, duplicate rejection, profile history, and undo. For a local dummy preview, run the Laravel suite with the auction workflow enabled to generate the test export, then run `node tests/browser/ymir-preview.cjs` and open `http://127.0.0.1:8016/`. Reloading the auction resets the sample to three of four receipts.

Apply [the Ymir batch migration](supabase/migrations/20261217181806_ymir_auction_batches.sql) manually to the intended Supabase project after the Ymir and duck placement upgrades, then publish the website assets with `TITANIA_AUCTION_WORKFLOW=true`. Applied to the live Titania Guild Management project (`dczcesmpbfurpllqpkml`) as `20261217181806_ymir_auction_batches` on 18 December 2026 Malaysia time. The existing website can still record receipts for an item until the first batch opens for that item. The migration enables RLS on batch data, revokes direct browser table access, and checks approved administrator access in the batch RPC. Card, Accessory, and Relic use their own batch upgrade described below. No Worker or configuration changes are required. Run [the rollback verification](tests/ymir_auction_batches.sql) in an authorized development project and review the Supabase security advisors before release. It checks one three-copy race, deduplicated standings, the automatic bonus on the final receipt, retry safety, and undo. Production verification confirmed the migration record, RLS, revoked table grants, denied RPC access without an administrator identity, and deduplicated standings using synthetic input. The security advisor reports the intentional no-policy table and authenticated definer RPC. The full receipt test has not been run against production.

The first requires `card_auction_history.sql` and `accessory_auction_setup.sql`; the workflow also assumes existing auction RPCs. Historical `card_auction_ongoing.sql` and `card_auction_ducks.sql` upgrade older schemas and are not blanket fresh-install steps. Enable `TITANIA_AUCTION_WORKFLOW=true` after matching backend functions are installed. See [auction development notes](docs/auction-development.txt) for workflow behavior and development checks.

## GitHub Pages deployment

[The Pages workflow](.github/workflows/pages.yml) runs on pushes to `main` and manual dispatch. It uses PHP 8.6 to install Composer dependencies, run Laravel tests, and export the site before deploying `storage/app/pages`.

Set the repository's Pages publishing source to **GitHub Actions** and configure these Actions variables:

- `SUPABASE_URL`
- `SUPABASE_PUBLISHABLE_KEY`
- Optional: `TITANIA_AUCTION_WORKFLOW=false` to disable advanced controls. Otherwise the workflow enables them, so production SQL prerequisites must already be installed.

Export locally using production public settings rather than a pinned development connection:

```sh
php artisan pages:export --url=https://dashstrike.github.io/titaniaronw
```

Each export replaces `storage/app/pages`. Output contains rendered route directories such as `login/index.html` and `public/siege/index.html`, browser assets, compatibility redirects, `.nojekyll`, and a custom `404.html`. PHP source, `.env`, SQL, logs, and server dependencies are excluded. The exporter rejects privileged keys and the configured development connection.

For Siege, turn **Public View** off before the next weekly publication, then turn it on. The planner generates a new 15-character link; use **Copy Siege link** after the save finishes. The previous code stops returning the roster. GitHub Pages uses the exported `404.html` to forward a direct coded link to the static Siege page, which restores the coded URL in the browser. The Supabase migration `supabase/migrations/20261117114907_siege_public_weekly_link.sql` gates the public lineup RPC; deploy it before using coded links.

Guild League works the same way: hide and republish to generate a new link, then use **Copy Guild League link** after saving. Its earlier links stop returning the roster. The migration `supabase/migrations/20261117120121_guild_public_weekly_link.sql` extends the public RPC gate to Guild League.

Static hosting cannot execute PHP endpoints. Features requiring server execution need Laravel hosting or a backend function.

## Laravel production hosting

Serve **`public/`** with Apache or Nginx and PHP 8.3+. Configure `.env` with the intended Supabase project, `APP_ENV=production`, `APP_DEBUG=false`, and the HTTPS `APP_URL`.

```sh
composer install --no-dev --prefer-dist --optimize-autoloader
# New installation only; retain an existing APP_KEY.
php artisan key:generate
php artisan optimize
```

The web-server user needs write access to `storage/` and `bootstrap/cache/`. Apply reviewed Supabase changes separately.

## Verification

With Composer dependencies installed:

```sh
php artisan test
php artisan view:cache
php artisan route:list
```

PHP feature tests check route rendering, DOM hooks, local assets, configuration exposure, static exports, development-connection guards, and auction markup without accessing live Supabase.

JavaScript regressions use Node's built-in runner without npm dependencies:

```sh
node --test tests/js/*.test.cjs
```

They cover recovery, roster search, parties, CSV review, lineup exports, raid names, PvP CSV handling, MVP display, activity tracking, and auction controls. Persistence regressions also cover field-specific attendance writes, concurrent planner edits, save failures, and paginated Guild Runs. The Pages workflow currently runs PHP tests; JavaScript/browser checks are separate.

Optional browser regressions use local assets and synthetic data:

```sh
node tests/browser/attendance-redesign.cjs
node tests/browser/roster-search.cjs
node tests/browser/auction-dropdown.cjs
node tests/browser/relic-auction.cjs
node tests/browser/local-libraries.cjs
```

They expect Google Chrome at its standard Windows path. Set `CHROME_PATH` to use another compatible executable.

SQL tests need a prepared development database. `tests/auction_workflow.sql` and `tests/relic_auction.sql` require development fixtures and roll back their changes; they are not part of `php artisan test`. The Relic browser test uses the local preview with a mocked backend and blocks external requests. `tests/party_inactive_cleanup.sql` checks removal across parties, stale saves, empty parties, and reactivation using rollback-only fixtures and an approved development admin. Other SQL checks are in `sql/*_test.sql`.

Before release, verify sign-in/sign-out, email recovery, public views/registrations, authorized saves, and responsive layouts in a connected browser. Local rendering and synthetic tests do not verify the deployed Supabase schema or policies.

## Repository layout

The optional Discord pre-attendance Worker is in [`discord/`](discord/README.md). It matches management-controlled server nicknames to active Titania members, keeps stable account links, and records Going/Not going without removing website manual ticks. Deployment, secrets, commands and free-plan limits are documented there. The Worker is deployed separately from GitHub Pages.

```text
app/Http/Controllers/PageController.php   Page rendering and browser configuration
app/Console/Commands/ExportPages.php      Static exporter
config/titania.php                       Supabase settings and feature flags
config/auction.php                       Mirage card catalog
config/accessory.php                     Royal accessory catalog
routes/web.php                           Page routes and compatibility redirects
resources/views/layouts/                 Shared Darkone shell
resources/views/pages/                   Feature pages
resources/views/partials/                Navigation and shared feature markup
public/js/pages/                         Planner, public lineup, and member scripts
public/js/                               Shared and feature browser workflows
public/css/                              Component styles and template integration
public/images/                           Logos, job icons, items, and artwork
public/vendor/                           Compiled template and bundled assets
sql/                                     Backend SQL references, upgrades, and checks
docs/                                    Development notes
tests/Feature/                           Laravel rendering/export tests
tests/js/                                Node regression tests
tests/browser/                           Chrome regression scripts
.github/workflows/pages.yml              Pages build and deployment
```

## Credits and licensing

Titania's original planner is adapted from [RO World Planner](https://github.com/cajancharles/roworldplanner) by CharlesPlaysGG. The MIT license and Titania modification attribution are retained in [LICENSE](LICENSE). Darkone is the supplied commercial template by StackBros; its assets remain subject to the template license.

The placements upgrade in sql/auction_duck_placements.sql was applied to Titania Development (vgrsehzavllbohqxsxqf) on 7 December 2026. Production still needs separate review and authorization before this upgrade is applied there.
