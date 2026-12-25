/**
 * reports.selftest.ts — testy zgłoszeń treści AI. Uruchom: `npm test` (w server/).
 *
 * Bez deAPI i bez internetu: stawiamy prawdziwy Express z trasą zgłoszeń na losowym porcie, zapis idzie do
 * katalogu tymczasowego, a powiadomienia odbiera lokalny serwer udający webhook. Sprawdzamy to, na czym
 * opiera się zgodność z zasadami Google Play: zgłoszenie z apki naprawdę do nas dociera i zostaje zapisane.
 */
import { createServer, type IncomingMessage, type Server } from 'node:http';
import { mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import express from 'express';
import sharp from 'sharp';
import { REPORT_REASONS, createReportsRouter, pruneReports, type ReportsOptions } from './reports.js';

let failed = 0;
function check(name: string, cond: boolean, detail = ''): void {
  if (cond) { console.log(`  ok   ${name}`); return; }
  failed++;
  console.error(`  FAIL ${name}${detail ? ` — ${detail}` : ''}`);
}

const cleanups: (() => Promise<unknown>)[] = [];
const tempDir = async () => {
  const dir = await mkdtemp(join(tmpdir(), 'gai-reports-'));
  cleanups.push(() => rm(dir, { recursive: true, force: true }));
  return dir;
};
const listen = (server: Server) => new Promise<string>((resolve) => {
  server.listen(0, '127.0.0.1', () => resolve(`http://127.0.0.1:${(server.address() as AddressInfo).port}`));
  cleanups.push(async () => { server.closeAllConnections(); server.close(); });
});

/** Prawdziwa trasa zgłoszeń na losowym porcie; `dir` domyślnie nowy katalog tymczasowy. */
async function startApi(options: Partial<ReportsOptions> = {}) {
  const dir = options.dir ?? (await tempDir());
  const app = express();
  app.use('/api/v1/reports', createReportsRouter({ ...options, dir }));
  return { dir, url: `${await listen(createServer(app))}/api/v1/reports` };
}

/** Lokalny odbiornik powiadomień: zapamiętuje treść żądań i odpowiada wskazanym kodem. */
async function startWebhook(status = 200) {
  const received: any[] = [];
  const url = await listen(createServer((req: IncomingMessage, res) => {
    const chunks: Buffer[] = [];
    req.on('data', (c) => chunks.push(c));
    req.on('end', () => { received.push(JSON.parse(Buffer.concat(chunks).toString('utf8'))); res.writeHead(status).end(); });
  }));
  return { url, received };
}
const waitFor = async (cond: () => boolean, ms = 3000) => {
  const until = Date.now() + ms;
  while (!cond() && Date.now() < until) await new Promise((r) => setTimeout(r, 20));
  return cond();
};

function reportForm(fields: Record<string, string>, image?: Buffer): FormData {
  const form = new FormData();
  for (const [k, v] of Object.entries(fields)) form.append(k, v);
  if (image) form.append('image', new Blob([image as unknown as BlobPart], { type: 'image/jpeg' }), 'image.jpg');
  return form;
}
const sendJson = (url: string, body: unknown, headers: Record<string, string> = {}) =>
  fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json', ...headers }, body: JSON.stringify(body) });
const readReport = async (dir: string, id: string) => JSON.parse(await readFile(join(dir, `${id}.json`), 'utf8'));

// Zdjęcie jak z telefonu: większe niż limit i z danymi EXIF (w tym opis, który nie może przetrwać zapisu).
const photo = await sharp({ create: { width: 2400, height: 1600, channels: 3, background: '#557799' } })
  .withExif({ IFD0: { ImageDescription: 'secret-place' } })
  .jpeg()
  .toBuffer();

// ── zgłoszenie z obrazem ─────────────────────────────────────────────────────────────────────────
console.log('zgłoszenie z obrazem');
{
  const { dir, url } = await startApi();
  const res = await fetch(url, {
    method: 'POST',
    body: reportForm({ reason: 'sexual', tool: 'TEXT-TO-IMAGE', prompt: 'a person on a beach', app_version: '0.9696', source: 'result' }, photo),
  });
  const body = (await res.json()) as { ok?: boolean; id?: string };
  check('odpowiedź 200 z numerem zgłoszenia', res.status === 200 && body.ok === true && !!body.id, `${res.status} ${JSON.stringify(body)}`);
  const id = body.id ?? 'brak';
  const report = await readReport(dir, id).catch(() => null);
  check('zapisany powód, narzędzie, prompt, wersja i miejsce', report?.reason === 'sexual' && report?.tool === 'TEXT-TO-IMAGE'
    && report?.prompt === 'a person on a beach' && report?.appVersion === '0.9696' && report?.source === 'result', JSON.stringify(report));
  check('zapisana data zgłoszenia', Math.abs(Date.now() - Date.parse(report?.createdAt)) < 60_000);
  check('zgłoszenie wskazuje plik obrazu', report?.image === `${id}.jpg`);
  check('nie zapisujemy adresu IP', !JSON.stringify(report).includes('127.0.0.1'));
  const saved = await readFile(join(dir, `${id}.jpg`)).catch(() => null);
  const meta = saved ? await sharp(saved).metadata() : null;
  check('obraz zmniejszony do 1280 px', !!meta && Math.max(meta.width ?? 0, meta.height ?? 0) === 1280, `${meta?.width}×${meta?.height}`);
  check('obraz bez danych EXIF', !!saved && !meta?.exif && !saved.includes('secret-place'));
}

// ── zgłoszenie bez obrazu ────────────────────────────────────────────────────────────────────────
console.log('zgłoszenie bez obrazu');
{
  const { dir, url } = await startApi();
  const res = await sendJson(url, { reason: 'other', tool: '', app_version: '0.9696', source: 'settings' });
  const body = (await res.json()) as { id?: string };
  const report = await readReport(dir, body.id ?? 'brak').catch(() => null);
  check('JSON bez obrazu przyjęty', res.status === 200 && report?.reason === 'other' && report?.image === null, `${res.status} ${JSON.stringify(report)}`);
  check('puste pola zapisane jako null', report?.tool === null && report?.prompt === null);

  const noisy = await sendJson(url, { reason: 'hate', prompt: `line one\nline two\u0000${'x'.repeat(5000)}` });
  const noisyReport = await readReport(dir, ((await noisy.json()) as { id: string }).id);
  check('długi prompt przycięty do 1000 znaków', noisyReport.prompt.length === 1000, String(noisyReport.prompt.length));
  check('znaki sterujące zamienione na spacje', noisyReport.prompt.startsWith('line one line two x'), noisyReport.prompt.slice(0, 24));

  const broken = await fetch(url, { method: 'POST', body: reportForm({ reason: 'violence' }, Buffer.from('to nie jest obraz')) });
  const brokenReport = await readReport(dir, ((await broken.json()) as { id: string }).id).catch(() => null);
  check('uszkodzony obraz nie gubi zgłoszenia', broken.status === 200 && brokenReport?.reason === 'violence' && brokenReport?.image === null);
}

// ── złe żądania ──────────────────────────────────────────────────────────────────────────────────
console.log('złe żądania');
{
  const { dir, url } = await startApi();
  const unknown = await sendJson(url, { reason: 'nie-ma-takiego' });
  check('nieznany powód → 400 z opisem', unknown.status === 400 && !!((await unknown.json()) as { error?: string }).error);
  check('brak powodu → 400', (await sendJson(url, {})).status === 400);
  check('nic nie zapisano', (await readdir(dir)).length === 0);
}

// ── powiadomienie ────────────────────────────────────────────────────────────────────────────────
console.log('powiadomienie');
{
  const hook = await startWebhook();
  const { url } = await startApi({ webhookUrl: hook.url });
  const res = await fetch(url, { method: 'POST', body: reportForm({ reason: 'deceptive', tool: 'UPSCALE <@everyone>', prompt: 'my private prompt' }, photo) });
  const { id } = (await res.json()) as { id: string };
  check('powiadomienie wysłane', await waitFor(() => hook.received.length === 1));
  const msg = hook.received[0] ?? {};
  check('treść zawiera numer, powód i narzędzie', [id, 'deceptive', 'UPSCALE'].every((s) => String(msg.text).includes(s)), msg.text);
  check('Slack (`text`) i Discord (`content`) dostają to samo', msg.text === msg.content);
  check('tekst od klienta nie wywoła wzmianki ani linku', !String(msg.text).includes('<@everyone>') && msg.allowed_mentions?.parse?.length === 0);
  check('prompt i obraz zostają na serwerze', !JSON.stringify(msg).includes('my private prompt') && JSON.stringify(msg).length < 1000, msg.text);

  const broken = await startWebhook(500);
  const { dir, url: url2 } = await startApi({ webhookUrl: broken.url });
  const ok = await sendJson(url2, { reason: 'other' });
  check('awaria powiadomień nie psuje zgłoszenia', ok.status === 200 && (await readdir(dir)).length === 1);

  const capped = await startWebhook();
  const { url: url3 } = await startApi({ webhookUrl: capped.url, webhookPerDay: 2, perHour: 100 });
  for (let i = 0; i < 4; i++) await sendJson(url3, { reason: 'other' });
  await waitFor(() => capped.received.length > 2, 400);
  check('dzienny limit powiadomień', capped.received.length === 2, String(capped.received.length));
}

// ── limity i awarie ──────────────────────────────────────────────────────────────────────────────
console.log('limity i awarie');
{
  const { url } = await startApi({ perHour: 3 });
  const from = (ip: string) => sendJson(url, { reason: 'other' }, { 'CF-Connecting-IP': ip });
  const statuses: number[] = [];
  for (let i = 0; i < 4; i++) statuses.push((await from('203.0.113.7')).status);
  check('czwarte zgłoszenie z tego samego adresu → 429', statuses.join() === '200,200,200,429', statuses.join());
  check('inny adres nadal może zgłaszać', (await from('203.0.113.8')).status === 200);

  const { dir, url: url2 } = await startApi({ maxImages: 1 });
  for (let i = 0; i < 2; i++) await fetch(url2, { method: 'POST', body: reportForm({ reason: 'other' }, photo) });
  const files = await readdir(dir);
  check('po przekroczeniu limitu obrazów zostaje samo zgłoszenie', files.filter((f) => f.endsWith('.jpg')).length === 1
    && files.filter((f) => f.endsWith('.json')).length === 2, files.join());

  const blocker = join(await tempDir(), 'plik');
  await writeFile(blocker, 'to jest plik, nie katalog');
  const { url: url3 } = await startApi({ dir: join(blocker, 'reports') });
  const res = await sendJson(url3, { reason: 'other' });
  check('brak zapisu → 500, żeby apka pokazała błąd', res.status === 500 && !!((await res.json()) as { error?: string }).error, String(res.status));
}

// ── kasowanie starych zgłoszeń ───────────────────────────────────────────────────────────────────
console.log('kasowanie starych zgłoszeń');
{
  const dir = await tempDir();
  const names = ['20261001-120000-aaaaaa.json', '20261001-120000-aaaaaa.jpg', '20261220-120000-bbbbbb.json', 'notatka.txt'];
  for (const n of names) await writeFile(join(dir, n), 'x');
  const removed = await pruneReports(dir, 60, Date.parse('2026-12-25T12:00:00Z'));
  const left = (await readdir(dir)).sort();
  check('usunięte tylko starsze niż 60 dni', removed === 2 && left.join() === '20261220-120000-bbbbbb.json,notatka.txt', left.join());
  check('brak katalogu to nie błąd', (await pruneReports(join(dir, 'nie-ma'), 60)) === 0);
}

// ── zgodność z apką ──────────────────────────────────────────────────────────────────────────────
// Powód wybrany w apce, którego serwer nie zna, kończyłby się błędem 400 — listy muszą być identyczne.
console.log('zgodność z apką');
{
  const path = new URL('../../src/lib/reportReasons.ts', import.meta.url).href;
  const app = (await import(path)) as { REPORT_REASONS: readonly { key: string; label: string }[] };
  check('te same powody w apce i na serwerze', app.REPORT_REASONS.map((r) => r.key).join() === REPORT_REASONS.join());
}

for (const fn of cleanups.reverse()) await fn().catch(() => {});
if (failed) { console.error(`\n${failed} testów zgłoszeń nie przeszło`); process.exit(1); }
console.log('\nzgłoszenia: wszystkie testy przeszły');
process.exit(0);
