/**
 * 🎯 THỬ THÁCH PHỤ mỗi màn (anh Kha 02/12: "mục tiêu phụ lấy sao" — có lý do chơi lại màn đã 3 sao).
 * Mỗi màn 1 thử thách, chọn cố định theo mã màn (không cần viết tay cho 62 màn).
 * Đạt lần đầu: dấu 🎯 trên tiệm + chắc chắn rơi 1 món (saveSystem.grantChallengeReward).
 * Không tính khi có 🤖 máy chơi giúp hoặc ở chế độ LIVE / xem.
 */
import type { StageDefinition } from './types';

export type ChallengeKind = 'perfect_last' | 'few_towers' | 'early_calls' | 'no_sell' | 'no_leak';

export interface ChallengeTrack {
  /** Máu lúc bắt đầu đợt cuối (−1 = chưa tới đợt cuối) */
  livesAtLastWave: number;
  maxTowers: number;
  earlyCalls: number;
  sold: number;
}

export interface Challenge {
  kind: ChallengeKind;
  text: string;
  /** Tham số (số món tối đa / số lần gọi sớm) */
  n: number;
  done(t: ChallengeTrack, end: { won: boolean; lives: number; maxLives: number }): boolean;
}

function hash(s: string): number {
  let h = 7;
  for (const ch of s) h = (h * 31 + ch.charCodeAt(0)) % 100003;
  return h;
}

export function newTrack(): ChallengeTrack {
  return { livesAtLastWave: -1, maxTowers: 0, earlyCalls: 0, sold: 0 };
}

/** Thử thách của 1 màn (cố định theo mã màn). Màn tập đầu (stage_1) không có. */
export function challengeFor(stage: StageDefinition): Challenge | null {
  if (stage.id === 'stage_1') return null;
  const pads = stage.pads.length;
  const waves = stage.waves.length;
  const kinds: ChallengeKind[] = ['perfect_last', 'few_towers', 'early_calls', 'no_sell', 'no_leak'];
  const kind = kinds[hash(stage.id) % kinds.length]!;
  switch (kind) {
    case 'perfect_last':
      return { kind, n: 0, text: 'Đợt cuối không để lọt con nào', done: (t, e) => e.won && t.livesAtLastWave >= 0 && e.lives >= t.livesAtLastWave };
    case 'few_towers': {
      const n = Math.max(3, Math.round(pads * 0.55));
      return { kind, n, text: `Thắng mà chỉ đặt tối đa ${n} món`, done: (t, e) => e.won && t.maxTowers <= n };
    }
    case 'early_calls': {
      const n = Math.max(2, Math.round(waves * 0.4));
      return { kind, n, text: `Gọi đợt sớm ít nhất ${n} lần`, done: (t, e) => e.won && t.earlyCalls >= n };
    }
    case 'no_sell':
      return { kind, n: 0, text: 'Thắng mà không bán món nào', done: (t, e) => e.won && t.sold === 0 };
    case 'no_leak':
    default:
      return { kind: 'no_leak', n: 0, text: 'Giữ trọn tiệm: không để lọt con nào', done: (_t, e) => e.won && e.lives >= e.maxLives };
  }
}
