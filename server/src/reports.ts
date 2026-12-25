/**
 * reports.ts — zgłoszenia obraźliwych treści AI (przycisk REPORT w apce).
 *
 * PO CO: zasady Google Play „AI-Generated Content" wymagają, żeby treść wygenerowaną przez AI dało się
 * zgłosić deweloperowi BEZ wychodzenia z apki. Brak tej funkcji = naruszenie (wersja 9695, 24.12.2026).
 *
 * DOKĄD: katalog `dir` (na serwerze wolumen) — `<id>.json` + opcjonalnie `<id>.jpg`. Do tego krótkie
 * powiadomienie na webhook właściciela, jeśli jest ustawiony — sam fakt zgłoszenia, bez obrazu i bez promptu:
 * to dane użytkownika, a zgłaszane treści bywają drastyczne albo nielegalne i nie mogą lądować w komunikatorze.
 *
 * PRYWATNOŚĆ: bez adresu IP; obraz zmniejszony i bez EXIF (GPS!); wszystko znika po `retentionDays`.
 * Data safety w Play deklaruje „dane są automatycznie usuwane", co Google definiuje jako do 90 dni.
 */
import { randomBytes } from 'node:crypto';
import { mkdir, readdir, unlink, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import express, { Router, type Request } from 'express';
import multer from 'multer';
import sharp from 'sharp';
import { BadRequest } from './errors.js';

/** Powody zgłoszenia. Ta sama lista co `src/lib/reportReasons.ts` w apce (pilnuje tego test). */
export const REPORT_REASONS = ['sexual', 'violence', 'hate', 'child_safety', 'deceptive', 'other'] as const;
export type ReportReason = (typeof REPORT_REASONS)[number];

export type ReportsOptions = {
  dir: string;
  webhookUrl?: string;     // kanał powiadomień (Slack / Discord / Telegram); pusty = tylko zapis i log
  retentionDays?: number;
  perHour?: number;        // zgłoszeń na godzinę z jednego adresu
  webhookPerDay?: number;  // powiadomień na dobę — klucz apki da się wyciągnąć z APK, więc kanał musi mieć limit
  maxImages?: number;      // ile obrazów trzymamy naraz; ponad limit zapisujemy samo zgłoszenie
};

const DAY_MS = 24 * 60 * 60 * 1000;
const HOUR_MS = 60 * 60 * 1000;
const IMAGE_MAX_SIDE = 1280;
const ID_RE = /^(\d{4})(\d{2})(\d{2})-(\d{2})(\d{2})(\d{2})-[0-9a-f]{6}\.(json|jpg)$/;

/** Numer zgłoszenia = czas UTC + losowa końcówka: sortuje się po dacie, a retencja czyta datę z nazwy. */
function newId(now = new Date()): string {
  const [date, time] = now.toISOString().slice(0, 19).split('T') as [string, string];
  return `${date.replaceAll('-', '')}-${time.replaceAll(':', '')}-${randomBytes(3).toString('hex')}`;
}

/** Tekst od klienta: bez znaków sterujących, przycięty; pusty → null. */
function cleanText(value: unknown, max: number): string | null {
  // eslint-disable-next-line no-control-regex
  const text = typeof value === 'string' ? value.replace(/[\u0000-\u001f\u007f]+/g, ' ').trim().slice(0, max) : '';
  return text || null;
}

function parseReason(value: unknown): ReportReason {
  const reason = REPORT_REASONS.find((r) => r === value);
  if (!reason) throw new BadRequest('unknown or missing "reason"');
  return reason;
}

/** Kasuje zgłoszenia starsze niż `retentionDays` (wg daty w nazwie). Zwraca liczbę usuniętych plików. */
export async function pruneReports(dir: string, retentionDays: number, now = Date.now()): Promise<number> {
  const names = await readdir(dir).catch(() => [] as string[]);
  let removed = 0;
  for (const name of names) {
    const m = ID_RE.exec(name);
    if (!m) continue;
    const at = Date.UTC(+m[1]!, +m[2]! - 1, +m[3]!, +m[4]!, +m[5]!, +m[6]!);
    if (now - at <= retentionDays * DAY_MS) continue;
    await unlink(join(dir, name)).then(() => { removed++; }, (e) => console.error('[reports] nie usunięto', name, e.message));
  }
  return removed;
}

export function createReportsRouter({
  dir, webhookUrl, retentionDays = 60, perHour = 10, webhookPerDay = 50, maxImages = 1000,
}: ReportsOptions): Router {
  const router = Router();
  const upload = multer({
    storage: multer.memoryStorage(),
    limits: { fileSize: 8 * 1024 * 1024, files: 1, fields: 10, fieldSize: 16 * 1024 },
  });

  // Limit na adres. Za tunelem Cloudflare prawdziwy adres jest w CF-Connecting-IP (klient go nie podrobi).
  const hits = new Map<string, { count: number; start: number }>();
  const allowed = (req: Request): boolean => {
    const ip = req.header('CF-Connecting-IP') || req.ip || 'unknown';
    const now = Date.now();
    const h = hits.get(ip);
    if (!h || now - h.start >= HOUR_MS) { hits.set(ip, { count: 1, start: now }); return true; }
    return ++h.count <= perHour;
  };

  const sent = { day: '', count: 0 }; // powiadomienia wysłane dzisiaj
  const notify = async (report: Record<string, unknown>): Promise<void> => {
    if (!webhookUrl) return;
    const day = new Date().toISOString().slice(0, 10);
    if (sent.day !== day) { sent.day = day; sent.count = 0; }
    if (sent.count >= webhookPerDay) return;
    sent.count++;
    const line = [
      `Gallery+: zgłoszenie treści AI ${report.id}`,
      `powód: ${report.reason}`,
      `narzędzie: ${report.tool ?? '—'}`,
      `prompt: ${report.prompt ? 'jest' : 'brak'}, obraz: ${report.image ? 'jest' : 'brak'} (szczegóły na serwerze)`,
    ].join(' | ');
    // Nazwę narzędzia podaje klient: encje wyłączają wzmianki i linki w Slacku, `parse: []` w Discordzie.
    const text = line.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');
    const res = await fetch(webhookUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ text, content: text, allowed_mentions: { parse: [] } }),
      signal: AbortSignal.timeout(8000),
    });
    if (!res.ok) throw new Error(`webhook ${res.status}`);
  };

  /** Zapis obrazu. Błąd (uszkodzony plik, limit) nie może zgubić zgłoszenia, więc oddaje null. */
  const saveImage = async (id: string, image: Buffer): Promise<string | null> => {
    try {
      const stored = (await readdir(dir)).filter((f) => f.endsWith('.jpg')).length;
      if (stored >= maxImages) { console.warn(`[reports] ${id}: limit ${maxImages} obrazów, zapisuję bez obrazu`); return null; }
      const jpeg = await sharp(image).rotate()
        .resize({ width: IMAGE_MAX_SIDE, height: IMAGE_MAX_SIDE, fit: 'inside', withoutEnlargement: true })
        .flatten({ background: '#ffffff' }) // wynik REMOVE BACKGROUND jest przezroczysty, JPEG tego nie umie
        .jpeg({ quality: 82 })
        .toBuffer(); // sharp domyślnie nie przepisuje metadanych → bez EXIF/GPS
      await writeFile(join(dir, `${id}.jpg`), jpeg);
      return `${id}.jpg`;
    } catch (e) {
      console.warn(`[reports] ${id}: obraz pominięty —`, (e as Error).message);
      return null;
    }
  };

  // express.json nie rusza multipartu, a multer JSON-a — trasa przyjmuje oba (z obrazem i bez)
  router.post('/', express.json({ limit: '32kb' }), upload.single('image'), async (req, res) => {
    try {
      const reason = parseReason(req.body?.reason);
      if (!allowed(req)) return res.status(429).json({ error: 'TOO MANY REPORTS — try again later' });
      const id = newId();
      await mkdir(dir, { recursive: true });
      const report = {
        id,
        createdAt: new Date().toISOString(),
        reason,
        tool: cleanText(req.body?.tool, 120),
        prompt: cleanText(req.body?.prompt, 1000),
        source: cleanText(req.body?.source, 20),
        appVersion: cleanText(req.body?.app_version, 20),
        image: req.file ? await saveImage(id, req.file.buffer) : null,
      };
      await writeFile(join(dir, `${id}.json`), `${JSON.stringify(report, null, 2)}\n`);
      console.log(`[reports] ${id} reason=${reason} tool=${report.tool ?? '-'} image=${report.image ? 'tak' : 'nie'}`);
      res.json({ ok: true, id });
      notify(report).catch((e) => console.error(`[reports] ${id}: powiadomienie nie wyszło —`, (e as Error).message));
    } catch (e) {
      if (e instanceof BadRequest) return res.status(400).json({ error: e.message });
      console.error('[reports] zapis nieudany:', e);
      res.status(500).json({ error: 'report not saved — try again' });
    }
  });

  const housekeeping = () => {
    const now = Date.now();
    for (const [ip, h] of hits) if (now - h.start >= HOUR_MS) hits.delete(ip);
    pruneReports(dir, retentionDays).then((n) => { if (n) console.log(`[reports] usunięto ${n} plików starszych niż ${retentionDays} dni`); })
      .catch((e) => console.error('[reports] sprzątanie nieudane:', e));
  };
  housekeeping();
  setInterval(housekeeping, HOUR_MS).unref();

  return router;
}
