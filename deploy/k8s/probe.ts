/** Protocol check of a deployed client: page + bundles, /config.json, signed JS5 cache over WSS, and the lobby login handshake.
 *  It never creates or touches an account: the name is empty, which the server refuses (code 3) before it looks at any save. Reaching that
 *  code proves the revision, the RSA key and the session challenge. usage: NODE_EXTRA_CA_CERTS=ca.pem bun deploy/k8s/probe.ts https://host:port */
import { CacheConnection } from '../../src/net/js5.ts';
import { CacheRepository } from '../../src/cache/repository.ts';
import { LobbyClient, LoginRefused } from '../../src/lobby/lobbyClient.ts';

const base = process.argv[2]?.replace(/\/$/, ''); if (!base) throw new Error('usage: probe.ts https://host:port');
const url = `${base.replace(/^http/, 'ws')}/socket`;
let failed = false;
const check = (name: string, ok: boolean, info: unknown = '') => { failed ||= !ok; console.log(`${ok ? 'PASS' : 'FAIL'} ${name} ${info}`); };

const html = await (await fetch(`${base}/`)).text(), assets = [...html.matchAll(/(?:src|href)="(\/assets\/[^"]+)"/g)].map(m => m[1]);
const codes = await Promise.all([...assets, '/sw.js', '/manifest.webmanifest', '/icons/icon-192.png'].map(async p => (await fetch(base + p)).status));
check('page, bundles, service worker, manifest, icon', assets.length > 0 && codes.every(c => c === 200), codes.join(' '));
const config = await (await fetch(`${base}/config.json`)).json();
check('config.json: public keys only', !!config.js5?.modulus && !!config.login?.modulus && !JSON.stringify(config).includes('private'), `title keys ${Object.keys(config.titleKeys).length}`);

const conn = new CacheConnection(url), repo = new CacheRepository(conn, config.js5);
const archives = await repo.initialise(), table = await repo.table(3);
check('JS5 over WSS: signed master index', archives > 30 && table.groups.size > 0, `${archives} archives, ${table.groups.size} interfaces`);
conn.close?.();

const code = (remember: boolean) => LobbyClient.connect({ url, key: config.login, username: '', password: 'x', remember }).then(() => 2, e => e instanceof LoginRefused ? e.code : String(e));
check('lobby login handshake (empty name refused with 3)', await code(false) === 3);
const extended = await code(true);
console.log(`INFO "Stay logged in": ${extended === 3 ? 'supported by the server' : extended === 10 ? 'not supported by the server (10); the client falls back to an ordinary login' : `unexpected answer ${extended}`}`);
process.exit(failed ? 1 : 0);
