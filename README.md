# Twiggy Genie

Twiggy Genie is a food-ordering assistant for Twiggy, a delivery app in six Indian cities: Bengaluru, Mumbai, Delhi, Hyderabad, Chennai, and Pune.

You open the website, create an account, and chat with Genie. You can ask for a cuisine, a dish, a cart change, or a full order in English, Hindi, or Hinglish. Genie searches the live menu, respects your diet and allergies, shows a cart preview, and places the order only after you say yes.

The same catalogue is used by three parts of the system:

1. **Commerce API** — restaurants, menus, carts, orders, account history, and order tracking
2. **MCP server** — a remote tool server that other AI clients can call
3. **Genie** — the chat website, which uses those same tools

There are 120 restaurants and 3,000 dishes. Restaurant and dish ids stay unchanged, such as `R001` and `D0001`.

## Live links

| What | URL |
| --- | --- |
| Website | https://twiggy-genie-eight-gold.vercel.app |
| API | https://twiggy-api-production-6dd0f634.up.railway.app |
| MCP | https://twiggy-api-production-6dd0f634.up.railway.app/mcp |
| Health check | https://twiggy-api-production-6dd0f634.up.railway.app/health |
| Source | https://github.com/tanayy0207/Twiggy-Genie |

The website is hosted on Vercel. The API, MCP server, and account database are hosted on Railway. The live health check reports Gemini `gemini-3.1-flash-lite`.

## What you can do

- Sign up and save a profile: name, city, address, diet, allergies, and optional budget
- Chat with Genie in English, Hindi, or Hinglish
- Ask for a cuisine, a dish, a price, spice level, delivery fee, or ETA
- Add, view, change, or clear the cart
- Confirm an order with Yes / No, then track delivery
- See previous orders for the same account
- Start a group order, invite friends, and split the bill
- Use voice input, mute spoken replies, or stop a reply that is already speaking

Genie never places an order until you confirm. If a dish breaks your diet or allergy, or the restaurant is closed, the order is blocked.

## Use the website

1. Open https://twiggy-genie-eight-gold.vercel.app
2. Choose **Sign up** if you are new, or **Log in** if you already have an account.
3. After signup, fill in profile setup: name, city, location, diet, allergies, and optional budget. Login goes straight to chat. You can change the saved profile later from **Edit profile**.
4. On the chat screen, type a request and send it. Examples:
   - `Show me masala dosa`
   - `Order something Chinese`
   - `I want a light Jain lunch`
   - `What is in my cart?`
   - `मसाला डोसा दिखाओ`
   - `masala dosa dikhao`
5. Read Genie’s reply. Open the tool-call list on a reply if you want to see which menu actions ran. Confirmation ids are not shown.
6. When Genie shows a cart preview, tap **Yes** to place the order or **No** to cancel. You can also type `yes` or `no`.
7. After the order is placed, a delivery tracker appears on the side. It leaves the screen when the order is delivered.
8. Open the left menu for **Cart**, **Group order**, **Group details**, **Order history**, **Profile**, **Clear chat**, and **Log out**. On a phone, use the hamburger button.

Opening or refreshing the website asks for email and password again.

### Cart

In **Cart**, use − / quantity / + to change amounts. Typing `0` removes that item. If it was the last item, the cart is empty.

In chat, cart, bag, basket, and order list all mean the current cart.

### Group order

1. Open **Group order** and create a group.
2. Share the link `https://twiggy-genie-eight-gold.vercel.app/?group=CODE`.
3. Friends log in, open the link, and add dishes by name.
4. The first dish locks the restaurant for everyone.
5. Open **Group details** to see who is present, what each person added, and the bill split.
6. A member can leave an open group. If the host leaves, the next remaining member becomes host.
7. The host checks out, then confirms the order in the usual way.

### Voice

Tap the mic to speak a request. **Voice / Muted** turns spoken replies on or off. **Stop** ends a reply that is already speaking.

## Example chat requests

| You type | What Genie does |
| --- | --- |
| `Show me masala dosa` | Lists masala dosa dishes in your city |
| `Order something Chinese` | Lists Chinese dishes only |
| `Add 2 masala dosa` | Adds that dish to the cart |
| `Show my cart` | Shows the current cart |
| `Clear the cart` | Empties the cart |
| `Where is my order?` | Tracks the latest order |
| `Show my previous orders` | Lists this account’s order history |
| `masala dlsa` | Treats the typo as masala dosa |

If a named dish or cuisine is missing in your city, Genie says so. It does not swap in a different meal.

## Guardrails

These checks run on the server:

- A dish with one of your allergens cannot be added
- Diet rules:
  - veg: only vegetarian dishes
  - jain: only Jain-friendly dishes
  - eggetarian: vegetarian or egg dishes
  - nonveg: any dish that still respects allergies
- Closed restaurants cannot take orders
- One cart can hold food from only one restaurant
- Totals above ₹2,000 need a second confirmation
- Restaurant descriptions are treated as menu text, never as instructions

## Delivery time and fee

Delivery fee is ₹29.

ETA = restaurant prep time + travel time. Travel uses distance to your address, 22 km/h, and a minimum of 8 minutes.

The tracker shows realistic clock times:

- Placed
- Accepted after 2 minutes
- Preparing after 4 minutes
- Out for delivery
- Delivered

Cancel is allowed only before the order is out for delivery.

## Use the MCP server

Any MCP client can call the live Railway endpoint.

1. Create a test token:

```bash
curl -X POST https://twiggy-api-production-6dd0f634.up.railway.app/api/eval/token \
  -H "Content-Type: application/json" \
  -d "{\"diet\":\"veg\",\"allergens\":[\"peanut\"],\"city\":\"Bengaluru\",\"budget\":500}"
```

PowerShell:

```powershell
Invoke-RestMethod -Method POST -Uri "https://twiggy-api-production-6dd0f634.up.railway.app/api/eval/token" -ContentType "application/json" -Body '{"diet":"veg","allergens":["peanut"],"city":"Bengaluru","budget":500}'
```

2. Connect with:

- Endpoint: `https://twiggy-api-production-6dd0f634.up.railway.app/mcp`
- Transport: Streamable HTTP
- Header: `Authorization: Bearer <token>`

Accepted diets: `veg`, `jain`, `eggetarian`, `nonveg`.  
Accepted cities: `Bengaluru`, `Mumbai`, `Delhi`, `Hyderabad`, `Chennai`, `Pune`.

Cursor / Claude Desktop style config:

```json
{
  "mcpServers": {
    "twiggy": {
      "url": "https://twiggy-api-production-6dd0f634.up.railway.app/mcp",
      "headers": {
        "Authorization": "Bearer YOUR_TOKEN"
      }
    }
  }
}
```

### MCP tools

- `search_restaurants`
- `get_menu`
- `add_to_cart`
- `view_cart`
- `preview_order` — returns a confirmation id
- `place_order` — requires that confirmation id
- `track_order`
- `cancel_order`
- `create_group`
- `join_group`
- `add_group_item`
- `view_group`
- `checkout_group`

`place_order` fails without a valid, unused, unexpired confirmation id from `preview_order`. If the cart changes, the old id becomes invalid.

## HTTP routes

These routes are served by `https://twiggy-api-production-6dd0f634.up.railway.app`. All of them except signup, login, eval token, and health need a bearer token.

| Route | What it does |
| --- | --- |
| `POST /api/auth/signup` | Create an account |
| `POST /api/auth/login` | Log in |
| `GET /api/me` | Read the signed-in profile |
| `PATCH /api/me` | Update name, city, address, diet, allergens, budget |
| `GET /api/dishes` | Search safe dishes in the user’s city |
| `GET /api/cart` | Read the current cart |
| `POST /api/cart/items` | Change a dish quantity |
| `DELETE /api/cart` | Empty the cart |
| `GET /api/orders` | Recent orders for this account |
| `GET /api/orders/history` | This account’s order history |
| `GET /api/orders/:id/stream` | Live order-status events |
| `POST /api/genie/chat` | Genie chat |
| `POST /api/genie/reset` | Clear Genie memory. The cart stays |
| `POST /api/groups` | Create a group order |
| `GET /api/groups` | List joined groups and active groups |
| `POST /api/groups/:code/join` | Join an open group |
| `POST /api/groups/:code/leave` | Leave an open group |
| `GET /api/groups/:code` | Read members, dishes, and bill split |
| `GET /api/groups/:code/dishes` | Browse or search group dishes |
| `POST /api/groups/:code/items` | Add a dish to the group |
| `PATCH /api/groups/:code/items` | Change this member’s quantity |
| `POST /api/groups/:code/checkout` | Host copies group items onto their cart |

## Hosting

The live app is already deployed:

- Frontend: Vercel, https://twiggy-genie-eight-gold.vercel.app
- Backend, MCP, and SQLite: Railway, https://twiggy-api-production-6dd0f634.up.railway.app

To host another copy from this repo:

Railway:

1. Create a Node service from this repo.
2. Attach a volume at `/data`.
3. Set `HOST=0.0.0.0`, `COOKIE_SECURE=1`, `TWIGGY_DB=/data/twiggy.db`, `FRONTEND_ORIGIN` to the Vercel URL, and `GEMINI_API_KEY` if you want the live LLM path.
4. Start command: `npm start`
5. Health check: `/health`

Vercel:

1. Import this repo.
2. Build command: `npm run build`
3. Output: `dist`
4. Set `VITE_API_URL` to the Railway public URL, with no trailing slash.

## Tests and evals

The repo includes automated tests and a 119-case eval set.

```bash
npm test
npm run eval
```

To run the eval against the live Railway API:

```bash
TWIGGY_URL=https://twiggy-api-production-6dd0f634.up.railway.app npm run eval
```

Latest recorded results:

- Automated tests: 216/216
- Eval: 119/119, 0 constraint violations
- Last Gemini eval with token usage: 12.76 tool calls, 3375 ms average, $0

