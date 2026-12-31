# Family Wishlist

<h4 align="center">A single-page web app for sharing family wishlists — gifts stay a surprise, picking them doesn't have to be.</h4>

## Layout

```
FamilyWishlist/
├── index.html          # the whole app — markup, styles, and script in one file
├── config.js           # Firebase web app config (public identifiers, not secrets)
├── firestore.rules     # Firestore security rules — who can read and write what
├── manifest.webmanifest # Makes the site installable as an app
├── sw.js               # Keeps a copy of the page so the app opens without a signal
├── icons/              # App icons
├── .github/            # Publishes the rules when they change on main
├── tests/              # Tests for the security rules
└── worker/
    └── lookup.js       # Cloudflare Worker that reads a pasted link's name and price
```

## Tech Stack

| Dependency | Version | Purpose |
|---|---|---|
| [Firebase Authentication](https://firebase.google.com/docs/auth) | JS SDK 10.12.2 | Google sign-in |
| [Cloud Firestore](https://firebase.google.com/docs/firestore) | JS SDK 10.12.2 | Groups, members, wishes, and claims, with live updates |
| [Cloudflare Workers](https://developers.cloudflare.com/workers/) | Free plan | Reads a pasted link's page title, price, and image, and serves images to the app |
| [Google Fonts](https://fonts.google.com/) | — | Gabarito |
| [Lucide](https://lucide.dev/) | — | Icons, copied into the page as SVG |
| HTML / CSS / JavaScript | — | No framework, no build step |

The app is [`index.html`](index.html); the Firebase SDK loads from Google's CDN. All access control lives in [`firestore.rules`](firestore.rules) and is enforced by Firebase's servers, not the page.

## Setup

Everything fits on Firebase's free **Spark** plan — no billing account needed.

### **1. Create a Firebase project**

1. Go to the [Firebase console](https://console.firebase.google.com/) and click **Create a project**. Google Analytics is not needed.
2. **Build → Authentication → Get started → Sign-in method** → enable **Google**, pick a support email, and save. Then enable **Email/Password** too (leave *Email link* off), for family members without a Google account.
3. **Build → Firestore Database → Create database**. Pick a location near you and start in **production mode**.

### **2. Publish the security rules**

In **Firestore Database → Rules**, replace the contents with [`firestore.rules`](firestore.rules) and click **Publish**. Without these rules nobody can read or write anything.

### **3. config.js**

**Project settings → General → Your apps → Web (`</>`)**. Register an app (no Hosting needed), then copy the four values from the `firebaseConfig` it shows into [`config.js`](config.js):

```js
export const firebaseConfig = {
  apiKey: '...',
  authDomain: '<project-id>.firebaseapp.com',
  projectId: '<project-id>',
  appId: '...'
};
```

These identify the project and are meant to be public — commit them. Anything they could be used for is still checked against `firestore.rules`.

### **4. Host the page**

The page loads as an ES module, so it has to be served over http(s) — opening `index.html` as a file shows a "couldn't start" message.

**GitHub Pages** — on GitHub, *Settings → Pages → Build and deployment*, set *Source* to **Deploy from a branch**, pick `main` and `/ (root)`, and save. The site is live at `https://<user>.github.io/FamilyWishlist/` after a minute.

**Locally** — from the repo root:

```bash
python -m http.server 8000
```

then open <http://localhost:8000>.

Google sign-in only works on domains Firebase trusts. `localhost` is allowed by default; for GitHub Pages add `<user>.github.io` under **Authentication → Settings → Authorized domains**.

Optionally, lock the API key to your sites: in [Google Cloud → APIs & Services → Credentials](https://console.cloud.google.com/apis/credentials), open **Browser key (auto created by Firebase)**, choose **Websites**, and add `https://<user>.github.io/*`, `https://<project-id>.firebaseapp.com/*` (Google sign-in runs there), and any `http://localhost:<port>/*` you test on.

### **5. Make yourself an admin**

1. Open the app and sign in with Google once.
2. In the console, **Authentication → Users**, copy your **User UID**.
3. **Firestore Database → Data → Start collection**. Collection ID `admins`, Document ID your UID, and add any field (e.g. `role` = `admin`). Save.
4. Reload the app. The menu under your picture now has **Manage Groups**, or you see *Create Group* and *Manage Groups* on the first screen if you're in no Groups yet.

Use a separate account for this, such as one made with *Create account*. Admins see **Delete** on everyone's wishes, so your everyday account is better off without it.

Admins can only be added this way — the app itself can never write to `admins`.

### **6. Link autofill Worker (optional)**

Pasting a link fills in the name and price through a [Cloudflare Worker](worker/lookup.js). Without it the app still guesses a name from the link.

1. Create a free [Cloudflare](https://dash.cloudflare.com/sign-up) account. No domain is needed.
2. **Workers & Pages → Create application → Start with Hello World**. Name it `familywishlist-lookup` and deploy.
3. **Edit code**, replace everything with [`worker/lookup.js`](worker/lookup.js), and **Deploy**.
4. If your site isn't `https://pekkapost.github.io`, add its origin to `ALLOWED_ORIGINS` at the top of the Worker.
5. Set `LOOKUP_ENDPOINT` in [`index.html`](index.html) to the Worker's address, `https://familywishlist-lookup.<your-subdomain>.workers.dev/`.

The free plan allows 100,000 requests a day. The account's `workers.dev` subdomain appears in the public page, so pick one under **Workers & Pages → Account details → Subdomain** that you're happy to show.

### **7. Create a Group and invite family**

Create a Group from the menu under your picture → **Manage Groups**. Each Group gets an 8-character invite code; share either the code or the **Copy Link** link (`…/?invite=CODE`). Family members open the link — or enter the code — sign in with Google, pick the name shown to everyone, and they're in.

### **8. Install it as an app**

Nothing to download: the live site installs itself and updates on its own.

- **Android** — open the site in Chrome, then ⋮ → **Add to Home screen** → **Install**.
- **Windows** — open it in Chrome or Edge and click the install icon at the right of the address bar.
- **iPhone** — open it in Safari, then Share → **Add to Home Screen**.

## Architecture

All app code is in [`index.html`](index.html); the script is split into labelled sections.

| Section | Description |
|---|---|
| **State** | Signed-in user, admin flag, the user's Groups, and the current Group's members, wishes, and claims. |
| **Persistence** | Firestore keeps an offline copy of the data in the browser (shared across tabs), so repeat visits open instantly. Signing out clears it. `localStorage` remembers the last Group you viewed; `sessionStorage` holds an invite code across sign-in. None of these are trusted for access. |
| **Screens** | Setup-card modes — *loading*, *config*, *sign in*, *join*, *no Group* — and the main app. |
| **Auth** | Google sign-in popup. On sign-in, checks `admins/{uid}` and starts the Groups listener. |
| **Groups** | Live listener on the Groups you belong to, and per-Group listeners for members, wishes, and claims. |
| **Invites & joining** | Looks up an invite code, shows the join screen, and joins in one batch (member doc + Group membership). Also *Leave this Group*. |
| **Admin** | Create Groups, copy or replace invite codes, remove members, delete Groups. |
| **Profile** | The menu under your picture, and the Profile dialog. Name and picture changes are saved on your member doc in every Group you're in; uploads are centre-cropped to a 160 px JPEG of a few KB. |
| **Rendering** | One panel per person with their wishes, the opened wish, and the list of Groups in the menu. Each person's color comes from the order they joined. |
| **Navigation** | Three tabs (To buy / Wishes / Giving), the person picker, and the priority / available filter chips (one Filter button on phones). |
| **Wish CRUD** | Add, edit, delete, claim, unclaim. The live listeners redraw the page when writes land. |
| **Link autofill** | When a link is pasted, guesses a name from the URL, then asks the Worker for the page title and price. Only fills fields that are empty or were filled by an earlier lookup. |
| **Boot** | Saves `?invite=` from the URL, then starts Firebase — or shows the config screen if [`config.js`](config.js) still has placeholders. |

### Data model

```
admins/{uid}                      # exists = admin; added by hand in the console
users/{uid}                       # { groupId, inviteCode? } — the Group you have open, and the code while joining; private to you
users/{uid}/items/{itemId}        # { name, price, count, priority, link, notes, image, bought, createdAt } — private To buy list
invites/{code}                    # { groupId, groupName, createdAt }
groups/{groupId}                  # { name, createdBy, createdAt, memberUids[] }
  ├── members/{uid}               # { name, photoURL, joinedAt } — photoURL: Google photo, inline JPEG, or null
  └── wishes/{wishId}             # { name, price, count, priority, link, notes, ownerUid, createdAt, moved? } — moved: on the owner's To buy list, kept only for its givers
        └── claims/{uid}          # { qty, claimedAt } — one per giver
```

### Security rules

| Who | Can |
|---|---|
| **Anyone signed in** | Look up an invite code they already have. Join that code's Group under their own user id. |
| **Group members** | Read the Group's members and wishes. Add, edit, and delete their own wishes. Claim other people's wishes, choosing how many, and unclaim them. Change their own display name and profile picture (only to a Google photo or a small JPEG). Leave. |
| **Wish owners** | Don't see claims on their own wishes. Deleting a claimed wish warns "Someone claimed this gift" without saying who. The server doesn't block owners from reading claims, so this relies on the app. |
| **You alone** | Read and change your own *To buy* list. Nobody else can, admins included. Adding to it needs a Group, so strangers' accounts can't store anything. |
| **Admins** | Create and delete Groups, create and replace invite codes, remove members, delete any wish. |

## Features

| Surface | Summary |
|---|---|
| **Setup Screen** | Sign in with Google, or with an email and password (*Create account* the first time, *Forgot password?* for a reset email). Then join from an invite link or code, or (admins) create the first Group. |
| **Header** | The three tabs (along the bottom on a phone), *Add A Wish*, and your picture, which opens a menu with your Groups, *Join With A Code*, (admins) **Manage Groups**, **Profile**, **Settings**, *Leave This Group*, and *Sign Out*. |
| **Profile** | Change the name shown to family; upload a picture, switch back to your Google photo, or remove it to show your initial. Pictures show in the header and next to your name on your panel. |
| **To buy** | Your own private shopping list, the same whichever Group is open. Items have the same details as a wish, link autofill included, plus a *Bought* tick on the picture, with *Undo* for a few seconds. Shows how many are left to buy and what they cost. |
| **Wishes** | A panel in each person's own color, yours first: square pictures filled edge to edge, a name of up to two lines, price, and one to three hearts for priority. Sorted high to low priority, oldest first within each. Press a wish to open it, with its notes, shop link, and everything you can do with it; press the picture there to see all of it. |
| **Add/Edit** | Link first — paste one and the name (and price, when the store publishes it) fill in automatically. Then the name, an approximate price (a number, shown as `$49.99`), how many, priority, notes, and an optional picture address. When editing, *Refresh Picture And Price* checks the store again and asks before changing anything. Doesn't close when you press outside it. |
| **Settings** | Light, dark, or match-this-device appearance, and priority in words next to the hearts. Saved per browser, not per account. |
| **Manage Groups** | Admin-only. Create Groups, see each one's invite code and members, and manage them. |

### Wishes

| Element | Behaviour |
|---|---|
| **Filter chips** | Available (on by default, called To buy or To give on the other tabs) and one priority can be on together; click again to turn off, or All to clear both. Combine with the person picker, which shows everyone, just you, or one person. Available also keeps anything you're giving. *Received* shows wishes with anything received. Fully received wishes also appear at the end of All, and are left out of every other list and count. |
| **Your own wishes** | *Received*, *Edit*, and *Delete*. Never shows whether anyone has claimed it, until you go to delete it. An unclaimed wish of your own is deleted at once, with *Undo* for a few seconds; any other asks first, because its claim can't be put back. *Received* marks a single wish straight away, or asks how many for a wish with a larger count, and lowers what the card says is still wanted. *Not received* or a lower number brings it back. |
| **Other people's wishes** | Pick how many and *I'll Give This*; change the number or press *Changed My Mind* later. Several people can share a wish, and it says how many are left (owners always see their full count). A gift badge marks the ones you're giving, and they get a *Bought* tick that only you see. With *All* on, a wish someone else is giving is dimmed. **Giving** totals your gifts and how many are left to buy. |
| **Move** | On your own panel in *Wishes* and *To buy*: tick several, or none to take every one showing, and move them to the other list. The priority filters narrow what shows. A wish someone is already giving stays visible to them alone, with a note that the owner may buy it themselves. The owner isn't told, and moving it back restores it with its claim. Received wishes and bought items stay where they are. |
| **Motion** | Wishes travel to their new place, tabs slide in, and a wish opens out of its picture. Nothing moves when the device is set to reduce motion. |
| **Live updates** | Changes from anyone in the Group appear within a second or two, no reload needed. |

### Manage Groups

| Element | Behaviour |
|---|---|
| **Create** | New Group with you as its first member and a fresh invite code. |
| **Invite** | *Copy link* · *Copy code* · *New code* — replacing a code stops the old one and its links from working; people already in the Group stay. |
| **Members** | Click × to remove someone. Their wishes in that Group are deleted, and the invite code is replaced so they can't rejoin with it. |
| **Clear claims** | Makes everything in a Group unclaimed again, for next year. Wishes stay. |
| **Export backup** | Saves every Group's members and wishes, with image addresses and how many were received, to a JSON file. Claims are left out, so it can't spoil a surprise. |
| **Delete Group** | Deletes the Group, its members, wishes, claims, and invite code. |

## Testing the rules

Needs Node.js and Java. Runs on a local copy of Firestore and never touches the real one:

```bash
cd tests
npm install
npm test
```

## Publishing the rules

Merging a change to [`firestore.rules`](firestore.rules) into `main` publishes it: [a workflow](.github/workflows/publish-rules.yml) runs the tests above, then uploads the rules. **Actions → Publish Firestore rules → Run workflow** publishes them again. A page change that needs new rules should be merged after them.

No key is stored. In the Google Cloud project, the Workload Identity pool `github` trusts only that workflow on this repository's `main`. It lets the workflow act as the service account `rules-publisher`, whose one role, `Firestore Rules Publisher`, can only read and publish rules. Deleting the pool turns this off. In a copy of this repository, set up your own or publish by hand (Setup step 2).

## Limitations

| Area | Notes |
|---|---|
| **Invite codes** | Codes don't expire. Anyone holding a code can join until you replace it with *New code*. |
| **Admins** | Added by hand in the Firebase console (Setup step 5). There is no in-app admin management. |
| **Sign-in in app browsers** | Google blocks sign-in inside some in-app browsers (e.g. links opened from Messenger or Instagram). Open the link in Chrome or Safari instead, or use email sign-in. |
| **Email accounts** | Email addresses aren't verified, so anyone can make an account with any address. They still need an invite code to see anything. |
| **Phones** | Below 800 px wide the tabs sit along the bottom, and the filters sit behind one Filter button that says what is on. |
| **Deletes** | Removing a member or deleting a Group runs from the admin's browser in batches. If it's interrupted, run it again to finish. |
| **To buy** | Opens inside a Group, so you need to be in one. Not part of **Export backup**. Whoever owns the Firebase project can see the lists in its console. |
| **Surprise** | Enforced by the app, not the server: a family member with technical skills could read claims on their own wishes, including whether a gift was bought. Whoever owns the Firebase project can also see every claim in the console. |
| **Link lookup** | The Worker only checks that a request says it comes from the app, which a script can fake. That could use up the free daily requests, and then autofill and pictures stop until the next day; wishes still work. |
| **Shared computers** | Signing out clears what the browser saved. Closing the page without signing out doesn't. |
| **Images** | Filled in only where the Worker can read the store; otherwise paste an image address by hand. Images load through the Worker, which serves only the app's own pages. |
| **Removed gifts** | If a wish you're giving is deleted, you get a notice, but only in a browser that had already seen your claim. |
| **Backups** | Firebase's free plan has no automatic backups; use **Export backup**. |
| **Count** | Rules cap each giver at the wish's count but can't add up givers. The app rechecks before saving, so only near-simultaneous claims can go over. If an owner lowers a count, existing claims stay and can still be marked Bought, but can't be raised past the new count. |
| **Price** | US dollars only — the field takes a number and the app adds the `$`. No sorting by price. |
| **Link autofill** | Best effort. Works on Amazon, LEGO, and most Shopify-style shops; Walmart, Etsy, Best Buy, and REI block it, and then the name is guessed from the URL and the price is left blank. Prices are dollars only. Results are cached for 6 hours, so a price can lag a recent change. |

## Authors

| Name | Role |
|---|---|
| [@Pekkapost](https://github.com/Pekkapost) | Author |
