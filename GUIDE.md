# ELMNTL Hub: guide

Timeline, monthly reports, roles and studio earnings. Runs on your own PC, in the browser.

## Start

Open `ELMNTL Hub Server.exe` ([newest version](https://github.com/contactilliahowl-lang/elmntl-hub/releases/latest/download/ELMNTL-Hub-Server.exe)). It has everything inside. Keep it in a folder of its own: it puts `data` (your studio) and `runtime` (its unpacked program) next to itself.

From then on Windows search finds two things. **ELMNTL Hub** opens the app in its own window and starts the server if needed. **ELMNTL Hub Server** opens the server window. Switch off **In Windows search** there to remove both.

- **Open Hub** opens the app in the browser. The first time, that button creates the owner account.
- **Let the team connect from the same network** lets people in the office in, at the address shown. The connection is not encrypted, so use it only on a network you trust. If Windows asks about Node.js, allow private networks only.
- **Let the team connect from anywhere** gives you a secure web address (see below).
- **Update to V...** appears when there is a new version. Your data stays, and a copy is made first if its format changes.
- **Members** shows who is online and can remove someone. **Backups** makes one on the spot.
- Closing the window keeps the server running. Its icon is by the clock; **Quit server** stops it.

`start.bat` and `start-for-team.bat` still start the same app and data without the panel. They need Node.js 24 or newer. Use one way at a time.

To use another port, quit the server and change `port` in `data/hub.json`.

## The address from anywhere

It uses [Tailscale](https://tailscale.com) Funnel, which is free. Only the PC with the server needs it; teammates just open the address. No router settings are changed.

1. Install Tailscale on this PC and sign in.
2. In the server window, switch on **Let the team connect from anywhere**. Tailscale asks once to allow it: press **Allow it**.
3. Copy the address, `https://elmntl-hub....ts.net`, and send it to the team. The first time it can take 10 minutes to work.

The PC has to be on and awake. Anyone with the address can open the sign-in page, so use strong passwords. Wrong passwords are limited.

Teammates can press **Install app** in Settings (Chrome, Edge and similar browsers). The Hub then opens in its own window and is in their Windows search too.

## Telegram messages

The Hub can send someone a Telegram message when they are tagged in a project, in its text or in a comment. Tags in meetings, client pages, reports and Earnings only show at the bell.

1. In Telegram, write `/newbot` to [@BotFather](https://t.me/BotFather) and choose a name. It answers with a token.
2. In the Hub, an owner opens **Settings**, **Account**, presses **Set up** at **Telegram bot** and pastes the token. The Hub gives the bot its picture and description.
3. Everyone opens **Settings**, **Account**, presses **Connect Telegram** and then **Start** in the bot. Or an owner writes someone's Telegram name in **Settings**, **Team**, and that person only has to open the bot and press **Start**. Telegram lets no bot write to someone who never did.

A tag in a text is sent about 30 seconds after the person stops typing, a comment at once. There is no message for tagging yourself, for a tag that was taken out before, or for one that was already seen in the Hub. **Open in Hub** in the message needs **Let the team connect from anywhere**. The toggle in Account pauses the messages.

There is nothing to look after: the bot works while the Hub runs. What could not be sent waits for up to a day. When the token is changed in BotFather, paste the new one with **New token**. The words that are sent go through Telegram.

## Your data

Everything is in the `data` folder:

- `data/studio.db` is the whole database.
- `data/backups` gets one copy per day the app runs, and keeps the last 14. Backups made by hand are kept until you delete them. Copy this folder to another disk now and then.
- `data/telegram.json` has the token of the Telegram bot. It is in no backup, so keep it to yourself.

To restore, stop the app and replace `studio.db` with a backup renamed to `studio.db`.

## How the rules work

- A project appears in the report of its Task Lead and of everyone under Makers, in every month it runs. Being on a sub-item counts too.
- Price = hours x that month's rate. A new rate applies from the month you set it, onward.
- Marking a month as paid locks its hours, rate and payment method. An owner can unlock it.
- In Earnings a click on a project opens its calculation, and right-click offers **View project** too. A project without a calculation gets one. When it already has a budget, hours or costs written by hand, those stay until you press **Bind calculations to this project**.
- **Balance**, at the bottom of Earnings, is the profit of every month in the list added up, starting from January 2027.
- A subscription counts once it has a start date. The studio's count in Earnings. The ones at **Personal subscriptions** are seen only by the person who added them and count nowhere.
- On the timeline a bar is filled up to today in the color of its stage. Done is full, frozen is filled without the bright edge, and not started stays empty.
- The star at the top of a project puts it in your sidebar, with its sub-items under it. Everyone has their own stars.
- A deleted project goes to the **Trash**, at the bottom of the timeline, and can be restored for 30 days. Until then it counts nowhere. Only owners can delete it for good sooner, one by one or everything with **Clean all**.
- On the timeline, drag a project by its name to move it up or down. A project goes with its sub-items, and sub-items move within their project. The order is the same for everyone, and only leads, managers and owners can change it. Projects nobody moved go by start date, and new ones come last once someone has moved one.
- A client with projects is one big project on the timeline, with those projects inside. It is as long as they are, and its color comes from their stages. Drag its edges to make it longer; right-click and **Fit to its projects** undoes that. A click on it opens the client.
- The logo opens a menu with the studio and its **clients**. Choosing a client changes the whole menu to that client's own place: a main page with a cover, a text and **Quick Links**, then meeting notes, monthly reports, projects, links, and pages. Leads, managers and owners can add and change things there, members can look. A client's projects stay on the timeline too. A project's client is chosen in the project, or with the plus at **Projects** there. A meeting is a page with text, to-dos, photos, comments and tags, like a project, with the hours it took. Those hours are only for you and the client, and count nowhere in reports or Earnings. A deleted client goes to the Trash with its pages, links, meetings and reports. Its projects stay.
- **Pages** of a client can hold more pages, as deep as you like. Make one with the plus next to **Pages**, with **New page**, or by typing `/page` in a text, which puts it on that line. Drag them in the list to change the order, or right-click one to move it into another page, hide it from the client or delete it. A deleted page takes the ones inside it to the Trash.
- Click the letter on a client's main page to upload a picture or pick an icon. It shows everywhere that client does, also on the page you share with them. The client's main color comes from the picture. The colors in the same box change it, or the color of the icon that is there, without picking the icon again.
- **Add Meet link** next to a client's name keeps one Google Meet link for all calls with them. The button is also on **Meeting notes**, and the client sees it with their link. The pencil next to it changes or removes it.
- **Monthly reports** of a client has a row for every month its projects count in, also a coming one, and for months with hours, meetings, costs or a written report. **New month** opens any other. For leads, managers and owners a month opens as an invoice, like "Client - December 2026": every project with its own price, and the total. A project that is paid monthly is in each month it runs, with a calculation of its own for that month, so one month never changes another. A project that is paid once is in the month it ends, and only there. When you move its end to another month, the numbers of its calculation go along, except what is already paid. **Other work** is for hours that belong to none of the projects. In Earnings the invoice is one row, and the arrow shows what is inside. Its status and payment method are for the whole invoice. **Report** opens the page to write what was done, with the total under the text.
- **Share view only** on a client's main page makes a view-only link for that client. Whoever has it can look without an account. They see the main page, the pages, links, meetings, and the name, dates and status of the projects and their sub-items, with a timeline of them. The one thing they can do is add files to **Provided assets**. **Client view**, the toggle at the top of the main page, shows the hub exactly like that, also while the link is off. Leads, managers and owners have it. Turn it off to go on editing. The client never sees comments, people, money, or what is inside a project. A monthly report stays hidden until you choose at **Client sees** to show its text, or its text and the hours of each project. The archive is left out too. Right-click a link, page, meeting or project and choose **Hide from the client** to keep it for the team. A hidden page hides the ones inside it too. What is written on a page or in a meeting shows there right away, so hide it first when it is not meant for the client. **Turn the link off** stops it at once, and turning it on again makes another link.
- **Share view only** at the top of a project makes a link to just that project, for someone without an account. The link for your team is **Copy link** in the **…** menu. They see its name, status, dates and text with the to-dos, and can't change anything. **Assets and export drive** in the same box shows or hides those, and **Hide from the client** in the menu of one asset keeps only that one for the team. People, comments, sub-items and money are never shown. The link stops when you turn it off, delete the project or hide it from the client.
- **Provided assets** next to a client's main page holds the files you and the client give each other. Drop files anywhere on the page or choose them, or paste a link in the same box, for something that is too big or already online. Leads, managers and owners can add files up to 1 GB, and the client can add files up to 500 MB each, 5 GB and 500 files in all, but no programs. The client can delete only what they added in the same browser. Right-click a file to rename it or **Hide from the client**. The files are on the studio's computer. The **Activity log** under them says who added or deleted what; click its name to fold it away. **Share view only** has two choices: whether the client can add files, and whether they see the log.
- **Projects & roadmap** of a client starts with the **Project roadmap**: its projects as on the timeline, with all sub-items opened. The list of projects is under it. The client sees the same, without people.
- **Edit link** in the menu of a link, on a client's Links or in a project's Assets, changes its address. Its name stays.
- Right-click a project on the timeline, on its name or its bar, for its status, star, link, archive and Trash.
- After a change of status or dates, a move, an archive or a delete, **Undo** shows for a few seconds. Only the last change can be undone.
- The timeline keeps your zoom, hidden stages and **Only mine** in this browser.
- **Calculator** works out a client's price: everyone's hours x their sell price. That price comes from what the studio pays the person and the margin, unless someone types another one. A client from the EU or USA pays it times the market's number. Rush and extra costs come on top. What is left after people and taxes is what the studio keeps. Extra costs are passed on to the client as they are, without taxes. An owner sets the margin and the rest at **Defaults**. With **Client budget** it works the other way: type what the client can pay and it fills in the hours, about 9 to 20 for each helper, fewer when the budget is small, and the rest for the person chosen there. The budget is what the client pays, also before there are any hours. A budget someone typed is purple and stays until it is cleared. One that nobody typed, for example after rolling the cube without one, follows the hours. With more hours than that the price stays, and what it should cost is shown under it. When it doesn't cover what everyone usually gets, the studio keeps nothing: the others are paid as always and the owner gets what is left. In the owner's report that is an amount instead of hours. The cube gives another mix for the same money. Hours someone types while there is a budget turn purple and the cube leaves them, until they are cleared. The round arrow clears the budget, helpers and hours. **Choose a project** at the top connects it to a project. In the list a calculation is then under the month that project counts in, the same as in Earnings, and without a project under the month it was made. When an owner then presses **Bind calculations to this project**, everyone's hours go into their reports, and the client price, taxes and extra costs into Earnings, in the month that project counts. After that every change an owner makes goes there too, and a green text says so. What is already paid, or was corrected by hand there, stays. **Delete numbers** in the ... menu takes back what a calculation put into reports and Earnings, and removes it from the list. The project stays. The percentage at **Studio keeps** can be typed: with a client budget the rest goes to an owner, as an amount in their report, and without one it sets the client's price, also when the hours change later. Clear it to go back. **Left per hour** is what stays for that person once helpers, costs and taxes are paid. What the studio pays people, the margin and what it keeps are shown only to owners.
- Profit = budget - cost - extra costs. Cost is what people earned, and the taxes when the project has a calculation. A project counts in the period it ends.

| | Member | Lead, Manager | Owner |
|---|---|---|---|
| See the timeline and own report | yes | yes | yes |
| Edit, delete and restore projects | | yes | yes |
| Keep a private list of own subscriptions | yes | yes | yes |
| Add and change clients, share them or a project with a link | | yes | yes |
| Comment on projects, tag people, tick to-dos | yes | yes | yes |
| Calculate prices, change presets | | yes | yes |
| See and set budgets, set the calculator's defaults | | | yes |
| Edit members' hours, rates, extras | | yes | yes |
| Edit managers' and owners' reports | | | yes |
| Add members to the team | | yes | yes |
| Mark as paid, earnings, change roles and passwords | | | yes |

**Settings**, at the bottom of the menu, has your name, your color and your password. The team is there too, for leads, managers and owners: who is here, their role and when they were last active. Owners change a role in the list, and the rate and password in the **…** menu. **Add person** makes a password by itself and gives you the sign-in details to send.

## Writing in projects

- **@** tags a person or a project, in the text and in comments. The person gets a red number on the bell next to the logo, which opens **Mentions**, and in projects a Telegram message when they connected it. Tagging never adds anyone to Makers. In reports and earnings, only people who can open that page can be tagged.
- **/** opens the menu: headings, lists, note box, foldable section, divider, today's date, photos.
- **Tab** puts a point inside the one above, **Shift+Tab** takes it out.
- **Alt+Up / Alt+Down** moves a line, or drag it by the dots on its left. The points inside it come along.
- `**bold**`, `~~crossed out~~`, `__italic__` and `` `code` `` change while you type. `---` makes a divider.
- Press **`** (the key left of 1) to come back to the studio's timeline from anywhere. It does nothing while you type.
- Select text for colors and highlight. **Ctrl+Shift+H** marks it yellow.
- Paste a brief with lists and press **Make to-dos?** to turn them into to-dos.
- In a foldable section, Enter stays inside and Enter on an empty line leaves it. Folding only changes your own view.

## Move to a server

1. Stop the app and copy this folder, including `data`, to the server. Install Node.js 24 or newer there.
2. Run `node server/index.js` as a service, with `SECURE_COOKIES=1`.
3. Put a web server with HTTPS (Caddy or nginx, for example) in front, passing traffic to `127.0.0.1:4600`. Do not expose port 4600 itself.

Settings, all optional: `PORT` (4600), `HOST` (127.0.0.1), `DATA_DIR` (`data`), `SECURE_COOKIES` (use 1 with HTTPS), `SETUP_CODE` (first start only).

Files uploaded to projects are in `data/files`. The backups do not include them, so copy the whole `data` folder to keep everything.

## Dev build and public build

- `dev.ps1` builds the code in this folder and opens it as **ELMNTL Hub DEV** on port 4601, with a copy of the studio in `dev`. It never updates itself and is never public. `-Fresh` takes a new copy.
- `release.ps1 -Version 1.2.1 -Notes "What changed"` publishes a version on GitHub. Running Hubs offer it within 10 minutes. A big update (the middle number goes up, or how things are stored changes) is first tried on a copy of the studio, and is not published when something that was already there does not open or has other numbers. `node check-update.mjs` does that by hand. Updates are signed with a key in the user's folder (`.elmntl-hub-release-key.pem`): keep a copy of it somewhere safe, because without it no running Hub accepts an update.

The app is in `server` and `public`, the server window in `panel`. Building needs Node.js 24+, Rust (GNU toolchain) and the GitHub CLI for releases.

## Tests

`npm test`
