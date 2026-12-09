import { Device, Screen } from '@apps-in-toss/web-framework';

/** [주파수, 초] 음을 이어 붙인 WAV. 파일을 받지 않으므로 지하에서 통신이 끊겨도 울린다. */
function wav(notes: [number, number][], volume: number): string {
  const rate = 22050;
  const samples = notes.flatMap(([hz, s]) =>
    Array.from({ length: Math.round(rate * s) }, (_, i) =>
      hz ? Math.sign(Math.sin((2 * Math.PI * hz * i) / rate)) * 0.4 + Math.sin((2 * Math.PI * hz * i) / rate) * 0.6 : 0));
  const v = new DataView(new ArrayBuffer(44 + samples.length * 2));
  const text = (at: number, s: string) => [...s].forEach((ch, i) => v.setUint8(at + i, ch.charCodeAt(0)));
  text(0, 'RIFF'); v.setUint32(4, 36 + samples.length * 2, true); text(8, 'WAVEfmt ');
  v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 1, true);
  v.setUint32(24, rate, true); v.setUint32(28, rate * 2, true); v.setUint16(32, 2, true); v.setUint16(34, 16, true);
  text(36, 'data'); v.setUint32(40, samples.length * 2, true);
  samples.forEach((s, i) => v.setInt16(44 + i * 2, s * volume * 32767, true));
  return URL.createObjectURL(new Blob([v], { type: 'audio/wav' }));
}

const SOUND = {
  silent: wav([[0, 0.1]], 0),
  soft: wav([[660, 0.15], [0, 0.1], [880, 0.2], [0, 0.9]], 0.25),
  strong: wav([[880, 0.14], [0, 0.06], [1175, 0.14], [0, 0.06], [880, 0.14], [0, 0.06], [1175, 0.2], [0, 0.4]], 0.95),
};

const audio = new Audio();
let timer: ReturnType<typeof setInterval> | undefined;
let unlocked = false;
export const isUnlocked = () => unlocked;

/** 사용자가 화면을 누른 순간에 불러야 이후 자동 재생이 허용된다. */
export async function unlock() {
  if (unlocked) return;
  if (!timer) audio.src = SOUND.silent; // 울리는 중이면 막혀 있던 알람 소리를 그대로 다시 튼다
  try { await audio.play(); unlocked = true; } catch { /* 다음 터치에서 다시 시도 */ }
}

function buzz(strong: boolean) {
  Device.triggerHaptic({ type: strong ? 'error' : 'tickMedium' }).catch(() => navigator.vibrate?.(strong ? 400 : 100));
}

export function ring(kind: 'soft' | 'strong') {
  stop();
  audio.src = SOUND[kind];
  audio.loop = true;
  audio.play().then(() => { unlocked = true; }, () => { unlocked = false; });
  buzz(kind === 'strong');
  timer = setInterval(() => buzz(kind === 'strong'), 1200);
}

export function stop() {
  clearInterval(timer);
  timer = undefined;
  audio.pause();
  audio.loop = false;
}

export function keepAwake(enabled: boolean) {
  Screen.setAwakeMode({ enabled }).catch(() => {});
}
