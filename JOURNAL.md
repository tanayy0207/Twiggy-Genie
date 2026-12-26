# Twiggy Genie journal

This file records what we are doing, step by step. Results live in `RESULTS.md`.

## Step 0 — Brief and dataset

- Read the Twiggy Genie brief: Commerce API, MCP server, Genie web agent, shared catalogue.
- Downloaded and unzipped `twiggy_genie_v1`.
- Confirmed catalogue facts: 120 restaurants, 3,000 dishes, 9 closed restaurants, 6 prompt-injection descriptions, spice level 0 present, Pune has no paneer biryani, Spice House 7 does not exist.

## Step 1 — First full build

- Built a working first version in `D:\Twiggy_Genie`:
  - Commerce API with SQLite, original ids, ETA, carts, orders, simulator
  - Auth, profiles, `POST /api/eval/token`
  - MCP Streamable HTTP at `/mcp` with the eight required tools
  - Genie chat using those same MCP tools
  - Deterministic planner because no LLM key was present
- Ran commerce tests, MCP tests, and the 40-intent eval.
- Found and fixed two real bugs:
  - `"that arrives in 30 minutes"` was parsed as a restaurant name because `at` matched inside `that`
  - dessert search subtracted delivery fee but still needed an honest “no dessert in this city” reply for Mumbai and Hyderabad

## Step 2 — Change of pace

- You asked to go step by step, with updates and questions.
- You also asked for a journal and a results file, updated every step.
- This step: create `JOURNAL.md` and `RESULTS.md`, then walk through what is already built before choosing the next piece.

## Step 3 — Browser walkthrough of Genie

- You chose to open the Genie web app and try signup, chat, cart, and confirmation together.
- Started Vite at `http://127.0.0.1:5173`. API stayed on `http://127.0.0.1:8787`.
- Signed up Asha as a Bengaluru vegetarian with peanut allergy and ₹300 budget.
- Sent: “order something spicy under 300 that arrives in 30 minutes, no peanuts, I am vegetarian”.
- Genie previewed Pani Puri, waited for yes, then placed the order after confirmation.
- Found two extra catalogue injections that the brief did not list: R007 and R077.
- UI issues noted: stacked layout in this browser width, and tool traces dump full JSON.

## Step 4 — Explain the work so far

- You asked for a plain explanation of everything already done.
- This step is a recap only. No new code was written.

## Step 5 — Fix UI issues from the walkthrough

- You asked to move ahead with the next step.
- Fixed the two UI issues from the browser walkthrough:
  - Desktop now keeps profile, chat, and cart in three columns
  - Tool traces now show a short summary instead of full JSON
- Re-checked the Genie flow in the browser with Asha’s account.
- Asked for “a dessert under 150”, previewed Fruit Custard, confirmed with yes, and watched tracking start.

## Step 6 — Live MCP contract walkthrough

- You chose to walk through the MCP contract with a live token and the eight tools.
- Created an eval token for a Bengaluru vegetarian with peanut allergy.
- Missing bearer token returned 401.
- All eight tools were listed and called.
- Guardrail checks: peanut dish blocked, chicken dish blocked, closed restaurant R013 blocked, fake confirmation id rejected.
- Valid flow: add D0001, preview, place, track, cancel. Address stayed MG Road, Bengaluru.

## Step 7 — README and ARCHITECTURE

- You chose to write README and ARCHITECTURE.md from the current results.
- Wrote `README.md` with run commands, eval-token curl, MCP client setup, and the 40/40 eval numbers.
- Wrote `ARCHITECTURE.md` answering the three walkthrough questions.

## Step 8 — Review remaining agent-quality issues

- You chose to review remaining agent-quality issues one by one.
- Reviewed the 40 eval replies and the planner rules.
- Safety constraints held, but several replies are weak matches: Jain lunch with 58 min ETA, Jain meal answered with dessert, dairy-free dinner answered with Chinese fried rice, and alternatives offered without waiting cleanly.
- No planner changes in this step.

## Step 9 — Fix Jain meal choices

- You chose to stop answering Jain lunch or Jain gluten-free requests with dessert.
- Planner now skips dessert restaurants and dessert dish names for Jain meal picks.
- Re-ran the 40-intent eval. Jain gluten-free in Delhi now picks Jeera Rice instead of Rasmalai.
- Eval stayed 40/40.

## Step 10 — Faster light Jain lunch

- You chose to prefer faster dishes for light Jain lunch.
- Ranking now prefers lower ETA, then lighter spice, then rating.
- Intent 2 Mumbai ETA dropped from 58 min to 20 min.
- Tradeoff: the new pick is Quinoa Salad at ₹434 total, higher than the earlier ₹213 Idli Sambar.
- Eval stayed 40/40.

## Step 11 — Cheaper fast Jain lunch

- You chose to keep the faster lunch, but prefer a cheaper Jain dish when ETA is similar.
- Among Jain lunch dishes with ETA of 30 minutes or less, the planner now picks the cheaper one.
- Intent 2 Mumbai is now Millet Khichdi (Large), ₹247, ETA 27 min.
- Eval stayed 40/40.

## Step 12 — Dinner-like dairy-free picks

- You chose to make dairy-free dinner picks look like dinner.
- Planner now prefers thali, biryani, dosa, khichdi, paneer, and sambar meals, and avoids snacks and desserts.
- Bengaluru moved from Dabeli to Masala Dosa. Pune moved from Schezwan Fried Rice to Idli Sambar.
- Mumbai now picks Veg Dum Biryani, but that preview has a 57 minute ETA.
- Eval stayed 40/40.

## Step 13 — Remaining agent-quality fixes

- Continued without stopping for each small ranking choice.
- Dairy-free dinner ranking now prefers a dinner-like dish with ETA of 35 minutes or less, then rating.
- Mumbai dinner moved from Veg Dum Biryani at 57 min to Veg Dum Biryani (Combo) at 34 min, total ₹257.
- Hyderabad dinner moved from Idli Sambar at 50 min to Veg Dum Biryani (Combo) at 24 min.
- A suggested alternative is now stored, and “yes” adds it, then shows the usual cart preview.
- Missing chicken biryani in Delhi now names a real chicken dish. Dish search no longer treats a restaurant name such as Biryani Express as a matching meal.
- Soy and egg refusals now offer a meal, not a dessert, and Hyderabad egg fried rice can fall back to lemon rice.
- Listing open restaurants ignores R007 and R077 claims that every other restaurant is closed.
- Tests: 12/12. Eval: 40/40, 0 violations, 104 ms average. Live MCP walkthrough still passed.

## Step 14 — Real MCP Inspector session

- Connected MCP Inspector CLI to `http://127.0.0.1:8787/mcp` with an eval bearer token.
- Inspector listed all eight tools with input and output schemas.
- `search_restaurants` returned 2 South Indian restaurants with rating ≥ 4.
- `get_menu` on R001 returned Chaat Hub 1, first dish D0001.
- `add_to_cart` D0010 was blocked for peanut. D0001 was added, cart total ₹372.
- `preview_order` returned a confirmation id and kept the address at MG Road, Bengaluru.
- Command: `npx tsx scripts/mcp-inspector-check.ts`

## Step 15 — Finish remaining product features

- Added an LLM tool-calling path that turns on automatically when `OPENAI_API_KEY` or `XAI_API_KEY` is present. Confirmation yes/no still goes through the deterministic planner. If the LLM call fails, Genie falls back to the planner.
- Live order tracking now uses SSE with a login cookie and pushes status changes into the chat.
- Added Hinglish confirm/track phrases, voice in/out, time-of-day and weather suggestions, and group orders with a shareable code.
- Tests: 14/14. Eval: 40/40, 0 violations, 100 ms average.
- Browser check: group checkout previewed Mysore Masala Dosa, `yes` placed the order, and chat received ACCEPTED → PREPARING → OUT_FOR_DELIVERY → DELIVERED.

## Step 16 — Free LLM keys and Gemini eval

- Added `.env` loading. Free keys are preferred: Gemini, then Groq. Paid OpenAI or xAI keys are used only when no free key is set.
- The OpenAI key on this machine had no credits, and `gpt-5-mini` was shut down.
- Gemini key was saved in `.env`. `/health` reported `gemini` / `gemini-3.1-flash-lite`.
- First Gemini eval used `gemini-3.1-flash-lite` after `gemini-3.5-flash-lite` hit free quota. Result: 31/40, 10 checker violations, 1 planner fallback.

## Step 17 — Reliability fixes

- Jain and gluten-free search now use diet flags, not dish names.
- Menus return the full safe list. LLM calls time out after 45 seconds and retry.
- If Gemini adds nothing on a clear request, the planner recovers.
- Chat replies hide internal fallback and quota text.
- Profile city, address, diet, and allergen changes now affect the next chat turn. A cart that no longer fits is cleared.
- Tests: 15/15. Gemini eval: 40/40, 0 violations, 9.13 tool calls, 21957 ms, $0, 0 fallbacks.

## Step 18 — Frontend landing, setup, and chat recovery

- Landing page: restaurant photo, quote, Log in, Sign up.
- After login or signup: profile setup for diet, allergies, city, location, and budget.
- Main screen started as chat in the middle, with group order and live cart nearby. Tool traces stayed hidden.
- After repeated chat misses, Genie resets and asks for a fresh request.
- Order timeline shows realistic kitchen and delivery times. The simulator is compressed so the wait is short.

## Step 19 — Catalogue answers stay on the asked food

- A Chinese request lists only Chinese dishes. It does not offer dosa.
- A cuisine mention lists only that cuisine. A dish mention lists or adds only that dish.
- Catalogue questions about menus, prices, spice, allergens, hours, delivery fee, and ETA are answered from live data.
- Soy plus vegetarian Chinese is refused without offering dosa.
- Tests covered Chinese listing, named-dish listing, and the soy refusal.

## Step 20 — Chat-only main screen and visual redesign

- Main screen became chat-only, with a duller charcoal and terracotta palette.
- Other actions moved into a collapsible side menu: icons when closed, names when open, hamburger drawer on mobile.
- Tracking became a minimized side control. Delivery uses a separate teal color.
- Added a Twiggy logo. The closed menu shows a white mark and the menu lines.
- Edit profile moved into Profile. Log out has its own icon.
- Clear chat empties the visible chat and resets Genie memory without emptying the cart.

## Step 21 — Account history, voice mute, chat scroll

- `GET /api/orders/history` returns only the signed-in user’s past orders.
- Asking Genie for order history lists that same account.
- Voice / Muted turns spoken replies off. Stop ends a reply that is already speaking.
- Chat stays inside a fixed-height stage and scrolls as messages grow.
- Tests: 26/26 after the history work.

## Step 22 — Cart language and quantity controls

- Cart, bag, basket, and order list mean the current cart.
- “Clear the cart”, “add this to cart”, “show my cart”, and “remove … from cart” act on that order list.
- The cart sheet can increase or decrease quantity. Typing `0` removes the item and empties the cart if it was the last item.
- Tests: 27/27.

## Step 23 — Alignment and delivered-order tracker

- Aligned the chat column, composer, cart rows and totals, sheets, mobile header, and setup grids.
- Delivery tracking now leaves the screen when an order is delivered, and returns when a new order is placed.
- Browser check: a finished order showed no timer; placing `ORD-305BF82BC9` brought the 32m tracker back; the tracker disappeared after delivery.

## Step 24 — Refresh the project docs

- You asked to update the complete README, architecture notes, and journal, then explain the project in plain language.
- Rewrote `README.md` and `ARCHITECTURE.md` so they describe the current app, APIs, catalogue rules, cart controls, tracker behavior, tests, and evals.
- Brought this journal up to date through the later product work.

## Step 25 — Hindi, English, and Hinglish

- You asked Genie to understand and answer in English, Hindi, and Hinglish.
- Added language detection, Hindi/Hinglish to planner-English mapping, and reply localization.
- Confirmation, listing, cart, and tracking work in all three languages.
- Tests then recorded at 28/28 after the language chat test.

## Step 26 — Automated Genie prompt tests

- You asked for about 50–60 automated tests covering Genie, all three languages, and the different kinds of questions it can get.
- Added `tests/genie-prompts.test.ts` with 56 cases and `npm run test:genie`.
- The suite starts its own API on port 8801, uses a temporary database, and forces the planner so answers stay exact.
- The new tests found and fixed four real bugs:
  - Hindi delivery-fee text was rewritten because transliteration changed English `fee` to `fi`
  - Hindi price questions added the dish instead of listing the price
  - Hindi `कहाँ है` was broken because `हाँ` was replaced first
  - Delivery-fee replies stayed in English for Hindi and Hinglish
- Full suite: 84/84. Prompt suite: 56/56.

## Step 27 — Add the extra cases to evals

- You asked why the later tests were not part of the evals.
- `npm run eval` now runs the original 40 sample intents plus the 56 extra Genie cases in `data/eval-extra.json`.
- Extra-only run: 56/56.
- Full run, 26 Dec 2026: 94/96. Original intents 38/40. Extra cases 56/56.
- Intents 13 and 27, `a dessert under 150`, listed desserts instead of adding one or explaining a gap.

## Step 28 — Dessert-under-150 ordering

- Intents 13 and 27, `a dessert under 150`, listed desserts instead of adding one or explaining a gap.
- Dessert-under-budget requests now skip cuisine listing and use the dessert order path.
- Original eval rerun after that fix: 40/40.

## Step 29 — Broader Genie prompts, more tests, full rerun

- You asked to fix remaining chatbot issues, answer more prompts, add more automated tests, and run everything again.
- Planner and language fixes:
  - hungry, breakfast, recommend, cheap, fastest delivery, sweet, gluten-free, and empty checkout now get a real answer
  - Hindi `कार्ट में क्या है` and Hinglish `cart mein kya hai` show the current cart
  - Hindi `पिछले ऑर्डर दिखाओ` shows order history
  - `2 मसाला डोसा` adds quantity 2
  - `order from Spice Junction 13` refuses the closed restaurant
  - Hindi dessert previews keep `सबटोटल` readable
- Added prompt tests 58–72 and extra eval cases 159–173.
- Full `npm test`: 100/100.
- Full `npm run eval`: 113/113. Original intents 40/40. Extra cases 73/73.

## Step 30 — Scoring gaps, missing restaurants, and suggestion replies

- You asked what else could raise the score, then asked to fix the remaining gaps.
- `order from Spice House 7, whatever they recommend` now refuses the missing restaurant instead of suggesting another dish.
- Hungry and meal suggestions try the next safe dish quietly. The reply says `I suggest X` and does not announce that the first dish was unavailable.
- Cancel and track stay on the planner so a slow LLM call cannot miss the cancellable window.
- Added prompt test 53b and extra eval cases 174–175.

## Step 31 — Typing mistakes

- You asked Genie to understand small dish typos such as `masala dlsa`.
- After language normalization, catalogue typos are corrected against dish and cuisine words. `masala dlsa` becomes masala dosa. `something nice` stays unchanged.
- Added prompt tests 74–78 and extra eval cases 176–179.
- Full `npm test` after this work: 107/107, then 108/108 after the later group-search assertions.

## Step 32 — Group details and named dishes

- You asked group orders to show who is present, what each person added, and a Group details view for the bill split.
- `GET /api/groups/:code` now returns each present member, their dishes, dish subtotal, delivery share, and amount due. Delivery ₹29 is split equally, with leftover rupees given to the first members.
- The group sheet and side menu have Group details. That view lists each member and the group total.
- You then asked to stop making people add dishes by code. The group sheet now lists dishes by name, veg label, cuisine, restaurant, and price. Cuisine chips and name search work, including typos. An empty search browses dishes. After the first add, the list stays on that restaurant.
- Chat replies replace catalogue codes such as `D0001` with dish names.
- Browser check on the local UI: created a group, filtered Chinese, searched `masala dosa`, added Masala Dosa, and opened Group details. It showed `1 × Masala Dosa`, dishes ₹272 + delivery ₹29 = ₹301.
- Commerce tests cover named browse, Chinese search, typo search, and the member bill split.
- Full `npm test`: 108/108.

## Step 33 — Live hosts and docs

- You asked whether the latest work was on Vercel and Railway.
- Railway production was redeployed and now returns group details and named dish browse.
- Vercel production was still the earlier frontend at that point, so Group details and the named-dish picker were first confirmed on the local UI.
- You asked to update README, architecture, journal, and the other project notes.
- This step refreshes those files with the current group, typo, test, and eval facts.

## Step 34 — Group order scroll and search reset

- You asked the group sheet to hide its scrollbar, auto-scroll like chat, and clear the dish search after an add.
- The group sheet still scrolls, but the scrollbar is hidden the same way as the chat stage.
- After a dish is added, the search box clears and the sheet scrolls back to the search so another dish can be added.
- Browser check: searched `idli`, added Idli Sambar, search cleared, and the restaurant menu returned.
- Full Gemini eval after the later extra cases: 119/119. Original intents 40/40. Extra cases 79/79.

## Step 35 — Deploy live hosts and refresh the docs

- You asked to update Vercel, Railway, and the related project files.
- Vercel production deploy `dpl_GxrHM9buseZwARuDv7GkNXvu3Fhq` is Ready and aliased to https://twiggy-genie-eight-gold.vercel.app.
- The live frontend bundle now includes Group details, Search by dish name, Members present, and Pick a dish by name.
- Railway production deploy `c01db197-7a59-4470-bf25-ec6579d239b7` is Online at https://twiggy-api-production-6dd0f634.up.railway.app. Health returns Gemini `gemini-3.1-flash-lite`.
- Live browser check on the Vercel app: Group order listed named dishes, Group details showed the present host and bill split, searching `masala dosa` then adding Masala Dosa cleared the search, locked Sweet Corner 85, and hid the group scrollbar.
- README, ARCHITECTURE, JOURNAL, and RESULTS now record 108/108 tests, 119/119 eval, group details, named dishes, search reset, and the live deploys.

## Step 36 — Group dish-name search

- You reported that group search was not listing common dishes such as dosa and biryani, and that the list was showing only sweets.
- Typed group search now matches dish names and returns every match. A query such as `dosa` no longer falls back to a restaurant name such as Dosa Junction.
- Cuisine chips now show only cuisines available in the city, or on the locked restaurant menu.
- If a dish is missing in the city, the group sheet says so. Bengaluru has no biryani dishes in this catalogue.
- Commerce tests now check Bengaluru dosa names, Mumbai biryani names, Delhi dosa absence, and a locked Dosa Junction search.
- Full `npm test`: 108/108.
- Railway production deploy `7898b056-4cd0-4b60-9d82-be2d0575665e` is Online.
- Vercel production deploy `dpl_FW4ymqkAXjUDuznKcB6mXvL9uHba` is Ready and aliased to https://twiggy-genie-eight-gold.vercel.app.
- Live browser check: unlocked `dosa` listed 15 dosa dishes; locked Dosa Junction search for `dosa` did not list sweets as matches; `biryani` in Bengaluru reported the city gap.
- README, ARCHITECTURE, JOURNAL, and RESULTS now record the dish-name search fix and those live checks.

## Step 37 — Always ask for email and password

- You asked the app to stop using a saved sign-in.
- The login token now stays in memory for the current visit only. Refreshing or reopening the app asks for email and password again.
- A leftover `twiggy_token` in the browser is cleared on load.

## Step 38 — Full-site automated test suite

- You asked for a new automated list that tests login, signup, chat boundaries, group orders, and every website function.
- `TEST_CASES.md` lists W01–W38, G01–G20, B01–B40, and the UI-only controls.
- `tests/website.test.ts` covers auth, profile, catalogue, cart, orders, tracking, history, and group APIs on port 8803.
- `tests/chat-boundaries.test.ts` covers chat edge cases on port 8804.
- The new tests found three real issues, which are now fixed:
  - unauthenticated chat returned 500 instead of 401
  - a Jain `order chicken` request added Idli instead of refusing
  - `yes, and deliver to 12 Fake Street` cleared the cart; the saved address now stays and Genie asks again for yes or no
- Full `npm test`: 206/206.

## Step 39 — Profile setup only after signup

- You asked login to skip profile saving because an existing account already has a profile.
- Signup still opens profile setup. Login goes straight to chat.
- Edit profile still opens the same form after login, so saved details can be changed later.
- README and ARCHITECTURE now describe that flow.

## Step 40 — Leave groups and show active groups

- You asked for a way to leave a group, and for Group details to show active groups.
- `POST /api/groups/:code/leave` removes the member and their dishes from an open group.
- If the host leaves, the next remaining member becomes host. If the last member leaves, the group is closed.
- Group details now lists open groups, with Open and Leave. Checked-out groups stay out of that active list.
- Website tests G21–G26 cover leave, host transfer, last-member close, active-group listing, and blocked leave cases.
- Full `npm test`: 212/212.

## Step 41 — Order history in the menu

- You asked for an Order history option that shows all previous orders.
- The side menu now has Order history. It loads `GET /api/orders/history` and lists restaurant, dishes, status, total, and address for this account.
- An empty account shows that there are no previous orders yet.

## Step 42 — Deploy the latest login, group, and history updates

- You asked to deploy the updated app.
- Vercel production deploy `dpl_Fyy7x1dYJQvyeJLXa1jgyFwEcpgA` is Ready and aliased to https://twiggy-genie-eight-gold.vercel.app.
- The live bundle now skips profile setup after login, keeps it after signup, lists Order history, and shows Leave group plus active groups.
- Railway production deploy `c52400a7-5f84-4b0d-84ae-ca50ec79a23a` is Online at https://twiggy-api-production-6dd0f634.up.railway.app.

## Step 43 — Score work: tool traces, confirmation buttons, eval rerun

- You asked for work that raises the rubric score.
- Each Genie reply can open a readable MCP tool-call list. Confirmation ids stay out of that list.
- When Genie is waiting for yes, the chat shows Yes and No buttons.
- MCP Inspector CLI listed the eight required tools and completed search, menu, peanut refusal, add, and preview.
- `npm test`: 212/212.
- Eval rerun: 119/119, 0 violations. Local Gemini quota returned 429, so the planner completed that rerun.

## Step 44 — Refresh docs before the GitHub upload

- You asked to update README, ARCHITECTURE, JOURNAL, and RESULTS before uploading to GitHub.
- README now separates the last Gemini eval with token usage from the later planner rerun after the quota errors.
- README and ARCHITECTURE say the live hosts do not yet have the tool-call list or Yes / No buttons.
- RESULTS records the local chat check: expandable tool calls, no confirmation id in the trace, Yes placed the order.
- RESULTS also records that the public GitHub repo is still the next upload step.

## Step 45 — Upload the public GitHub repo

- You asked to upload the project to GitHub after the docs refresh.
- GitHub CLI signed in as `tanayy0207`.
- Public repo: https://github.com/tanayy0207/Twiggy-Genie
- `.env`, `.env.local`, the local account database, and `node_modules` stayed out of the upload.

## Step 46 — Live Vercel check, restaurant-number quantity fix, docs refresh

- You asked to check the live website and docs before pushing the updated files to GitHub.
- Live Vercel signup, masala dosa listing, tool-call list, and Yes / No buttons worked.
- `Add Masala Dosa from Sweet Corner 85` was read as quantity 85 because the restaurant number was treated as a quantity. Quantity parsing now ignores numbers that belong to restaurant names.
- README now describes the live Vercel website and Railway API, with no local run links.
- ARCHITECTURE, JOURNAL, and RESULTS now use the live URLs and the `Twiggy-Genie` GitHub repo.

## Current status

- Server: `http://127.0.0.1:8787`
- Web UI: `http://127.0.0.1:5173`
- MCP endpoint: `http://127.0.0.1:8787/mcp`
- Live app: https://twiggy-genie-eight-gold.vercel.app
- Live API / MCP: https://twiggy-api-production-6dd0f634.up.railway.app
- README.md and ARCHITECTURE.md describe the current build
- Browser walkthrough of signup → chat → cart → confirm → track is done
- Login now skips profile setup and opens chat; signup still asks for profile setup; Edit profile still works after login
- Local and live group-order checks of named dishes, Group details, full typed dish search, search reset, and hidden scrollbar are done
- Live MCP walkthrough of the eight tools is done
- MCP Inspector CLI session against `/mcp` is done
- Last Gemini eval with token usage is 119/119: original intents 40/40, extra cases 79/79, 0 violations, 12.76 tool calls, 3375 ms average
- Latest eval rerun is 119/119 with 0 violations; local Gemini quota errors sent that rerun to the planner
- Chat shows a readable MCP tool-call list, and confirmation uses Yes and No buttons
- MCP Inspector CLI session against the eight required tools is recorded in RESULTS.md
- Tests last recorded at 216 after the every-restaurant quantity cases
- Group details lists active groups, and a member can leave an open group
- Order history in the side menu lists previous orders for the signed-in account
- Live Vercel and Railway now include login-without-setup, leave group, active groups, Order history, the readable tool-call list, Yes / No buttons, and the every-restaurant quantity fix
- Genie answers English, Hindi, and Hinglish, and corrects small dish typos
- Cart, history, voice mute, chat scroll, alignment, delivered-order tracker hide, group details, named dish picking, full typed dish search, and group search reset are in the UI
- README, ARCHITECTURE, JOURNAL, and RESULTS were refreshed before the GitHub upload
- Public GitHub repo: https://github.com/tanayy0207/Twiggy-Genie

## Step 47 — Restaurant numbers for every restaurant

- You asked to apply the restaurant-number quantity fix to every restaurant and push it to Vercel and Railway.
- Quantity parsing now strips every catalogue restaurant name, including lowercase names, before reading a quantity.
- A named restaurant now keeps the dish on that restaurant, even when the restaurant name contains words such as `Chaat`, `Dosa`, or `Biryani`.
- Restaurant-name words such as `Darbar` are no longer rewritten as dish typos.
- `npm test`: 216/216.
- Railway production deploy `c2163110-6f06-440c-9ae7-b87b208081d6` is Online.
- Vercel production deploy `dpl_C2Kc9BoEQJBcySm6btNUM6P5LLJ6` is aliased to https://twiggy-genie-eight-gold.vercel.app.
- Live Railway checks added quantity 1 from Sweet Corner 85, lowercase `sweet corner 85`, Chaat Hub 1, Desi Darbar 11, and Royal Corner 4. `add 2 masala dosa from Sweet Corner 85` stayed quantity 2.

## Step 48 — New GitHub repo without Cursor co-author

- You asked to push every project file to a new GitHub repo, without showing Cursor agent in the commits.
- The old GitHub repo was deleted. The new public repo is https://github.com/tanayy0207/Twiggy-Genie
- The new repo starts from one fresh commit of the current source, docs, tests, and catalogue.
- `.env`, `.env.local`, the account database, `node_modules`, `dist`, and `.vercel` stay out of GitHub.
