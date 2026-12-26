import { DatabaseSync } from 'node:sqlite';
import { notesToBody } from './card.js';
import { splitLines } from './quotes.js';

// Money is stored in cents and hours in hundredths, so sums never drift.
const SCHEMA = `
CREATE TABLE IF NOT EXISTS users (
  id INTEGER PRIMARY KEY,
  name TEXT NOT NULL,
  login TEXT NOT NULL UNIQUE COLLATE NOCASE,
  password TEXT NOT NULL,
  role TEXT NOT NULL CHECK (role IN ('member','manager','owner')),
  payment TEXT NOT NULL DEFAULT '',
  active INTEGER NOT NULL DEFAULT 1
);
CREATE TABLE IF NOT EXISTS sessions (
  token_hash TEXT PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  expires INTEGER NOT NULL
);
-- A rate applies from its month onward, until a later row replaces it.
CREATE TABLE IF NOT EXISTS rates (
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  from_month TEXT NOT NULL,
  cents INTEGER NOT NULL CHECK (cents >= 0),
  PRIMARY KEY (user_id, from_month)
);
CREATE TABLE IF NOT EXISTS projects (
  id INTEGER PRIMARY KEY,
  parent_id INTEGER REFERENCES projects(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  stage TEXT NOT NULL CHECK (stage IN ('not_started','in_progress','in_review','done','frozen')),
  start TEXT NOT NULL,
  end TEXT NOT NULL,
  budget INTEGER NOT NULL DEFAULT 0,
  notes TEXT NOT NULL DEFAULT '',
  CHECK (end >= start)
);
CREATE TABLE IF NOT EXISTS project_members (
  project_id INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  PRIMARY KEY (project_id, user_id)
);
CREATE TABLE IF NOT EXISTS hours (
  user_id INTEGER NOT NULL REFERENCES users(id),
  month TEXT NOT NULL,
  project_id INTEGER NOT NULL REFERENCES projects(id),
  hundredths INTEGER NOT NULL CHECK (hundredths > 0),
  PRIMARY KEY (user_id, month, project_id)
);
-- A row here means the month is paid and locked, with rate and payment details as they were.
CREATE TABLE IF NOT EXISTS paid_months (
  user_id INTEGER NOT NULL REFERENCES users(id),
  month TEXT NOT NULL,
  rate INTEGER NOT NULL,
  payment TEXT NOT NULL,
  paid_at TEXT NOT NULL,
  PRIMARY KEY (user_id, month)
);
-- user_id set: extra line in that person's report. user_id empty: a studio cost.
CREATE TABLE IF NOT EXISTS costs (
  id INTEGER PRIMARY KEY,
  user_id INTEGER REFERENCES users(id),
  project_id INTEGER REFERENCES projects(id),
  month TEXT NOT NULL,
  label TEXT NOT NULL,
  cents INTEGER NOT NULL CHECK (cents > 0)
);
`;

// Version 2: the project card. The old notes become the page text.
const CARD = `
ALTER TABLE projects ADD COLUMN icon TEXT NOT NULL DEFAULT '';
ALTER TABLE projects ADD COLUMN type TEXT NOT NULL DEFAULT '[]';
ALTER TABLE projects ADD COLUMN lead_id INTEGER REFERENCES users(id);
ALTER TABLE projects ADD COLUMN body TEXT NOT NULL DEFAULT '[]';
ALTER TABLE projects ADD COLUMN body_rev INTEGER NOT NULL DEFAULT 0;
CREATE TABLE project_blocks (
  blocker_id INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  blocked_id INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  PRIMARY KEY (blocker_id, blocked_id)
);
CREATE TABLE comments (
  id INTEGER PRIMARY KEY,
  project_id INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  user_id INTEGER NOT NULL REFERENCES users(id),
  text TEXT NOT NULL,
  created_at TEXT NOT NULL
);
-- A link (url) or an uploaded file (its name in data/files).
CREATE TABLE assets (
  id INTEGER PRIMARY KEY,
  project_id INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  url TEXT,
  file TEXT,
  bytes INTEGER
);
CREATE TABLE favorites (
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  project_id INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  PRIMARY KEY (user_id, project_id)
);
`;

// Version 3: reports as a list of months with tasks. A task can have a price of its own, a note, or no price yet.
const REPORTS = `
CREATE TABLE report_lines (
  user_id INTEGER NOT NULL REFERENCES users(id),
  month TEXT NOT NULL,
  project_id INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  cents INTEGER CHECK (cents > 0), -- empty: hours times rate
  note TEXT NOT NULL DEFAULT '',
  PRIMARY KEY (user_id, month, project_id)
);
CREATE TABLE report_months (
  user_id INTEGER NOT NULL REFERENCES users(id),
  month TEXT NOT NULL,
  PRIMARY KEY (user_id, month)
);
CREATE TABLE report_comments (
  id INTEGER PRIMARY KEY,
  report_user INTEGER NOT NULL REFERENCES users(id),
  month TEXT NOT NULL,
  user_id INTEGER NOT NULL REFERENCES users(id),
  text TEXT NOT NULL,
  created_at TEXT NOT NULL
);
CREATE TABLE costs_new (
  id INTEGER PRIMARY KEY,
  user_id INTEGER REFERENCES users(id),
  project_id INTEGER REFERENCES projects(id),
  month TEXT NOT NULL,
  label TEXT NOT NULL,
  cents INTEGER NOT NULL CHECK (cents >= 0),
  note TEXT NOT NULL DEFAULT ''
);
INSERT INTO costs_new (id, user_id, project_id, month, label, cents) SELECT id, user_id, project_id, month, label, cents FROM costs;
DROP TABLE costs;
ALTER TABLE costs_new RENAME TO costs;
`;

// Version 4: every line of a report has its own status.
const STATUS = "TEXT NOT NULL DEFAULT 'not_paid' CHECK (status IN ('not_paid','waiting','paid'))";
const LINE_STATUS = `
ALTER TABLE report_lines ADD COLUMN status ${STATUS};
ALTER TABLE costs ADD COLUMN status ${STATUS};
`;

// Version 5: studio earnings by month. Kept apart from projects, because only owners may see it.
const EARNINGS = `
CREATE TABLE project_money (
  project_id INTEGER PRIMARY KEY REFERENCES projects(id) ON DELETE CASCADE,
  method TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'unfinished' CHECK (status IN ('unfinished','waiting','paid'))
);
CREATE TABLE earning_months (month TEXT PRIMARY KEY);
CREATE TABLE earning_comments (
  id INTEGER PRIMARY KEY,
  month TEXT NOT NULL,
  user_id INTEGER NOT NULL REFERENCES users(id),
  text TEXT NOT NULL,
  created_at TEXT NOT NULL
);
`;

// Version 6: clients that pay every month. A budget here counts from its month on, before that it is the project's own.
const MONTHLY = `
ALTER TABLE project_money ADD COLUMN monthly INTEGER NOT NULL DEFAULT 0;
CREATE TABLE project_months (
  project_id INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  month TEXT NOT NULL,
  budget INTEGER,
  status TEXT NOT NULL DEFAULT 'unfinished' CHECK (status IN ('unfinished','waiting','paid')),
  PRIMARY KEY (project_id, month)
);
`;

// Version 8: what the studio pays every month. A price counts from its month until the next one, the first also before that.
const SUBSCRIPTIONS = `
CREATE TABLE subscriptions (
  id INTEGER PRIMARY KEY,
  name TEXT NOT NULL DEFAULT '',
  start TEXT NOT NULL,
  end TEXT,
  CHECK (end IS NULL OR end >= start)
);
CREATE TABLE subscription_prices (
  subscription_id INTEGER NOT NULL REFERENCES subscriptions(id) ON DELETE CASCADE,
  from_month TEXT NOT NULL,
  cents INTEGER NOT NULL CHECK (cents >= 0),
  PRIMARY KEY (subscription_id, from_month)
);
`;

const VERSION = 33; // the newest one below

// beforeUpgrade gets a function that writes a copy of the database as it was.
export function openDb(file, { beforeUpgrade } = {}) {
  const db = new DatabaseSync(file);
  db.exec('PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 3000;');
  const existing = !!db.prepare("SELECT 1 FROM sqlite_master WHERE name='users'").get();
  const version = db.prepare('PRAGMA user_version').get().user_version;
  if (existing && version < VERSION) beforeUpgrade?.((target) => db.prepare('VACUUM INTO ?').run(target));
  db.exec(SCHEMA);
  // Changes made after the first release. Each one runs once per database.
  if (version < 1) {
    db.exec('BEGIN; ALTER TABLE users ADD COLUMN last_seen INTEGER NOT NULL DEFAULT 0; PRAGMA user_version = 1; COMMIT;');
  }
  if (version < 2) {
    db.exec('BEGIN');
    try {
      db.exec(CARD);
      const put = db.prepare('UPDATE projects SET body=? WHERE id=?');
      for (const p of db.prepare("SELECT id, notes FROM projects WHERE notes<>''").all()) put.run(JSON.stringify(notesToBody(p.notes)), p.id);
      db.exec('PRAGMA user_version = 2; COMMIT');
    } catch (e) {
      db.exec('ROLLBACK');
      throw e;
    }
  }
  if (version < 3) {
    db.exec('BEGIN');
    try {
      db.exec(REPORTS);
      db.exec('PRAGMA user_version = 3; COMMIT');
    } catch (e) {
      db.exec('ROLLBACK');
      throw e;
    }
  }
  if (version < 4) {
    db.exec('BEGIN');
    try {
      db.exec(LINE_STATUS);
      db.exec('PRAGMA user_version = 4; COMMIT');
    } catch (e) {
      db.exec('ROLLBACK');
      throw e;
    }
  }
  if (version < 5) {
    db.exec('BEGIN');
    try {
      db.exec(EARNINGS);
      db.exec('PRAGMA user_version = 5; COMMIT');
    } catch (e) {
      db.exec('ROLLBACK');
      throw e;
    }
  }
  if (version < 6) {
    db.exec('BEGIN');
    try {
      db.exec(MONTHLY);
      db.exec('PRAGMA user_version = 6; COMMIT');
    } catch (e) {
      db.exec('ROLLBACK');
      throw e;
    }
  }
  // Version 7: archived projects. Only whole projects have it; their sub-items go along.
  if (version < 7) {
    db.exec('BEGIN; ALTER TABLE projects ADD COLUMN archived INTEGER NOT NULL DEFAULT 0; PRAGMA user_version = 7; COMMIT;');
  }
  if (version < 8) {
    db.exec('BEGIN');
    try {
      db.exec(SUBSCRIPTIONS);
      db.exec('PRAGMA user_version = 8; COMMIT');
    } catch (e) {
      db.exec('ROLLBACK');
      throw e;
    }
  }
  // Version 9: photos in the page text are kept like assets, but not listed under Assets.
  if (version < 9) db.exec('BEGIN; ALTER TABLE assets ADD COLUMN photo INTEGER NOT NULL DEFAULT 0; PRAGMA user_version = 9; COMMIT;');
  // Version 10: the day of the month a subscription renews on. NULL until someone chooses it.
  if (version < 10) db.exec('BEGIN; ALTER TABLE subscriptions ADD COLUMN day INTEGER; PRAGMA user_version = 10; COMMIT;');
  // Version 11: how many months there are between a subscription's payments.
  if (version < 11) db.exec('BEGIN; ALTER TABLE subscriptions ADD COLUMN every INTEGER NOT NULL DEFAULT 1; PRAGMA user_version = 11; COMMIT;');
  // Version 12: the link to the drive folder with the final exports.
  if (version < 12) db.exec("BEGIN; ALTER TABLE projects ADD COLUMN master TEXT NOT NULL DEFAULT ''; PRAGMA user_version = 12; COMMIT;");
  // Version 13: renewal dates people chose themselves, and the day each one was chosen.
  if (version < 13) {
    db.exec(`BEGIN;
      CREATE TABLE subscription_renewals (
        subscription_id INTEGER NOT NULL REFERENCES subscriptions(id) ON DELETE CASCADE,
        set_on TEXT NOT NULL,
        date TEXT NOT NULL,
        PRIMARY KEY (subscription_id, set_on)
      );
      PRAGMA user_version = 13; COMMIT;`);
  }
  // Version 14: the role "lead". SQLite can't change the list of roles in place, so the table is made anew
  // the way its manual says. The other tables point at people by id and stay as they are.
  if (version < 14) {
    db.exec('PRAGMA foreign_keys = OFF; BEGIN');
    try {
      db.exec(`
        CREATE TABLE users_new (
          id INTEGER PRIMARY KEY,
          name TEXT NOT NULL,
          login TEXT NOT NULL UNIQUE COLLATE NOCASE,
          password TEXT NOT NULL,
          role TEXT NOT NULL CHECK (role IN ('member','lead','manager','owner')),
          payment TEXT NOT NULL DEFAULT '',
          active INTEGER NOT NULL DEFAULT 1,
          last_seen INTEGER NOT NULL DEFAULT 0
        );
        INSERT INTO users_new (id, name, login, password, role, payment, active, last_seen)
          SELECT id, name, login, password, role, payment, active, last_seen FROM users;
        DROP TABLE users;
        ALTER TABLE users_new RENAME TO users;`);
      if (db.prepare('PRAGMA foreign_key_check').get()) throw new Error('The upgrade would have broken links between tables.');
      db.exec('PRAGMA user_version = 14; COMMIT');
    } catch (e) {
      db.exec('ROLLBACK');
      throw e;
    } finally { db.exec('PRAGMA foreign_keys = ON'); }
  }
  // Version 15: who was tagged where. place is the address after #/, source the text or the comment it is in.
  if (version < 15) {
    db.exec(`BEGIN;
      CREATE TABLE mentions (
        id INTEGER PRIMARY KEY,
        user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        by_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        project_id INTEGER REFERENCES projects(id) ON DELETE CASCADE,
        place TEXT NOT NULL,
        source TEXT NOT NULL,
        text TEXT NOT NULL,
        created_at TEXT NOT NULL,
        seen INTEGER NOT NULL DEFAULT 0
      );
      CREATE INDEX mentions_user ON mentions(user_id, seen);
      PRAGMA user_version = 15; COMMIT;`);
  }
  // Version 16: people's own subscriptions. user_id is whose it is, NULL for the studio's.
  if (version < 16) db.exec('BEGIN; ALTER TABLE subscriptions ADD COLUMN user_id INTEGER REFERENCES users(id) ON DELETE CASCADE; PRAGMA user_version = 16; COMMIT;');
  // Version 17: the color a person chose for themselves, like #3e8ef7. Empty until then.
  if (version < 17) db.exec("BEGIN; ALTER TABLE users ADD COLUMN color TEXT NOT NULL DEFAULT ''; PRAGMA user_version = 17; COMMIT;");
  // Version 18: the Trash. trashed is when a project was deleted and trashed_by who did it, both empty for all others.
  if (version < 18) {
    db.exec(`BEGIN;
      ALTER TABLE projects ADD COLUMN trashed TEXT;
      ALTER TABLE projects ADD COLUMN trashed_by INTEGER REFERENCES users(id);
      PRAGMA user_version = 18; COMMIT;`);
  }
  // Version 19: the price calculator. data is a calculation as in quotes.js. A preset is one that new ones are copied from.
  if (version < 19) {
    db.exec('BEGIN');
    try {
      db.exec(`
        CREATE TABLE quotes (
          id INTEGER PRIMARY KEY,
          name TEXT NOT NULL,
          preset INTEGER NOT NULL DEFAULT 0,
          data TEXT NOT NULL,
          rev INTEGER NOT NULL DEFAULT 0,
          project_id INTEGER REFERENCES projects(id) ON DELETE SET NULL,
          by_id INTEGER REFERENCES users(id),
          created_at TEXT NOT NULL
        );
        CREATE TABLE quote_defaults (id INTEGER PRIMARY KEY CHECK (id=1), data TEXT NOT NULL);`);
      db.exec('PRAGMA user_version = 19; COMMIT');
    } catch (e) {
      db.exec('ROLLBACK');
      throw e;
    }
  }
  // Version 20: the calculator lists people and tasks apart, and people have a sell price. Older percentages mean nothing now, except rush.
  if (version < 20) {
    db.exec('BEGIN');
    try {
      for (const { id, data } of db.prepare('SELECT id, data FROM quotes').all()) {
        db.prepare('UPDATE quotes SET data=? WHERE id=?').run(JSON.stringify(splitLines(JSON.parse(data))), id);
      }
      for (const { data } of db.prepare('SELECT data FROM quote_defaults').all()) {
        db.prepare('UPDATE quote_defaults SET data=?').run(JSON.stringify({ rush: JSON.parse(data).rush }));
      }
      db.exec('PRAGMA user_version = 20; COMMIT');
    } catch (e) {
      db.exec('ROLLBACK');
      throw e;
    }
  }
  // Version 21: what a calculation put into its project, as in send.js. Empty until it did.
  if (version < 21) db.exec('BEGIN; ALTER TABLE quotes ADD COLUMN sent TEXT; PRAGMA user_version = 21; COMMIT;');
  // Version 22: which part of a project's price goes to taxes, in percent. Known for those that have a calculation's numbers.
  if (version < 22) {
    db.exec('BEGIN');
    try {
      db.exec('ALTER TABLE project_money ADD COLUMN tax REAL NOT NULL DEFAULT 0');
      for (const q of db.prepare('SELECT id, project_id, data, sent FROM quotes WHERE project_id IS NOT NULL AND sent IS NOT NULL').all()) {
        const sent = JSON.parse(q.sent);
        const tax = JSON.parse(q.data).tax ?? 0;
        if (sent.project_id !== q.project_id || sent.price === null) continue;
        db.prepare('INSERT INTO project_money (project_id, tax) VALUES (?,?) ON CONFLICT (project_id) DO UPDATE SET tax=excluded.tax').run(q.project_id, tax);
        db.prepare('UPDATE quotes SET sent=? WHERE id=?').run(JSON.stringify({ ...sent, tax }), q.id);
      }
      db.exec('PRAGMA user_version = 22; COMMIT');
    } catch (e) {
      db.exec('ROLLBACK');
      throw e;
    }
  }
  // Version 23: the calculator comes without presets. The ones that came with the app are those nobody made.
  if (version < 23) db.exec('BEGIN; DELETE FROM quotes WHERE preset=1 AND by_id IS NULL; PRAGMA user_version = 23; COMMIT;');
  // Version 24: the place someone dragged a project to on the timeline. Without one it goes by its start date, after those that have one.
  if (version < 24) db.exec('BEGIN; ALTER TABLE projects ADD COLUMN place INTEGER; PRAGMA user_version = 24; COMMIT;');
  // Version 25: clients, and meetings with them. They are pages like a project is, so they are kept in the same table.
  // client_id is whose a project or a meeting is. share is the key of the link a client can look at, NULL when there is none,
  // and what is team_only is not shown there.
  if (version < 25) {
    db.exec(`BEGIN;
      ALTER TABLE projects ADD COLUMN kind TEXT NOT NULL DEFAULT 'project' CHECK (kind IN ('project','client','meeting'));
      ALTER TABLE projects ADD COLUMN client_id INTEGER REFERENCES projects(id) ON DELETE SET NULL;
      ALTER TABLE projects ADD COLUMN share TEXT;
      ALTER TABLE projects ADD COLUMN team_only INTEGER NOT NULL DEFAULT 0;
      ALTER TABLE assets ADD COLUMN team_only INTEGER NOT NULL DEFAULT 0;
      PRAGMA user_version = 25; COMMIT;`);
  }
  // Version 26: pages inside a client and inside each other (parent_id), and a report for each month. The list of kinds can't be changed
  // in place, so the column is made anew. cover is a photo, time a meeting's hundredths of an hour, and hours_shared shows
  // a month's hours behind the client's link.
  if (version < 26) {
    db.exec(`BEGIN;
      ALTER TABLE projects ADD COLUMN kind_new TEXT NOT NULL DEFAULT 'project' CHECK (kind_new IN ('project','client','meeting','page','report'));
      UPDATE projects SET kind_new = kind;
      ALTER TABLE projects DROP COLUMN kind;
      ALTER TABLE projects RENAME COLUMN kind_new TO kind;
      ALTER TABLE projects ADD COLUMN cover TEXT NOT NULL DEFAULT '';
      ALTER TABLE projects ADD COLUMN time INTEGER NOT NULL DEFAULT 0;
      ALTER TABLE projects ADD COLUMN hours_shared INTEGER NOT NULL DEFAULT 0;
      PRAGMA user_version = 26; COMMIT;`);
  }
  // Version 27: what is calculated for a client's month counts like a project, in reports and Earnings, but is in no list of projects.
  // for_month is that month, like 2026-12, and empty for every real project.
  if (version < 27) db.exec("BEGIN; ALTER TABLE projects ADD COLUMN for_month TEXT NOT NULL DEFAULT ''; PRAGMA user_version = 27; COMMIT;");
  // Version 28: a client's month is one invoice with a price for each project in it. A project that is paid monthly has a calculation for
  // each month (quotes.month), and its taxes and payment method can differ from month to month. Without them the project's own count.
  if (version < 28) {
    db.exec(`BEGIN;
      ALTER TABLE quotes ADD COLUMN month TEXT NOT NULL DEFAULT '';
      ALTER TABLE project_months ADD COLUMN tax REAL;
      ALTER TABLE project_months ADD COLUMN method TEXT;
      PRAGMA user_version = 28; COMMIT;`);
  }
  // Version 29: a client is one big project on the timeline, as long as the projects in it. from_day and to_day are edges someone pulled further out.
  if (version < 29) {
    db.exec(`BEGIN;
      ALTER TABLE projects ADD COLUMN from_day TEXT;
      ALTER TABLE projects ADD COLUMN to_day TEXT;
      PRAGMA user_version = 29; COMMIT;`);
  }
  // Version 30: one project can have a link too (share). share_files says whether its assets and export link are shown there.
  if (version < 30) db.exec('BEGIN; ALTER TABLE projects ADD COLUMN share_files INTEGER NOT NULL DEFAULT 1; PRAGMA user_version = 30; COMMIT;');
  // Version 31: files that a client and the studio give each other (provided), next to the client's main page, with a log of who added and
  // removed what. by_id is empty for the client. take_back is what lets the browser that added a file behind the client's link remove it again.
  // client_adds and log_shared: whether the client can add files, and sees the log.
  if (version < 31) {
    db.exec(`BEGIN;
      ALTER TABLE assets ADD COLUMN provided INTEGER NOT NULL DEFAULT 0;
      ALTER TABLE assets ADD COLUMN added_at TEXT;
      ALTER TABLE assets ADD COLUMN take_back TEXT;
      ALTER TABLE projects ADD COLUMN client_adds INTEGER NOT NULL DEFAULT 1;
      ALTER TABLE projects ADD COLUMN log_shared INTEGER NOT NULL DEFAULT 1;
      CREATE TABLE provided_log (
        id INTEGER PRIMARY KEY,
        client_id INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
        asset_id INTEGER NOT NULL,
        by_id INTEGER REFERENCES users(id),
        action TEXT NOT NULL CHECK (action IN ('add','remove')),
        name TEXT NOT NULL,
        bytes INTEGER NOT NULL,
        team_only INTEGER NOT NULL DEFAULT 0,
        at TEXT NOT NULL
      );
      CREATE INDEX provided_log_client ON provided_log (client_id, id);
      PRAGMA user_version = 31; COMMIT;`);
  }
  // Version 32: a client's own color (tint, like #a7a0ed, empty when it comes from the icon or picture) and the link for calls with them.
  if (version < 32) {
    db.exec(`BEGIN;
      ALTER TABLE projects ADD COLUMN tint TEXT NOT NULL DEFAULT '';
      ALTER TABLE projects ADD COLUMN meet TEXT NOT NULL DEFAULT '';
      PRAGMA user_version = 32; COMMIT;`);
  }
  // Version 33: Telegram. tag is someone's name there, chat_id where the bot writes to them, once they pressed Start in that bot.
  // telegram_queue has what is still to be sent, and for a day what was (sent). nth: which line with their tag in the text, NULL for a comment.
  if (version < 33) {
    db.exec(`BEGIN;
      CREATE TABLE telegram_people (
        user_id INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
        tag TEXT NOT NULL DEFAULT '',
        chat_id INTEGER,
        name TEXT NOT NULL DEFAULT '',
        bot_id INTEGER,
        paused INTEGER NOT NULL DEFAULT 0
      );
      CREATE TABLE telegram_queue (
        id INTEGER PRIMARY KEY,
        mention_id INTEGER REFERENCES mentions(id) ON DELETE SET NULL,
        user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        project_id INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
        nth INTEGER,
        made INTEGER NOT NULL,
        due INTEGER NOT NULL,
        sent INTEGER,
        line TEXT NOT NULL DEFAULT ''
      );
      CREATE INDEX telegram_queue_due ON telegram_queue (sent, due);
      CREATE INDEX telegram_queue_mention ON telegram_queue (mention_id);
      PRAGMA user_version = 33; COMMIT;`);
  }
  // Everything except what is in the Trash. What is inside something is there too when that is: a sub-item with its project,
  // a page with every page it is in, and what a client has with the client.
  // Read projects from live_projects: the other pages have nothing to do with time and money.
  db.exec(`CREATE TEMP VIEW live_pages AS SELECT * FROM main.projects AS p WHERE p.trashed IS NULL
    AND NOT EXISTS (SELECT 1 FROM main.projects AS t WHERE t.trashed IS NOT NULL AND (t.id = p.parent_id OR (p.kind NOT IN ('project','client') AND t.id = p.client_id)))
    AND (p.kind <> 'page' OR p.parent_id IS NULL OR NOT EXISTS (
      WITH RECURSIVE up(id) AS (SELECT p.parent_id UNION SELECT q.parent_id FROM main.projects AS q JOIN up ON q.id = up.id WHERE q.parent_id IS NOT NULL)
      SELECT 1 FROM up JOIN main.projects AS t ON t.id = up.id WHERE t.trashed IS NOT NULL));
    CREATE TEMP VIEW live_projects AS SELECT * FROM live_pages WHERE kind = 'project'`);
  const cache = new Map();
  const stmt = (sql) => {
    if (!cache.has(sql)) cache.set(sql, db.prepare(sql));
    return cache.get(sql);
  };
  return {
    all: (sql, ...p) => stmt(sql).all(...p),
    get: (sql, ...p) => stmt(sql).get(...p),
    run: (sql, ...p) => stmt(sql).run(...p),
    tx(fn) {
      db.exec('BEGIN IMMEDIATE');
      try {
        const out = fn();
        db.exec('COMMIT');
        return out;
      } catch (e) {
        db.exec('ROLLBACK');
        throw e;
      }
    },
    backup: (target) => db.prepare('VACUUM INTO ?').run(target),
    close: () => db.close(),
  };
}
