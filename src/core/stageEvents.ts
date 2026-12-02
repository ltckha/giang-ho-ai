/**
 * BIẾN CỐ GIỮA TRẬN cho màn tiệm phố thật (anh Kha 02/12: "màn chơi chưa hấp dẫn").
 * Mỗi tiệm 1 biến cố cố định theo loại tiệm, nổ ra ở đợt ~60%:
 * - rush     Giờ cao điểm: quái của đợt ùa vào dồn dập (khoảng cách ra quái còn 55%)
 * - blackout Cúp điện: 8 giây mọi món đánh chậm lại (40%)
 * - sale     Chợ xả hàng: 12 giây đặt / nâng món rẻ 30% (cơ hội — phải tiêu xu kịp)
 * - vip      Khách quen ghé: đợt đó không để lọt con nào → thưởng gấp đôi xu dọn đợt
 */
import type { StageDefinition } from './types';

export type StageEventKind = 'rush' | 'blackout' | 'sale' | 'vip';

export interface StageEvent {
  kind: StageEventKind;
  /** Đợt nổ ra biến cố (0 = đợt 1) */
  wave: number;
  /** Chữ hiện giữa màn khi nổ ra */
  text: string;
}

export const EVENT_BLACKOUT_SEC = 8;
export const EVENT_BLACKOUT_SLOW = 0.6;
export const EVENT_SALE_SEC = 12;
export const EVENT_SALE_PRICE = 0.7;
export const EVENT_RUSH_GAP = 0.55;

const TEXT: Record<StageEventKind, string> = {
  rush: '⏰ Giờ cao điểm! Quái ùa vào dồn dập',
  blackout: '🔌 Cúp điện! Món đánh chậm 8 giây',
  sale: '🏷️ Xả hàng! Đặt / nâng món rẻ 30% trong 12 giây',
  vip: '⭐ Khách quen ghé! Đợt này không lọt con nào → thưởng gấp đôi',
};

function hash(s: string): number {
  let h = 11;
  for (const ch of s) h = (h * 31 + ch.charCodeAt(0)) % 100003;
  return h;
}

/** Loại tiệm (tên) → biến cố hợp cảnh; còn lại chọn theo mã màn */
function kindOf(stage: StageDefinition): StageEventKind {
  const n = (stage.name ?? '').toLowerCase();
  const all: StageEventKind[] = ['rush', 'blackout', 'sale', 'vip'];
  if (/phở|cơm|lẩu|bánh mì|bánh căn|nướng|cháo|xíu mại|bánh tráng/.test(n)) return hash(stage.id) % 2 ? 'rush' : 'vip';
  if (/cà phê|trà|bar|kem|chè|yaourt|sữa/.test(n)) return hash(stage.id) % 2 ? 'blackout' : 'rush';
  if (/tạp hoá|ăn vặt|bánh quà|nhà sách|nhà thuốc/.test(n)) return hash(stage.id) % 2 ? 'sale' : 'vip';
  return all[hash(stage.id) % all.length]!;
}

/** Biến cố của màn: chỉ màn tiệm phố thật (có shopIndex) */
export function stageEventFor(stage: StageDefinition): StageEvent | null {
  if (!stage.shopIndex || stage.waves.length < 4) return null;
  const kind = kindOf(stage);
  return { kind, wave: Math.max(2, Math.floor(stage.waves.length * 0.6)), text: TEXT[kind] };
}
