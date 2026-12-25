/**
 * ReportPanel — zgłaszanie obraźliwych treści AI BEZ wychodzenia z apki.
 *
 * Wymóg Google Play („AI-Generated Content"): apka, która generuje treści AI, musi pozwalać je zgłosić
 * deweloperowi z wnętrza apki. NIE zastępować tego linkiem do maila ani strony — to jest wyjście z apki.
 *
 * Wejścia (osoba sprawdzająca z Google szukała w każdym z tych miejsc): klawisz REPORT na pasku nad obrazem AI,
 * MENU podglądu → REPORT AI IMAGE, SETTINGS → REPORT AI CONTENT.
 *
 * Obsługa jak w pozostałych dialogach: tap w wiersz albo joystick ▲/▼ + press; SEND pojawia się po wyborze
 * powodu (ta sama zasada co APPLY w CROP / MAGIC ERASE).
 */
import { ReactNode, useEffect, useRef, useState } from 'react';
import { View, Text, Pressable, ScrollView } from 'react-native';
import { color, font, screen, textShadow } from '../theme/tokens';
import type { KeyboardConfig } from '../components/chrome/Keyboard';
import { ApiError } from '../lib/deapi';
import { sendReport, type ReportTarget } from '../lib/reportContent';
import { REPORT_REASONS, type ReportReason } from '../lib/reportReasons';
import { PickRow } from './WelcomeDialog';

const glow = { textShadowColor: textShadow.phosphor.color, textShadowRadius: textShadow.phosphor.radius, textShadowOffset: { width: 0, height: 0 } } as const;
const caption = { fontFamily: font.caption.family, fontSize: font.caption.size, textAlign: 'center' } as const;
const BLANK_METAL: KeyboardConfig['metal'] = [{ type: 'label', upper: '' }, { type: 'label', upper: '' }];
const SENT_CLOSE_MS = 3000;

const errorText = (e: unknown): string =>
  e instanceof ApiError && e.status === 429
    ? 'TOO MANY REPORTS. TRY AGAIN LATER.'
    : 'REPORT NOT SENT. CHECK YOUR CONNECTION AND TRY AGAIN.';

/** W ustawieniach obrazu nie widać na ekranie, więc trzeba powiedzieć, o który chodzi. */
const imageName = (target: ReportTarget) => (target.source === 'settings' ? 'LAST AI IMAGE' : 'THIS IMAGE');

/** Co dokładnie dostaniemy — użytkownik ma to wiedzieć PRZED wysłaniem. */
function noticeText(target: ReportTarget, attach: boolean): string {
  const parts = ['THE REASON'];
  if (attach && target.uri) parts.push(target.source === 'settings' ? `YOUR ${imageName(target)}` : imageName(target));
  if (target.prompt) parts.push('YOUR PROMPT');
  const list = parts.length > 1 ? `${parts.slice(0, -1).join(', ')} AND ${parts[parts.length - 1]}` : parts[0];
  const notice = `WE RECEIVE ${list}, ONLY TO REVIEW THE REPORT AND BLOCK SIMILAR CONTENT. DELETED AFTER 60 DAYS.`;
  return target.uri ? notice : `${notice}\nTO INCLUDE AN IMAGE, OPEN IT IN THE VIEWER AND TAP REPORT.`;
}

export function useReportPanel(): {
  isOpen: boolean;
  open: (target: ReportTarget) => void;
  goBack: () => boolean;
  panel: ReactNode;
  keyboard: KeyboardConfig;
} {
  const [target, setTarget] = useState<ReportTarget | null>(null); // null = panel zamknięty
  const [cursor, setCursor] = useState(0);
  const [reason, setReason] = useState<ReportReason | null>(null);
  const [attach, setAttach] = useState(true);
  const [phase, setPhase] = useState<'form' | 'sending' | 'sent'>('form');
  const [error, setError] = useState<string | null>(null);
  const closeTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const stopTimer = () => { if (closeTimer.current) { clearTimeout(closeTimer.current); closeTimer.current = null; } };
  useEffect(() => stopTimer, []);

  const open = (t: ReportTarget) => {
    stopTimer();
    setTarget(t); setCursor(0); setReason(null); setAttach(true); setPhase('form'); setError(null);
  };
  const close = () => { stopTimer(); setTarget(null); };

  const attachRow = target?.uri ? REPORT_REASONS.length : -1; // wiersz ATTACH tylko, gdy jest co dołączyć
  const rowCount = REPORT_REASONS.length + (attachRow >= 0 ? 1 : 0);
  const move = (d: -1 | 1) => setCursor((i) => (i + d + rowCount) % rowCount);
  const pick = (i: number) => {
    setCursor(i);
    if (i === attachRow) setAttach((a) => !a);
    else setReason(REPORT_REASONS[i].key);
  };

  const submit = async () => {
    if (!target || !reason || phase !== 'form') return;
    setPhase('sending'); setError(null);
    try {
      await sendReport({ reason, target, withImage: attach });
      setPhase('sent');
      closeTimer.current = setTimeout(close, SENT_CLOSE_MS);
    } catch (e) {
      setError(errorText(e));
      setPhase('form'); // wybór zostaje → ponowienie jednym klawiszem
    }
  };

  /** BACK: w trakcie wysyłki nic nie robi (jak przy edycji AI), poza tym zamyka panel. */
  const goBack = (): boolean => {
    if (!target) return false;
    if (phase !== 'sending') close();
    return true;
  };

  const keyboard: KeyboardConfig =
    phase === 'sending'
      ? { screen: [{ label: '' }, { label: '' }], metal: BLANK_METAL, joystick: { highlighted: false } }
      : phase === 'sent'
        ? { screen: [{ label: '' }, { label: 'CLOSE', onPress: close }], metal: BLANK_METAL, joystick: { highlighted: true, onPress: close } }
        : {
            screen: [
              reason ? { label: 'SEND', variant: 'primary', onPress: submit } : { label: '' },
              { label: 'CANCEL', onPress: close },
            ],
            metal: BLANK_METAL,
            joystick: {
              highlighted: true,
              repeat: true,
              onUp: () => move(-1),
              onDown: () => move(1),
              onLeft: () => { if (cursor === attachRow) pick(attachRow); },
              onRight: () => { if (cursor === attachRow) pick(attachRow); },
              onPress: () => pick(cursor),
            },
          };

  const title = (text: string) => (
    <Text style={{ fontFamily: font.monoHeading.family, fontSize: font.monoHeading.size, color: screen.olive.primary, textAlign: 'center', ...glow }}>{text}</Text>
  );

  const panel = target ? (
    // Warstwa połyka dotyk, żeby pod panelem nie dało się przewinąć zdjęcia ani kliknąć ustawień.
    // ScrollView: na małym telefonie w trybie z obudową lista powodów jest wyższa niż ekran urządzenia.
    <View onStartShouldSetResponder={() => true} style={{ position: 'absolute', top: 0, left: 0, right: 0, bottom: 0 }}>
      <ScrollView contentContainerStyle={{ flexGrow: 1, justifyContent: 'center' }} showsVerticalScrollIndicator={false} keyboardShouldPersistTaps="always">
        <View style={{ alignSelf: 'stretch', backgroundColor: color.dark1A, borderWidth: 1, borderColor: screen.olive.primary, borderRadius: 4, padding: 12, gap: 6, boxShadow: '0px 0px 8px 0px rgba(226,255,228,0.25)' } as any}>
          {phase === 'sent' ? (
            <>
              {title('REPORT SENT')}
              <Text style={{ ...caption, color: screen.olive.primary }}>THANK YOU. WE WILL REVIEW IT.</Text>
            </>
          ) : (
            <>
              {title('REPORT AI CONTENT')}
              <Text style={{ ...caption, color: screen.olive.secondary }}>WHAT IS WRONG WITH IT?</Text>
              <View style={{ alignSelf: 'stretch' }}>
                {REPORT_REASONS.map((r, i) => (
                  <PickRow key={r.key} label={r.label} value={reason === r.key ? '[X]' : '[ ]'} selected={i === cursor} onPress={() => { if (phase === 'form') pick(i); }} />
                ))}
                {attachRow >= 0 ? (
                  <PickRow label={`ATTACH ${imageName(target)}`} value={attach ? 'YES' : 'NO'} selected={cursor === attachRow} onPress={() => { if (phase === 'form') pick(attachRow); }} />
                ) : null}
              </View>
              <Text style={{ ...caption, color: screen.olive.secondary }}>{noticeText(target, attach)}</Text>
              {error ? <Text style={{ ...caption, color: color.recordRed }}>{error}</Text> : null}
              <Pressable
                onPress={submit}
                disabled={!reason || phase !== 'form'}
                accessibilityRole="button"
                style={{ alignSelf: 'stretch', alignItems: 'center', paddingVertical: 8, borderRadius: 2, backgroundColor: reason ? screen.olive.primary : screen.olive.inactive }}
              >
                <Text style={{ fontFamily: font.bodyLgBold.family, fontSize: font.bodyLgBold.size, color: color.dark21 }}>
                  {phase === 'sending' ? 'SENDING…' : reason ? 'SEND REPORT' : 'PICK A REASON'}
                </Text>
              </Pressable>
            </>
          )}
        </View>
      </ScrollView>
    </View>
  ) : null;

  return { isOpen: !!target, open, goBack, panel, keyboard };
}
