/**
 * errors.ts — klasy błędów, po których proxy rozpoznaje, KTO zawinił. Bez tego wszystko, co nie miało
 * pola `status`, lądowało w apce jako `502 "<trasa> failed (upstream)"` — czyli uszkodzony plik od
 * użytkownika albo naruszona asercja w naszym kodzie udawały awarię deAPI i sugerowały „spróbuj później",
 * mimo że ponowienie nic nie zmieni.
 */

/** Wina ŻĄDANIA (uszkodzony obraz, pusta/za ciężka maska). Treść jest nasza i wolno ją pokazać użytkownikowi. */
export class BadRequest extends Error {
  status = 400;
}

/**
 * Co odpowiedzieć apce, gdy deAPI odrzuciło zlecenie. Komunikat widzi użytkownik (`ERROR: …`).
 * Osobna funkcja, żeby dało się ją sprawdzić bez uruchamiania serwera.
 */
export function upstreamReply(status: number | undefined, message: string, where: string): { code: number; error: string } {
  // Puste konto deAPI przychodzi jako 422, tak samo jak złe zdjęcie — a to awaria po NASZEJ stronie.
  if (message.includes('insufficient_balance')) return { code: 503, error: 'AI is temporarily unavailable — please try again later' };
  // 422 = deAPI ODRZUCIŁO wejście (najczęściej rozdzielczość poza limitem modelu, np. bok < 256 lub skrajne
  // proporcje panoramy). Błąd NIEPRZEJŚCIOWY — ponawianie nic nie da, więc mówimy, że to kwestia samego zdjęcia.
  if (status === 422) return { code: 422, error: 'AI could not process this photo (unsupported dimensions) — try a different one' };
  if (status === 504) return { code: 504, error: `${where} timed out` };
  return { code: 502, error: `${where} failed (upstream)` };
}

/** Wina PROXY — naruszona asercja wewnętrzna. Nie udawaj awarii deAPI; szczegóły zostają w logach. */
export class ProxyError extends Error {
  status = 500;
}
