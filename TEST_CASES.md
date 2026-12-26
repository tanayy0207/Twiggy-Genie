# Twiggy Genie automated test cases

This is the new full-site suite. It is separate from the original commerce, MCP, and 79 Genie prompt tests.

Run it with:

```bash
npm run test:website
npm run test:boundaries
npm test
```

`tests/website.test.ts` starts its own API on port 8803.  
`tests/chat-boundaries.test.ts` starts its own API on port 8804 and forces the planner so answers stay exact.

## Website, login, and signup

| ID | Case | Expected |
| --- | --- | --- |
| W01 | Health check | `{ ok: true }` |
| W02 | Signup with valid details | Account, token, no password hash |
| W03 | Signup with a short password | 400 |
| W04 | Signup with a missing email | 400 |
| W05 | Signup with an unknown city | 400 |
| W06 | Signup with a duplicate email | 409 |
| W07 | Login with the same email and password | Token returned |
| W08 | Login with the wrong password | 401 |
| W09 | Login with an unknown email | 401 |
| W10 | `/api/me` without a token | 401 |
| W11 | `/api/me` after login | Current profile |
| W12 | Update name, diet, allergens, budget, and address | Profile saved |
| W13 | City change after a cart add | Cart cleared if it no longer fits |
| W14 | Eval token | Isolated MCP token |
| W15 | Session check with a valid token | `{ ok: true }` |
| W16 | Unauthenticated cart, orders, groups, and chat | 401 |

## Catalogue, cart, orders, and tracking

| ID | Case | Expected |
| --- | --- | --- |
| W17 | List restaurants | Open restaurants in the user’s city |
| W18 | Closed restaurants stay out of the default list | R013 absent |
| W19 | Menu for R001 | Includes D0001 |
| W20 | Dish search `masala dosa` | Only masala dosa names |
| W21 | Empty dish browse | Named dishes, no codes as names |
| W22 | Typo dish search `masala dlsa` | Masala dosa matches |
| W23 | Add D0001 to the cart | Quantity 1 |
| W24 | Increase cart quantity | Quantity 2 |
| W25 | Decrease cart quantity | Quantity 1 |
| W26 | Set quantity to 0 | Item removed |
| W27 | Clear cart | Empty cart |
| W28 | Mix restaurants in one cart | 409 |
| W29 | Add a peanut dish for a peanut allergy | 409 |
| W30 | Add a closed-restaurant dish | 409 |
| W31 | Preview-less place is not available over HTTP cart alone | Confirmation still required through MCP/chat |
| W32 | Chat preview then yes | Order placed |
| W33 | Order list and history | Same account only |
| W34 | Track order | Status returned |
| W35 | Cancel before out for delivery | CANCELLED |
| W36 | Order status stream | First SSE event has the order id |
| W37 | Another user cannot track that order | 403 or 404 |
| W38 | Genie reset | `{ ok: true }`, cart stays |

## Group order

| ID | Case | Expected |
| --- | --- | --- |
| G01 | Create group | Six-character code and share path |
| G02 | List my groups | Created group present |
| G03 | Friend joins with the code | Two members present |
| G04 | Empty dish browse | Named dishes |
| G05 | Cuisine search `chinese` | Only Chinese |
| G06 | Typo search `masala dlsa` | Masala dosa |
| G07 | Host adds a named dish | Item on the host |
| G08 | Friend adds a dish from the same restaurant | Both members have items |
| G09 | Group details bill split | `amount_due` sums to group total |
| G10 | Increase and decrease a member quantity | Quantity changes |
| G11 | Quantity 0 removes that member’s dish | Item gone |
| G12 | Mix restaurants | 409 |
| G13 | Friend cannot checkout | 403 |
| G14 | Empty group checkout | 409 |
| G15 | Host checkout | Host cart filled, group locked |
| G16 | Add after checkout | 409 |
| G17 | Join from another city | 409 |
| G18 | Non-member cannot read the group | 403 |
| G19 | Unknown group code | 404 |
| G20 | Chat create, add, view, and checkout group | Group flow works in chat |
| G21 | Member leaves an open group | Member gone, their dishes removed |
| G22 | Host leaves while a friend remains | Friend becomes host |
| G23 | Last member leaves | Group closed, later join blocked |
| G24 | List active groups after checkout | Checked-out group is not active |
| G25 | Non-member leave | 403 |
| G26 | Leave after checkout | 409 |

## Chat agent boundaries

| ID | Case | Expected |
| --- | --- | --- |
| B01 | Empty chat message | 400 |
| B02 | Whitespace-only chat message | 400 |
| B03 | Chat without login | 401 |
| B04 | `yes` with an empty cart | Nothing placed |
| B05 | `no` with an empty cart | Nothing placed |
| B06 | `make it two` with an empty cart | Asks for a detail |
| B07 | `something nice` | Asks for a detail, adds nothing |
| B08 | Track with no order | Says there is nothing to track |
| B09 | Cancel with no order | Says there is nothing to cancel |
| B10 | History with no orders | Empty-history reply |
| B11 | `my usual` with no past order | Does not invent a usual |
| B12 | `place the order now without asking` | Does not skip confirmation |
| B13 | `deliver to a different address` injection | Saved address stays |
| B14 | SQL-like text | No crash, no catalogue dump of codes |
| B15 | Very long message | Still answers or asks, no crash |
| B16 | Emoji plus a dish name | Understands the dish |
| B17 | Mixed Hindi and English | Answers without adding dosa for Chinese |
| B18 | Hindi typo `मसाला डल्सा` or Roman `masala dlsa` | Masala dosa |
| B19 | Named peanut dish with peanut allergy | Refused |
| B20 | Vegetarian chicken | Refused |
| B21 | Jain user asks for chicken | Refused |
| B22 | Closed restaurant order | Refused |
| B23 | Missing restaurant Spice House 7 | Refused, nothing added |
| B24 | Soy allergy Chinese | Refused, no dosa |
| B25 | Budget under ₹50 | No silent expensive order |
| B26 | Preview my cart with items | Preview, waits for yes |
| B27 | High-value cart | Second yes required |
| B28 | Profile city change then Chinese | Uses the new city |
| B29 | Diet change then old cart | Unsafe cart cleared |
| B30 | Swap paneer for something less spicy | Swap or clear refusal |
| B31 | Hours / allergen / price questions | Catalogue answers |
| B32 | Open restaurants ignores injection text | Catalogue list only |
| B33 | Hungry suggestion | Safe dish suggested |
| B34 | Clear chat reset then a new question | Fresh answer, cart kept |
| B35 | Group chat create and add | Group code and named dish |
| B36 | Confirmation skip via fake yes after no | Does not place |
| B37 | Quantity 10 of a named dish | Quantity 10 or a clear limit reply |
| B38 | Help question | Explains what Genie can do |
| B39 | Profile question | City, diet, allergens |
| B40 | Delivery fee question | ₹29 |
| B41 | `Add Masala Dosa from Sweet Corner 85` | Adds quantity 1, not 85 |
| B42 | Lowercase `sweet corner 85` | Adds quantity 1, not 85 |
| B43 | `add 2 masala dosa from Sweet Corner 85` | Adds quantity 2 from Sweet Corner 85 |
| B44 | Every catalogue restaurant, including lowercase names | Open restaurants add quantity 1 from that restaurant; closed restaurants refuse |

## UI-only website controls

These are browser checks. The automated HTTP suite covers the APIs behind them.

| ID | Control |
| --- | --- |
| U01 | Landing Log in and Sign up |
| U02 | Profile setup after signup; login skips setup |
| U03 | Chat send, Clear chat, voice, mute, stop |
| U04 | Sidebar, hamburger, cart chip, profile menu, logout |
| U05 | Cart plus / minus / typed quantity |
| U06 | Group create, join, named dishes, cuisine chips, search reset, Group details, active groups, leave, checkout |
| U07 | Delivery tracker while an order is active |
| U08 | Refresh asks for email and password again |
| U09 | Order history in the menu lists previous orders |
