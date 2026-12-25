/**
 * reportContent — wysyłka zgłoszenia treści AI do nas, bez wychodzenia z apki (panel: `screens/ReportPanel`).
 * Zgłoszenie idzie przez to samo proxy co edycja: `POST /api/v1/reports` (patrz `server/src/reports.ts`).
 */
import { Platform } from 'react-native';
import * as FileSystem from 'expo-file-system/legacy';
import * as ImageManipulator from 'expo-image-manipulator';
import { AI_STUB, API_BASE, ApiError, appKeyHeader, withTimeout } from './deapi';
import { ensureLocalFile } from './localFile';
import type { ReportReason } from './reportReasons';
import { APP_VERSION } from '../version';

/** Czego dotyczy zgłoszenie. `uri: null` = zgłoszenie ogólne (z ustawień, gdy nie ma jeszcze wyniku AI). */
export type ReportTarget = {
  uri: string | null;
  tool: string | null;   // użyte narzędzia AI, np. „TEXT-TO-IMAGE"
  prompt: string | null; // prompt wpisany przez użytkownika
  source: 'result' | 'saved' | 'settings';
};

const REPORT_TIMEOUT_MS = 30000;
const IMAGE_MAX_SIDE = 1280; // tyle samo trzyma serwer; większy obraz tylko wydłużałby wysyłkę

// Ostatni wynik AI z tej sesji — żeby zgłoszenie z ustawień też mogło dołączyć obraz, o który chodzi.
let lastResult: ReportTarget | null = null;
export const rememberAiResult = (target: ReportTarget): void => { lastResult = target; };
export const lastAiResult = (): ReportTarget | null => lastResult;

/** Mały JPEG do zgłoszenia. Manipulator zapisuje same piksele, więc EXIF (GPS) zostaje na telefonie. */
async function reportImage(uri: string): Promise<string> {
  const local = await ensureLocalFile(uri);
  const { width, height } = await ImageManipulator.manipulateAsync(local, []);
  const resize = width >= height ? { width: IMAGE_MAX_SIDE } : { height: IMAGE_MAX_SIDE };
  const out = await ImageManipulator.manipulateAsync(
    local,
    Math.max(width, height) > IMAGE_MAX_SIDE ? [{ resize }] : [],
    { compress: 0.8, format: ImageManipulator.SaveFormat.JPEG },
  );
  return out.uri;
}

/** Wysyła zgłoszenie. Rzuca `ApiError`, gdy nie dotarło — panel pokazuje wtedy błąd i pozwala ponowić. */
export async function sendReport({ reason, target, withImage }: { reason: ReportReason; target: ReportTarget; withImage: boolean }): Promise<void> {
  if (AI_STUB) { // bez backendu nie ma też treści AI — podgląd samego przepływu
    await new Promise<void>((r) => setTimeout(r, 700));
    return;
  }
  const fields: Record<string, string> = {
    reason,
    source: target.source,
    app_version: APP_VERSION,
    tool: target.tool ?? '',
    prompt: target.prompt ?? '',
  };
  // Obraz, którego nie da się odczytać (np. skasowany plik), nie może zablokować samego zgłoszenia.
  const image = withImage && target.uri && Platform.OS !== 'web'
    ? await reportImage(target.uri).catch((e) => { console.warn('[report] bez obrazu:', e); return null; })
    : null;
  const url = `${API_BASE}/api/v1/reports`;
  let status: number;
  let body: string;
  try {
    if (image) {
      // uploadAsync, nie fetch: globalny fetch w SDK 56 nie umie wysłać pliku w multiparcie (patrz deapi.ts)
      ({ status, body } = await withTimeout(
        FileSystem.uploadAsync(url, image, {
          httpMethod: 'POST',
          uploadType: FileSystem.FileSystemUploadType.MULTIPART,
          fieldName: 'image',
          mimeType: 'image/jpeg',
          parameters: fields,
          headers: { ...appKeyHeader },
        }),
        REPORT_TIMEOUT_MS,
      ));
    } else {
      const res = await withTimeout(
        fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json', ...appKeyHeader }, body: JSON.stringify(fields) }),
        REPORT_TIMEOUT_MS,
      );
      status = res.status;
      body = await res.text();
    }
  } catch (e) {
    throw e instanceof ApiError ? e : new ApiError(0, e instanceof Error ? e.message : 'network error');
  }
  if (status < 200 || status >= 300) throw new ApiError(status, body.slice(0, 200));
}
