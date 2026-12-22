// node panel/copy-db.mjs <from> <to>: a copy of the studio as it is now. Only reads the first one.
import { DatabaseSync } from 'node:sqlite';

const db = new DatabaseSync(process.argv[2], { readOnly: true });
db.prepare('VACUUM INTO ?').run(process.argv[3]);
db.close();
