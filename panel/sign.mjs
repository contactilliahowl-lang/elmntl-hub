// Signs a release: node panel/sign.mjs <version> <exe> <notes file>  ->  update.json next to the exe
// node panel/sign.mjs key  makes the key, once. The private half stays in the user's folder, never in git.
import { createHash, createPrivateKey, createPublicKey, generateKeyPairSync, sign } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const KEY = join(homedir(), '.elmntl-hub-release-key.pem');
const PUBLIC = fileURLToPath(new URL('assets/update-key.pub', import.meta.url));
const publicHex = (key) => createPublicKey(key).export({ format: 'der', type: 'spki' }).subarray(-32).toString('hex');

const [what, exe, notesFile] = process.argv.slice(2);
if (what === 'key') {
  if (existsSync(KEY)) throw new Error(`There is a key already: ${KEY}`);
  const { privateKey } = generateKeyPairSync('ed25519');
  writeFileSync(KEY, privateKey.export({ format: 'pem', type: 'pkcs8' }), { flag: 'wx', mode: 0o600 });
  writeFileSync(PUBLIC, publicHex(privateKey));
  console.log(`Key made: ${KEY}`);
} else {
  const key = createPrivateKey(readFileSync(KEY));
  if (publicHex(key) !== readFileSync(PUBLIC, 'utf8').trim()) throw new Error('This key does not match the one in the app.');
  const bytes = readFileSync(exe);
  const data = JSON.stringify({
    version: what, size: bytes.length, sha256: createHash('sha256').update(bytes).digest('hex'),
    notes: readFileSync(notesFile, 'utf8').trim(),
  });
  const sig = sign(null, Buffer.from(`elmntl-hub-update-v1\n${data}`), key).toString('hex');
  writeFileSync(join(dirname(exe), 'update.json'), JSON.stringify({ data, sig }));
  console.log('Signed.');
}
