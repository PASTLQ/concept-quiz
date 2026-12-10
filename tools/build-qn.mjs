// 問いノート(academic-vault/問い/*.md)を、アプリの読み物データ qn.enc に変換する。
// 使い方: node tools/build-qn.mjs <vaultの場所>   (合言葉はその場で入力。環境変数 CQ_PASS でも可)
// 暗号化は既存の notes-index.enc と同じ salt・反復回数を使うので、アプリは合言葉を聞き直さない。
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import crypto from 'node:crypto';
import readline from 'node:readline';
import {fileURLToPath} from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const vault = process.argv[2];
if (!vault) { console.error('使い方: node tools/build-qn.mjs <vaultの場所>'); process.exit(1); }
const dir = path.join(vault, '問い');

export function parseNote(file, text) {
  text = text.replace(/\r\n/g, '\n');
  const m = /^---\n([\s\S]*?)\n---\n([\s\S]*)$/.exec(text);
  if (!m) throw new Error('フロントマターがありません: ' + file);
  const fm = m[1], body = m[2];
  const gaku = (/^学問:\s*\n((?:\s+-.*\n?)+)/m.exec(fm + '\n') || [, ''])[1];
  const f = [...gaku.matchAll(/\[\[([^\]|#]+)/g)].map(x => x[1].trim());
  const t = path.basename(file, '.md');
  const rest = body.replace(/^\s*# .*\n/, '');
  const parts = rest.split(/^## /m);
  const ch = [];
  const intro = parts[0].trim();
  if (intro) ch.push({t: 'はじめに', b: intro});
  for (const p of parts.slice(1)) { const i = p.indexOf('\n'); ch.push({t: p.slice(0, i).trim(), b: p.slice(i + 1).trim()}); }
  const c = ch.reduce((a, x) => a + x.b.replace(/\s/g, '').length, 0);
  return {t, f, c, ch};
}

export function encrypt(obj, pass, salt, iter) {
  const key = crypto.pbkdf2Sync(pass.normalize('NFKC'), salt, iter, 32, 'sha256');
  const iv = crypto.randomBytes(12);
  const c = crypto.createCipheriv('aes-256-gcm', key, iv);
  const ct = Buffer.concat([c.update(zlib.gzipSync(Buffer.from(JSON.stringify(obj), 'utf8'))), c.final(), c.getAuthTag()]);
  return {v: 1, kdf: 'PBKDF2-SHA256', iter, salt: salt.toString('base64'), iv: iv.toString('base64'), ct: ct.toString('base64')};
}

async function ask() {
  if (process.env.CQ_PASS) return process.env.CQ_PASS;
  const rl = readline.createInterface({input: process.stdin, output: process.stdout, terminal: true});
  rl._writeToOutput = s => { if (s.includes('合言葉')) rl.output.write(s); };
  return new Promise(r => rl.question('合言葉: ', v => { rl.close(); console.log(); r(v); }));
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const ref = JSON.parse(fs.readFileSync(path.join(root, process.env.CQ_REF || 'notes-index.enc'), 'utf8'));
  const files = fs.readdirSync(dir).filter(f => f.endsWith('.md')).sort((a, b) => a.localeCompare(b, 'ja'));
  const list = files.map(f => parseNote(f, fs.readFileSync(path.join(dir, f), 'utf8')));
  const bad = list.filter(q => q.ch.length < 5);
  if (bad.length) { console.error('節が少なすぎるノート:', bad.map(q => q.t).join(', ')); process.exit(1); }
  const pass = await ask();
  if (!pass) { console.error('合言葉が空です'); process.exit(1); }
  const out = encrypt({list}, pass, Buffer.from(ref.salt, 'base64'), ref.iter);
  fs.writeFileSync(path.join(root, 'qn.enc'), JSON.stringify(out));
  console.log(list.length + '本、' + list.reduce((a, q) => a + q.ch.length, 0) + '節を qn.enc に書きました。');
}
