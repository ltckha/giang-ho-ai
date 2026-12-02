import { applyRoomPerk, roomPerkOf } from '../core/roomPerks';
import { pushProgress } from '../game/cloudSync';
import { isStreetStageUnlocked } from '../core/streetProgress';
import { TitleScene } from './TitleScene';
import { BootScene, FX_KEYS } from './BootScene';
import Phaser from 'phaser';
import { ELEMENT_INFO } from '../core/elements';
import { equipGear, getEquipped, getGearBonus, getVehicle, grantChallengeReward, grantStageDrops, loadTdSave, markTutorialDone, saveHardWin, saveTdProgress, shouldShowTutorial } from '../core/saveSystem';
import { stageGrantsVehicle, vehicleAppliesTo, VEHICLES, type VehicleId } from '../core/vehicles';
import { vehicleIconHtml } from '../game/vehicleUi';
import { BETTER_MIN, itemScoreDelta, RARITY_LABEL, statText, type GearItem, type GearSlotId } from '../core/equipment';
import { TutorialController } from '../core/tutorial';
import { ULTIMATE_COOLDOWN_SEC, ULTIMATE_MIN_STAGE, ultimateNameFor, ULTIMATE_ROLE_TEXT } from '../core/ultimates';
import { runBotTurn } from '../core/tdBot';
import { liveBotAct, LIVE_THINK_SEC, pickBestPlan, type LivePlan } from '../core/liveBot';
import { isLiveActive, isLiveMachine, liveOnStageEnd, registerLiveHost, type LiveStageData } from '../game/liveMode';
import {
  ALL_ENEMY_DEFINITIONS as ENEMY_DEFINITIONS,
  ALL_TOWER_DEFINITIONS as TOWER_DEFINITIONS,
  getStageTowerList,
  getTowerTierStats,
  REAL_STREET_SHOPS,
  REAL_STREET_STAGES,
  STAGES,
} from '../core/tdDefinitions';
import { calculateStarRating, TowerDefenseEngine } from '../core/tdEngine';
import type {
  ActiveEnemy,
  ActiveTower,
  CombatEvent,
  ElementType,
  EnemyId,
  TowerBranch,
  TowerId,
  TowerRole,
  StageId,
  StageDefinition,
} from '../core/types';
import {
  ATLAS_KEY,
  getAtlasFrameDataUrl,
  getEnemyAtlasKey,
  getEnemyFrameName,
  getEnemyWalkAnimKey,
  getGearAtlasFrameDataUrl,
  getGearIconFrameName,
  getStageMapKey,
  getStageMapUrl,
  getTowerAtlasKey,
  getTowerFrameName,
  getTowerTierKey,
} from '../game/atlasIcons';
import { FACADE_ATLAS_KEY, applyStreetAtlases, queueStreetAtlases } from '../game/sparkArt';
import { getStatMiniIconSvg, RARITY_THEME } from '../game/gearUiHelpers';
import { music } from '../game/music';
import { getInitialReduceMotion, loadRealStreetLoadout, saveReduceMotion } from '../game/preferences';
import { SCENE_KEYS } from '../game/sceneKeys';
import { sound } from '../game/sound';
import { getSynergyChainBonusPct, getSynergyExplanation } from '../game/synergyText';
import { TutorialOverlayView } from '../game/tutorialOverlay';
import { tr } from '../game/i18n';
import { challengeFor, newTrack, type Challenge, type ChallengeTrack } from '../core/challenges';

const LOGICAL_WIDTH = 360;
const LOGICAL_HEIGHT = 480;
/** Bước tính trận cố định (giây) — cùng với máy tự chơi / máy đo độ khó (liveBot SIM_STEP) */
const SIM_STEP = 1 / 60;
const STAGE2_LOGICAL_HEIGHT = 520;
const FIVE_EL_COLORS = [0xcbd5e1, 0x38bdf8, 0x59c173, 0xef4444, 0xd97706] as const;

interface ProjectileVisual {
  kind: TowerId;
  x: number;
  y: number;
  tx: number;
  ty: number;
  color: number;
  progress: number;
  speed: number;
  arcHeight: number;
  sprite?: Phaser.GameObjects.Image;
}

interface AreaEffectVisual {
  kind:
    | 'stomp'
    | 'mist'
    | 'silica'
    | 'heat'
    | 'snuff'
    | 'swat'
    | 'wind'
    | 'oven'
    | 'frost'
    | 'lime'
    | 'boss_shift'
    | 'heal'
    | 'ult_rapid'
    | 'ult_slam'
    | 'ult_lock'
    | 'ult_nova'
    | 'ult_support';
  x: number;
  y: number;
  radius: number;
  color: number;
  life: number;
  maxLife: number;
}

interface UltimateBeamVisual {
  x1: number;
  y1: number;
  x2: number;
  y2: number;
  color: number;
  life: number;
  maxLife: number;
}

interface ShardParticle {
  x: number;
  y: number;
  vx: number;
  vy: number;
  gravity: number;
  color: number;
  life: number;
  maxLife: number;
  size: number;
  shape: 'circle' | 'square' | 'drop';
}

interface DyingSpriteFx {
  sprite: Phaser.GameObjects.Sprite;
  kind: 'flip_spin' | 'scurry' | 'snuff';
  vx: number;
  vy: number;
  spinSpeed: number;
  life: number;
  maxLife: number;
}

interface FlyingMoney {
  x: number;
  y: number;
  tx: number;
  ty: number;
  progress: number;
  isBill: boolean;
  sprite?: Phaser.GameObjects.Image;
}

interface FloatingLabel {
  el: Phaser.GameObjects.Text;
  vy: number;
  life: number;
  maxLife: number;
  popScale: boolean;
}

interface RainDrop {
  lx: number;
  ly: number;
  len: number;
  speed: number;
  doorIdx?: 0 | 1;
}

interface PuddleRipple {
  lx: number;
  ly: number;
  life: number;
  maxLife: number;
  maxR: number;
  doorIdx?: 0 | 1;
}

interface TowerVisualRecord {
  sprite: Phaser.GameObjects.Sprite;
  tierKey: string;
  recoilTimer: number;
  flashTimer: number;
}

interface EnemyVisualRecord {
  sprite: Phaser.GameObjects.Sprite;
  lastX: number;
  bobPhase: number;
  currentElement: ElementType;
}

export class TdStageScene extends Phaser.Scene {
  public engine!: TowerDefenseEngine;
  public speedMultiplier: 1 | 2 | 3 = 1;
  public paused = false;
  public autoBotEnabled = false;
  public reduceMotion = false;
  public selectedPadId: string | null = null;

  private mapImage: Phaser.GameObjects.Image | null = null;
  private mapBackdrop: Phaser.GameObjects.Image | null = null;
  /** Màn tiệm phố thật: mặt tiền tiệm chính (Spark vẽ) đặt trên nền */
  private facadeImage: Phaser.GameObjects.Image | null = null;
  private placeholderMap: Phaser.GameObjects.Graphics | null = null;
  private padGraphics!: Phaser.GameObjects.Graphics;
  private synergyGraphics!: Phaser.GameObjects.Graphics;
  private overlayGraphics!: Phaser.GameObjects.Graphics;
  private fxGraphics!: Phaser.GameObjects.Graphics;
  private weatherGraphics!: Phaser.GameObjects.Graphics;

  private towerSprites = new Map<string, TowerVisualRecord>();
  private enemySprites = new Map<string, EnemyVisualRecord>();

  private hudRoot: HTMLDivElement | null = null;
  private ultButtonsRoot: HTMLDivElement | null = null;
  private chainLabelsRoot: HTMLDivElement | null = null;
  private fullCycleBannerRoot: HTMLDivElement | null = null;
  private fullCycleFxShown = false;
  private modalRoot: HTMLDivElement | null = null;
  private pauseMenuRoot: HTMLDivElement | null = null;
  private synergyTooltipRoot: HTMLDivElement | null = null;
  private bossBannerRoot: HTMLDivElement | null = null;
  private tutorial: TutorialController | null = null;
  private tutorialView: TutorialOverlayView | null = null;
  private bossBannerTimer = 0;
  private activeSynergyLinks = new Set<string>();
  private wasFullCycleActive = false;
  private lastChainLabelsKey = '';
  private resultShown = false;
  private lastDrops: GearItem[] = [];
  private lastVehicleUnlocked: VehicleId | null = null;
  private lastUpcomingWaveNum = -999;

  private floatingUltEls = new Map<string, HTMLButtonElement>();
  private towerUltMaxCd = new Map<string, number>();
  private ultSupportBeams: UltimateBeamVisual[] = [];
  private lastModalUltCdSec = -1;

  private projectiles: ProjectileVisual[] = [];
  private areaEffects: AreaEffectVisual[] = [];
  private particles: ShardParticle[] = [];
  private dyingSprites: DyingSpriteFx[] = [];
  private flyingMoney: FlyingMoney[] = [];
  private floatingLabels: FloatingLabel[] = [];
  private rainDrops: RainDrop[] = [];
  private ripples: PuddleRipple[] = [];
  private windLeaves: Array<{ lx: number; ly: number; vx: number; vy: number; rot: number; color: number }> = [];
  private fireworkTimer = 0;
  private animTimeSec = 0;
  private walletBounceTimer = 0;

  private mapOffsetX = 0;
  private mapOffsetY = 58;
  private mapScale = 1;

  constructor() {
    super({ key: SCENE_KEYS.TD_STAGE });
  }

  /* ---- Chế độ LIVE (Claude, game/liveMode.ts) ---- */
  private liveMode = false;
  private livePlan: LivePlan | null = null;
  /** Phòng vẽ theo khuôn + màn trùm phố thật vòng qua hẻm (đế nhỏ, anh Kha 02/12): đế ô 15/19, món 0,85 */
  private get padScale(): number {
    const st = this.engine?.stage;
    const small = String(st?.roomLayout ?? '').startsWith('khuon_') || (Boolean(st?.streetId) && !st?.shopIndex);
    return small ? 15 / 19 : 1;
  }
  private get towerScale(): number {
    return this.padScale < 1 ? 0.85 : 1;
  }
  /* ---- 🤖 Máy chơi giúp trong màn thường (anh Kha 02/12): bấm là máy chơi thay từ đúng chỗ đó, chạm là lấy lại.
   *      Màn có máy giúp: thắng không tính sao, không rơi đồ (anh Kha chốt). ---- */
  /* 🎯 thử thách phụ (src/core/challenges.ts) */
  private challenge: Challenge | null = null;
  private chTrack: ChallengeTrack = newTrack();
  /** null = không tính (máy giúp / LIVE), true / false = đạt / chưa đạt lần này */
  private chResult: boolean | null = null;
  private chNew = false;
  private assistOn = false;
  private assistUsed = false;
  private assistPlan: LivePlan | null = null;
  private assistRoot: HTMLDivElement | null = null;
  private liveClock = 0;
  private liveNextThink = 0;

  public setLivePlan(plan: LivePlan | null): void {
    this.livePlan = plan;
    this.liveNextThink = this.liveClock;
  }

  public liveLabel(text: string, color: string): void {
    const { width } = this.scale;
    this.spawnFloatingLabel(width * 0.5, 120, text, color, 18, true);
  }

  /** Bật 1 hình hiệu ứng Spark: phóng to + mờ dần (+ xoay nếu cần) */
  private fxPop(
    key: string,
    x: number,
    y: number,
    sizePx: number,
    opts: { dur?: number; spin?: number; from?: number; delay?: number; depth?: number; alpha?: number } = {},
  ): void {
    if (!this.textures.exists(key)) return;
    const img = this.add.image(x, y, key).setDepth(opts.depth ?? 34).setAlpha(0);
    const base = sizePx / Math.max(img.width, img.height);
    const from = opts.from ?? 0.35;
    img.setScale(base * from);
    const dur = (opts.dur ?? 520) * (this.reduceMotion ? 0.6 : 1);
    // Phóng to nhanh rồi giữ rõ, gần cuối mới tan
    this.tweens.add({
      targets: img,
      delay: opts.delay ?? 0,
      scale: base,
      angle: opts.spin ?? 0,
      duration: dur,
      ease: 'Back.easeOut',
      onStart: () => img.setAlpha(opts.alpha ?? 1),
      onComplete: () => img.destroy(),
    });
    this.tweens.add({
      targets: img,
      delay: (opts.delay ?? 0) + dur * 0.55,
      alpha: 0,
      duration: dur * 0.45,
      ease: 'Quad.easeIn',
    });
  }

  private towerScreenPos(padId: string): { x: number; y: number } | null {
    const t = this.engine.getTowerAtPad(padId);
    return t ? this.toScreen(t.x, t.y) : null;
  }

  /** Bay 1 bản sao hình món (tuyệt chiêu "đúng món" — anh Kha 25/11) */
  private flyItem(
    tex: { key: string; frame: string | number },
    from: { x: number; y: number },
    to: { x: number; y: number },
    sizePx: number,
    opts: { delay?: number; dur?: number; arc?: number; spin?: number; onHit?: () => void; drop?: boolean } = {},
  ): void {
    const img = this.add.image(from.x, from.y, tex.key, tex.frame).setDepth(35).setAlpha(0);
    const k = sizePx / Math.max(img.width, img.height);
    img.setScale(k * (opts.drop ? 1.6 : 0.6));
    const dur = (opts.dur ?? 420) * (this.reduceMotion ? 0.7 : 1);
    const arc = opts.arc ?? 40;
    const sx = opts.drop ? to.x : from.x;
    const sy = opts.drop ? to.y - 220 * this.mapScale : from.y;
    const prog = { t: 0 };
    this.tweens.add({
      targets: prog,
      t: 1,
      delay: opts.delay ?? 0,
      duration: dur,
      ease: opts.drop ? 'Quad.easeIn' : 'Sine.easeInOut',
      onStart: () => img.setAlpha(1),
      onUpdate: () => {
        const t = prog.t;
        img.x = sx + (to.x - sx) * t;
        img.y = sy + (to.y - sy) * t - (opts.drop ? 0 : Math.sin(Math.PI * t) * arc * this.mapScale);
        img.angle = (opts.spin ?? 540) * t;
        img.setScale(k * (opts.drop ? 1.6 - 0.4 * t : 0.6 + 0.5 * Math.sin(Math.PI * t) + 0.2 * t));
      },
      onComplete: () => {
        opts.onHit?.();
        this.tweens.add({ targets: img, alpha: 0, scale: img.scale * 1.3, duration: 160, onComplete: () => img.destroy() });
      },
    });
  }

  public fxUpgrade(padId: string): void {
    const p = this.towerScreenPos(padId);
    if (p) this.fxPop('fx_nang_cap', p.x, p.y - 18 * this.mapScale, 62 * this.mapScale, { from: 0.4, dur: 620 });
  }

  private lastCounterFxMs = 0;
  private simAcc = 0;
  private lastCounterLabelMs = -1000;

  /** Hiệu ứng chiêu xe (Spark đợt 31): hình lớn giữa sân + nhỏ trên từng quái + tên chiêu */
  public vehicleFx(): void {
    const v = this.engine.vehicle;
    if (!v) return;
    const key = `fx_${v.id === 'di_bo' ? 'xe_di_bo' : v.id}`;
    const { width, height } = this.scale;
    this.fxPop(key, width / 2, height * 0.45, Math.min(width, height) * 0.62, { from: 0.25, dur: 1100, spin: 0, depth: 36 });
    this.engine.enemies.slice(0, 8).forEach((e, k) => {
      const ep = this.toScreen(e.x, e.y);
      this.fxPop(key, ep.x, ep.y, 46 * this.mapScale, { from: 0.4, dur: 700, delay: 200 + k * 60 });
    });
    this.spawnFloatingLabel(width / 2, height * 0.45 - Math.min(width, height) * 0.3, `🛵 ${v.activeName}!`, '#ffe066', 18, true);
    sound.playUltimate('aoe_splash');
  }

  private liveTapFx(padId: string, text: string): void {
    const pad = this.engine.stage.pads.find((p) => p.id === padId);
    if (!pad) return;
    const sp = this.toScreen(pad.x, pad.y);
    const ring = this.add.circle(sp.x, sp.y, 10 * this.mapScale).setStrokeStyle(3, 0xffffff, 0.95).setDepth(40);
    this.tweens.add({ targets: ring, scale: 3, alpha: 0, duration: 520, ease: 'Cubic.easeOut', onComplete: () => ring.destroy() });
    this.spawnFloatingLabel(sp.x, sp.y - 26 * this.mapScale, text, '#fff3c4', 13, true);
  }

  /** Tải nền màn + hiệu ứng ngay lúc vào màn (không tải sẵn lúc mở game) — Claude 24/11 */
  public preload(): void {
    const data = this.scene.settings.data as { stageId?: StageId } | undefined;
    const q = typeof window !== 'undefined' ? new URLSearchParams(window.location.search).get('stage') : null;
    const sid = (data?.stageId ?? (q === '2' ? 'stage_2' : q === '3' ? 'stage_3' : q === '4' ? 'stage_4' : 'stage_1')) as StageId;
    const key = getStageMapKey(sid);
    const url = getStageMapUrl(sid);
    if (key && url && !this.textures.exists(key)) this.load.image(key, url);
    for (const fx of FX_KEYS) if (!this.textures.exists(fx)) this.load.image(fx, `./assets/fx/${fx}.webp`);
    queueStreetAtlases(this); // hình phố Đà Lạt: chưa tải ở màn chính thì tải ở đây
  }

  private hardMode = false;

  public create(data?: { stageId?: StageId; forceTutorial?: boolean; loadout?: TowerId[]; live?: LiveStageData; hard?: boolean }): void {
    this.simAcc = 0;
    applyStreetAtlases(this, ATLAS_KEY);
    BootScene.registerStreetAnims(this);
    this.hardMode = Boolean(data?.hard);
    // Chọn màn: từ nút ở màn hình đầu, hoặc thêm ?stage=2 / ?stage=3 / ?stage=4 vào link (để thử / quay video)
    const params = typeof window !== 'undefined' ? new URLSearchParams(window.location.search) : null;
    let stageId: StageId = data?.stageId ?? 'stage_1';
    if (!data?.stageId && params) {
      const q = params.get('stage');
      if (q === '2') stageId = 'stage_2';
      if (q === '3') stageId = 'stage_3';
      if (q === '4') stageId = 'stage_4';
    }
    this.liveMode = isLiveActive();
    const isVideoMode = params?.get('video') === '1' || this.liveMode;
    this.videoMode = isVideoMode;
    const isBotQuery = params?.get('bot') === '1';

    const stageDef = STAGES[stageId];
    const save = loadTdSave();
    let resolvedLoadout: TowerId[] | undefined;
    if (stageDef.loadoutSize) {
      const allowed = stageDef.towerIds ?? [];
      const candidate =
        data?.loadout ??
        (stageId === 'stage_4'
          ? save.streetLoadout
          : (loadRealStreetLoadout(stageId, allowed, stageDef.loadoutSize) as TowerId[] | null) ?? undefined);
      const valid = candidate?.filter((id) => allowed.includes(id)).slice(0, stageDef.loadoutSize);
      resolvedLoadout = valid && valid.length === stageDef.loadoutSize ? valid : stageDef.defaultLoadout;
      // Màn tiệm: luôn dùng bộ món của tiệm (không chọn trước — anh Kha 25/11)
      if (stageDef.shopIndex && !data?.loadout) resolvedLoadout = stageDef.defaultLoadout;
    }

    // Trang bị chủ tiệm đang mặc (lưu trên máy)
    this.engine = new TowerDefenseEngine(stageDef, {
      gear: applyRoomPerk(data?.live?.gear ?? getGearBonus(save), stageDef),
      loadout: resolvedLoadout,
      // Xe chỉ có tác dụng khi ra phố (Claude, vehicles.ts)
      vehicle: vehicleAppliesTo(stageDef) ? getVehicle(save) : undefined,
      hard: this.hardMode,
    });
    this.lastVehicleUnlocked = null;
    const perk = roomPerkOf(stageDef);
    if (perk)
      this.time.delayedCall(600, () => {
        if (!this.hudRoot) return;
        const el = document.createElement('div');
        el.className = 'td-first-tip td-perk-tip';
        el.dataset.testid = 'td-room-perk';
        el.innerHTML = `<img class="td-perk-ico" src="./assets/ui/${perk.art}.webp" alt="" /><span><b>${perk.name}</b>: ${perk.text}</span>`;
        this.hudRoot.appendChild(el);
        this.time.delayedCall(3500, () => el.remove());
      });
    music.setTrack(
      stageId === 'stage_4'
        ? 'boss'
        : stageId === 'stage_1' || stageId === 'stage_2' || stageId === 'stage_3'
          ? stageId
          : stageId === 'street_pho_ca_phe'
            ? 'stage_3'
            : 'stage_2',
    );
    this.lastDrops = [];
    this.fullCycleFxShown = false;
    // Nhớ tốc độ x2 giữa các màn (Antigravity rà 24/11)
    const savedSpeed = (() => {
      try {
        const v = localStorage.getItem('gonpho_toc_do');
        return v === '3' ? 3 : v === '2' ? 2 : 1;
      } catch {
        return 1;
      }
    })();
    this.speedMultiplier = isVideoMode ? 2 : savedSpeed;
    this.paused = false;
    this.autoBotEnabled = isVideoMode && isBotQuery && !this.liveMode;
    this.livePlan = data?.live?.plan ?? null;
    this.assistOn = false;
    this.assistUsed = false;
    this.assistPlan = null;
    this.chTrack = newTrack();
    this.chResult = null;
    this.chNew = false;
    this.liveClock = 0;
    this.liveNextThink = 0;
    if (this.liveMode) registerLiveHost(this, Boolean(this.livePlan));
    this.challenge = this.liveMode || this.hardMode ? null : challengeFor(this.engine.stage);
    this.reduceMotion = getInitialReduceMotion();
    this.selectedPadId = null;
    this.activeSynergyLinks = new Set();
    this.wasFullCycleActive = false;
    this.lastChainLabelsKey = '';
    this.bossBannerTimer = 0;
    this.resultShown = false;
    this.lastUpcomingWaveNum = -999;
    this.tutorial = null;

    this.floatingUltEls.clear();
    this.towerUltMaxCd.clear();
    this.ultSupportBeams = [];
    this.lastModalUltCdSec = -1;

    this.projectiles = [];
    this.areaEffects = [];
    this.particles = [];
    this.dyingSprites = [];
    this.flyingMoney = [];
    this.floatingLabels = [];
    this.windLeaves = [];
    this.towerSprites.clear();
    this.enemySprites.clear();
    this.animTimeSec = 0;
    this.fireworkTimer = 0;
    this.walletBounceTimer = 0;

    this.cameras.main.setBackgroundColor('#241811');

    this.computeViewportTransform();

    this.mapImage = null;
    this.mapBackdrop = null;
    this.placeholderMap = null;
    const mapKey = getStageMapKey(this.engine.stage.id);
    if (mapKey && this.textures.exists(mapKey)) {
      // Nền phủ kín màn hình dài (Claude 24/11): chính hình nền phóng to, tối & mờ — hết 2 dải trống trên / dưới
      this.mapBackdrop = this.add.image(0, 0, mapKey).setOrigin(0.5).setDepth(0).setTint(0x8a7766).setAlpha(0.55);
      this.mapImage = this.add
        .image(this.mapOffsetX, this.mapOffsetY, mapKey)
        .setOrigin(0, 0)
        .setDepth(1);
      this.layoutMapImage();
    } else {
      this.placeholderMap = this.add.graphics().setDepth(1);
      this.layoutMapImage();
    }

    this.facadeImage = null;
    const featArt = this.engine.stage.featuredTowerId ? TOWER_DEFINITIONS[this.engine.stage.featuredTowerId]?.art : undefined;
    const fTex = this.textures.exists(FACADE_ATLAS_KEY) ? this.textures.get(FACADE_ATLAS_KEY) : null;
    const fk = [this.engine.stage.facadeKey, featArt ? `facade_${featArt}` : undefined].find((k) => k && fTex?.has(k));
    if (fk && this.engine.stage.facadeSpot) {
      this.facadeImage = this.add.image(0, 0, FACADE_ATLAS_KEY, fk).setOrigin(0.5, 0.5).setDepth(2);
      this.layoutMapImage();
    }

    this.padGraphics = this.add.graphics().setDepth(4);
    this.synergyGraphics = this.add.graphics().setDepth(7);
    this.overlayGraphics = this.add.graphics().setDepth(22);
    this.fxGraphics = this.add.graphics().setDepth(26);
    this.weatherGraphics = this.add.graphics().setDepth(28);

    this.initRainDrops();
    this.mountHud();

    // Hướng dẫn chơi lần đầu (Màn 1, dùng TutorialController ở src/core/tutorial.ts)
    if (stageId === 'stage_1' && !isVideoMode && (data?.forceTutorial || shouldShowTutorial())) {
      this.startTutorial();
    }

    const onResize = () => {
      this.computeViewportTransform();
      this.layoutMapImage();
      this.syncAllSpritePositions();
      this.refreshHud();
      this.syncTutorialOverlay();
    };
    this.scale.on('resize', onResize);
    // gỡ khi rời màn (đánh giá độc lập T9: mỗi lần vào màn gắn thêm 1 bộ nghe)
    this.events.once('shutdown', () => this.scale.off('resize', onResize));

    this.input.on('pointerdown', (pointer: Phaser.Input.Pointer) => {
      this.handleCanvasTap(pointer.x, pointer.y);
    });

    if (typeof window !== 'undefined') {
      (window as unknown as { __TD_SCENE__?: TdStageScene }).__TD_SCENE__ = this;
    }

    this.events.once(Phaser.Scenes.Events.SHUTDOWN, () => {
      this.cleanupAllSprites();
      this.unmountDom();
    });
  }

  private getLogicalHeight(): number {
    return this.engine.stage.id === 'stage_1' ? LOGICAL_HEIGHT : STAGE2_LOGICAL_HEIGHT;
  }

  private initRainDrops(): void {
    this.rainDrops = [];
    this.ripples = [];
    this.windLeaves = [];
    const stageId = this.engine.stage.id;
    if (stageId === 'stage_4') {
      // Trận Trùm Phố: mưa bão xiên mạnh phủ toàn phố dốc + gió cuốn lá
      for (let i = 0; i < 34; i += 1) {
        this.rainDrops.push({
          lx: Math.random() * LOGICAL_WIDTH,
          ly: Math.random() * STAGE2_LOGICAL_HEIGHT,
          len: 10 + Math.random() * 8,
          speed: 145 + Math.random() * 70,
        });
      }
      const leafPalette = [0x74c365, 0x59a653, 0xe8a547, 0xd97706];
      for (let i = 0; i < 12; i += 1) {
        this.windLeaves.push({
          lx: Math.random() * LOGICAL_WIDTH,
          ly: Math.random() * STAGE2_LOGICAL_HEIGHT,
          vx: -38 - Math.random() * 44,
          vy: 28 + Math.random() * 34,
          rot: Math.random() * Math.PI * 2,
          color: leafPalette[i % leafPalette.length]!,
        });
      }
      return;
    }
    if (stageId.startsWith('street_') && this.engine.stage.shopIndex) return; // trong phòng tiệm: không mưa (Antigravity rà 24/11)
    if (stageId.startsWith('street_')) {
      const isNight = stageId === 'street_tang_bat_ho';
      for (let i = 0; i < (isNight ? 20 : 12); i += 1) {
        this.rainDrops.push({
          lx: Math.random() * LOGICAL_WIDTH,
          ly: Math.random() * STAGE2_LOGICAL_HEIGHT,
          len: isNight ? 7 + Math.random() * 5 : 5 + Math.random() * 4,
          speed: isNight ? 88 + Math.random() * 40 : 52 + Math.random() * 28,
        });
      }
      return;
    }
    if (stageId === 'stage_3') {
      // Sương sớm & mưa phùn nhẹ ngoài cả 2 cửa Tiệm Hoa (cửa chính trên trái & cửa nhà kính trên phải)
      for (let i = 0; i < 20; i += 1) {
        const doorIdx: 0 | 1 = i % 2 === 0 ? 0 : 1;
        this.rainDrops.push({
          lx: doorIdx === 0 ? 10 + Math.random() * 62 : 298 + Math.random() * 58,
          ly: Math.random() * 40,
          len: 6 + Math.random() * 5,
          speed: 62 + Math.random() * 38,
          doorIdx,
        });
      }
      this.ripples = [
        { lx: 38, ly: 18, life: 0.25, maxLife: 1.5, maxR: 9, doorIdx: 0 },
        { lx: 328, ly: 18, life: 0.9, maxLife: 1.5, maxR: 9, doorIdx: 1 },
      ];
      return;
    }
    const isStage2 = stageId === 'stage_2';
    for (let i = 0; i < 18; i += 1) {
      this.rainDrops.push({
        lx: isStage2 ? 140 + Math.random() * 82 : Math.random() * 112,
        ly: isStage2 ? Math.random() * 42 : Math.random() * 68,
        len: 7 + Math.random() * 6,
        speed: 75 + Math.random() * 45,
      });
    }
    this.ripples = isStage2
      ? [
          { lx: 162, ly: 19, life: 0.2, maxLife: 1.4, maxR: 10 },
          { lx: 196, ly: 24, life: 0.85, maxLife: 1.5, maxR: 9 },
        ]
      : [
          { lx: 22, ly: 34, life: 0.2, maxLife: 1.4, maxR: 11 },
          { lx: 64, ly: 16, life: 0.9, maxLife: 1.5, maxR: 10 },
        ];
  }

  private layoutMapImage(): void {
    const logicalH = this.getLogicalHeight();
    if (this.placeholderMap) {
      const g = this.placeholderMap;
      g.clear();
      g.fillStyle(0x3a2a1c, 1);
      g.fillRect(this.mapOffsetX, this.mapOffsetY, LOGICAL_WIDTH * this.mapScale, logicalH * this.mapScale);
      for (const path of this.engine.stage.paths) {
        g.lineStyle(26 * this.mapScale, 0x8a6a48, 1);
        g.beginPath();
        path.forEach((pt, i) => {
          const sp = this.toScreen(pt.x, pt.y);
          if (i === 0) g.moveTo(sp.x, sp.y);
          else g.lineTo(sp.x, sp.y);
        });
        g.strokePath();
      }
      for (const path of this.engine.stage.paths) {
        const start = path[0];
        if (start) { const sp = this.toScreen(start.x, start.y); g.fillStyle(0x4ea8de, 1); g.fillCircle(sp.x, sp.y, 14 * this.mapScale); }
      }
      const end = this.engine.stage.paths[0]?.[this.engine.stage.paths[0].length - 1];
      if (end) { const sp = this.toScreen(end.x, end.y); g.fillStyle(0xe8c468, 1); g.fillRect(sp.x - 16 * this.mapScale, sp.y - 12 * this.mapScale, 32 * this.mapScale, 24 * this.mapScale); }
      return;
    }
    const spot = this.engine.stage.facadeSpot;
    if (this.facadeImage && spot) {
      const sp = this.toScreen(spot.x, spot.y);
      this.facadeImage.setPosition(sp.x, sp.y).setDisplaySize(spot.size * this.mapScale, spot.size * this.mapScale);
    }
    if (!this.mapImage) return;
    if (this.mapBackdrop) {
      const { width, height } = this.scale;
      const k = Math.max(width / this.mapBackdrop.width, height / this.mapBackdrop.height);
      this.mapBackdrop.setPosition(width / 2, height / 2).setScale(k);
    }
    this.mapImage.setPosition(this.mapOffsetX, this.mapOffsetY);
    this.mapImage.setDisplaySize(LOGICAL_WIDTH * this.mapScale, logicalH * this.mapScale);
  }

  private computeViewportTransform(): void {
    const { width, height } = this.scale;
    const logicalH = this.getLogicalHeight();
    // Máy tính bảng (anh Kha 26/11): thanh trên / dưới, bảng, chữ to theo màn hình — điện thoại giữ nguyên
    const z = this.hudZoom();
    document.documentElement.style.setProperty('--hud-z', String(z));
    const topHudH = 54 * z;
    const bottomHudH = 68 * z;
    const availW = Math.max(260, width - 8);
    const availH = Math.max(300, height - topHudH - bottomHudH);

    this.mapScale = Math.min(availW / LOGICAL_WIDTH, availH / logicalH);
    this.mapOffsetX = Math.round((width - LOGICAL_WIDTH * this.mapScale) * 0.5);
    this.mapOffsetY = Math.round(topHudH + (availH - logicalH * this.mapScale) * 0.5);
  }

  /** Hệ số phóng giao diện: 1 trên điện thoại, tới 1,6 trên máy tính bảng */
  private hudZoom(): number {
    const w = Math.min(this.scale.width, this.scale.height * 0.8);
    return w >= 600 ? Math.min(1.6, Math.max(1, w / 480)) : 1;
  }

  public toScreen(lx: number, ly: number): { x: number; y: number } {
    return {
      x: this.mapOffsetX + lx * this.mapScale,
      y: this.mapOffsetY + ly * this.mapScale,
    };
  }

  public toLogical(sx: number, sy: number): { x: number; y: number } {
    return {
      x: (sx - this.mapOffsetX) / this.mapScale,
      y: (sy - this.mapOffsetY) / this.mapScale,
    };
  }

  public getActiveSynergyLinks(): Array<{
    key: string;
    giver: ActiveTower;
    receiver: ActiveTower;
    midLogical: { x: number; y: number };
    midScreen: { x: number; y: number };
  }> {
    const links: Array<{
      key: string;
      giver: ActiveTower;
      receiver: ActiveTower;
      midLogical: { x: number; y: number };
      midScreen: { x: number; y: number };
    }> = [];
    for (const receiver of this.engine.towers) {
      if (!receiver.synergyFromUid) continue;
      const giver = this.engine.towers.find((t) => t.uid === receiver.synergyFromUid);
      if (!giver) continue;
      const mx = (giver.x + receiver.x) * 0.5;
      const my = (giver.y + receiver.y) * 0.5;
      links.push({
        key: `${giver.uid}->${receiver.uid}`,
        giver,
        receiver,
        midLogical: { x: mx, y: my },
        midScreen: this.toScreen(mx, my),
      });
    }
    return links;
  }

  private pointToSegmentDist(
    px: number,
    py: number,
    x1: number,
    y1: number,
    x2: number,
    y2: number,
  ): number {
    const vx = x2 - x1;
    const vy = y2 - y1;
    const lenSq = vx * vx + vy * vy;
    if (lenSq <= 0.0001) return Math.hypot(px - x1, py - y1);
    const t = Math.max(0, Math.min(1, ((px - x1) * vx + (py - y1) * vy) / lenSq));
    return Math.hypot(px - (x1 + vx * t), py - (y1 + vy * t));
  }

  private handleCanvasTap(screenX: number, screenY: number): void {
    if (this.engine.status !== 'playing') return;
    const pt = this.toLogical(screenX, screenY);

    let clickedPadId: string | null = null;
    let minDist = this.padScale < 1 ? 22 : 24; // vùng chạm vẫn ≥ 44 điểm ảnh cho ngón tay
    for (const pad of this.engine.stage.pads) {
      const d = Math.hypot(pad.x - pt.x, pad.y - pt.y);
      if (d <= minDist) {
        minDist = d;
        clickedPadId = pad.id;
      }
    }

    if (clickedPadId) {
      sound.playUiClick();
      this.closeSynergyTooltip();
      this.selectedPadId = clickedPadId;
      this.renderPadModal(clickedPadId);
      return;
    }

    // Kiểm tra người chơi có chạm vào đường sáng tương sinh không
    let tappedLink: { giver: ActiveTower; receiver: ActiveTower } | null = null;
    let minLineDist = 16;
    for (const link of this.getActiveSynergyLinks()) {
      const d = this.pointToSegmentDist(
        pt.x,
        pt.y,
        link.giver.x,
        link.giver.y,
        link.receiver.x,
        link.receiver.y,
      );
      if (d <= minLineDist) {
        minLineDist = d;
        tappedLink = link;
      }
    }

    if (tappedLink) {
      sound.playUiClick();
      if (this.selectedPadId) {
        this.selectedPadId = null;
        this.closePadModal();
      }
      this.showSynergyTooltip(tappedLink.giver, tappedLink.receiver);
      return;
    }

    this.closeSynergyTooltip();
    if (this.selectedPadId) {
      this.selectedPadId = null;
      this.closePadModal();
    }
  }

  public selectPadById(padId: string): void {
    this.closeSynergyTooltip();
    this.selectedPadId = padId;
    this.renderPadModal(padId);
  }

  public toggleReduceMotion(): void {
    this.reduceMotion = !this.reduceMotion;
    saveReduceMotion(this.reduceMotion);
    this.refreshHud();
  }

  private mountAssist(container: HTMLElement): void {
    const root = document.createElement('div');
    root.className = 'td-assist';
    root.innerHTML = `
      <div class="gp-watch-catch td-assist-catch" data-testid="assist-catch" hidden>
        <div class="gp-watch-pill">👆 Chạm để tự chơi tiếp từ đây</div>
      </div>
      <button type="button" class="td-assist-btn" data-testid="btn-assist" title="Máy chơi thay từ chỗ này (màn có máy giúp không tính sao, không rơi đồ)">🤖 Máy chơi</button>`;
    container.appendChild(root);
    this.assistRoot = root;
    root.querySelector('.td-assist-btn')?.addEventListener('click', () => this.setAssist(true));
    root.querySelector('.td-assist-catch')?.addEventListener('pointerdown', (ev) => {
      ev.preventDefault();
      ev.stopPropagation();
      this.setAssist(false);
    });
  }

  private setAssist(on: boolean): void {
    if (on && this.engine.status !== 'playing') return;
    this.assistOn = on;
    sound.playUiClick();
    if (on) {
      this.assistUsed = true;
      this.liveNextThink = this.liveClock;
      if (!this.assistPlan) {
        void pickBestPlan(this.engine.stage, { gear: this.engine.gear, loadout: this.engine.loadout ?? undefined }, 8).then((c) => {
          this.assistPlan = c.plan;
        });
      }
      this.spawnFloatingLabel(this.scale.width / 2, this.scale.height * 0.4, '🤖 Máy chơi giúp — không tính sao', '#ffe066', 15, true);
    } else {
      this.spawnFloatingLabel(this.scale.width / 2, this.scale.height * 0.4, '🙋 Bạn chơi tiếp', '#a7f3d0', 15, true);
    }
    this.syncAssist();
  }

  private syncAssist(): void {
    const r = this.assistRoot;
    if (!r) return;
    const playing = this.engine.status === 'playing';
    r.querySelector<HTMLElement>('.td-assist-catch')!.hidden = !(this.assistOn && playing);
    r.querySelector<HTMLElement>('.td-assist-btn')!.hidden = this.assistOn || !playing;
  }

  public tickSimulation(simDt: number): void {
    if (this.engine.status !== 'playing') return;
    const tr_ = this.chTrack;
    if (this.engine.towers.length > tr_.maxTowers) tr_.maxTowers = this.engine.towers.length;
    if (tr_.livesAtLastWave < 0 && this.engine.currentWaveIndex === this.engine.stage.waves.length - 1) tr_.livesAtLastWave = this.engine.lives;
    if (this.autoBotEnabled) {
      runBotTurn(this.engine);
    }
    const botPlan = this.livePlan && isLiveMachine() ? this.livePlan : this.assistOn ? this.assistPlan : null;
    if (botPlan) {
      this.liveClock += simDt;
      if (this.liveClock >= this.liveNextThink) {
        // Nhịp như người: mỗi lần nghĩ cách nhau ~0.8–1.2 lần nhịp chuẩn
        this.liveNextThink = this.liveClock + LIVE_THINK_SEC * (0.8 + Math.random() * 0.4);
        const act = liveBotAct(this.engine, botPlan);
        if (act) {
          if (act.kind === 'build' || act.kind === 'upgrade' || act.kind === 'ult_unlock') sound.playBuildOrUpgrade();
          const icon = { build: '＋', upgrade: '⬆', ult_unlock: '★', ult: '💥', vehicle: '🛵' }[act.kind];
          const name = act.defId ? getTowerTierStats(act.defId, 1).name ?? '' : '';
          if (act.padId) this.liveTapFx(act.padId, `${icon} ${name}`.trim());
          if (act.padId && (act.kind === 'upgrade' || act.kind === 'ult_unlock')) this.fxUpgrade(act.padId);
          if (act.kind === 'vehicle') this.vehicleFx();
        }
      }
    }
    // Bước tính cố định 1/60 giây (đánh giá độc lập V5): máy 30 / 60 / 120 Hz chơi ra cùng một kết quả
    this.simAcc += simDt;
    let n = 0;
    while (this.simAcc >= SIM_STEP && n < 60) {
      const events = this.engine.step(SIM_STEP);
      this.processCombatEvents(events);
      this.simAcc -= SIM_STEP;
      n += 1;
    }
    if (n >= 60) this.simAcc = 0;
  }

  public update(_time: number, deltaMs: number): void {
    const rawDt = Math.min(0.1, deltaMs / 1000);
    this.animTimeSec += rawDt;

    if (this.tutorial?.isActive()) {
      this.tutorial.sync(this.engine);
    }

    const tutorialPaused = this.tutorial?.shouldPause() ?? false;
    if (!this.paused && !tutorialPaused && this.engine.status === 'playing') {
      const simDt = rawDt * this.speedMultiplier;
      this.tickSimulation(simDt);
    }

    if (this.engine.status === 'won' && !this.reduceMotion) {
      this.fireworkTimer -= rawDt;
      if (this.fireworkTimer <= 0) {
        this.fireworkTimer = 0.55 + Math.random() * 0.45;
        this.spawnVictoryFirework();
      }
    }

    if (this.bossBannerTimer > 0) {
      this.bossBannerTimer = Math.max(0, this.bossBannerTimer - rawDt);
      if (this.bossBannerTimer === 0 && this.bossBannerRoot) {
        this.bossBannerRoot.innerHTML = '';
      }
    }

    this.syncSprites(rawDt);
    this.updateVisualEffects(rawDt);
    this.syncSynergyLinksAndDraw();
    this.drawPadHighlightsAndOverlays();
    this.drawFxAndWeather(rawDt);
    this.refreshHud();
    this.refreshUltimateButtons();
    this.syncTutorialOverlay();

    // Chuyển sang nhịp dồn khi Trùm xuất hiện trên sân
    if (this.engine.status === 'playing') {
      const hasBoss = this.engine.enemies.some(
        (e) => e.defId === 'fl_monsoon' || e.defId === 'boss_water' || e.defId === 'st_bao_loc',
      );
      const sid = this.engine.stage.id;
      music.setTrack(
        hasBoss || sid === 'stage_4'
          ? 'boss'
          : sid === 'stage_1' || sid === 'stage_2' || sid === 'stage_3'
            ? sid
            : sid === 'street_pho_ca_phe'
              ? 'stage_3'
              : 'stage_2',
      );
    }

    if (this.engine.status !== 'playing' && !this.resultShown) {
      this.resultShown = true;
      this.closeSynergyTooltip();
      this.closePauseMenu();
      this.tutorial?.skip();
      this.syncTutorialOverlay();
      if (this.bossBannerRoot) this.bossBannerRoot.innerHTML = '';
      if (this.fullCycleBannerRoot) this.fullCycleBannerRoot.innerHTML = '';
      if (this.chainLabelsRoot) this.chainLabelsRoot.innerHTML = '';
      if (this.engine.status === 'won' && !this.reduceMotion) {
        for (let i = 0; i < 3; i += 1) this.spawnVictoryFirework();
      }
      this.assistOn = false;
      this.syncAssist();
      this.showStageResultModal();
      if (this.liveMode) liveOnStageEnd(this.engine.status === 'won');
    }
  }

  private syncAllSpritePositions(): void {
    for (const tower of this.engine.towers) {
      const rec = this.towerSprites.get(tower.uid);
      if (rec) {
        const sp = this.toScreen(tower.x, tower.y - 3);
        rec.sprite.setPosition(sp.x, sp.y);
      }
    }
    for (const enemy of this.engine.enemies) {
      const rec = this.enemySprites.get(enemy.uid);
      if (rec) {
        const sp = this.toScreen(enemy.x, enemy.y);
        rec.sprite.setPosition(sp.x, sp.y);
      }
    }
  }

  /** Mẹo 1 dòng khi gặp quái mới lần đầu (Claude) — nhớ trên máy, mỗi loại chỉ báo 1 lần */
  private seenTipIds: Set<string> | null = null;
  private videoMode = false;
  private tipQueue: string[] = [];
  private tipShowing = false;
  private checkFirstTimeTips(): void {
    if (!this.seenTipIds) {
      try {
        this.seenTipIds = new Set(JSON.parse(localStorage.getItem('gonpho_da_gap') ?? '[]') as string[]);
      } catch {
        this.seenTipIds = new Set();
      }
    }
    for (const e of this.engine.enemies) {
      const kind = ENEMY_DEFINITIONS[e.defId]?.trait === 'boss' ? `boss:${e.defId}` : `trait:${e.trait}`;
      if (this.seenTipIds.has(kind)) continue;
      this.seenTipIds.add(kind);
      const def = ENEMY_DEFINITIONS[e.defId];
      if (def) this.tipQueue.push(`${def.name}: ${def.traitLabel}`);
      try {
        localStorage.setItem('gonpho_da_gap', JSON.stringify([...this.seenTipIds]));
      } catch {
        /* bỏ qua */
      }
    }
    if (!this.tipShowing && this.tipQueue.length && this.hudRoot) {
      const msg = this.tipQueue.shift()!;
      const el = document.createElement('div');
      el.className = 'td-first-tip';
      el.textContent = `💡 ${msg}`;
      this.hudRoot.appendChild(el);
      this.tipShowing = true;
      this.time.delayedCall(2600, () => {
        el.remove();
        this.tipShowing = false;
      });
    }
  }

  private syncSprites(dt: number): void {
    if (!this.videoMode) this.checkFirstTimeTips();
    // 1. Đồng bộ Sprite các món giữ tiệm (tự chọn gon_tiem_atlas hoặc streets_atlas)
    const activeTowerUids = new Set<string>();
    for (const tower of this.engine.towers) {
      activeTowerUids.add(tower.uid);
      const tierKey = getTowerTierKey(tower.tier, tower.branch);
      const sp = this.toScreen(tower.x, tower.y - 4);
      const baseDisplay = (tower.tier === 3 ? 47 : tower.tier === 2 ? 44 : 41) * this.towerScale * this.mapScale;
      const atlasKey = getTowerAtlasKey(tower.defId);

      let rec = this.towerSprites.get(tower.uid);
      if (!rec && this.textures.exists(atlasKey)) {
        const frame = getTowerFrameName(tower.defId, tower.tier, tower.branch, 0);
        const sprite = this.add.sprite(sp.x, sp.y, atlasKey, frame).setDepth(10 + tower.y * 0.01);
        rec = { sprite, tierKey, recoilTimer: 0, flashTimer: 0 };
        this.towerSprites.set(tower.uid, rec);
      }

      if (rec) {
        if (rec.tierKey !== tierKey) {
          rec.tierKey = tierKey;
          rec.sprite.stop();
          rec.sprite.setFrame(getTowerFrameName(tower.defId, tower.tier, tower.branch, 0));
          rec.recoilTimer = 0.22;
        }

        let scaleX = 1;
        let scaleY = 1;
        let shakeX = 0;

        if (rec.recoilTimer > 0) {
          rec.recoilTimer = Math.max(0, rec.recoilTimer - dt);
          const k = Math.sin((rec.recoilTimer / 0.18) * Math.PI);
          scaleX = 1 - k * 0.12;
          scaleY = 1 + k * 0.14;
        }
        if (rec.flashTimer > 0) {
          rec.flashTimer = Math.max(0, rec.flashTimer - dt);
        }

        if (tower.disruptedRemaining > 0) {
          shakeX = Math.sin(this.animTimeSec * 40) * 2.5 * this.mapScale;
          rec.sprite.setTint(0xa8b8cc);
        } else if (rec.flashTimer > 0) {
          rec.sprite.setTint(0xfff4c2);
        } else {
          rec.sprite.clearTint();
        }

        rec.sprite.setPosition(sp.x + shakeX, sp.y);
        rec.sprite.setDisplaySize(baseDisplay * scaleX, baseDisplay * scaleY);
      }
    }

    for (const [uid, rec] of this.towerSprites.entries()) {
      if (!activeTowerUids.has(uid)) {
        rec.sprite.destroy();
        this.towerSprites.delete(uid);
      }
    }

    // 2. Đồng bộ Sprite bọn phá đồ & Trùm
    const activeEnemyUids = new Set<string>();
    for (const enemy of this.engine.enemies) {
      activeEnemyUids.add(enemy.uid);
      const def = ENEMY_DEFINITIONS[enemy.defId];
      const sp = this.toScreen(enemy.x, enemy.y);
      const isMajorBoss = enemy.defId === 'fl_monsoon' || enemy.defId === 'st_bao_loc';
      const targetDim = Math.max(24, def.radius * (enemy.defId === 'st_bao_loc' ? 3.35 : isMajorBoss ? 3.15 : 2.75)) * this.mapScale;
      const atlasKey = getEnemyAtlasKey(enemy.defId);

      let rec = this.enemySprites.get(enemy.uid);
      if (!rec && this.textures.exists(atlasKey)) {
        const frame = getEnemyFrameName(enemy.defId, 0, enemy.element);
        const sprite = this.add.sprite(sp.x, sp.y, atlasKey, frame).setDepth(15 + enemy.y * 0.01);
        const animKey = getEnemyWalkAnimKey(enemy.defId, enemy.element);
        if (this.anims.exists(animKey)) {
          sprite.play(animKey);
        }
        rec = {
          sprite,
          lastX: enemy.x,
          bobPhase: Math.random() * Math.PI * 2,
          currentElement: enemy.element,
        };
        this.enemySprites.set(enemy.uid, rec);
      }

      if (rec) {
        // Khi Trùm đổi hành (Mùa Nồm 3 hành / Bão Lốc Cuối Mùa 5 hành), chuyển sang bộ khung màu hành tương ứng
        if (rec.currentElement !== enemy.element) {
          rec.currentElement = enemy.element;
          const nextAnim = getEnemyWalkAnimKey(enemy.defId, enemy.element);
          if (this.anims.exists(nextAnim)) {
            rec.sprite.play(nextAnim, true);
          } else {
            rec.sprite.setFrame(getEnemyFrameName(enemy.defId, 0, enemy.element));
          }
        }

        const dx = enemy.x - rec.lastX;
        if (Math.abs(dx) > 0.15) {
          const faceRight = dx > 0;
          const defaultFacesLeft = enemy.defId === 'split_fire' || enemy.defId === 'split_fire_mini';
          rec.sprite.setFlipX(defaultFacesLeft ? faceRight : !faceRight);
        }
        rec.lastX = enemy.x;

        if (enemy.defId === 'fl_snail' && !this.reduceMotion && Math.random() < dt * 3.5) {
          this.particles.push({
            x: sp.x + (Math.random() - 0.5) * 6 * this.mapScale,
            y: sp.y + 8 * this.mapScale,
            vx: 0,
            vy: 0,
            gravity: 0,
            color: 0x7dd3fc,
            life: 0.7,
            maxLife: 0.7,
            size: 4.2 * this.mapScale,
            shape: 'circle',
          });
        }

        const bob = this.reduceMotion
          ? 0
          : Math.abs(Math.sin(this.animTimeSec * (enemy.flying ? 7 : 9) + rec.bobPhase)) *
            (enemy.flying ? 4.2 : isMajorBoss ? 3.4 : 2.6) *
            this.mapScale;

        rec.sprite.setPosition(sp.x, sp.y - bob - (enemy.flying ? 4 * this.mapScale : 0));
        rec.sprite.setDepth(15 + enemy.y * 0.01);
        rec.sprite.setDisplaySize(targetDim, targetDim);

        if (enemy.hitFlashRemaining > 0) {
          rec.sprite.setTintFill(0xffffff);
        } else if (enemy.stunRemaining > 0) {
          rec.sprite.setTint(0xb5f3ff);
        } else if (enemy.slowRemaining > 0) {
          rec.sprite.setTint(0x7ad6ff);
        } else {
          rec.sprite.clearTint();
        }
      }
    }

    for (const [uid, rec] of this.enemySprites.entries()) {
      if (!activeEnemyUids.has(uid)) {
        rec.sprite.destroy();
        this.enemySprites.delete(uid);
      }
    }
  }

  private processCombatEvents(events: CombatEvent[]): void {
    const hasAtlas = this.textures.exists(ATLAS_KEY);

    for (const ev of events) {
      const sPos = this.toScreen(ev.x, ev.y);
      if (ev.type === 'shot' && ev.targetX !== undefined && ev.targetY !== undefined) {
        const tPos = this.toScreen(ev.targetX, ev.targetY);
        const color = ev.element ? ELEMENT_INFO[ev.element].colorInt : 0xffffff;
        const towerDefId = ev.towerDefId ?? 'wood_tower';

        // Kích hoạt hoạt ảnh 3 khung + giật nảy + lóe sáng cho món vừa đánh
        if (ev.towerUid) {
          const trec = this.towerSprites.get(ev.towerUid);
          if (trec) {
            trec.recoilTimer = 0.18;
            trec.flashTimer = 0.12;
            const animKey = `anim_fire_${towerDefId}_${trec.tierKey}`;
            if (this.anims.exists(animKey)) {
              trec.sprite.play(animKey, true);
            }
          }
        }

        // Hiệu ứng đòn đánh RIÊNG cho từng món giữ tiệm (Màn 1 & Màn 2)
        if (towerDefId === 'wood_tower') {
          // Dép tông xoay vèo tới mục tiêu
          const sp = hasAtlas
            ? this.add
                .image(sPos.x, sPos.y, ATLAS_KEY, 'proj_dep_tong')
                .setDisplaySize(22 * this.mapScale, 22 * this.mapScale)
                .setDepth(27)
            : undefined;
          this.projectiles.push({
            kind: 'wood_tower',
            x: sPos.x,
            y: sPos.y,
            tx: tPos.x,
            ty: tPos.y,
            color,
            progress: 0,
            speed: 6.2,
            arcHeight: 16 * this.mapScale,
            sprite: sp,
          });
        } else if (towerDefId === 'metal_tower') {
          // Bốt đế đinh đạp mạnh có bụi & sóng xung kích bạc
          this.areaEffects.push({
            kind: 'stomp',
            x: tPos.x,
            y: tPos.y,
            radius: 26 * this.mapScale,
            color: ELEMENT_INFO.kim.colorInt,
            life: 0.28,
            maxLife: 0.28,
          });
          this.spawnDustBurst(tPos.x, tPos.y, 0xc9a57a, this.reduceMotion ? 3 : 6);
        } else if (towerDefId === 'water_tower') {
          // Xịt dưỡng da phun làn sương xanh dương làm chậm cả vùng
          this.projectiles.push({
            kind: 'water_tower',
            x: sPos.x,
            y: sPos.y,
            tx: tPos.x,
            ty: tPos.y,
            color: ELEMENT_INFO.thuy.colorInt,
            progress: 0,
            speed: 8.0,
            arcHeight: 0,
          });
          this.areaEffects.push({
            kind: 'mist',
            x: tPos.x,
            y: tPos.y,
            radius: (ev.splashRadius ?? 50) * this.mapScale,
            color: ELEMENT_INFO.thuy.colorInt,
            life: 0.45,
            maxLife: 0.45,
          });
        } else if (towerDefId === 'fire_tower') {
          // Túi xách quăng gói hút ẩm bay cầu vồng rồi văng hạt hút ẩm nổ cả bầy
          const sp = hasAtlas
            ? this.add
                .image(sPos.x, sPos.y, ATLAS_KEY, 'proj_silica')
                .setDisplaySize(20 * this.mapScale, 20 * this.mapScale)
                .setDepth(27)
            : undefined;
          this.projectiles.push({
            kind: 'fire_tower',
            x: sPos.x,
            y: sPos.y,
            tx: tPos.x,
            ty: tPos.y,
            color: ELEMENT_INFO.tho.colorInt,
            progress: 0,
            speed: 5.2,
            arcHeight: 34 * this.mapScale,
            sprite: sp,
          });
          this.areaEffects.push({
            kind: 'silica',
            x: tPos.x,
            y: tPos.y,
            radius: (ev.splashRadius ?? 54) * this.mapScale,
            color: ELEMENT_INFO.tho.colorInt,
            life: 0.34,
            maxLife: 0.34,
          });
        } else if (towerDefId === 'bk_swatter') {
          // Vỉ Đập Ruồi (Kim): vệt đập bạc sắc gọn (3B Vợt Điện thêm tia lửa điện xanh)
          const srcTower = ev.towerUid ? this.engine.towers.find((t) => t.uid === ev.towerUid) : undefined;
          const isElectric = srcTower?.tier === 3 && srcTower.branch === 'B';
          this.projectiles.push({
            kind: 'bk_swatter',
            x: sPos.x,
            y: sPos.y,
            tx: tPos.x,
            ty: tPos.y,
            color: isElectric ? 0x67e8f9 : ELEMENT_INFO.kim.colorInt,
            progress: 0,
            speed: 9.5,
            arcHeight: 10 * this.mapScale,
          });
          this.areaEffects.push({
            kind: 'swat',
            x: tPos.x,
            y: tPos.y,
            radius: 22 * this.mapScale,
            color: isElectric ? 0x67e8f9 : 0xe2e8f0,
            life: 0.24,
            maxLife: 0.24,
          });
          if (isElectric) {
            this.spawnDustBurst(tPos.x, tPos.y, 0x38bdf8, this.reduceMotion ? 3 : 6);
          }
        } else if (towerDefId === 'bk_jar') {
          // Hũ Sành Kín (Thổ): sập nắp nặng rúng đất & bụi gốm nâu vàng
          this.projectiles.push({
            kind: 'bk_jar',
            x: sPos.x,
            y: sPos.y,
            tx: tPos.x,
            ty: tPos.y,
            color: ELEMENT_INFO.tho.colorInt,
            progress: 0,
            speed: 6.4,
            arcHeight: 24 * this.mapScale,
          });
          this.areaEffects.push({
            kind: 'stomp',
            x: tPos.x,
            y: tPos.y,
            radius: 28 * this.mapScale,
            color: ELEMENT_INFO.tho.colorInt,
            life: 0.3,
            maxLife: 0.3,
          });
          this.spawnDustBurst(tPos.x, tPos.y, 0xd4a359, this.reduceMotion ? 3 : 7);
        } else if (towerDefId === 'bk_fan') {
          // Quạt Điện (Mộc): luồng gió xanh lá xoáy rộng làm chậm cả vùng
          this.projectiles.push({
            kind: 'bk_fan',
            x: sPos.x,
            y: sPos.y,
            tx: tPos.x,
            ty: tPos.y,
            color: ELEMENT_INFO.moc.colorInt,
            progress: 0,
            speed: 7.8,
            arcHeight: 0,
          });
          this.areaEffects.push({
            kind: 'wind',
            x: tPos.x,
            y: tPos.y,
            radius: (ev.splashRadius ?? 50) * this.mapScale,
            color: ELEMENT_INFO.moc.colorInt,
            life: 0.44,
            maxLife: 0.44,
          });
        } else if (towerDefId === 'bk_oven') {
          // Lò Nướng (Hỏa): phả hơi nóng đỏ cam bùng tỏa cả vùng
          this.projectiles.push({
            kind: 'bk_oven',
            x: sPos.x,
            y: sPos.y,
            tx: tPos.x,
            ty: tPos.y,
            color: ELEMENT_INFO.hoa.colorInt,
            progress: 0,
            speed: 6.2,
            arcHeight: 16 * this.mapScale,
          });
          this.areaEffects.push({
            kind: 'oven',
            x: tPos.x,
            y: tPos.y,
            radius: (ev.splashRadius ?? 54) * this.mapScale,
            color: ELEMENT_INFO.hoa.colorInt,
            life: 0.38,
            maxLife: 0.38,
          });
          this.spawnDustBurst(tPos.x, tPos.y, 0xff924c, this.reduceMotion ? 3 : 6);
        } else if (towerDefId === 'bk_fridge') {
          // Tủ Mát (Thủy): phả làn gió lạnh xanh dương dập than hồng & giữ lạnh món quanh tủ
          this.projectiles.push({
            kind: 'bk_fridge',
            x: sPos.x,
            y: sPos.y,
            tx: tPos.x,
            ty: tPos.y,
            color: ELEMENT_INFO.thuy.colorInt,
            progress: 0,
            speed: 7.4,
            arcHeight: 0,
          });
          this.areaEffects.push({
            kind: 'frost',
            x: sPos.x,
            y: sPos.y,
            radius: 38 * this.mapScale,
            color: ELEMENT_INFO.thuy.colorInt,
            life: 0.36,
            maxLife: 0.36,
          });
        } else if (towerDefId === 'fl_can') {
          // Bình Tưới (Thủy): tia nước xanh lam bắn nhanh, tóe giọt mát chống nắng gắt
          this.projectiles.push({
            kind: 'fl_can',
            x: sPos.x,
            y: sPos.y,
            tx: tPos.x,
            ty: tPos.y,
            color: ELEMENT_INFO.thuy.colorInt,
            progress: 0,
            speed: 9.2,
            arcHeight: 8 * this.mapScale,
          });
          this.spawnDustBurst(tPos.x, tPos.y, 0x7dd3fc, this.reduceMotion ? 2 : 5);
        } else if (towerDefId === 'fl_shears') {
          // Kéo Tỉa (Kim): nhát cắt chữ X sáng bạc sắc ngọt
          this.projectiles.push({
            kind: 'fl_shears',
            x: sPos.x,
            y: sPos.y,
            tx: tPos.x,
            ty: tPos.y,
            color: ELEMENT_INFO.kim.colorInt,
            progress: 0,
            speed: 9.8,
            arcHeight: 6 * this.mapScale,
          });
          this.areaEffects.push({
            kind: 'swat',
            x: tPos.x,
            y: tPos.y,
            radius: 25 * this.mapScale,
            color: 0xe2e8f0,
            life: 0.26,
            maxLife: 0.26,
          });
          this.spawnDustBurst(tPos.x, tPos.y, 0xf1f5f9, this.reduceMotion ? 3 : 6);
        } else if (towerDefId === 'fl_lime') {
          // Vôi Bột (Thổ): rắc vòng vôi trắng-kem phủ mặt đường làm chậm ốc sên
          this.projectiles.push({
            kind: 'fl_lime',
            x: sPos.x,
            y: sPos.y,
            tx: tPos.x,
            ty: tPos.y,
            color: ELEMENT_INFO.tho.colorInt,
            progress: 0,
            speed: 6.4,
            arcHeight: 22 * this.mapScale,
          });
          this.areaEffects.push({
            kind: 'lime',
            x: tPos.x,
            y: tPos.y,
            radius: (ev.splashRadius ?? 50) * this.mapScale,
            color: 0xf8f3e3,
            life: 0.48,
            maxLife: 0.48,
          });
          this.spawnDustBurst(tPos.x, tPos.y, 0xf5ecd2, this.reduceMotion ? 3 : 6);
        } else if (towerDefId === 'fl_heater') {
          // Đèn Sưởi (Hỏa): tỏa sóng nhiệt cam-đỏ ấm áp chống sương muối
          this.projectiles.push({
            kind: 'fl_heater',
            x: sPos.x,
            y: sPos.y,
            tx: tPos.x,
            ty: tPos.y,
            color: ELEMENT_INFO.hoa.colorInt,
            progress: 0,
            speed: 6.8,
            arcHeight: 12 * this.mapScale,
          });
          this.areaEffects.push({
            kind: 'oven',
            x: tPos.x,
            y: tPos.y,
            radius: (ev.splashRadius ?? 54) * this.mapScale,
            color: ELEMENT_INFO.hoa.colorInt,
            life: 0.38,
            maxLife: 0.38,
          });
          this.spawnDustBurst(tPos.x, tPos.y, 0xff9f43, this.reduceMotion ? 3 : 6);
        } else if (towerDefId === 'fl_vent') {
          // Quạt Thông Gió (Mộc): thổi luồng gió xanh thông thoáng xua bụi đất & gỡ cóng
          this.projectiles.push({
            kind: 'fl_vent',
            x: sPos.x,
            y: sPos.y,
            tx: tPos.x,
            ty: tPos.y,
            color: ELEMENT_INFO.moc.colorInt,
            progress: 0,
            speed: 7.6,
            arcHeight: 0,
          });
          this.areaEffects.push({
            kind: 'wind',
            x: sPos.x,
            y: sPos.y,
            radius: 38 * this.mapScale,
            color: ELEMENT_INFO.moc.colorInt,
            life: 0.38,
            maxLife: 0.38,
          });
        } else if (towerDefId.startsWith('gt_')) {
          // 18 món phố thật: hiệu ứng đòn đánh khớp vai trò & màu hành
          const tDef = TOWER_DEFINITIONS[towerDefId];
          const role = tDef?.role ?? 'single_far';
          const elCol = tDef ? ELEMENT_INFO[tDef.element].colorInt : color;
          if (role === 'single_far') {
            this.projectiles.push({
              kind: towerDefId,
              x: sPos.x,
              y: sPos.y,
              tx: tPos.x,
              ty: tPos.y,
              color: elCol,
              progress: 0,
              speed: 8.6,
              arcHeight: 10 * this.mapScale,
            });
            this.spawnDustBurst(tPos.x, tPos.y, elCol, this.reduceMotion ? 2 : 5);
          } else if (role === 'heavy_slow') {
            this.projectiles.push({
              kind: towerDefId,
              x: sPos.x,
              y: sPos.y,
              tx: tPos.x,
              ty: tPos.y,
              color: elCol,
              progress: 0,
              speed: 6.4,
              arcHeight: 20 * this.mapScale,
            });
            this.areaEffects.push({
              kind: 'stomp',
              x: tPos.x,
              y: tPos.y,
              radius: 26 * this.mapScale,
              color: elCol,
              life: 0.28,
              maxLife: 0.28,
            });
            this.spawnDustBurst(tPos.x, tPos.y, elCol, this.reduceMotion ? 3 : 6);
          } else if (role === 'slow_aura') {
            this.projectiles.push({
              kind: towerDefId,
              x: sPos.x,
              y: sPos.y,
              tx: tPos.x,
              ty: tPos.y,
              color: elCol,
              progress: 0,
              speed: 7.6,
              arcHeight: 0,
            });
            this.areaEffects.push({
              kind: 'mist',
              x: tPos.x,
              y: tPos.y,
              radius: (ev.splashRadius ?? 50) * this.mapScale,
              color: elCol,
              life: 0.44,
              maxLife: 0.44,
            });
          } else if (role === 'aoe_splash') {
            this.projectiles.push({
              kind: towerDefId,
              x: sPos.x,
              y: sPos.y,
              tx: tPos.x,
              ty: tPos.y,
              color: elCol,
              progress: 0,
              speed: 5.8,
              arcHeight: 24 * this.mapScale,
            });
            this.areaEffects.push({
              kind: 'oven',
              x: tPos.x,
              y: tPos.y,
              radius: (ev.splashRadius ?? 54) * this.mapScale,
              color: elCol,
              life: 0.36,
              maxLife: 0.36,
            });
            this.spawnDustBurst(tPos.x, tPos.y, elCol, this.reduceMotion ? 3 : 6);
          } else {
            this.projectiles.push({
              kind: towerDefId,
              x: sPos.x,
              y: sPos.y,
              tx: tPos.x,
              ty: tPos.y,
              color: elCol,
              progress: 0,
              speed: 7.4,
              arcHeight: 0,
            });
            this.areaEffects.push({
              kind: 'wind',
              x: sPos.x,
              y: sPos.y,
              radius: 38 * this.mapScale,
              color: elCol,
              life: 0.36,
              maxLife: 0.36,
            });
          }
        } else {
          // Máy sấy giày / mặc định: thổi hơi ấm đỏ cam
          this.projectiles.push({
            kind: 'earth_tower',
            x: sPos.x,
            y: sPos.y,
            tx: tPos.x,
            ty: tPos.y,
            color: ELEMENT_INFO.hoa.colorInt,
            progress: 0,
            speed: 7.0,
            arcHeight: 0,
          });
          this.areaEffects.push({
            kind: 'heat',
            x: sPos.x,
            y: sPos.y,
            radius: 36 * this.mapScale,
            color: ELEMENT_INFO.hoa.colorInt,
            life: 0.32,
            maxLife: 0.32,
          });
        }
        sound.playShoot();
      } else if (ev.type === 'hit') {
        sound.playHit(Boolean(ev.isCounter));
        if (ev.isCounter) {
          // Chữ "Trúng tủ!" to chỉ hiện thưa (≥0,45 giây/lần); các phát khác chỉ hiện số vàng nhỏ
          // — kiểm tra thực tế 24/11: nhiều phát cùng lúc chồng thành 1 cục chữ khó đọc, màn hình rung liên tục.
          const nowMs = this.time.now;
          const bigLabel = nowMs - this.lastCounterLabelMs > 450;
          if (bigLabel) this.lastCounterLabelMs = nowMs;
          this.spawnFloatingLabel(
            sPos.x + Phaser.Math.Between(-8, 8),
            sPos.y - (bigLabel ? 16 : 11),
            bigLabel ? `Trúng tủ! -${ev.damage}` : `-${ev.damage}`,
            '#ffe066',
            bigLabel ? 14 : 11,
            bigLabel,
          );
          if (nowMs - this.lastCounterFxMs > 140) {
            this.lastCounterFxMs = nowMs;
            this.fxPop('fx_trung_tu', sPos.x, sPos.y - 6, 40 * this.mapScale, { from: 0.5, dur: 380, spin: 25 });
          }
          if (!this.reduceMotion && bigLabel) {
            this.cameras.main.shake(65, 0.0022);
          }
        } else {
          const color = ev.isCountered ? '#b4bec8' : '#ffffff';
          this.spawnFloatingLabel(
            sPos.x + Phaser.Math.Between(-8, 8),
            sPos.y - 11,
            `-${ev.damage}`,
            color,
            11,
            false,
          );
        }
      } else if (ev.type === 'kill') {
        sound.playEnemyDeath();
        this.spawnEnemyDeathEffect(ev.enemyDefId ?? 'fast_metal', sPos.x, sPos.y);
        // Vụ nổ nhỏ theo hành của quái (hình Spark) — quái bị dọn nhìn đã tay hơn
        const kEl = ev.enemyDefId ? ENEMY_DEFINITIONS[ev.enemyDefId]?.element : undefined;
        if (kEl) {
          const isBoss = ev.enemyDefId ? ENEMY_DEFINITIONS[ev.enemyDefId]?.trait === 'boss' : false;
          this.fxPop(`fx_no_${kEl}`, sPos.x, sPos.y, (isBoss ? 140 : 46) * this.mapScale, { from: 0.4, dur: isBoss ? 700 : 340, spin: 40 });
        }

        // Tiền xu & tiền giấy bay vòng về Chiếc Ví ở góc trên trái
        const isBill = (ev.reward ?? 0) >= 12;
        const coinImg = hasAtlas
          ? this.add
              .image(sPos.x, sPos.y, ATLAS_KEY, 'icon_coin')
              .setDisplaySize(16 * this.mapScale, 16 * this.mapScale)
              .setDepth(29)
          : undefined;
        this.flyingMoney.push({
          x: sPos.x,
          y: sPos.y,
          tx: 44,
          ty: 25,
          progress: 0,
          isBill,
          sprite: coinImg,
        });
        if (ev.reward) {
          this.spawnFloatingLabel(sPos.x, sPos.y - 18, `+${ev.reward} xu`, '#ffe066', 11, false);
        }
      } else if (ev.type === 'stage_event') {
        // Biến cố giữa trận / trùm con / trùm nổi giận (src/core/stageEvents.ts)
        sound.playUltimateUnlock();
        this.showStageEventBanner(ev.text ?? '');
      } else if (ev.type === 'element_shift' && ev.element) {
        // Trùm đổi hành (Mùa Nồm 3 hành / Bão Lốc Cuối Mùa 5 hành): đổi hình/màu Trùm, chữ lớn "Đổi hành!" + biểu tượng, rung nhẹ
        sound.playBossShift();
        const elInfo = ELEMENT_INFO[ev.element];
        if (ev.enemyUid) {
          const erec = this.enemySprites.get(ev.enemyUid);
          if (erec) {
            erec.currentElement = ev.element;
            const nextAnim = getEnemyWalkAnimKey(ev.enemyDefId ?? 'fl_monsoon', ev.element);
            if (this.anims.exists(nextAnim)) {
              erec.sprite.play(nextAnim, true);
            } else {
              erec.sprite.setFrame(getEnemyFrameName(ev.enemyDefId ?? 'fl_monsoon', 0, ev.element));
            }
          }
        }
        this.areaEffects.push({
          kind: 'boss_shift',
          x: sPos.x,
          y: sPos.y,
          radius: 58 * this.mapScale,
          color: elInfo.colorInt,
          life: 0.72,
          maxLife: 0.72,
        });
        this.spawnDustBurst(sPos.x, sPos.y, elInfo.colorInt, this.reduceMotion ? 5 : 14);
        this.spawnFloatingLabel(
          sPos.x,
          sPos.y - 26 * this.mapScale,
          `Đổi hành! → ${elInfo.label}`,
          elInfo.colorHex,
          17,
          true,
        );
        this.showBossShiftBanner(ev.element, ev.enemyDefId);
        if (!this.reduceMotion) {
          this.cameras.main.shake(220, 0.0055);
        }
      } else if (ev.type === 'shield') {
        this.areaEffects.push({
          kind: 'frost',
          x: sPos.x,
          y: sPos.y,
          radius: 36 * this.mapScale,
          color: 0x7dd3fc,
          life: 0.45,
          maxLife: 0.45,
        });
        this.spawnFloatingLabel(sPos.x, sPos.y - 22, ev.text ?? 'Màn Ẩm Dày!', '#bae6fd', 13, true);
      } else if (ev.type === 'heal') {
        this.areaEffects.push({
          kind: 'heal',
          x: sPos.x,
          y: sPos.y,
          radius: 38 * this.mapScale,
          color: 0x59c173,
          life: 0.45,
          maxLife: 0.45,
        });
        if (ev.text) {
          this.spawnFloatingLabel(sPos.x, sPos.y - 14, ev.text, '#86efac', 11, false);
        }
      } else if (ev.type === 'split') {
        const isBossSummon = ev.text === 'Gọi quân!' || ev.enemyDefId === 'st_bao_loc';
        if (isBossSummon) {
          const summonCol = ev.element ? ELEMENT_INFO[ev.element].colorInt : 0xc084fc;
          const summonHex = ev.element ? ELEMENT_INFO[ev.element].colorHex : '#fde047';
          this.areaEffects.push({
            kind: 'boss_shift',
            x: sPos.x,
            y: sPos.y,
            radius: 52 * this.mapScale,
            color: summonCol,
            life: 0.62,
            maxLife: 0.62,
          });
          this.spawnDustBurst(sPos.x, sPos.y, summonCol, this.reduceMotion ? 4 : 12);
          this.spawnFloatingLabel(sPos.x, sPos.y - 26 * this.mapScale, '🌪 Gọi quân!', summonHex, 16, true);
          if (!this.reduceMotion) {
            this.cameras.main.shake(120, 0.0035);
          }
        } else {
          const splitText =
            ev.enemyDefId === 'bk_ember'
              ? 'Vỡ 2 Than Vụn!'
              : ev.enemyDefId === 'fl_dust'
                ? 'Vỡ 2 Bụi Nhỏ!'
                : ev.enemyDefId?.startsWith('ge_')
                  ? 'Tách đôi!'
                  : (ev.text ?? 'Tách 2 Gián!');
          const splitColor =
            ev.enemyDefId === 'bk_ember'
              ? '#ffb36b'
              : ev.enemyDefId === 'fl_dust'
                ? '#e7c382'
                : ev.element
                  ? ELEMENT_INFO[ev.element].colorHex
                  : '#8df59b';
          this.spawnFloatingLabel(sPos.x, sPos.y - 14, splitText, splitColor, 12, true);
        }
      } else if (ev.type === 'disrupt') {
        const disruptText =
          this.engine.stage.id === 'stage_3' ? 'Bị Cóng!' : (ev.text ?? 'Chuột Gặm!');
        this.spawnFloatingLabel(sPos.x, sPos.y - 16, disruptText, '#cbd5e1', 12, true);
      } else if (ev.type === 'cleanse') {
        const stageId = this.engine.stage.id;
        const cleanseText =
          stageId === 'stage_3'
            ? 'Thổi Khô!'
            : stageId === 'stage_2'
              ? 'Giữ Lạnh!'
              : (ev.text ?? 'Sấy Khô!');
        const cleanseColor =
          stageId === 'stage_3' ? '#86efac' : stageId === 'stage_2' ? '#7dd3fc' : '#ff9b71';
        this.spawnFloatingLabel(sPos.x, sPos.y - 16, cleanseText, cleanseColor, 12, true);
      } else if (ev.type === 'leak') {
        sound.playLoseLife();
        if (!this.reduceMotion) {
          this.cameras.main.shake(180, 0.008);
        }
        const stageId = this.engine.stage.id;
        const isStreetStage = stageId === 'stage_4' || stageId.startsWith('street_');
        const leakUnit = isStreetStage ? 'mạng phố' : stageId === 'stage_3' ? 'chậu' : stageId === 'stage_2' ? 'ổ' : 'đôi';
        const leakPrefix = isStreetStage ? 'Lọt' : stageId === 'stage_3' ? 'Héo' : stageId === 'stage_2' ? 'Hỏng' : 'Bẩn';
        this.spawnFloatingLabel(
          sPos.x,
          sPos.y - 18,
          `${leakPrefix} -${ev.damage} ${leakUnit}!`,
          '#ff5c5c',
          14,
          true,
        );
      } else if (ev.type === 'wave_start') {
        sound.playWaveStart();
        if (ev.reward && ev.reward > 0) {
          this.spawnFloatingLabel(sPos.x + 26, sPos.y + 14, `Gọi sớm +${ev.reward} xu`, '#ffe066', 13, true);
        }
      } else if (ev.type === 'ultimate') {
        const up = this.toScreen(ev.x, ev.y);
        const def = ev.towerDefId ? TOWER_DEFINITIONS[ev.towerDefId] : undefined;
        const role: TowerRole = def?.role ?? 'single_far';
        const el = ev.element ?? def?.element ?? 'hoa';
        const elInfo = ELEMENT_INFO[el];
        const radiusPx = Math.max(48, (ev.splashRadius ?? 95) * this.mapScale);
        const ultTitle = ev.text ?? (ev.towerDefId ? ultimateNameFor(ev.towerDefId, TOWER_DEFINITIONS[ev.towerDefId]?.ultimateName) : 'Tuyệt chiêu');

        sound.playUltimate(role);

        // Chiêu "đúng món": bản sao hình chính món đó bay / dội / toả theo vai (anh Kha 25/11)
        const srcRec = ev.towerUid ? this.towerSprites.get(ev.towerUid) : undefined;
        if (srcRec) {
          const tex = { key: srcRec.sprite.texture.key, frame: srcRec.sprite.frame.name };
          const targets = this.engine.enemies
            .filter((e) => e.hp > 0 && Math.hypot(e.x - ev.x, e.y - ev.y) <= (ev.splashRadius ?? 95) * 1.2)
            .slice(0, 8)
            .map((e) => this.toScreen(e.x, e.y));
          const burstKey = `fx_no_${el}`;
          const itemPx = 34 * this.mapScale;
          if (role === 'single_far') {
            // loạt món bay liên hoàn vào từng quái
            (targets.length ? targets : [up]).concat(targets).slice(0, 10).forEach((tp, k) =>
              this.flyItem(tex, up, tp, itemPx, { delay: k * 70, dur: 360, arc: 46, onHit: () => this.fxPop(burstKey, tp.x, tp.y, 40 * this.mapScale, { dur: 300 }) }),
            );
          } else if (role === 'heavy_slow') {
            // món khổng lồ dội từ trên xuống giữa vùng
            this.flyItem(tex, up, up, 90 * this.mapScale, { dur: 380, drop: true, spin: 0, onHit: () => {
              this.fxPop(burstKey, up.x, up.y, Math.min(radiusPx * 1.1, 120 * this.mapScale), { dur: 420, alpha: 0.75 });
              if (!this.reduceMotion) this.cameras.main.shake(180, 0.006);
            } });
          } else if (role === 'slow_aura') {
            // món toả ra đứng canh trên từng quái
            targets.forEach((tp, k) => this.flyItem(tex, up, tp, itemPx, { delay: k * 50, dur: 420, arc: 20, spin: 0, onHit: () => this.fxPop(`fx_tuyet_${el}`, tp.x, tp.y, 44 * this.mapScale, { dur: 700, spin: 90 }) }));
          } else if (role === 'aoe_splash') {
            // mưa món rơi khắp vùng
            const n = this.reduceMotion ? 4 : 8;
            for (let k = 0; k < n; k += 1) {
              const a = (Math.PI * 2 * k) / n;
              const tp = targets[k] ?? { x: up.x + Math.cos(a) * radiusPx * 0.6, y: up.y + Math.sin(a) * radiusPx * 0.6 };
              this.flyItem(tex, up, tp, itemPx * 1.1, { delay: k * 60, dur: 340, drop: true, spin: 200, onHit: () => this.fxPop(burstKey, tp.x, tp.y, 52 * this.mapScale, { dur: 360 }) });
            }
          } else {
            // hỗ trợ: món bay vòng sang các món đồng đội trong tầm
            this.engine.towers
              .filter((t) => t.uid !== ev.towerUid && Math.hypot(t.x - ev.x, t.y - ev.y) <= (ev.splashRadius ?? 95) * 1.3)
              .slice(0, 6)
              .forEach((t, k) => {
                const tp = this.toScreen(t.x, t.y);
                this.flyItem(tex, up, tp, itemPx * 0.9, { delay: k * 90, dur: 460, arc: 60, spin: 360, onHit: () => this.fxPop('fx_nang_cap', tp.x, tp.y - 14 * this.mapScale, 40 * this.mapScale, { dur: 420 }) });
              });
          }
        }

        // Hình hiệu ứng Spark theo hành × vai (Claude): vòng tuyệt chiêu + nổ trên quái
        const ring = `fx_tuyet_${el}`;
        const burst = `fx_no_${el}`;
        const inRange = this.engine.enemies
          .filter((e) => e.hp > 0 && Math.hypot(e.x - ev.x, e.y - ev.y) <= (ev.splashRadius ?? 95))
          .slice(0, 7);
        if (role === 'single_far') {
          this.fxPop(ring, up.x, up.y, 120 * this.mapScale, { from: 0.2, dur: 700, spin: 200 });
          this.fxPop(burst, up.x, up.y - 10 * this.mapScale, 80 * this.mapScale, { from: 0.3, dur: 480, delay: 120 });
        } else if (role === 'heavy_slow') {
          inRange.forEach((e, k) => {
            const ep = this.toScreen(e.x, e.y);
            this.fxPop(burst, ep.x, ep.y, 64 * this.mapScale, { from: 0.3, dur: 460, delay: 140 + k * 55 });
          });
        } else if (role === 'slow_aura') {
          this.fxPop(ring, up.x, up.y, Math.min(radiusPx * 1.5, 150 * this.mapScale), { from: 0.15, dur: 700, spin: 120, alpha: 0.5 });
          inRange.forEach((e, k) => {
            const ep = this.toScreen(e.x, e.y);
            this.fxPop(ring, ep.x, ep.y, 46 * this.mapScale, { from: 0.6, dur: 900, spin: -90, delay: 200 + k * 40 });
          });
        } else if (role === 'aoe_splash') {
          this.fxPop(ring, up.x, up.y, Math.min(radiusPx * 1.4, 140 * this.mapScale), { from: 0.2, dur: 560, spin: -160, alpha: 0.5 });
          inRange.forEach((e, k) => {
            const ep = this.toScreen(e.x, e.y);
            this.fxPop(burst, ep.x, ep.y, 84 * this.mapScale, { from: 0.25, dur: 560, delay: 180 + k * 70 });
          });
        } else {
          this.fxPop('fx_chuoi_sinh', up.x, up.y, Math.min(radiusPx * 1.1, 120 * this.mapScale), { from: 0.2, dur: 700, spin: 140, alpha: 0.5 });
          this.fxPop(ring, up.x, up.y, 90 * this.mapScale, { from: 0.3, dur: 600, delay: 150 });
        }

        if (ev.towerUid) {
          const trec = this.towerSprites.get(ev.towerUid);
          if (trec) {
            trec.recoilTimer = 0.28;
            trec.flashTimer = 0.24;
          }
          const srcTower = this.engine.towers.find((t) => t.uid === ev.towerUid);
          if (srcTower && (srcTower.ultimateCooldownRemaining ?? 0) > 0) {
            this.towerUltMaxCd.set(srcTower.uid, srcTower.ultimateCooldownRemaining!);
          }
        }

        if (role === 'single_far') {
          // Bắn nhanh ×2.5 trong 5s: vòng sao tăng tốc & tia chớp vàng bung tỏa
          this.areaEffects.push({
            kind: 'ult_rapid',
            x: up.x,
            y: up.y,
            radius: 56 * this.mapScale,
            color: elInfo.colorInt,
            life: 0.72,
            maxLife: 0.72,
          });
          this.spawnDustBurst(up.x, up.y, 0xffe066, this.reduceMotion ? 5 : 14);
          this.spawnDustBurst(up.x, up.y, elInfo.colorInt, this.reduceMotion ? 4 : 10);
        } else if (role === 'heavy_slow') {
          // Đập cả vùng ×3 sức + choáng: sóng địa chấn kép phủ trọn tầm + tia sét va đập + rung
          this.areaEffects.push({
            kind: 'ult_slam',
            x: up.x,
            y: up.y,
            radius: radiusPx,
            color: elInfo.colorInt,
            life: 0.78,
            maxLife: 0.78,
          });
          this.spawnDustBurst(up.x, up.y, 0xffd43b, this.reduceMotion ? 6 : 16);
          this.spawnDustBurst(up.x, up.y, elInfo.colorInt, this.reduceMotion ? 5 : 12);
          if (!this.reduceMotion) {
            this.cameras.main.shake(220, 0.0065);
          }
        } else if (role === 'slow_aura') {
          // Giữ chân mọi quái kể cả con bay 2s: vòng xoáy khóa băng/gió/vôi phủ trọn tầm
          this.areaEffects.push({
            kind: 'ult_lock',
            x: up.x,
            y: up.y,
            radius: radiusPx,
            color: elInfo.colorInt,
            life: 0.88,
            maxLife: 0.88,
          });
          const ringParticles = this.reduceMotion ? 6 : 18;
          for (let k = 0; k < ringParticles; k += 1) {
            const ang = (Math.PI * 2 * k) / ringParticles;
            const dist = radiusPx * (0.4 + Math.random() * 0.55);
            this.particles.push({
              x: up.x + Math.cos(ang) * dist,
              y: up.y + Math.sin(ang) * dist,
              vx: -Math.sin(ang) * 28,
              vy: Math.cos(ang) * 28 - 10,
              gravity: 0,
              color: k % 2 === 0 ? 0xe0f2fe : elInfo.colorInt,
              life: 0.65,
              maxLife: 0.65,
              size: 5.4,
              shape: 'square',
            });
          }
        } else if (role === 'aoe_splash') {
          // Nổ cả vùng ×2.5 + đốt 4s: vụ nổ rực lửa lan rộng + mưa tàn lửa + rung mạnh
          this.areaEffects.push({
            kind: 'ult_nova',
            x: up.x,
            y: up.y,
            radius: radiusPx,
            color: elInfo.colorInt,
            life: 0.82,
            maxLife: 0.82,
          });
          const emberCount = this.reduceMotion ? 7 : 22;
          for (let k = 0; k < emberCount; k += 1) {
            const ang = (Math.PI * 2 * k) / emberCount + Math.random() * 0.25;
            const spd = 48 + Math.random() * 88;
            this.particles.push({
              x: up.x,
              y: up.y,
              vx: Math.cos(ang) * spd,
              vy: Math.sin(ang) * spd - 16,
              gravity: 65,
              color: k % 3 === 0 ? 0xffe066 : k % 3 === 1 ? 0xff6b4a : elInfo.colorInt,
              life: 0.68,
              maxLife: 0.68,
              size: 5.5,
              shape: 'circle',
            });
          }
          if (!this.reduceMotion) {
            this.cameras.main.shake(240, 0.0072);
          }
        } else {
          // Hỗ trợ: món quanh nó +60% tốc độ trong 6s + gỡ đứng im — sóng cộng hưởng + tia sáng nối tới từng đồng đội!
          this.areaEffects.push({
            kind: 'ult_support',
            x: up.x,
            y: up.y,
            radius: radiusPx,
            color: elInfo.colorInt,
            life: 0.9,
            maxLife: 0.9,
          });
          const rangeLogical = ev.splashRadius ?? 95;
          for (const ally of this.engine.towers) {
            if (ally.uid === ev.towerUid) continue;
            if (Math.hypot(ally.x - ev.x, ally.y - ev.y) <= rangeLogical) {
              const ap = this.toScreen(ally.x, ally.y);
              this.ultSupportBeams.push({
                x1: up.x,
                y1: up.y,
                x2: ap.x,
                y2: ap.y,
                color: 0xffd43b,
                life: 0.85,
                maxLife: 0.85,
              });
              this.spawnDustBurst(ap.x, ap.y, 0xffe066, this.reduceMotion ? 3 : 6);
            }
          }
          this.spawnDustBurst(up.x, up.y, 0xffe066, this.reduceMotion ? 5 : 14);
        }

        this.showUltimateCastBanner(ultTitle, role, el);
      } else if (ev.type === 'wave_clear') {
        this.spawnFloatingLabel(
          this.scale.width * 0.5,
          this.scale.height * 0.45,
          ev.text ?? 'Sạch đợt!',
          '#a7f3d0',
          15,
          true,
        );
      } else if (ev.type === 'stage_win') {
        sound.playVictory();
        const stars = calculateStarRating(this.engine.lives, this.engine.maxLives);
        if (stars !== 0 && !this.liveMode && !this.assistUsed) {
          const st = this.engine.stage;
          const save0 = loadTdSave();
          const firstWin = !((save0.starsByStage[st.id] ?? 0) > 0);
          const firstHardWin = this.hardMode && !((save0.hardStarsByStage?.[st.id] ?? 0) > 0);
          const after = saveTdProgress(st.id, stars, this.engine.lives);
          this.lastVehicleUnlocked = (after.lastVehicleUnlocked as VehicleId | undefined) ?? null;
          // Rơi đồ "ít mà chất" (anh Kha 27/11): lần đầu thắng 1 món, chơi lại 1/4 cơ hội; ★ Khó ra đồ hạng cao hơn
          const boss = st.id === 'stage_4' || (!!st.streetId && !st.shopIndex);
          if (this.hardMode) saveHardWin(st.id, stars);
          this.lastDrops = grantStageDrops(st.stageNumber, stars, undefined, Math.random, {
            firstWin: this.hardMode ? firstHardWin : firstWin,
            boss,
            hard: this.hardMode,
          });
          // Hết xe để nhận (đã đủ 6 xe) mà màn này lẽ ra tặng xe → tặng thêm 1 món đồ (đánh giá độc lập T10)
          if (firstWin && !this.lastVehicleUnlocked && stageGrantsVehicle(st)) {
            this.lastDrops = [...this.lastDrops, ...grantStageDrops(st.stageNumber, 1, undefined, Math.random, { firstWin: true, boss: false })];
          }
          // 🎯 thử thách phụ: đạt lần đầu → dấu 🎯 + chắc chắn 1 món
          if (this.challenge && !this.hardMode) {
            const ok = this.challenge.done(this.chTrack, { won: true, lives: this.engine.lives, maxLives: this.engine.maxLives });
            this.chResult = ok;
            if (ok) {
              const got = grantChallengeReward(st.id, st.stageNumber);
              this.chNew = got.length > 0;
              this.lastDrops = [...this.lastDrops, ...got];
            }
          }
          void pushProgress(); // 🔑 có chìa khoá QR thì gửi tiến độ lên máy chủ (sau khi đã ghi đủ phần thưởng)
        }
      }
    }
  }

  private spawnDustBurst(sx: number, sy: number, color: number, count: number): void {
    for (let i = 0; i < count; i += 1) {
      const ang = (Math.PI * 2 * i) / count + Math.random() * 0.5;
      const spd = 25 + Math.random() * 45;
      this.particles.push({
        x: sx,
        y: sy,
        vx: Math.cos(ang) * spd,
        vy: Math.sin(ang) * spd - 8,
        gravity: 50,
        color,
        life: 0.34,
        maxLife: 0.34,
        size: 4,
        shape: 'circle',
      });
    }
  }

  private spawnEnemyDeathEffect(enemyDefId: EnemyId, sx: number, sy: number): void {
    const count = this.reduceMotion ? 4 : 10;
    const hasAtlas = this.textures.exists(ATLAS_KEY);

    if (enemyDefId === 'fast_metal') {
      // Giọt mưa: bắn tóe các giọt nước xanh dương
      for (let i = 0; i < count; i += 1) {
        const ang = (Math.PI * 2 * i) / count + Math.random() * 0.4;
        const spd = 42 + Math.random() * 62;
        this.particles.push({
          x: sx,
          y: sy,
          vx: Math.cos(ang) * spd,
          vy: Math.sin(ang) * spd - 20,
          gravity: 130,
          color: 0x38bdf8,
          life: 0.42,
          maxLife: 0.42,
          size: 4.5,
          shape: 'drop',
        });
      }
    } else if (enemyDefId === 'bk_humid') {
      // Hơi Ẩm: tan thành các đám hơi sương lam trắng bốc lên
      for (let i = 0; i < count; i += 1) {
        this.particles.push({
          x: sx + (Math.random() - 0.5) * 14,
          y: sy + (Math.random() - 0.5) * 10,
          vx: (Math.random() - 0.5) * 34,
          vy: -32 - Math.random() * 38,
          gravity: -18,
          color: i % 2 === 0 ? 0x7dd3fc : 0xe0f2fe,
          life: 0.48,
          maxLife: 0.48,
          size: 5.5,
          shape: 'circle',
        });
      }
    } else if (enemyDefId === 'fl_snail') {
      // Ốc Sên: vỏ lam nứt vỡ & bọt nhớt xanh
      for (let i = 0; i < count + 2; i += 1) {
        const ang = (Math.PI * 2 * i) / (count + 2) + Math.random() * 0.4;
        const spd = 30 + Math.random() * 52;
        this.particles.push({
          x: sx,
          y: sy,
          vx: Math.cos(ang) * spd,
          vy: Math.sin(ang) * spd - 22,
          gravity: 140,
          color: i % 2 === 0 ? 0x38bdf8 : 0x1d6fa5,
          life: 0.48,
          maxLife: 0.48,
          size: 5.2,
          shape: i % 2 === 0 ? 'drop' : 'square',
        });
      }
    } else if (enemyDefId === 'tank_earth' || enemyDefId === 'fl_dust' || enemyDefId === 'fl_dust_mini') {
      // Cục bùn / Bụi Đất / Bụi Nhỏ: vỡ vụn thành đám bụi đất nâu
      const n = enemyDefId === 'fl_dust_mini' ? Math.max(4, count - 3) : count + 2;
      for (let i = 0; i < n; i += 1) {
        const ang = (Math.PI * 2 * i) / n + Math.random() * 0.4;
        const spd = 30 + Math.random() * 55;
        this.particles.push({
          x: sx,
          y: sy,
          vx: Math.cos(ang) * spd,
          vy: Math.sin(ang) * spd - 24,
          gravity: enemyDefId === 'tank_earth' ? 165 : 65,
          color: i % 2 === 0 ? 0xb57c4a : 0x7d4c24,
          life: 0.48,
          maxLife: 0.48,
          size: enemyDefId === 'fl_dust_mini' ? 4.2 : 5.6,
          shape: enemyDefId === 'tank_earth' ? 'square' : 'circle',
        });
      }
    } else if (enemyDefId === 'bk_flour') {
      // Bụi Bột: bùng mây bụi bột trắng ngà phồng tan
      for (let i = 0; i < count + 3; i += 1) {
        const ang = (Math.PI * 2 * i) / (count + 3) + Math.random() * 0.4;
        const spd = 24 + Math.random() * 48;
        this.particles.push({
          x: sx,
          y: sy,
          vx: Math.cos(ang) * spd,
          vy: Math.sin(ang) * spd - 12,
          gravity: 22,
          color: i % 2 === 0 ? 0xfff8e7 : 0xe8d9bc,
          life: 0.54,
          maxLife: 0.54,
          size: 6.5,
          shape: 'circle',
        });
      }
    } else if (
      enemyDefId === 'split_fire' ||
      enemyDefId === 'split_fire_mini' ||
      enemyDefId === 'bk_fly' ||
      enemyDefId === 'fl_aphid'
    ) {
      // Gián / Ruồi / Rệp: lật ngửa xoay tròn rồi biến mất
      if (hasAtlas) {
        const sz =
          enemyDefId === 'split_fire_mini'
            ? 22
            : enemyDefId === 'fl_aphid'
              ? 26
              : enemyDefId === 'bk_fly'
                ? 30
                : 36;
        const ghost = this.add
          .sprite(sx, sy, ATLAS_KEY, getEnemyFrameName(enemyDefId, 0))
          .setDisplaySize(sz * this.mapScale, sz * this.mapScale)
          .setFlipY(true)
          .setDepth(25);
        this.dyingSprites.push({
          sprite: ghost,
          kind: 'flip_spin',
          vx: (Math.random() - 0.5) * 32,
          vy: -36,
          spinSpeed: 9.5,
          life: 0.46,
          maxLife: 0.46,
        });
      }
      this.spawnDustBurst(
        sx,
        sy,
        enemyDefId === 'bk_fly' || enemyDefId === 'fl_aphid' ? 0x59c173 : 0x9c4c2a,
        Math.max(3, count - 4),
      );
    } else if (enemyDefId === 'fl_frost') {
      // Sương Muối: vỡ tan thành các mảnh tinh thể băng bạc lấp lánh
      for (let i = 0; i < count + 2; i += 1) {
        const ang = (Math.PI * 2 * i) / (count + 2) + Math.random() * 0.3;
        const spd = 40 + Math.random() * 56;
        this.particles.push({
          x: sx,
          y: sy,
          vx: Math.cos(ang) * spd,
          vy: Math.sin(ang) * spd - 16,
          gravity: 85,
          color: i % 2 === 0 ? 0xe2e8f0 : 0xbae6fd,
          life: 0.46,
          maxLife: 0.46,
          size: 4.8,
          shape: 'square',
        });
      }
    } else if (enemyDefId === 'disrupt_water') {
      // Chuột: giật mình xoay đầu chạy biến mất
      if (hasAtlas) {
        const ghost = this.add
          .sprite(sx, sy, ATLAS_KEY, getEnemyFrameName('disrupt_water', 0))
          .setDisplaySize(34 * this.mapScale, 34 * this.mapScale)
          .setFlipX(true)
          .setDepth(25);
        this.dyingSprites.push({
          sprite: ghost,
          kind: 'scurry',
          vx: 110 * (Math.random() < 0.5 ? -1 : 1),
          vy: -24,
          spinSpeed: 0,
          life: 0.42,
          maxLife: 0.42,
        });
      }
      this.spawnDustBurst(sx, sy, 0xcbd5e1, Math.max(3, count - 4));
    } else if (enemyDefId === 'healer_wood' || enemyDefId === 'bk_mold' || enemyDefId === 'fl_rot') {
      // Nấm mốc / Mốc bánh / Nấm Thối Rễ: tan thành bụi bào tử bay lên
      for (let i = 0; i < count; i += 1) {
        this.particles.push({
          x: sx + (Math.random() - 0.5) * 16,
          y: sy + (Math.random() - 0.5) * 12,
          vx: (Math.random() - 0.5) * 32,
          vy: -28 - Math.random() * 40,
          gravity: -15,
          color:
            enemyDefId === 'fl_rot'
              ? i % 2 === 0
                ? 0x8b5e83
                : 0x86efac
              : i % 3 === 0
                ? 0x86efac
                : i % 3 === 1
                  ? 0xd9f99d
                  : 0xe4b872,
          life: 0.55,
          maxLife: 0.55,
          size: 4.8,
          shape: 'circle',
        });
      }
    } else if (enemyDefId === 'fl_monsoon' || enemyDefId === 'st_bao_loc') {
      // Trùm Mùa Nồm / Trùm Bão Lốc Cuối Mùa: tan bão bùng nổ lớn với sóng xung kích đủ 5 hành!
      const isStreetBoss = enemyDefId === 'st_bao_loc';
      this.areaEffects.push({
        kind: 'boss_shift',
        x: sx,
        y: sy,
        radius: (isStreetBoss ? 86 : 68) * this.mapScale,
        color: 0xffe066,
        life: 0.78,
        maxLife: 0.78,
      });
      const palette = isStreetBoss
        ? [0x38bdf8, 0x59c173, 0xef4444, 0xd97706, 0xe2e8f0, 0xffe066]
        : [0x38bdf8, 0x59c173, 0xe2e8f0, 0xffe066];
      const burstCount = this.reduceMotion ? 10 : isStreetBoss ? 30 : 22;
      for (let i = 0; i < burstCount; i += 1) {
        const ang = (Math.PI * 2 * i) / burstCount + Math.random() * 0.25;
        const spd = 52 + Math.random() * 92;
        this.particles.push({
          x: sx,
          y: sy,
          vx: Math.cos(ang) * spd,
          vy: Math.sin(ang) * spd - 18,
          gravity: 70,
          color: palette[i % palette.length]!,
          life: 0.78,
          maxLife: 0.78,
          size: 6.2,
          shape: i % 2 === 0 ? 'circle' : 'drop',
        });
      }
    } else if (enemyDefId.startsWith('ge_')) {
      const def = ENEMY_DEFINITIONS[enemyDefId];
      const elCol = def ? ELEMENT_INFO[def.element].colorInt : 0xffe066;
      const eAtlas = getEnemyAtlasKey(enemyDefId);
      if ((def?.trait === 'disruptor' || def?.trait === 'flying') && this.textures.exists(eAtlas)) {
        const ghost = this.add
          .sprite(sx, sy, eAtlas, getEnemyFrameName(enemyDefId, 0))
          .setDisplaySize(32 * this.mapScale, 32 * this.mapScale)
          .setFlipY(def.trait === 'flying')
          .setDepth(25);
        this.dyingSprites.push({
          sprite: ghost,
          kind: def.trait === 'flying' ? 'flip_spin' : 'scurry',
          vx: def.trait === 'flying' ? (Math.random() - 0.5) * 34 : 105 * (Math.random() < 0.5 ? -1 : 1),
          vy: -28,
          spinSpeed: def.trait === 'flying' ? 9.5 : 0,
          life: 0.42,
          maxLife: 0.42,
        });
      }
      this.areaEffects.push({
        kind: 'snuff',
        x: sx,
        y: sy,
        radius: 22 * this.mapScale,
        color: elCol,
        life: 0.28,
        maxLife: 0.28,
      });
      this.spawnDustBurst(sx, sy, elCol, Math.max(4, count));
    } else if (enemyDefId === 'bk_ember' || enemyDefId === 'bk_ember_mini') {
      // Than Hồng / Than Vụn: bắn tóe tia lửa đỏ cam & mảnh than xám đen
      this.areaEffects.push({
        kind: 'snuff',
        x: sx,
        y: sy,
        radius: (enemyDefId === 'bk_ember' ? 28 : 18) * this.mapScale,
        color: 0xff6b4a,
        life: 0.28,
        maxLife: 0.28,
      });
      for (let i = 0; i < count + 2; i += 1) {
        const ang = (Math.PI * 2 * i) / (count + 2) + Math.random() * 0.4;
        const spd = 38 + Math.random() * 58;
        this.particles.push({
          x: sx,
          y: sy,
          vx: Math.cos(ang) * spd,
          vy: Math.sin(ang) * spd - 24,
          gravity: 130,
          color: i % 3 === 0 ? 0xff5a36 : i % 3 === 1 ? 0xffd43b : 0x4b3b34,
          life: 0.44,
          maxLife: 0.44,
          size: enemyDefId === 'bk_ember' ? 5 : 3.6,
          shape: 'square',
        });
      }
    } else {
      // Nắng gắt (hoặc khác): tia nắng thu nhỏ lóe tắt phụt
      this.areaEffects.push({
        kind: 'snuff',
        x: sx,
        y: sy,
        radius: 26 * this.mapScale,
        color: 0xffc83d,
        life: 0.3,
        maxLife: 0.3,
      });
      this.spawnDustBurst(sx, sy, 0xff9f38, Math.max(3, count - 3));
    }
  }

  private spawnVictoryFirework(): void {
    const fx = this.mapOffsetX + (45 + Math.random() * (LOGICAL_WIDTH - 90)) * this.mapScale;
    const fy = this.mapOffsetY + (60 + Math.random() * (this.getLogicalHeight() - 160)) * this.mapScale;
    const palette = [0xffe066, 0xff6b4a, 0x38bdf8, 0x59c173, 0xf472b6];
    const col = palette[Math.floor(Math.random() * palette.length)]!;
    for (let i = 0; i < 14; i += 1) {
      const ang = (Math.PI * 2 * i) / 14 + Math.random() * 0.2;
      const spd = 48 + Math.random() * 72;
      this.particles.push({
        x: fx,
        y: fy,
        vx: Math.cos(ang) * spd,
        vy: Math.sin(ang) * spd,
        gravity: 90,
        color: col,
        life: 0.72,
        maxLife: 0.72,
        size: 4.5,
        shape: 'circle',
      });
    }
  }

  private spawnFloatingLabel(
    x: number,
    y: number,
    text: string,
    color: string,
    fontSizePx = 12,
    popScale = false,
  ): void {
    text = tr(text); // bản tiếng Anh: chữ vẽ trên màn chơi không nằm trong trang nên dịch tay
    // Chữ giống hệt vừa hiện gần đó thì bỏ (kiểm tra thực tế 24/11: "Chuột GặmChuột Gặm!" chồng nhau)
    if (this.floatingLabels.some((fl) => fl.el.text === text && fl.life > fl.maxLife * 0.3 && Math.abs(fl.el.x - x) < 110 && Math.abs(fl.el.y - y) < 60)) return;
    // Chỗ đông chữ (kiểm tra 26/11: trúng tủ, +xu, chuột gặm, tách đôi dồn cục): đẩy chữ mới lên trên;
    // vẫn chật thì bỏ chữ phụ (số sát thương, +xu), chữ lớn tối đa 3 cái cùng lúc
    const near = (yy: number) => this.floatingLabels.some((fl) => fl.life > fl.maxLife * 0.35 && Math.abs(fl.el.x - x) < 70 && Math.abs(fl.el.y - yy) < 15);
    let tries = 0;
    while (near(y) && tries < 2) { y -= 16; tries += 1; }
    if (near(y) && !popScale) return;
    if (popScale && this.floatingLabels.filter((fl) => fl.popScale && fl.life > fl.maxLife * 0.3).length >= 3) return;
    while (this.floatingLabels.length >= 14) {
      const oldest = this.floatingLabels.shift();
      oldest?.el.destroy();
    }

    const label = this.add
      .text(x, y, text, {
        fontSize: `${Math.round(fontSizePx * this.hudZoom())}px`,
        fontStyle: 'bold',
        color,
        stroke: '#2b1a12',
        strokeThickness: popScale ? 4 : 3,
        fontFamily: "'Be Vietnam Pro', system-ui, -apple-system, sans-serif",
      })
      .setOrigin(0.5)
      .setDepth(32);
    // Không cho chữ tràn ra mép màn hình (kiểm tra thực tế 24/11: "Trúng tủ!" bị cắt ở mép trái)
    const halfW = label.width * (popScale ? 0.6 : 0.5) + 4;
    label.x = Phaser.Math.Clamp(x, halfW, this.scale.width - halfW);

    this.floatingLabels.push({
      el: label,
      vy: popScale ? -34 : -26,
      life: popScale ? 0.88 : 0.72,
      maxLife: popScale ? 0.88 : 0.72,
      popScale,
    });
  }

  private updateVisualEffects(dt: number): void {
    // 1. Đạn bay (dép tông xoay vèo, gói hút ẩm cầu vồng, tia sương, luồng nhiệt)
    this.projectiles = this.projectiles.filter((p) => {
      p.progress += dt * p.speed;
      if (p.progress >= 1) {
        if (p.sprite) p.sprite.destroy();
        if (p.kind === 'fire_tower') {
          this.spawnDustBurst(p.tx, p.ty, 0xf5d68a, this.reduceMotion ? 3 : 7);
        }
        return false;
      }
      if (p.sprite) {
        const cx = p.x + (p.tx - p.x) * p.progress;
        const cy = p.y + (p.ty - p.y) * p.progress - Math.sin(p.progress * Math.PI) * p.arcHeight;
        p.sprite.setPosition(cx, cy);
        p.sprite.rotation += dt * (p.kind === 'wood_tower' ? 18 : 9);
      }
      return true;
    });

    // 2. Vùng hiệu ứng (đạp bốt, sương lạnh, hạt hút ẩm, hơi ấm, tắt nắng, tuyệt chiêu bậc 4)
    this.areaEffects = this.areaEffects.filter((ef) => {
      ef.life -= dt;
      return ef.life > 0;
    });

    this.ultSupportBeams = this.ultSupportBeams.filter((bm) => {
      bm.life -= dt;
      return bm.life > 0;
    });

    // 3. Hạt hiệu ứng & pháo hoa
    this.particles = this.particles.filter((pt) => {
      pt.x += pt.vx * dt;
      pt.y += pt.vy * dt;
      pt.vy += pt.gravity * dt;
      pt.life -= dt;
      return pt.life > 0;
    });

    // 4. Sprite quái chết (Gián lật ngửa, Chuột chạy biến)
    this.dyingSprites = this.dyingSprites.filter((ds) => {
      ds.life -= dt;
      if (ds.life <= 0) {
        ds.sprite.destroy();
        return false;
      }
      const ratio = ds.life / ds.maxLife;
      ds.sprite.x += ds.vx * dt;
      ds.sprite.y += ds.vy * dt;
      if (ds.kind === 'flip_spin') {
        ds.vy += 120 * dt;
        ds.sprite.rotation += ds.spinSpeed * dt;
        ds.sprite.setScale(ds.sprite.scaleX * (0.97), ds.sprite.scaleY * (0.97));
      }
      ds.sprite.setAlpha(Math.max(0, ratio));
      return true;
    });

    // 5. Tiền xu bay về Chiếc Ví ở góc trên trái
    this.flyingMoney = this.flyingMoney.filter((st) => {
      st.progress += dt * 2.5;
      if (st.progress >= 1) {
        if (st.sprite) st.sprite.destroy();
        this.walletBounceTimer = 0.2;
        return false;
      }
      const t = st.progress;
      const cx = st.x + (st.tx - st.x) * t;
      const cy = st.y + (st.ty - st.y) * t - Math.sin(t * Math.PI) * 34;
      if (st.sprite) {
        st.sprite.setPosition(cx, cy);
        st.sprite.rotation += dt * 6;
      }
      return true;
    });

    if (this.walletBounceTimer > 0) {
      this.walletBounceTimer = Math.max(0, this.walletBounceTimer - dt);
    }

    // 6. Chữ sát thương & "Trúng tủ!"
    this.floatingLabels = this.floatingLabels.filter((fl) => {
      fl.el.y += fl.vy * dt;
      fl.life -= dt;
      const ratio = Math.max(0, fl.life / fl.maxLife);
      fl.el.setAlpha(Math.min(1, ratio * 2.2));
      if (fl.popScale) {
        const age = 1 - ratio;
        const sc = age < 0.2 ? 0.75 + (age / 0.2) * 0.45 : Math.max(1, 1.2 - (age - 0.2) * 0.25);
        fl.el.setScale(sc);
      }
      if (fl.life <= 0) {
        fl.el.destroy();
        return false;
      }
      return true;
    });
  }

  private drawPadHighlightsAndOverlays(): void {
    const pg = this.padGraphics;
    pg.clear();

    const og = this.overlayGraphics;
    og.clear();

    // Trước đợt 1: đường quái đi sáng nhấp nháy + chấm chạy dọc đường cho người mới thấy rõ lối (đánh giá độc lập V11)
    if (this.engine.currentWaveIndex < 0 && this.engine.status === 'playing') {
      const a = 0.35 + 0.25 * Math.sin(this.animTimeSec * 4);
      for (const path of this.engine.stage.paths) {
        og.lineStyle(10 * this.mapScale, 0xffe8a0, a);
        og.beginPath();
        path.forEach((pt, i) => {
          const sp = this.toScreen(pt.x, pt.y);
          if (i === 0) og.moveTo(sp.x, sp.y);
          else og.lineTo(sp.x, sp.y);
        });
        og.strokePath();
        // chấm chạy từ cửa vào tới quầy
        let total = 0;
        const segs = path.slice(1).map((pt, i) => { const p0 = path[i]!; const L = Math.hypot(pt.x - p0.x, pt.y - p0.y); total += L; return { p0, pt, L }; });
        for (let k = 0; k < 4; k++) {
          let d = ((this.animTimeSec * 90 + (k * total) / 4) % total);
          for (const sg of segs) {
            if (d <= sg.L) {
              const sp = this.toScreen(sg.p0.x + ((sg.pt.x - sg.p0.x) * d) / sg.L, sg.p0.y + ((sg.pt.y - sg.p0.y) * d) / sg.L);
              og.fillStyle(0xfff3c4, 0.95);
              og.fillCircle(sp.x, sp.y, 4.5 * this.mapScale);
              break;
            }
            d -= sg.L;
          }
        }
      }
    }

    // 1. Khung nhấn ô đặt món & tầm bắn của món đang chọn
    for (const pad of this.engine.stage.pads) {
      const sp = this.toScreen(pad.x, pad.y);
      const r = 19 * this.padScale * this.mapScale;
      const tower = this.engine.getTowerAtPad(pad.id);
      const isSelected = this.selectedPadId === pad.id;

      if (!tower) {
        const pulse = this.reduceMotion ? 0 : Math.sin(this.animTimeSec * 3.2) * 1.4;
        pg.lineStyle(isSelected ? 3 : 2, isSelected ? 0x38bdf8 : 0xffe4a3, isSelected ? 1 : 0.78);
        pg.strokeCircle(sp.x, sp.y, r + pulse);

        // Dấu + nhỏ rõ nét giữa thảm cói trống để người chơi dễ chạm
        pg.lineStyle(2.2, 0xfff3d1, 0.88);
        pg.beginPath();
        pg.moveTo(sp.x - 5.5 * this.mapScale, sp.y);
        pg.lineTo(sp.x + 5.5 * this.mapScale, sp.y);
        pg.moveTo(sp.x, sp.y - 5.5 * this.mapScale);
        pg.lineTo(sp.x, sp.y + 5.5 * this.mapScale);
        pg.strokePath();
      } else {
        this.drawTowerOverlays(pg, og, tower, sp.x, sp.y, isSelected);
      }
    }

    // 2. Thanh máu & vòng bảo vệ trên đầu quái
    for (const enemy of this.engine.enemies) {
      this.drawEnemyOverlay(og, enemy);
    }
  }

  private drawTowerOverlays(
    pg: Phaser.GameObjects.Graphics,
    og: Phaser.GameObjects.Graphics,
    tower: ActiveTower,
    sx: number,
    sy: number,
    isSelected: boolean,
  ): void {
    const elInfo = ELEMENT_INFO[tower.element];
    const stats = getTowerTierStats(tower.defId, tower.tier, tower.branch);
    const r = 19 * this.padScale * this.mapScale;

    if (isSelected) {
      const rangePx = stats.range * tower.buffRangeMultiplier * this.mapScale;
      pg.fillStyle(elInfo.colorInt, 0.14);
      pg.fillCircle(sx, sy, rangePx);
      pg.lineStyle(2, elInfo.colorInt, 0.85);
      pg.strokeCircle(sx, sy, rangePx);
    }

    // Vòng hào quang vàng kim rực rỡ cho món đã lên Bậc 4 tuyệt chiêu
    if (tower.hasUltimate) {
      const ultReady = this.engine.canActivateUltimate(tower.padId);
      const ultActive = (tower.ultimateActiveRemaining ?? 0) > 0;
      const pulse = this.reduceMotion ? 0.5 : 0.5 + 0.5 * Math.sin(this.animTimeSec * (ultActive ? 8 : 4.2));
      const haloR = r + (ultActive ? 6.5 : 4.5) * this.mapScale + (this.reduceMotion ? 0 : pulse * 2 * this.mapScale);

      pg.fillStyle(0xfbbf24, ultActive ? 0.24 : ultReady ? 0.14 + pulse * 0.08 : 0.08);
      pg.fillCircle(sx, sy + 2 * this.mapScale, haloR);
      pg.lineStyle((ultActive ? 3.2 : 2.4) * this.mapScale, 0xfbbf24, ultReady || ultActive ? 0.92 : 0.58);
      pg.strokeCircle(sx, sy + 2 * this.mapScale, haloR);

      // 4 hạt sáng vàng xoay quanh viền Bậc 4
      const spin = this.reduceMotion ? 0.4 : this.animTimeSec * (ultActive ? 3.2 : 1.15);
      for (let k = 0; k < 4; k += 1) {
        const ang = spin + (k * Math.PI) / 2;
        const gx = sx + Math.cos(ang) * haloR;
        const gy = sy + 2 * this.mapScale + Math.sin(ang) * haloR;
        pg.fillStyle(0xfffbeb, ultReady || ultActive ? 0.95 : 0.55);
        pg.fillCircle(gx, gy, (ultActive ? 3.1 : 2.3) * this.mapScale);
      }

      // Vòng cung hồi chiêu trên chân món khi đang chờ (30s)
      const cdRem = tower.ultimateCooldownRemaining ?? 0;
      if (cdRem > 0) {
        const maxCd = Math.max(cdRem, this.towerUltMaxCd.get(tower.uid) ?? ULTIMATE_COOLDOWN_SEC);
        const progress = Math.max(0, Math.min(1, 1 - cdRem / maxCd));
        const arcR = r + 3.2 * this.mapScale;
        og.lineStyle(2.8 * this.mapScale, 0x2b1a12, 0.55);
        og.strokeCircle(sx, sy + 2 * this.mapScale, arcR);
        og.lineStyle(2.6 * this.mapScale, 0xfde047, 0.92);
        og.beginPath();
        og.arc(
          sx,
          sy + 2 * this.mapScale,
          arcR,
          -Math.PI / 2,
          -Math.PI / 2 + progress * Math.PI * 2,
          false,
        );
        og.strokePath();
      }
    }

    // Vòng tăng tốc vàng khi đang được đồng đội hỗ trợ bằng tuyệt chiêu Bậc 4
    if ((tower.ultimateHasteRemaining ?? 0) > 0) {
      const hpulse = this.reduceMotion ? 0 : Math.sin(this.animTimeSec * 9) * 1.8 * this.mapScale;
      pg.lineStyle(2.2 * this.mapScale, 0xffe066, 0.85);
      pg.strokeCircle(sx, sy + 2 * this.mapScale, r + 5.2 * this.mapScale + hpulse);
    }

    // Vòng 5 màu Ngũ Hành xoay quanh các món trong chuỗi đủ 5 hành khi Ngũ hành viên mãn bật (Việc 7)
    if (this.engine.fullCycleActive && (tower.synergyChainLength ?? 1) >= 5) {
      const cycleR = r + 6.5 * this.mapScale;
      const baseAng = this.reduceMotion ? 0 : this.animTimeSec * 2.2;
      const segArc = (Math.PI * 2) / 5;
      for (let cIdx = 0; cIdx < 5; cIdx += 1) {
        const a0 = baseAng + cIdx * segArc;
        const a1 = a0 + segArc * 0.78;
        pg.lineStyle(3.2 * this.mapScale, FIVE_EL_COLORS[cIdx]!, 0.94);
        pg.beginPath();
        pg.arc(sx, sy + 2 * this.mapScale, cycleR, a0, a1, false);
        pg.strokePath();
      }
    }

    // Vòng màu hành mảnh dưới chân món giúp nhận ra hành ngay lập tức
    pg.lineStyle(2.2, elInfo.colorInt, 0.92);
    pg.strokeCircle(sx, sy + 2 * this.mapScale, r);

    // Vòng hào quang ấm nếu đang được Máy Sấy Giày sấy khỏe
    if (tower.buffDamageMultiplier > 1.01 && !tower.hasUltimate) {
      const auraPulse = this.reduceMotion ? 0 : Math.sin(this.animTimeSec * 4) * 1.5;
      pg.lineStyle(1.8, 0xffa94d, 0.75);
      pg.strokeCircle(sx, sy + 2 * this.mapScale, r + 3.2 * this.mapScale + auraPulse);
    }

    // Chấm sao vàng chỉ bậc (1..3, hoặc 4 với viên kim cương Bậc 4) ở mép dưới thảm
    const pipCount = tower.hasUltimate ? 4 : tower.tier;
    for (let i = 0; i < pipCount; i += 1) {
      const dotX = sx + (i - (pipCount - 1) * 0.5) * 6.8 * this.mapScale;
      const dotY = sy + r + 1.5 * this.mapScale;
      const isFourth = tower.hasUltimate && i === 3;
      og.fillStyle(0x2b1a12, 1);
      og.fillCircle(dotX, dotY, (isFourth ? 4.3 : 3.5) * this.mapScale);
      og.fillStyle(isFourth ? 0xfff3b0 : 0xffd43b, 1);
      og.fillCircle(dotX, dotY, (isFourth ? 3.0 : 2.3) * this.mapScale);
    }

    // Vòng báo hiệu đang bị Chuột gặm đứng im
    if (tower.disruptedRemaining > 0) {
      og.lineStyle(2.5, 0xcbd5e1, 0.95);
      og.strokeCircle(sx, sy, r + 3);
    }
  }

  private drawEnemyOverlay(og: Phaser.GameObjects.Graphics, enemy: ActiveEnemy): void {
    const def = ENEMY_DEFINITIONS[enemy.defId];
    const sp = this.toScreen(enemy.x, enemy.y);
    const isMajorBoss = enemy.defId === 'fl_monsoon' || enemy.defId === 'st_bao_loc';

    // Vòng hào quang hành & khiên cho Trùm Mùa Nồm / Trùm Bão Lốc Cuối Mùa
    if (isMajorBoss) {
      const elInfo = ELEMENT_INFO[enemy.element];
      const pulse = this.reduceMotion ? 0 : Math.sin(this.animTimeSec * 4.5) * 2 * this.mapScale;
      og.lineStyle(3 * this.mapScale, elInfo.colorInt, 0.9);
      og.strokeCircle(sp.x, sp.y + 4 * this.mapScale, (enemy.defId === 'st_bao_loc' ? 28 : 25) * this.mapScale + pulse);
      if (enemy.shieldRemaining > 0) {
        og.lineStyle(2.5 * this.mapScale, 0xbae6fd, 0.85);
        og.strokeCircle(sp.x, sp.y, (enemy.defId === 'st_bao_loc' ? 34 : 31) * this.mapScale);
      }
    }

    const barW = Math.max(22, def.radius * (isMajorBoss ? 2.8 : 2.1)) * this.mapScale;
    const barH = (isMajorBoss ? 6.5 : 4.5) * this.mapScale;
    const barX = sp.x - barW * 0.5;
    const barY = sp.y - def.radius * (isMajorBoss ? 1.85 : 1.55) * this.mapScale - 5 * this.mapScale;
    const hpRatio = Math.max(0, Math.min(1, enemy.hp / enemy.maxHp));

    og.fillStyle(0x2b1a12, 0.92);
    og.fillRoundedRect(barX - 1.5, barY - 1.5, barW + 3, barH + 3, 2);
    if (isMajorBoss) {
      og.lineStyle(1.4, ELEMENT_INFO[enemy.element].colorInt, 0.95);
      og.strokeRoundedRect(barX - 1.5, barY - 1.5, barW + 3, barH + 3, 2);
    }
    og.fillStyle(hpRatio > 0.45 ? 0x59c173 : hpRatio > 0.22 ? 0xfbbf24 : 0xef4444, 1);
    og.fillRect(barX, barY, barW * hpRatio, barH);
  }

  private showBossShiftBanner(element: ElementType, enemyDefId?: EnemyId): void {
    if (!this.bossBannerRoot) return;
    const elInfo = ELEMENT_INFO[element];
    const iconUrl = getAtlasFrameDataUrl(this, `el_${element}`);
    const isStreetBoss = enemyDefId === 'st_bao_loc';
    const counterTipByEl: Record<ElementType, string> = isStreetBoss
      ? {
          thuy: 'Sang Hành Thủy • Dùng món Thổ khắc chế!',
          moc: 'Sang Hành Mộc • Dùng món Kim khắc chế!',
          hoa: 'Sang Hành Hỏa • Dùng món Thủy khắc chế!',
          tho: 'Sang Hành Thổ • Dùng món Mộc khắc chế!',
          kim: 'Sang Hành Kim • Dùng món Hỏa khắc chế!',
        }
      : {
          moc: 'Sang Hành Mộc • Kéo Tỉa (Kim) khắc chế!',
          kim: 'Sang Hành Kim • Đèn Sưởi (Hỏa) khắc chế!',
          thuy: 'Sang Hành Thủy • Vôi Bột (Thổ) khắc chế!',
          hoa: 'Sang Hành Hỏa • Bình Tưới (Thủy) khắc chế!',
          tho: 'Sang Hành Thổ • Quạt Thông Gió (Mộc) khắc chế!',
        };

    this.bossBannerTimer = 2.8;
    this.bossBannerRoot.innerHTML = `
      <div
        class="td-boss-shift-banner ${this.reduceMotion ? 'no-anim' : ''}"
        data-testid="td-boss-shift-banner"
        data-element="${element}"
        style="border-color:${elInfo.colorHex}"
      >
        ${iconUrl ? `<img class="td-boss-shift-icon" src="${iconUrl}" alt="${elInfo.label}" />` : ''}
        <div class="td-boss-shift-text">
          <div class="td-boss-shift-title" style="color:${elInfo.colorHex}">Đổi hành! • ${elInfo.label}</div>
          <div class="td-boss-shift-sub">${counterTipByEl[element]}</div>
        </div>
      </div>
    `;
  }

  /** Biến cố giữa trận: băng rôn rõ chữ 3 giây (anh Kha 02/12: chữ nổi giữa sân bị chìm vào nền) */
  private showStageEventBanner(text: string): void {
    if (!this.bossBannerRoot || !text) return;
    const t = tr(text);
    const cut = t.indexOf('!');
    const title = cut > 0 ? t.slice(0, cut + 1) : t;
    const sub = cut > 0 ? t.slice(cut + 1).trim() : '';
    // Trùm nổi giận nổ ra cùng lúc "Đổi hành!": thêm 1 dòng vào băng rôn đang hiện, không đè mất mẹo khắc chế
    const live = this.bossBannerTimer > 0 ? this.bossBannerRoot.querySelector('.td-boss-shift-text') : null;
    if (live) {
      live.insertAdjacentHTML('beforeend', `<div class="td-boss-shift-sub" style="color:#ffb4a8">${t}</div>`);
      this.bossBannerTimer = Math.max(this.bossBannerTimer, 3);
      return;
    }
    this.bossBannerTimer = 3;
    this.bossBannerRoot.innerHTML = `
      <div class="td-boss-shift-banner td-event-banner ${this.reduceMotion ? 'no-anim' : ''}" data-testid="td-event-banner" style="border-color:#ffe066">
        <div class="td-boss-shift-text">
          <div class="td-boss-shift-title" style="color:#ffe066">${title}</div>
          ${sub ? `<div class="td-boss-shift-sub">${sub}</div>` : ''}
        </div>
      </div>
    `;
  }

  private showUltimateCastBanner(ultName: string, role: TowerRole, element: ElementType): void {
    if (!this.bossBannerRoot) return;
    const elInfo = ELEMENT_INFO[element];
    const iconUrl = getAtlasFrameDataUrl(this, `el_${element}`);
    const roleShort: Record<TowerRole, string> = {
      single_far: 'Bắn nhanh ×2,5 (5 giây)!',
      heavy_slow: 'Đập cả vùng ×3 + Choáng!',
      slow_aura: 'Khóa chặt mọi quái 2 giây!',
      aoe_splash: 'Nổ cả tầm ×2,5 + Đốt 4 giây!',
      support_buff: 'Đồng đội quanh đây +60% tốc độ!',
    };
    this.bossBannerTimer = 1.5;
    this.bossBannerRoot.innerHTML = `
      <div
        class="td-boss-shift-banner td-ult-cast-banner ${this.reduceMotion ? 'no-anim' : ''}"
        data-testid="td-ult-banner"
        data-role="${role}"
        style="border-color:${elInfo.colorHex}"
      >
        ${iconUrl ? `<img class="td-boss-shift-icon" src="${iconUrl}" alt="${elInfo.label}" />` : ''}
        <div class="td-boss-shift-text">
          <div class="td-boss-shift-title" style="color:#ffe066">★ ${ultName}!</div>
          <div class="td-boss-shift-sub">${roleShort[role]}</div>
        </div>
      </div>
    `;
  }

  private syncSynergyLinksAndDraw(): void {
    const sg = this.synergyGraphics;
    sg.clear();

    const links = this.getActiveSynergyLinks();
    const nextKeys = new Set<string>();

    // Nhãn chuỗi nhỏ gọn cho các chuỗi >= 3 (nhóm theo thành phần liên thông để không lặp chữ)
    const chainBadges: Array<{ x: number; y: number; len: number; pct: number; colorHex: string }> = [];
    const seenChainUids = new Set<string>();

    for (const link of links) {
      nextKeys.add(link.key);
      const giverEl = ELEMENT_INFO[link.giver.element];
      const chainLen = Math.max(
        2,
        Math.min(link.giver.synergyChainLength ?? 2, link.receiver.synergyChainLength ?? 2),
      );

      // Khi mới nối cặp (+15%) -> bật chữ nổi nhẹ (chuỗi >= 3 đã có nhãn DOM sắc nét, không đè chữ)
      if (!this.activeSynergyLinks.has(link.key) && chainLen === 2) {
        this.spawnFloatingLabel(
          link.midScreen.x,
          link.midScreen.y - 6 * this.mapScale,
          '+15%',
          giverEl.colorHex,
          12,
          true,
        );
      }

      const p1 = this.toScreen(link.giver.x, link.giver.y);
      const p2 = this.toScreen(link.receiver.x, link.receiver.y);
      const pulse = this.reduceMotion ? 0.5 : 0.5 + 0.5 * Math.sin(this.animTimeSec * (chainLen >= 4 ? 6.2 : 4.2));

      // Đường sáng dày và rực dần theo độ dài chuỗi (2 -> 3 -> 4..5)
      const outerW = (chainLen >= 4 ? 12.2 : chainLen === 3 ? 9.4 : 6.5) * this.mapScale;
      const innerW = (chainLen >= 4 ? 4.2 : chainLen === 3 ? 3.2 : 2.2) * this.mapScale;
      const coreW = (chainLen >= 4 ? 2.0 : chainLen === 3 ? 1.4 : 1.0) * this.mapScale;
      const outerAlpha = (chainLen >= 4 ? 0.36 : chainLen === 3 ? 0.28 : 0.22) + pulse * 0.14;

      sg.lineStyle(outerW, giverEl.colorInt, outerAlpha);
      sg.lineBetween(p1.x, p1.y, p2.x, p2.y);

      sg.lineStyle(innerW, giverEl.colorInt, 0.96);
      sg.lineBetween(p1.x, p1.y, p2.x, p2.y);

      sg.lineStyle(coreW, chainLen >= 4 ? 0xfff3b0 : 0xfffdf2, chainLen >= 4 ? 0.88 : 0.68);
      sg.lineBetween(p1.x, p1.y, p2.x, p2.y);

      const dx = p2.x - p1.x;
      const dy = p2.y - p1.y;
      const len = Math.hypot(dx, dy) || 1;
      const ux = dx / len;
      const uy = dy / len;
      const mx = (p1.x + p2.x) * 0.5;
      const my = (p1.y + p2.y) * 0.5;

      const arrowSize = (chainLen >= 4 ? 5.8 : chainLen === 3 ? 5.2 : 4.6) * this.mapScale;
      const px = -uy;
      const py = ux;
      sg.fillStyle(0x2b1a12, 0.78);
      sg.fillCircle(mx, my, (chainLen >= 4 ? 6.8 : 5.6) * this.mapScale);
      sg.fillStyle(chainLen >= 4 ? 0xffe066 : giverEl.colorInt, 0.98);
      sg.fillTriangle(
        mx + ux * arrowSize,
        my + uy * arrowSize,
        mx - ux * arrowSize * 0.7 + px * arrowSize * 0.75,
        my - uy * arrowSize * 0.7 + py * arrowSize * 0.75,
        mx - ux * arrowSize * 0.7 - px * arrowSize * 0.75,
        my - uy * arrowSize * 0.7 - py * arrowSize * 0.75,
      );

      if (!this.reduceMotion) {
        const sparkCount = chainLen >= 4 ? 3 : 2;
        const speedMul = chainLen >= 4 ? 0.95 : chainLen === 3 ? 0.8 : 0.65;
        for (let k = 0; k < sparkCount; k += 1) {
          const t = (this.animTimeSec * speedMul + k / sparkCount) % 1;
          const bx = p1.x + dx * t;
          const by = p1.y + dy * t;
          sg.fillStyle(chainLen >= 4 ? 0xfff3b0 : 0xffffff, 0.9 * Math.sin(t * Math.PI));
          sg.fillCircle(bx, by, (chainLen >= 4 ? 3.2 : 2.6) * this.mapScale);
        }
      }

      // Thu thập 1 nhãn nhỏ "Chuỗi 3 +25%" / "Chuỗi 4 +40%" cho mỗi nhóm chuỗi >= 3
      if (chainLen >= 3 && !seenChainUids.has(link.giver.uid) && !seenChainUids.has(link.receiver.uid)) {
        seenChainUids.add(link.giver.uid);
        seenChainUids.add(link.receiver.uid);
        chainBadges.push({
          x: Math.round(mx),
          y: Math.round(my), // nằm giữa 2 món trên dây nối, không đè lên món (kiểm tra thực tế 24/11)
          len: chainLen,
          pct: getSynergyChainBonusPct(chainLen),
          colorHex: chainLen >= 4 ? '#f59e0b' : giverEl.colorHex,
        });
      } else if (chainLen >= 3) {
        seenChainUids.add(link.giver.uid);
        seenChainUids.add(link.receiver.uid);
      }
    }

    // Đồng bộ nhãn chuỗi DOM nhỏ gọn (chỉ cập nhật khi thay đổi toạ độ / độ dài)
    if (this.chainLabelsRoot) {
      const renderKey =
        this.engine.status !== 'playing'
          ? ''
          : chainBadges.map((b) => `${b.x},${b.y},${b.len}`).join('|');
      if (renderKey !== this.lastChainLabelsKey) {
        this.lastChainLabelsKey = renderKey;
        this.chainLabelsRoot.innerHTML =
          this.engine.status !== 'playing'
            ? ''
            : chainBadges
                .map(
                  (b) =>
                    `<div class="td-chain-pill ${b.len >= 4 ? 'high' : ''}" data-testid="td-chain-label" data-chain-len="${b.len}" style="left:${b.x}px;top:${b.y}px;border-color:${b.colorHex}">Chuỗi ${b.len} +${b.pct}%</div>`,
                )
                .join('');
      }
    }

    // Banner "Ngũ hành viên mãn!" khi fullCycleActive bật trên sân (Việc 7)
    const isFullCycle = this.engine.status === 'playing' && this.engine.fullCycleActive;
    if (isFullCycle !== this.wasFullCycleActive) {
      this.wasFullCycleActive = isFullCycle;
      if (isFullCycle) {
        const { width, height } = this.scale;
        // anh Kha 27/11 "khi kích hoạt ngũ hành bị che mất món": hình xoáy nhỏ, mờ, nằm ở mép trên cạnh dòng chữ — không phủ giữa sân
        if (!this.fullCycleFxShown) {
          this.fullCycleFxShown = true;
          this.fxPop('fx_chuoi_sinh', width / 2, 74, Math.min(width, height) * 0.26, { from: 0.3, dur: 900, spin: 180, alpha: 0.55, depth: 36 });
        }
      }
      if (this.fullCycleBannerRoot) {
        this.fullCycleBannerRoot.innerHTML = isFullCycle
          ? `<div class="td-full-cycle-banner ${this.reduceMotion ? 'no-anim' : ''}" data-testid="td-full-cycle-banner">
               ✦ Ngũ hành viên mãn! Mọi món nhanh +20% ✦
             </div>`
          : '';
      }
      if (isFullCycle) {
        sound.playUltimateUnlock();
      }
    }

    this.activeSynergyLinks = nextKeys;
  }

  private showSynergyTooltip(giver: ActiveTower, receiver: ActiveTower): void {
    if (!this.synergyTooltipRoot) return;
    const chainLen = Math.max(
      2,
      Math.min(giver.synergyChainLength ?? 2, receiver.synergyChainLength ?? 2),
    );
    const desc = getSynergyExplanation(giver.defId, giver.element, receiver.defId, receiver.element, chainLen);
    const gEl = ELEMENT_INFO[giver.element];
    const rEl = ELEMENT_INFO[receiver.element];
    const gIcon = getAtlasFrameDataUrl(this, `el_${giver.element}`);
    const rIcon = getAtlasFrameDataUrl(this, `el_${receiver.element}`);

    this.synergyTooltipRoot.innerHTML = `
      <div class="td-synergy-tooltip td-shoebox-panel" data-testid="td-synergy-tooltip" style="border-color:${gEl.colorHex}">
        <div class="td-synergy-tooltip-body">
          <div class="td-synergy-tooltip-head">
            <span class="td-el-badge" style="background:${gEl.colorHex}">
              ${gIcon ? `<img class="td-badge-el-icon" src="${gIcon}" alt="" />` : ''}
              ${gEl.label}
            </span>
            <span>→</span>
            <span class="td-el-badge" style="background:${rEl.colorHex}">
              ${rIcon ? `<img class="td-badge-el-icon" src="${rIcon}" alt="" />` : ''}
              ${rEl.label}
            </span>
            <strong>${desc.title}</strong>
          </div>
          <div class="td-synergy-tooltip-desc">${desc.explanation}</div>
        </div>
        <button class="td-close-btn" id="btn-close-synergy" aria-label="Đóng chú thích tương sinh">✕</button>
      </div>
    `;

    this.synergyTooltipRoot.querySelector('#btn-close-synergy')?.addEventListener('click', () => {
      this.closeSynergyTooltip();
    });
  }

  private closeSynergyTooltip(): void {
    if (this.synergyTooltipRoot) {
      this.synergyTooltipRoot.innerHTML = '';
    }
  }

  private drawFxAndWeather(dt: number): void {
    const fx = this.fxGraphics;
    fx.clear();

    // Đạn không dùng sprite (sương xịt, hơi ấm, gió quạt, tia nước, vệt kéo, vôi bột...) + vệt màu hành
    for (const p of this.projectiles) {
      const cx = p.x + (p.tx - p.x) * p.progress;
      const cy = p.y + (p.ty - p.y) * p.progress - Math.sin(p.progress * Math.PI) * p.arcHeight;
      if (p.kind === 'wood_tower') {
        fx.lineStyle(2.5, p.color, 0.45);
        fx.lineBetween(p.x, p.y, cx, cy);
      } else if (p.kind === 'water_tower' || p.kind === 'bk_fridge' || p.kind === 'fl_can') {
        fx.lineStyle((p.kind === 'fl_can' ? 3.2 : 4) * this.mapScale, p.color, 0.62);
        fx.lineBetween(p.x, p.y, cx, cy);
        fx.fillStyle(0xc8f1ff, 0.88);
        fx.fillCircle(cx, cy, (p.kind === 'fl_can' ? 5.2 : 6) * this.mapScale);
      } else if (p.kind === 'earth_tower' || p.kind === 'bk_oven' || p.kind === 'fl_heater') {
        fx.lineStyle(3.2 * this.mapScale, p.color, 0.65);
        fx.lineBetween(p.x, p.y, cx, cy);
        fx.fillStyle(0xffd8a8, 0.85);
        fx.fillCircle(cx, cy, 5.5 * this.mapScale);
      } else if (p.kind === 'bk_swatter' || p.kind === 'fl_shears') {
        fx.lineStyle(2.6 * this.mapScale, p.color, 0.88);
        fx.lineBetween(p.x, p.y, cx, cy);
        fx.fillStyle(0xffffff, 0.92);
        fx.fillCircle(cx, cy, 4 * this.mapScale);
      } else if (p.kind === 'bk_jar') {
        fx.fillStyle(0x8c5628, 0.95);
        fx.fillCircle(cx, cy, 6.2 * this.mapScale);
        fx.lineStyle(1.8, 0x2b1a12, 1);
        fx.strokeCircle(cx, cy, 6.2 * this.mapScale);
      } else if (p.kind === 'fl_lime') {
        fx.fillStyle(0xf8f3e3, 0.95);
        fx.fillCircle(cx, cy, 5.8 * this.mapScale);
        fx.lineStyle(1.6, 0xb5945b, 0.95);
        fx.strokeCircle(cx, cy, 5.8 * this.mapScale);
      } else if (p.kind === 'bk_fan' || p.kind === 'fl_vent') {
        fx.lineStyle(3.5 * this.mapScale, p.color, 0.6);
        fx.lineBetween(p.x, p.y, cx, cy);
        fx.fillStyle(0xc4f7ce, 0.8);
        fx.fillCircle(cx, cy, 5.5 * this.mapScale);
      } else if (p.kind.startsWith('gt_')) {
        const role = TOWER_DEFINITIONS[p.kind]?.role;
        if (role === 'single_far') {
          fx.lineStyle(2.8 * this.mapScale, p.color, 0.82);
          fx.lineBetween(p.x, p.y, cx, cy);
          fx.fillStyle(0xfffbeb, 0.94);
          fx.fillCircle(cx, cy, 4.4 * this.mapScale);
        } else if (role === 'heavy_slow') {
          fx.lineStyle(2.2 * this.mapScale, p.color, 0.52);
          fx.lineBetween(p.x, p.y, cx, cy);
          fx.fillStyle(p.color, 0.95);
          fx.fillCircle(cx, cy, 6.2 * this.mapScale);
          fx.lineStyle(1.6, 0x2b1a12, 0.95);
          fx.strokeCircle(cx, cy, 6.2 * this.mapScale);
        } else if (role === 'slow_aura') {
          fx.lineStyle(3.4 * this.mapScale, p.color, 0.64);
          fx.lineBetween(p.x, p.y, cx, cy);
          fx.fillStyle(0xdcf6ff, 0.88);
          fx.fillCircle(cx, cy, 5.4 * this.mapScale);
        } else if (role === 'aoe_splash') {
          fx.lineStyle(3.2 * this.mapScale, p.color, 0.68);
          fx.lineBetween(p.x, p.y, cx, cy);
          fx.fillStyle(p.color, 0.94);
          fx.fillCircle(cx, cy, 5.8 * this.mapScale);
          fx.fillStyle(0xfff3b0, 0.9);
          fx.fillCircle(cx, cy, 3 * this.mapScale);
        } else {
          fx.lineStyle(3 * this.mapScale, p.color, 0.72);
          fx.lineBetween(p.x, p.y, cx, cy);
          fx.fillStyle(0xffe066, 0.92);
          fx.fillCircle(cx, cy, 4.8 * this.mapScale);
        }
      }
    }

    // Hiệu ứng diện rộng theo món & sự kiện Trùm
    for (const ef of this.areaEffects) {
      const t = 1 - ef.life / ef.maxLife;
      const alpha = Math.max(0, ef.life / ef.maxLife);
      if (ef.kind === 'stomp') {
        fx.lineStyle(3.5 * this.mapScale, ef.color, alpha);
        fx.strokeCircle(ef.x, ef.y, ef.radius * (0.35 + t * 0.75));
      } else if (ef.kind === 'swat') {
        fx.lineStyle(3 * this.mapScale, ef.color, alpha);
        const r = ef.radius * (0.4 + t * 0.6);
        fx.strokeCircle(ef.x, ef.y, r);
        fx.lineBetween(ef.x - r * 0.7, ef.y - r * 0.7, ef.x + r * 0.7, ef.y + r * 0.7);
        fx.lineBetween(ef.x + r * 0.7, ef.y - r * 0.7, ef.x - r * 0.7, ef.y + r * 0.7);
      } else if (ef.kind === 'mist' || ef.kind === 'frost') {
        fx.fillStyle(ef.color, alpha * 0.25);
        fx.fillCircle(ef.x, ef.y, ef.radius * (0.55 + t * 0.45));
        fx.lineStyle(2, 0xc8f1ff, alpha * 0.75);
        fx.strokeCircle(ef.x, ef.y, ef.radius * (0.55 + t * 0.45));
      } else if (ef.kind === 'lime') {
        fx.fillStyle(0xfffaf0, alpha * 0.28);
        fx.fillCircle(ef.x, ef.y, ef.radius * (0.45 + t * 0.55));
        fx.lineStyle(2.6, 0xead7aa, alpha * 0.9);
        fx.strokeCircle(ef.x, ef.y, ef.radius * (0.45 + t * 0.55));
      } else if (ef.kind === 'wind') {
        fx.fillStyle(ef.color, alpha * 0.18);
        fx.fillCircle(ef.x, ef.y, ef.radius * (0.5 + t * 0.5));
        fx.lineStyle(2.4, 0xbef8c8, alpha * 0.8);
        fx.strokeCircle(ef.x, ef.y, ef.radius * (0.45 + t * 0.55));
      } else if (ef.kind === 'oven') {
        fx.fillStyle(ef.color, alpha * 0.24);
        fx.fillCircle(ef.x, ef.y, ef.radius * (0.42 + t * 0.58));
        fx.lineStyle(2.6, 0xffd166, alpha * 0.85);
        fx.strokeCircle(ef.x, ef.y, ef.radius * (0.42 + t * 0.58));
      } else if (ef.kind === 'silica') {
        fx.fillStyle(ef.color, alpha * 0.22);
        fx.fillCircle(ef.x, ef.y, ef.radius * (0.4 + t * 0.6));
        fx.lineStyle(2.5, 0xffe4a3, alpha * 0.85);
        fx.strokeCircle(ef.x, ef.y, ef.radius * (0.4 + t * 0.6));
      } else if (ef.kind === 'boss_shift') {
        fx.fillStyle(ef.color, alpha * 0.32);
        fx.fillCircle(ef.x, ef.y, ef.radius * (0.28 + t * 0.85));
        fx.lineStyle(4 * this.mapScale, ef.color, alpha);
        fx.strokeCircle(ef.x, ef.y, ef.radius * (0.35 + t * 0.8));
        fx.lineStyle(2 * this.mapScale, 0xfffbeb, alpha * 0.9);
        fx.strokeCircle(ef.x, ef.y, ef.radius * (0.2 + t * 0.6));
      } else if (ef.kind === 'heal') {
        fx.lineStyle(2.4 * this.mapScale, 0x86efac, alpha * 0.85);
        fx.strokeCircle(ef.x, ef.y, ef.radius * (0.35 + t * 0.65));
      } else if (ef.kind === 'heat') {
        fx.lineStyle(2.5, ef.color, alpha * 0.8);
        fx.strokeCircle(ef.x, ef.y, ef.radius * (0.4 + t * 0.7));
      } else if (ef.kind === 'snuff') {
        fx.fillStyle(ef.color, alpha * 0.7);
        fx.fillCircle(ef.x, ef.y, ef.radius * (1 - t * 0.85));
      } else if (ef.kind === 'ult_rapid') {
        // Bắn nhanh: 8 tia chớp tăng tốc bung tỏa + vòng sao vàng sáng chói
        const curR = ef.radius * (0.35 + t * 0.85);
        fx.fillStyle(0xffe066, alpha * 0.22);
        fx.fillCircle(ef.x, ef.y, curR * 0.75);
        fx.lineStyle(3.2 * this.mapScale, 0xffe066, alpha);
        fx.strokeCircle(ef.x, ef.y, curR);
        fx.lineStyle(2.4 * this.mapScale, ef.color, alpha * 0.9);
        for (let k = 0; k < 8; k += 1) {
          const ang = (Math.PI * 2 * k) / 8 + t * 0.8;
          fx.lineBetween(
            ef.x + Math.cos(ang) * curR * 0.35,
            ef.y + Math.sin(ang) * curR * 0.35,
            ef.x + Math.cos(ang) * curR * 1.15,
            ef.y + Math.sin(ang) * curR * 1.15,
          );
        }
      } else if (ef.kind === 'ult_slam') {
        // Đập cả vùng: sóng địa chấn kép + 6 tia sét chấn động mạnh
        const curR = ef.radius * (0.22 + t * 0.82);
        fx.fillStyle(ef.color, alpha * 0.22);
        fx.fillCircle(ef.x, ef.y, curR);
        fx.lineStyle(4.5 * this.mapScale, 0xffd43b, alpha);
        fx.strokeCircle(ef.x, ef.y, curR);
        fx.lineStyle(2.5 * this.mapScale, 0xffffff, alpha * 0.85);
        fx.strokeCircle(ef.x, ef.y, curR * 0.65);
        fx.lineStyle(2.8 * this.mapScale, 0xfff3b0, alpha * 0.9);
        for (let k = 0; k < 6; k += 1) {
          const ang = (Math.PI * 2 * k) / 6;
          const midR = curR * 0.55;
          fx.lineBetween(ef.x, ef.y, ef.x + Math.cos(ang + 0.14) * midR, ef.y + Math.sin(ang + 0.14) * midR);
          fx.lineBetween(
            ef.x + Math.cos(ang + 0.14) * midR,
            ef.y + Math.sin(ang + 0.14) * midR,
            ef.x + Math.cos(ang) * curR,
            ef.y + Math.sin(ang) * curR,
          );
        }
      } else if (ef.kind === 'ult_lock') {
        // Giữ chân: vòm khóa xoáy đồng tâm màu hành + băng/gió sáng
        const curR = ef.radius * (0.3 + t * 0.72);
        fx.fillStyle(ef.color, alpha * 0.2);
        fx.fillCircle(ef.x, ef.y, curR);
        fx.lineStyle(3.2 * this.mapScale, 0xe0f2fe, alpha);
        fx.strokeCircle(ef.x, ef.y, curR);
        fx.lineStyle(2.2 * this.mapScale, ef.color, alpha * 0.9);
        fx.strokeCircle(ef.x, ef.y, curR * 0.7);
        for (let k = 0; k < 4; k += 1) {
          const ang = t * 3.5 + (Math.PI * 2 * k) / 4;
          fx.beginPath();
          fx.arc(ef.x, ef.y, curR * 0.85, ang, ang + 0.8, false);
          fx.strokePath();
        }
      } else if (ef.kind === 'ult_nova') {
        // Nổ cả vùng + đốt: quả cầu lửa / hạt nổ rực cháy lan trọn tầm
        const curR = ef.radius * (0.25 + t * 0.8);
        fx.fillStyle(0xff6b4a, alpha * 0.26);
        fx.fillCircle(ef.x, ef.y, curR);
        fx.fillStyle(0xffe066, alpha * 0.22);
        fx.fillCircle(ef.x, ef.y, curR * 0.55);
        fx.lineStyle(4.2 * this.mapScale, 0xff922b, alpha);
        fx.strokeCircle(ef.x, ef.y, curR);
        fx.lineStyle(2.2 * this.mapScale, 0xfff3bf, alpha * 0.9);
        fx.strokeCircle(ef.x, ef.y, curR * 0.82);
      } else if (ef.kind === 'ult_support') {
        // Hỗ trợ: sóng cộng hưởng vàng-lục lan tỏa toàn vùng
        const curR = ef.radius * (0.28 + t * 0.76);
        fx.fillStyle(0xffe066, alpha * 0.16);
        fx.fillCircle(ef.x, ef.y, curR);
        fx.lineStyle(3.4 * this.mapScale, 0xffe066, alpha);
        fx.strokeCircle(ef.x, ef.y, curR);
        fx.lineStyle(2.2 * this.mapScale, ef.color, alpha * 0.85);
        fx.strokeCircle(ef.x, ef.y, curR * 0.62);
      }
    }

    // Tia sáng hỗ trợ nối từ món Bậc 4 hỗ trợ sang đồng đội quanh nó
    for (const bm of this.ultSupportBeams) {
      const alpha = Math.max(0, bm.life / bm.maxLife);
      fx.lineStyle(6 * this.mapScale, bm.color, alpha * 0.32);
      fx.lineBetween(bm.x1, bm.y1, bm.x2, bm.y2);
      fx.lineStyle(2.4 * this.mapScale, 0xfffbeb, alpha * 0.92);
      fx.lineBetween(bm.x1, bm.y1, bm.x2, bm.y2);
    }

    // Hạt nổ / giọt nước / mảnh bùn / pháo sáng
    for (const pt of this.particles) {
      const alpha = Math.max(0, pt.life / pt.maxLife);
      fx.fillStyle(pt.color, alpha);
      if (pt.shape === 'square') {
        fx.fillRect(pt.x - pt.size * 0.5, pt.y - pt.size * 0.5, pt.size, pt.size);
      } else {
        fx.fillCircle(pt.x, pt.y, pt.size * 0.55);
      }
    }

    // Tiền giấy bay về ví (khi không dùng sprite xu)
    for (const fm of this.flyingMoney) {
      if (fm.isBill) {
        const t = fm.progress;
        const cx = fm.x + (fm.tx - fm.x) * t;
        const cy = fm.y + (fm.ty - fm.y) * t - Math.sin(t * Math.PI) * 34;
        fx.fillStyle(0x68ba76, 0.95);
        fx.fillRoundedRect(cx - 7, cy - 4, 14, 8, 2);
        fx.lineStyle(1.4, 0x2b1a12, 1);
        fx.strokeRoundedRect(cx - 7, cy - 4, 14, 8, 2);
      }
    }

    // Không khí Đà Lạt ngày mưa / sương sớm / bão phố
    const wg = this.weatherGraphics;
    wg.clear();
    const stageId = this.engine.stage.id;
    const isStage2 = stageId === 'stage_2';
    const isStage3 = stageId === 'stage_3';
    const isStage4 = stageId === 'stage_4';
    const isRealStreet = stageId.startsWith('street_') && !this.engine.stage.shopIndex; // trong phòng tiệm: không mưa, không sương

    const path0 = this.engine.stage.paths[0];
    const lastPt = path0?.[path0.length - 1];
    const lampPos =
      (isStage4 || isRealStreet) && lastPt
        ? this.toScreen(lastPt.x, lastPt.y)
        : isStage3
          ? this.toScreen(62, 474)
          : isStage2
            ? this.toScreen(308, 456)
            : this.toScreen(314, 442);
    const glowPulse = this.reduceMotion ? 1 : 0.88 + Math.sin(this.animTimeSec * 2.2) * 0.12;
    wg.fillStyle(0xffe082, (isStage4 ? 0.15 : 0.11) * glowPulse);
    wg.fillCircle(lampPos.x, lampPos.y, 44 * this.mapScale);
    wg.fillStyle(0xffd452, (isStage4 ? 0.11 : 0.08) * glowPulse);
    wg.fillCircle(lampPos.x, lampPos.y, 68 * this.mapScale);

    if (!this.reduceMotion) {
      if (isStage4) {
        // Trận Trùm Phố: mưa bão xiên mạnh + lá cây cuốn trong gió
        wg.lineStyle(1.6, 0xd4ecff, 0.52);
        for (const drop of this.rainDrops) {
          drop.lx -= drop.speed * 0.36 * dt;
          drop.ly += drop.speed * dt;
          if (drop.ly > STAGE2_LOGICAL_HEIGHT + 8 || drop.lx < -12) {
            drop.lx = Math.random() * (LOGICAL_WIDTH + 80);
            drop.ly = -10;
          }
          const p1 = this.toScreen(drop.lx, drop.ly);
          const p2 = this.toScreen(drop.lx - drop.len * 0.36, drop.ly + drop.len);
          wg.lineBetween(p1.x, p1.y, p2.x, p2.y);
        }
        // Gió cuốn lá trên phố dốc
        for (const leaf of this.windLeaves) {
          leaf.lx += (leaf.vx + Math.sin(this.animTimeSec * 2.8 + leaf.rot) * 14) * dt;
          leaf.ly += (leaf.vy + Math.cos(this.animTimeSec * 3.1 + leaf.rot) * 10) * dt;
          leaf.rot += dt * 4.5;
          if (leaf.lx < -12 || leaf.ly > STAGE2_LOGICAL_HEIGHT + 12) {
            leaf.lx = LOGICAL_WIDTH + 10 + Math.random() * 40;
            leaf.ly = Math.random() * (STAGE2_LOGICAL_HEIGHT * 0.72);
          }
          const lp = this.toScreen(leaf.lx, leaf.ly);
          const rx = Math.cos(leaf.rot) * 4.5 * this.mapScale;
          const ry = Math.sin(leaf.rot) * 4.5 * this.mapScale;
          wg.fillStyle(leaf.color, 0.86);
          wg.fillEllipse(lp.x, lp.y, 7.2 * this.mapScale, 3.6 * this.mapScale);
          wg.lineStyle(1, 0x2b1a12, 0.45);
          wg.lineBetween(lp.x - rx * 0.7, lp.y - ry * 0.7, lp.x + rx * 0.7, lp.y + ry * 0.7);
        }
      } else if (isRealStreet) {
        const isNightStreet = stageId === 'street_tang_bat_ho';
        wg.lineStyle(1.2, isNightStreet ? 0xc5e4ff : 0xe3f6ff, isNightStreet ? 0.38 : 0.28);
        for (const drop of this.rainDrops) {
          drop.lx -= drop.speed * 0.22 * dt;
          drop.ly += drop.speed * dt;
          if (drop.ly > STAGE2_LOGICAL_HEIGHT + 6 || drop.lx < -8) {
            drop.lx = Math.random() * (LOGICAL_WIDTH + 40);
            drop.ly = -8;
          }
          const p1 = this.toScreen(drop.lx, drop.ly);
          const p2 = this.toScreen(drop.lx - drop.len * 0.22, drop.ly + drop.len);
          wg.lineBetween(p1.x, p1.y, p2.x, p2.y);
        }
        if (!isNightStreet) {
          // Làn sương sáng nhẹ trôi qua Phố Cà Phê
          const drift = Math.sin(this.animTimeSec * 0.55) * 18;
          const m1 = this.toScreen(110 + drift, 54);
          const m2 = this.toScreen(265 - drift * 0.8, 128);
          wg.fillStyle(0xf0fbff, 0.12);
          wg.fillEllipse(m1.x, m1.y, 110 * this.mapScale, 24 * this.mapScale);
          wg.fillEllipse(m2.x, m2.y, 92 * this.mapScale, 20 * this.mapScale);
        }
      } else {
        // Mưa rơi xiên ngoài vỉa hè (Màn 1: cửa trên trái; Màn 2: cửa giữa trên; Màn 3: cả 2 cửa trên trái & nhà kính trên phải)
        wg.lineStyle(1.4, isStage3 ? 0xd8f3ff : 0xc8ebff, isStage3 ? 0.5 : 0.58);
        for (const drop of this.rainDrops) {
          drop.lx -= drop.speed * 0.25 * dt;
          drop.ly += drop.speed * dt;
          if (isStage3) {
            if (drop.doorIdx === 1) {
              if (drop.ly > 40 || drop.lx < 294) {
                drop.lx = 300 + Math.random() * 58;
                drop.ly = -4;
              }
            } else if (drop.ly > 40 || drop.lx < 4) {
              drop.lx = 12 + Math.random() * 62;
              drop.ly = -4;
            }
          } else if (isStage2) {
            if (drop.ly > 42 || drop.lx < 138) {
              drop.lx = 144 + Math.random() * 82;
              drop.ly = -4;
            }
          } else if (drop.ly > 64 || drop.lx < 0) {
            drop.lx = 8 + Math.random() * 102;
            drop.ly = -4;
          }
          const p1 = this.toScreen(drop.lx, drop.ly);
          const p2 = this.toScreen(drop.lx - drop.len * 0.25, drop.ly + drop.len);
          wg.lineBetween(p1.x, p1.y, p2.x, p2.y);
        }

        // Làn sương sớm Đà Lạt lững lờ nhẹ quanh mép nhà kính Màn 3
        if (isStage3) {
          const drift = Math.sin(this.animTimeSec * 0.7) * 14;
          const m1 = this.toScreen(285 + drift, 26);
          const m2 = this.toScreen(95 - drift * 0.7, 22);
          wg.fillStyle(0xeaf9ff, 0.14);
          wg.fillEllipse(m1.x, m1.y, 92 * this.mapScale, 20 * this.mapScale);
          wg.fillEllipse(m2.x, m2.y, 76 * this.mapScale, 16 * this.mapScale);
        }

        // Vũng nước ngoài cửa kính lăn tăn gợn sóng tròn
        for (const rp of this.ripples) {
          rp.life += dt;
          if (rp.life >= rp.maxLife) {
            rp.life = 0;
            if (isStage3) {
              rp.lx = rp.doorIdx === 1 ? 308 + Math.random() * 40 : 18 + Math.random() * 42;
              rp.ly = 10 + Math.random() * 16;
            } else if (isStage2) {
              rp.lx = 152 + Math.random() * 56;
              rp.ly = 10 + Math.random() * 18;
            } else {
              rp.lx = 16 + Math.random() * 58;
              rp.ly = 12 + Math.random() * 38;
            }
          }
          const t = rp.life / rp.maxLife;
          const p = this.toScreen(rp.lx, rp.ly);
          wg.lineStyle(1.3, 0xd9f3ff, (1 - t) * 0.65);
          wg.strokeEllipse(p.x, p.y, rp.maxR * 2 * t * this.mapScale, rp.maxR * 1.15 * t * this.mapScale);
        }
      }
    }
  }

  private mountHud(): void {
    this.unmountDom();
    const container = document.getElementById('game-container');
    if (!container) return;

    const hud = document.createElement('div');
    hud.className = 'td-hud-layer';
    hud.id = 'td-hud-layer';

    const params = typeof window !== 'undefined' ? new URLSearchParams(window.location.search) : null;
    const showBotBtn = params?.get('bot') === '1' && params?.get('video') !== '1';

    const stageId = this.engine.stage.id;
    const isStage2 = stageId === 'stage_2';
    const isStage3 = stageId === 'stage_3';
    const isStreetStage = stageId === 'stage_4' || stageId.startsWith('street_');
    const walletUrl = getAtlasFrameDataUrl(this, 'icon_wallet');
    const lifeIconUrl = getAtlasFrameDataUrl(
      this,
      isStreetStage
        ? 'icon_street_life'
        : isStage3
          ? 'icon_flower_life'
          : isStage2
            ? 'icon_bread_life'
            : 'icon_shoe_life',
    );
    const lifeTitle = isStreetStage
      ? 'Sức giữ phố còn lại'
      : isStage3
        ? 'Số chậu hoa còn tươi trên giàn'
        : isStage2
          ? 'Số ổ bánh còn lành trên kệ'
          : 'Số đôi giày lành còn lại trên kệ';
    const lifeFallback = isStreetStage ? '🏠' : isStage3 ? '🌸' : isStage2 ? '🥖' : '👟';
    const lifeAlt = isStreetStage ? 'Phố' : isStage3 ? 'Hoa' : isStage2 ? 'Bánh' : 'Giày';

    hud.innerHTML = `
      <div class="td-top-bar">
        <div class="td-stat-group">
          <div class="td-stat-chip td-wallet-chip" id="td-wallet-chip" title="Chiếc ví đựng tiền xu đặt món">
            ${walletUrl ? `<img class="td-hud-icon" src="${walletUrl}" alt="Ví" />` : `<span class="td-icon">👛</span>`}
            <span id="td-essence-val" data-testid="td-essence-val">${this.engine.essence}</span>
          </div>
          <div class="td-stat-chip" title="${lifeTitle}">
            ${lifeIconUrl ? `<img class="td-hud-icon" src="${lifeIconUrl}" alt="${lifeAlt}" />` : `<span class="td-icon">${lifeFallback}</span>`}
            <span id="td-lives-val" data-testid="td-lives-val">${this.engine.lives}/${this.engine.maxLives}</span>
          </div>
          <div class="td-stat-chip td-wave-chip">
            <span>Đợt</span>
            <strong id="td-wave-val" data-testid="td-wave-val">0/${this.engine.getTotalWaves()}</strong>
          </div>
        </div>
        <div class="td-ctrl-group">
          <button id="btn-speed-toggle" data-testid="btn-speed-toggle" class="td-ctrl-btn" title="Đổi tốc độ x1 / x2 / x3">x1</button>
          <button id="btn-reduce-motion" data-testid="btn-reduce-motion" class="td-ctrl-btn" title="Giảm hiệu ứng cho máy yếu">✨</button>
          ${showBotBtn ? `<button id="btn-bot-toggle" data-testid="btn-bot-toggle" class="td-ctrl-btn" title="Bật/Tắt Tự động đặt món">Bot</button>` : ''}
          <button id="btn-pause-toggle" data-testid="btn-pause-toggle" class="td-ctrl-btn td-pause-btn-top" title="Tạm dừng / Chơi lại / Thoát" aria-label="Tạm dừng"><img class="td-ui-ico-btn" src="./assets/ui/ui_tam_dung.webp" alt="" /></button>
        </div>
      </div>

      <div class="td-bottom-bar">
        <div class="td-upcoming-box" id="td-upcoming-box" data-testid="td-upcoming-box"></div>
        <button id="btn-quick-upgrade" data-testid="btn-quick-upgrade" class="td-vehicle-btn td-quick-up" title="Nâng nhanh mọi món đủ xu (bậc thấp trước; bậc 3 lấy nhánh A — muốn nhánh B thì chạm vào món)" disabled>⬆<span id="td-qu-n">0</span></button>
        ${this.engine.vehicle ? `<button id="btn-vehicle" data-testid="btn-vehicle" class="td-vehicle-btn" title="${this.engine.vehicle.name}: ${this.engine.vehicle.activeText} (1 lần mỗi màn)">${vehicleIconHtml(this, this.engine.vehicle)}<span class="td-vehicle-zap">⚡</span></button>` : ''}
        <button id="btn-call-wave" data-testid="btn-call-wave" class="td-call-wave-btn">
          Gọi Đợt 1
        </button>
      </div>
    `;

    const chainLabelsLayer = document.createElement('div');
    chainLabelsLayer.className = 'td-chain-labels-layer';
    chainLabelsLayer.id = 'td-chain-labels-layer';
    container.appendChild(chainLabelsLayer);
    this.chainLabelsRoot = chainLabelsLayer;

    const ultLayer = document.createElement('div');
    ultLayer.className = 'td-ult-layer';
    ultLayer.id = 'td-ult-layer';
    container.appendChild(ultLayer);
    this.ultButtonsRoot = ultLayer;

    container.appendChild(hud);
    this.hudRoot = hud;

    const fullCycleHolder = document.createElement('div');
    fullCycleHolder.className = 'td-full-cycle-holder';
    fullCycleHolder.id = 'td-full-cycle-holder';
    container.appendChild(fullCycleHolder);
    this.fullCycleBannerRoot = fullCycleHolder;

    const synergyHolder = document.createElement('div');
    synergyHolder.className = 'td-synergy-holder';
    synergyHolder.id = 'td-synergy-holder';
    container.appendChild(synergyHolder);
    this.synergyTooltipRoot = synergyHolder;

    const bossBannerHolder = document.createElement('div');
    bossBannerHolder.className = 'td-boss-banner-holder';
    bossBannerHolder.id = 'td-boss-banner-holder';
    container.appendChild(bossBannerHolder);
    this.bossBannerRoot = bossBannerHolder;

    const modalHolder = document.createElement('div');
    modalHolder.className = 'td-modal-holder';
    modalHolder.id = 'td-modal-holder';
    container.appendChild(modalHolder);
    this.modalRoot = modalHolder;

    if (!this.liveMode) this.mountAssist(container);
    // 🎯 báo thử thách phụ đầu màn (hiện 7 giây rồi mờ)
    if (this.challenge) {
      const done = (loadTdSave().challengeDone ?? []).includes(this.engine.stage.id);
      const chip = document.createElement('div');
      chip.className = 'td-challenge-chip';
      chip.setAttribute('data-testid', 'td-challenge-chip');
      chip.textContent = `🎯 ${this.challenge.text}${done ? ' ✓' : ' → +1 món'}`;
      container.appendChild(chip);
    }

    this.tutorialView = new TutorialOverlayView(container);

    const pauseHolder = document.createElement('div');
    pauseHolder.className = 'td-pause-holder';
    pauseHolder.id = 'td-pause-holder';
    container.appendChild(pauseHolder);
    this.pauseMenuRoot = pauseHolder;

    // ⬆ Nâng nhanh (anh Kha 02/12: "phần nâng cấp món còn rườm rà, cho nút nhanh bên ngoài nâng các món đủ xu")
    hud.querySelector<HTMLButtonElement>('#btn-quick-upgrade')?.addEventListener('click', (ev) => {
      ev.stopPropagation();
      const done = this.quickUpgradeAll();
      if (done > 0) {
        sound.playBuildOrUpgrade();
        this.spawnFloatingLabel(this.scale.width / 2, this.scale.height * 0.42, `⬆ Nâng ${done} món`, '#ffe066', 16, true);
      }
      this.refreshHud();
    });
    hud.querySelector<HTMLButtonElement>('#btn-vehicle')?.addEventListener('click', (ev) => {
      if (!this.engine.useVehicle()) return;
      sound.playUiClick();
      this.vehicleFx();
      (ev.currentTarget as HTMLButtonElement).disabled = true;
      (ev.currentTarget as HTMLButtonElement).classList.add('used');
    });

    hud.querySelector<HTMLButtonElement>('#btn-speed-toggle')?.addEventListener('click', () => {
      sound.playUiClick();
      // x1 → x2 → x3 → x1 (Antigravity rà 25/11: người quen tay muốn nhanh hơn)
      this.speedMultiplier = this.speedMultiplier === 1 ? 2 : this.speedMultiplier === 2 ? 3 : 1;
      try {
        localStorage.setItem('gonpho_toc_do', String(this.speedMultiplier));
      } catch {
        /* bỏ qua */
      }
      this.refreshHud();
    });

    hud.querySelector<HTMLButtonElement>('#btn-reduce-motion')?.addEventListener('click', () => {
      sound.playUiClick();
      this.toggleReduceMotion();
    });

    hud.querySelector<HTMLButtonElement>('#btn-bot-toggle')?.addEventListener('click', () => {
      sound.playUiClick();
      this.autoBotEnabled = !this.autoBotEnabled;
      this.refreshHud();
    });

    hud.querySelector<HTMLButtonElement>('#btn-pause-toggle')?.addEventListener('click', () => {
      sound.playUiClick();
      this.paused = !this.paused;
      if (this.paused) {
        this.showPauseMenu();
      } else {
        this.closePauseMenu();
      }
      this.refreshHud();
    });

    hud.querySelector<HTMLButtonElement>('#btn-call-wave')?.addEventListener('click', () => {
      sound.playUiClick();
      const isEarly = this.engine.currentWaveIndex >= 0;
      const res = this.engine.startNextWave(isEarly);
      if (res.started && isEarly && res.bonusEssence > 0) this.chTrack.earlyCalls++;
      if (res.started) {
        this.tutorial?.notify('wave_started');
        this.processCombatEvents(res.events);
        this.refreshHud();
        this.syncTutorialOverlay();
      }
    });

    this.refreshHud();
  }

  /** Các món còn nâng được, bậc thấp trước, rẻ trước */
  private quickUpgradeOrder(): { padId: string; cost: number }[] {
    return this.engine.towers
      .filter((t) => t.tier < 3)
      .map((t) => {
        const next = (t.tier + 1) as 2 | 3;
        return { padId: t.padId, tier: t.tier, cost: this.engine.getUpgradeCost(t.defId, next, next === 3 ? 'A' : undefined) };
      })
      .sort((a, b) => a.tier - b.tier || a.cost - b.cost);
  }

  /** Số món nâng được ngay với số xu đang có (nâng lần lượt theo thứ tự trên) */
  private quickUpgradeCount(): number {
    let coins = this.engine.essence;
    let n = 0;
    for (const c of this.quickUpgradeOrder()) {
      if (coins >= c.cost) {
        coins -= c.cost;
        n++;
      }
    }
    return n;
  }

  private quickUpgradeAll(): number {
    let n = 0;
    for (const c of this.quickUpgradeOrder()) {
      if (this.engine.essence >= c.cost && this.engine.upgradeTower(c.padId, 'A')) {
        n++;
        this.fxUpgrade(c.padId);
      }
    }
    return n;
  }

  private refreshHud(): void {
    if (!this.hudRoot) return;

    const qu = this.hudRoot.querySelector<HTMLButtonElement>('#btn-quick-upgrade');
    if (qu) {
      const n = this.engine.status === 'playing' ? this.quickUpgradeCount() : 0;
      qu.disabled = n === 0;
      const nEl = qu.querySelector('#td-qu-n');
      if (nEl && nEl.textContent !== String(n)) nEl.textContent = String(n);
      qu.classList.toggle('ready', n > 0);
    }

    const essenceEl = this.hudRoot.querySelector('#td-essence-val');
    if (essenceEl) essenceEl.textContent = String(this.engine.essence);

    const walletChip = this.hudRoot.querySelector('#td-wallet-chip');
    if (walletChip) {
      walletChip.classList.toggle('wallet-pop', this.walletBounceTimer > 0 && !this.reduceMotion);
    }

    const livesEl = this.hudRoot.querySelector('#td-lives-val');
    if (livesEl) livesEl.textContent = `${this.engine.lives}/${this.engine.maxLives}`;

    const waveEl = this.hudRoot.querySelector('#td-wave-val');
    if (waveEl) {
      waveEl.textContent = `${this.engine.getCurrentWaveNumber()}/${this.engine.getTotalWaves()}`;
    }

    const speedBtn = this.hudRoot.querySelector<HTMLButtonElement>('#btn-speed-toggle');
    if (speedBtn) {
      speedBtn.innerHTML = `<img class="td-ui-ico-sm" src="./assets/ui/ui_toc_do.webp" alt="" />x${this.speedMultiplier}`;
      speedBtn.classList.toggle('active', this.speedMultiplier > 1);
    }

    const rmBtn = this.hudRoot.querySelector<HTMLButtonElement>('#btn-reduce-motion');
    if (rmBtn) {
      rmBtn.textContent = this.reduceMotion ? '🐢' : '✨'; // ✨ = hiệu ứng đầy đủ, 🐢 = nhẹ cho máy yếu (đánh giá độc lập T3: chữ FX khó hiểu)
      rmBtn.setAttribute('aria-pressed', this.reduceMotion ? 'true' : 'false');
      rmBtn.classList.toggle('active', this.reduceMotion);
    }

    const botBtn = this.hudRoot.querySelector<HTMLButtonElement>('#btn-bot-toggle');
    if (botBtn) {
      botBtn.textContent = this.autoBotEnabled ? 'Bot: BẬT' : 'Bot';
      botBtn.classList.toggle('active', this.autoBotEnabled);
    }

    const pauseBtn = this.hudRoot.querySelector<HTMLButtonElement>('#btn-pause-toggle');
    if (pauseBtn) {
      // Ký hiệu tạm dừng vẽ bằng 2 vạch (emoji ⏸ trên iPhone hiện thành chấm "▪" — anh Kha 25/11)
      const want = this.paused ? 'play' : 'pause';
      if (pauseBtn.dataset.ico !== want) {
        pauseBtn.dataset.ico = want;
        pauseBtn.innerHTML = this.paused ? '<img class="td-ui-ico-btn" src="./assets/ui/ui_tiep_tuc.webp" alt="" />' : '<img class="td-ui-ico-btn" src="./assets/ui/ui_tam_dung.webp" alt="" />';
      }
      pauseBtn.classList.toggle('active', this.paused);
    }

    // Chỉ vẽ lại thanh báo đợt sắp tới khi đổi đợt để tránh DOM nhấp nháy
    const upcoming = this.engine.getUpcomingWave();
    const upcomingKey = upcoming ? upcoming.waveNumber : -1;
    if (upcomingKey !== this.lastUpcomingWaveNum) {
      this.lastUpcomingWaveNum = upcomingKey;
      const upcomingBox = this.hudRoot.querySelector('#td-upcoming-box');
      if (upcomingBox) {
        if (upcoming) {
          const uniqueEnemies = Array.from(new Set(upcoming.groups.map((g) => g.enemyId)));
          const enemyPreviews = uniqueEnemies
            .map((eid) => {
              const edef = ENEMY_DEFINITIONS[eid];
              const elInfo = ELEMENT_INFO[edef.element];
              const elIconUrl = getAtlasFrameDataUrl(this, `el_${edef.element}`);
              const enemyUrl = getAtlasFrameDataUrl(this, getEnemyFrameName(eid, 0));
              return `
                <span class="td-enemy-preview" style="border-color:${elInfo.colorHex}" title="${edef.name} — Hành ${elInfo.label}">
                  ${enemyUrl ? `<img class="td-mini-enemy" src="${enemyUrl}" alt="${edef.name}" />` : ''}
                  ${elIconUrl ? `<img class="td-mini-el" src="${elIconUrl}" alt="${elInfo.label}" />` : ''}
                  <span>${elInfo.label}</span>
                </span>
              `;
            })
            .join('');
          upcomingBox.innerHTML = `
            <div class="td-up-elements"><span class="td-up-next">▶</span>${enemyPreviews}</div>
          `;
        } else {
          const isStreet = this.engine.stage.id === 'stage_4' || (this.engine.stage.id.startsWith('street_') && !this.engine.stage.shopIndex);
          upcomingBox.innerHTML = `<div class="td-up-title">${isStreet ? '⛈' : '🏁'}</div>`;
        }
      }
    }

    const callBtn = this.hudRoot.querySelector<HTMLButtonElement>('#btn-call-wave');
    if (callBtn) {
      const canCall = this.engine.canStartNextWave();
      callBtn.disabled = !canCall;
      if (!upcoming) {
        callBtn.textContent = 'Đợt Cuối';
      } else if (this.engine.currentWaveIndex === -1) {
        callBtn.textContent = 'Mở Đợt 1';
      } else if (this.engine.waveInProgress) {
        callBtn.textContent = `Gọi Đợt ${upcoming.waveNumber} (+${upcoming.earlyBonusMax} xu)`;
      } else {
        const sec = Math.ceil(this.engine.nextWaveCountdownSec);
        callBtn.textContent =
          sec > 0 ? `Gọi Đợt ${upcoming.waveNumber} (${sec}s)` : `Gọi Đợt ${upcoming.waveNumber}`;
      }
    }
  }

  private refreshUltimateButtons(): void {
    if (!this.ultButtonsRoot) return;
    const hideAll = this.engine.status !== 'playing';
    const activePadIds = new Set<string>();

    if (!hideAll) {
      for (const tower of this.engine.towers) {
        if (!tower.hasUltimate) continue;
        activePadIds.add(tower.padId);

        const cdRem = tower.ultimateCooldownRemaining ?? 0;
        if (cdRem > 0) {
          const prevMax = this.towerUltMaxCd.get(tower.uid) ?? ULTIMATE_COOLDOWN_SEC;
          if (cdRem > prevMax) this.towerUltMaxCd.set(tower.uid, cdRem);
        } else {
          this.towerUltMaxCd.delete(tower.uid);
        }

        const isReady = this.engine.canActivateUltimate(tower.padId);
        const cdSec = Math.ceil(cdRem);
        const maxCd = Math.max(cdRem, this.towerUltMaxCd.get(tower.uid) ?? ULTIMATE_COOLDOWN_SEC);
        const ratio = cdRem > 0 ? Math.max(0, Math.min(1, 1 - cdRem / maxCd)) : 1;
        const ultName = ultimateNameFor(tower.defId, TOWER_DEFINITIONS[tower.defId]?.ultimateName);
        const elInfo = ELEMENT_INFO[tower.element];

        let btn = this.floatingUltEls.get(tower.padId);
        if (!btn) {
          btn = document.createElement('button');
          btn.type = 'button';
          btn.dataset.testid = `btn-floating-ult-${tower.padId}`;
          btn.dataset.padId = tower.padId;
          const targetPadId = tower.padId;
          btn.addEventListener('click', (ev) => {
            ev.stopPropagation();
            if (this.engine.activateUltimate(targetPadId)) {
              this.closeSynergyTooltip();
              if (this.selectedPadId) {
                this.selectedPadId = null;
                this.closePadModal();
              }
              this.refreshUltimateButtons();
            }
          });
          this.ultButtonsRoot.appendChild(btn);
          this.floatingUltEls.set(tower.padId, btn);
        }

        // Nút chiêu nhỏ ở góc trên-phải món, không che đường quái đi (anh Kha 25/11: chiêu che mất quái)
        const sp = isReady ? this.toScreen(tower.x + 15, tower.y - 17) : this.toScreen(tower.x + 17, tower.y - 19);
        const clampedY = Math.max(66, sp.y);
        btn.style.left = `${Math.round(sp.x)}px`;
        btn.style.top = `${Math.round(clampedY)}px`;
        btn.style.setProperty('--ult-el', elInfo.colorHex);
        btn.title = isReady ? `Bấm dùng tuyệt chiêu: ${ultName}` : `${ultName} — hồi chiêu ${cdSec}s`;

        const stateKey = isReady ? 'ready' : `cd:${cdSec}:${Math.round(ratio * 24)}`;
        if (btn.dataset.renderKey !== stateKey) {
          btn.dataset.renderKey = stateKey;
          btn.dataset.state = isReady ? 'ready' : 'cooling';
          if (isReady) {
            btn.className = `td-floating-ult-btn ready ${this.reduceMotion ? 'no-anim' : ''}`;
            btn.disabled = false;
            btn.innerHTML = `<span class="td-fult-star">★</span>`;
          } else {
            const circum = 69.12; // 2 * PI * 11
            const offset = (circum * (1 - ratio)).toFixed(1);
            btn.className = `td-floating-ult-btn cooling ${this.reduceMotion ? 'no-anim' : ''}`;
            btn.disabled = true;
            btn.innerHTML = `
              <svg class="td-fult-ring" viewBox="0 0 28 28" aria-hidden="true">
                <circle class="td-fult-track" cx="14" cy="14" r="11"/>
                <circle class="td-fult-prog" cx="14" cy="14" r="11" stroke-dasharray="${circum}" stroke-dashoffset="${offset}"/>
              </svg>
              <span class="td-fult-cd-num">${cdSec}s</span>
            `;
          }
        }
      }
    }

    for (const [padId, btn] of this.floatingUltEls.entries()) {
      if (!activePadIds.has(padId)) {
        btn.remove();
        this.floatingUltEls.delete(padId);
      }
    }

    // Nếu bảng nâng cấp của món Bậc 4 đang mở, cập nhật đếm ngược nút btn-use-ultimate mỗi giây
    if (this.selectedPadId && this.modalRoot) {
      const selTower = this.engine.getTowerAtPad(this.selectedPadId);
      if (selTower?.hasUltimate) {
        const curCd = Math.ceil(selTower.ultimateCooldownRemaining ?? 0);
        if (curCd !== this.lastModalUltCdSec) {
          this.lastModalUltCdSec = curCd;
          const useBtn = this.modalRoot.querySelector<HTMLButtonElement>('#btn-use-ultimate');
          if (useBtn) {
            useBtn.classList.toggle('disabled', curCd > 0);
            useBtn.classList.toggle('ready', curCd <= 0);
            const tag = useBtn.querySelector<HTMLElement>('.td-ult-status-pill');
            if (tag) tag.textContent = curCd > 0 ? `Hồi ${curCd}s` : '★ Sẵn sàng!';
            const bar = useBtn.querySelector<HTMLElement>('.td-ult-cd-bar-fill');
            if (bar) {
              const maxCd = Math.max(curCd, this.towerUltMaxCd.get(selTower.uid) ?? ULTIMATE_COOLDOWN_SEC);
              const pct = curCd > 0 ? Math.max(0, Math.min(100, Math.round((1 - curCd / maxCd) * 100))) : 100;
              bar.style.width = `${pct}%`;
            }
          }
        }
      }
    }
  }

  private renderPadModal(padId: string): void {
    if (!this.modalRoot) return;
    const existingTower = this.engine.getTowerAtPad(padId);
    const coinUrl = getAtlasFrameDataUrl(this, 'icon_coin');
    const coinImgHtml = coinUrl ? `<img class="td-inline-coin" src="${coinUrl}" alt="xu" />` : '🪙';
    const isStreetStage = this.engine.stage.id === 'stage_4' || this.engine.stage.id.startsWith('street_');

    if (!existingTower) {
      const cardsHtml = getStageTowerList(this.engine.stage, this.engine.loadout ?? undefined).map((def) => {
        const elInfo = ELEMENT_INFO[def.element];
        const buildCost = this.engine.getBuildCost(def.id);
        const canAfford = this.engine.essence >= buildCost;
        const spriteUrl = getAtlasFrameDataUrl(this, getTowerFrameName(def.id, 1, undefined, 0));
        const elIconUrl = getAtlasFrameDataUrl(this, `el_${def.element}`);
        return `
          <button
            class="td-build-option ${canAfford ? '' : 'disabled'}"
            data-tower-id="${def.id}"
            data-testid="build-${def.id}"
          >
            <span class="td-opt-roleico" title="${def.roleLabel}">${({ single_far: '⚡', heavy_slow: '💥', slow_aura: '❄️', aoe_splash: '🔥', support_buff: '✨' } as Record<string, string>)[def.role] ?? ''}</span>
            ${spriteUrl ? `<img class="td-opt-sprite" src="${spriteUrl}" alt="${def.tier1.name}" />` : ''}
            <div class="td-opt-body">
              <div class="td-opt-head">
                <span class="td-el-badge" style="background:${elInfo.colorHex}">
                  ${elIconUrl ? `<img class="td-badge-el-icon" src="${elIconUrl}" alt="" />` : ''}
                  ${elInfo.label}
                </span>
                <strong>${def.tier1.name}</strong>
                <span class="td-price-tag">${buildCost}${coinImgHtml}</span>
              </div>
              <div class="td-opt-role">${def.tier1.description}</div>
            </div>
          </button>
        `;
      }).join('');

      this.modalRoot.innerHTML = `
        <div class="td-sheet td-shoebox-panel" data-testid="td-build-sheet">
          <div class="td-sheet-head">
            <div class="td-sheet-title-wrap">
              <span class="td-tag-hole"></span>
              <strong>${isStreetStage ? '🧹' : '🏠'}</strong>
            </div>
            <button class="td-close-btn" id="btn-close-sheet" aria-label="Đóng">✕</button>
          </div>
          <div class="td-build-list">${cardsHtml}</div>
        </div>
      `;

      this.tutorial?.notify('pad_opened');
      this.syncTutorialOverlay();

      this.modalRoot.querySelector('#btn-close-sheet')?.addEventListener('click', () => {
        this.selectedPadId = null;
        this.closePadModal();
        this.syncTutorialOverlay();
      });

      this.modalRoot.querySelectorAll<HTMLButtonElement>('.td-build-option').forEach((btn) => {
        btn.onclick = () => {
          const defId = btn.dataset.towerId as TowerId;
          const built = this.engine.buildTower(padId, defId);
          if (built) {
            sound.playBuildOrUpgrade();
            this.selectedPadId = null;
            this.closePadModal();
            this.tutorial?.sync(this.engine);
            this.refreshHud();
            this.syncTutorialOverlay();
          }
        };
      });
    } else {
      const def = TOWER_DEFINITIONS[existingTower.defId];
      const curStats = getTowerTierStats(
        existingTower.defId,
        existingTower.tier,
        existingTower.branch,
      );
      const elInfo = ELEMENT_INFO[existingTower.element];
      const elIconUrl = getAtlasFrameDataUrl(this, `el_${existingTower.element}`);
      const curSpriteUrl = getAtlasFrameDataUrl(
        this,
        getTowerFrameName(existingTower.defId, existingTower.tier, existingTower.branch, 0),
      );
      const refund = this.engine.getSellRefund(existingTower.totalInvested);

      // Gọn chữ (anh Kha 25/11): chỉ hình + số tăng; câu đầy đủ khi chạm giữ (title)
      const curT = getTowerTierStats(existingTower.defId, existingTower.tier, existingTower.branch);
      const deltaChips = (nx: { damage: number; range: number; cooldownSec: number }): string => {
        const out: string[] = [];
        const dd = nx.damage - curT.damage;
        const dr = Math.round(nx.range) - Math.round(curT.range);
        const dc = Math.round((curT.cooldownSec - nx.cooldownSec) * 10) / 10;
        if (dd) out.push(`<span class="td-dchip" title="Sức đánh">⚔️ <b>${dd > 0 ? '+' : ''}${dd}</b></span>`);
        if (dr) out.push(`<span class="td-dchip" title="Tầm đánh">🎯 <b>${dr > 0 ? '+' : ''}${dr}</b></span>`);
        if (dc) out.push(`<span class="td-dchip" title="Đánh nhanh hơn">⏱ <b>${dc > 0 ? 'nhanh ' : 'chậm '}${Math.abs(dc)}s</b></span>`);
        return `<div class="td-dchips">${out.join('')}</div>`;
      };
      const BRANCH_TAG: Record<TowerRole, [string, string]> = {
        single_far: ['🎯 xuyên 2 con', '🛡️ phá giáp'],
        heavy_slow: ['💫 choáng', '➡️ quét 3 con'],
        slow_aura: ['🧊 giữ chân', '🌀 chậm rộng'],
        aoe_splash: ['🩸 vùng rút máu', '💥 nổ rộng'],
        support_buff: ['🛡️ chống đứng im', '⬆️ đội mạnh hơn'],
      };
      const ULT_TAG: Record<TowerRole, string> = {
        single_far: '⚡ ×2,5 tốc 5s',
        heavy_slow: '💥 ×3 sức + choáng',
        slow_aura: '🧊 khoá quái 2s',
        aoe_splash: '🔥 nổ ×2,5 + đốt',
        support_buff: '✨ đội +60% tốc 6s',
      };
      let upgradeSectionHtml = '';
      if (existingTower.tier === 1) {
        const t2 = def.tier2;
        const t2Cost = this.engine.getUpgradeCost(def.id, 2);
        const canAfford = this.engine.essence >= t2Cost;
        const t2Sprite = getAtlasFrameDataUrl(this, getTowerFrameName(def.id, 2, undefined, 0));
        upgradeSectionHtml = `
          <button
            class="td-upgrade-btn ${canAfford ? '' : 'disabled'}"
            id="btn-upgrade-t2"
            data-testid="btn-upgrade-t2"
            title="${t2.name}: ${t2.description}"
          >
            ${t2Sprite ? `<img class="td-opt-sprite" src="${t2Sprite}" alt="${t2.name}" />` : ''}
            <div class="td-opt-body">
              <div class="td-opt-head">
                <strong>⬆ ${t2.name}</strong>
                <span class="td-price-tag">${t2Cost}${coinImgHtml}</span>
              </div>
              ${deltaChips(t2)}
            </div>
          </button>
        `;
      } else if (existingTower.tier === 2) {
        const t3A = def.tier3A;
        const t3B = def.tier3B;
        const t3ACost = this.engine.getUpgradeCost(def.id, 3, 'A');
        const t3BCost = this.engine.getUpgradeCost(def.id, 3, 'B');
        const canA = this.engine.essence >= t3ACost;
        const canB = this.engine.essence >= t3BCost;
        const s3A = getAtlasFrameDataUrl(this, getTowerFrameName(def.id, 3, 'A', 0));
        const s3B = getAtlasFrameDataUrl(this, getTowerFrameName(def.id, 3, 'B', 0));
        upgradeSectionHtml = `
          <div class="td-branch-grid">
            <button
              class="td-upgrade-btn td-branch-card ${canA ? '' : 'disabled'}"
              data-branch="A"
              data-testid="btn-upgrade-3A"
              title="${t3A.name}: ${t3A.description}"
            >
              <div class="td-branch-top">
                ${s3A ? `<img class="td-branch-sprite" src="${s3A}" alt="${t3A.name}" />` : ''}
                <span class="td-price-tag">${t3ACost}${coinImgHtml}</span>
              </div>
              <strong class="td-branch-name">${t3A.name}</strong>
              <div class="td-branch-tag">${BRANCH_TAG[def.role][0]}</div>
              ${deltaChips(t3A)}
            </button>
            <button
              class="td-upgrade-btn td-branch-card ${canB ? '' : 'disabled'}"
              data-branch="B"
              data-testid="btn-upgrade-3B"
              title="${t3B.name}: ${t3B.description}"
            >
              <div class="td-branch-top">
                ${s3B ? `<img class="td-branch-sprite" src="${s3B}" alt="${t3B.name}" />` : ''}
                <span class="td-price-tag">${t3BCost}${coinImgHtml}</span>
              </div>
              <strong class="td-branch-name">${t3B.name}</strong>
              <div class="td-branch-tag">${BRANCH_TAG[def.role][1]}</div>
              ${deltaChips(t3B)}
            </button>
          </div>
        `;
      } else {
        // Bậc 4 tuyệt chiêu — mở từ Màn 2
        const ultName = ultimateNameFor(existingTower.defId, TOWER_DEFINITIONS[existingTower.defId]?.ultimateName);
        const ultText = ULTIMATE_ROLE_TEXT[def.role];
        const roleEmblem: Record<TowerRole, string> = {
          single_far: '⚡',
          heavy_slow: '💥',
          slow_aura: '❄️',
          aoe_splash: '🔥',
          support_buff: '✨',
        };
        if (this.engine.stage.stageNumber < ULTIMATE_MIN_STAGE) {
          upgradeSectionHtml = `<div class="td-max-tier">★ Đã đạt Bậc 3 (Nhánh ${existingTower.branch}). Bậc 4 tuyệt chiêu mở từ Màn 2.</div>`;
        } else if (!existingTower.hasUltimate) {
          const ultCost = this.engine.getUltimateCost();
          const canU = this.engine.essence >= ultCost;
          upgradeSectionHtml = `
            <button class="td-upgrade-btn td-ult-card td-ult-unlock ${canU ? '' : 'disabled'}" id="btn-unlock-ultimate" data-testid="btn-unlock-ultimate" style="--ult-el:${elInfo.colorHex}">
              <div class="td-ult-crest">
                <span class="td-ult-crest-tier">IV</span>
                <span class="td-ult-crest-ico" aria-hidden="true">${roleEmblem[def.role]}</span>
              </div>
              <div class="td-opt-body">
                <div class="td-opt-head" title="${ultText}">
                  <strong>${ultName}</strong>
                  <span class="td-price-tag td-ult-price">${ultCost}${coinImgHtml}</span>
                </div>
                <div class="td-dchips"><span class="td-dchip">${ULT_TAG[def.role]}</span><span class="td-dchip">⚔️ +20%</span><span class="td-dchip">⏱ 30s</span></div>
              </div>
            </button>`;
        } else {
          const cdRem = existingTower.ultimateCooldownRemaining ?? 0;
          const cd = Math.ceil(cdRem);
          const maxCd = Math.max(cdRem, this.towerUltMaxCd.get(existingTower.uid) ?? ULTIMATE_COOLDOWN_SEC);
          const fillPct = cd > 0 ? Math.max(0, Math.min(100, Math.round((1 - cdRem / maxCd) * 100))) : 100;
          this.lastModalUltCdSec = cd;
          upgradeSectionHtml = `
            <button class="td-upgrade-btn td-ult-card td-ult-use ${cd > 0 ? 'disabled' : 'ready'} ${this.reduceMotion ? 'no-anim' : ''}" id="btn-use-ultimate" data-testid="btn-use-ultimate" style="--ult-el:${elInfo.colorHex}">
              <div class="td-ult-crest active">
                <span class="td-ult-crest-tier">★</span>
                <span class="td-ult-crest-ico" aria-hidden="true">${roleEmblem[def.role]}</span>
              </div>
              <div class="td-opt-body">
                <div class="td-opt-head" title="${ultText}">
                  <strong>${ultName}</strong>
                  <span class="td-ult-status-pill">${cd > 0 ? `⏱ ${cd}s` : '★ Dùng!'}</span>
                </div>
                <div class="td-dchips"><span class="td-dchip">${ULT_TAG[def.role]}</span></div>
                <div class="td-ult-cd-bar" aria-hidden="true">
                  <div class="td-ult-cd-bar-fill" style="width:${fillPct}%"></div>
                </div>
              </div>
            </button>`;
        }
      }

      const synergyGiver = existingTower.synergyFromUid
        ? this.engine.towers.find((t) => t.uid === existingTower.synergyFromUid)
        : undefined;
      const chainLen = existingTower.synergyChainLength ?? (synergyGiver ? 2 : 1);
      const chainBonusPct = getSynergyChainBonusPct(chainLen);
      const chainInlineHtml =
        chainLen >= 3
          ? `<div class="td-synergy-chain-inline ${chainLen >= 4 ? 'high' : ''}" data-testid="td-upgrade-synergy-chain">
               ✦ Chuỗi tương sinh: <strong>${chainLen} món (+${chainBonusPct}% sức)</strong>${this.engine.fullCycleActive && chainLen >= 5 ? ' • Ngũ hành viên mãn (+20% tốc)!' : ''}
             </div>`
          : '';
      const synergyInlineHtml = synergyGiver
        ? (() => {
            const desc = getSynergyExplanation(
              synergyGiver.defId,
              synergyGiver.element,
              existingTower.defId,
              existingTower.element,
              chainLen,
            );
            return `<div class="td-synergy-badge-inline">✨ Tương sinh (+${chainBonusPct}% sức): ${desc.explanation}</div>`;
          })()
        : '';

      this.modalRoot.innerHTML = `
        <div class="td-sheet td-shoebox-panel" data-testid="td-upgrade-sheet">
          <div class="td-sheet-head">
            <div class="td-sheet-title-wrap">
              ${curSpriteUrl ? `<img class="td-head-sprite" src="${curSpriteUrl}" alt="" />` : ''}
              <span class="td-el-badge" style="background:${elInfo.colorHex}">
                ${elIconUrl ? `<img class="td-badge-el-icon" src="${elIconUrl}" alt="" />` : ''}
                ${elInfo.label}
              </span>
              <strong>${curStats.name}${existingTower.hasUltimate ? ' ★IV' : ''}</strong>
            </div>
            <button class="td-close-btn" id="btn-close-sheet" aria-label="Đóng">✕</button>
          </div>
          <div class="td-cur-stats">
            <span title="Sức đánh">⚔️ <strong>${Math.round(curStats.damage * existingTower.buffDamageMultiplier)}</strong></span>
            <span title="Tầm đánh">🎯 <strong>${Math.round(curStats.range * existingTower.buffRangeMultiplier)}</strong></span>
            <span title="Đánh mỗi ... giây">⏱ <strong>${(curStats.cooldownSec / existingTower.buffSpeedMultiplier).toFixed(1)}s</strong></span>
            ${chainInlineHtml}
            ${synergyInlineHtml}
          </div>
          ${upgradeSectionHtml}
          <button class="td-sell-btn" id="btn-sell-tower" data-testid="btn-sell-tower">
            <img class="td-ui-ico-sm" src="./assets/ui/ui_ban_mon.webp" alt="" /> Bán +${refund}
          </button>
        </div>
      `;

      this.modalRoot.querySelector('#btn-close-sheet')?.addEventListener('click', () => {
        this.selectedPadId = null;
        this.closePadModal();
      });

      this.modalRoot.querySelector('#btn-upgrade-t2')?.addEventListener('click', () => {
        if (this.engine.upgradeTower(padId)) {
          sound.playBuildOrUpgrade();
          this.fxUpgrade(padId);
          this.renderPadModal(padId);
          this.refreshHud();
        }
      });

      this.modalRoot.querySelectorAll<HTMLButtonElement>('[data-branch]').forEach((btn) => {
        btn.onclick = () => {
          const branch = btn.dataset.branch as TowerBranch;
          if (this.engine.upgradeTower(padId, branch)) {
            sound.playBuildOrUpgrade();
            this.fxUpgrade(padId);
            this.renderPadModal(padId);
            this.refreshHud();
          }
        };
      });

      this.modalRoot.querySelector('#btn-unlock-ultimate')?.addEventListener('click', () => {
        if (this.engine.unlockUltimate(padId)) {
          sound.playUltimateUnlock();
          this.fxUpgrade(padId);
          this.renderPadModal(padId);
          this.refreshHud();
          this.refreshUltimateButtons();
        }
      });

      this.modalRoot.querySelector('#btn-use-ultimate')?.addEventListener('click', () => {
        if (this.engine.activateUltimate(padId)) {
          this.selectedPadId = null;
          this.closePadModal();
          this.refreshUltimateButtons();
        }
      });

      // Bấm lần 1 hỏi lại, lần 2 mới bán (đánh giá độc lập V9: người mới tưởng là "nhận xu")
      let sellArmed = false;
      this.modalRoot.querySelector('#btn-sell-tower')?.addEventListener('click', (ev) => {
        const btn = ev.currentTarget as HTMLButtonElement;
        if (!sellArmed) {
          sellArmed = true;
          btn.classList.add('armed');
          btn.innerHTML = `Bấm lần nữa để bán (+${refund})`;
          window.setTimeout(() => { sellArmed = false; if (btn.isConnected) { btn.classList.remove('armed'); btn.innerHTML = `<img class="td-ui-ico-sm" src="./assets/ui/ui_ban_mon.webp" alt="" /> Bán +${refund}`; } }, 3000);
          return;
        }
        const got = this.engine.sellTower(padId);
        if (got > 0) this.chTrack.sold++;
        if (got > 0) {
          sound.playSell();
          this.selectedPadId = null;
          this.closePadModal();
          this.refreshHud();
        }
      });
    }
  }

  private closePadModal(): void {
    if (this.modalRoot) {
      this.modalRoot.innerHTML = '';
    }
  }

  private goToTitle(): void {
    if (typeof window !== 'undefined' && window.location.hash) {
      try {
        window.history.replaceState(null, '', `${window.location.pathname}${window.location.search}`);
      } catch {
        // Ignore history errors
      }
    }
    this.scene.start(SCENE_KEYS.TITLE);
  }

  private showStageResultModal(): void {
    if (!this.modalRoot) return;
    const isWin = this.engine.status === 'won';
    const stageId = this.engine.stage.id;
    const isStage2 = stageId === 'stage_2';
    const isStage3 = stageId === 'stage_3';
    const isStage4 = stageId === 'stage_4';
    const isRealStreet = stageId.startsWith('street_');
    const stageNum = this.engine.stage.stageNumber;
    const stageName = this.engine.stage.name;
    const stars = calculateStarRating(this.engine.lives, this.engine.maxLives);
    const starsHtml = [1, 2, 3]
      .map((i) => {
        const earned = isWin && i <= stars;
        const delayMs = this.reduceMotion ? 0 : i * 260;
        return `<span class="td-star-item ${earned ? 'earned' : 'empty'}" style="animation-delay:${delayMs}ms">${earned ? '★' : '☆'}</span>`;
      })
      .join('');

    const isShopRoom = !!this.engine.stage.shopIndex; // màn tiệm phố thật: nói "tiệm", không nói "phố" (kiểm tra thực tế 24/11)
    const ribbonText = isWin
      ? isShopRoom
        ? 'TIỆM SẠCH BÓNG!'
        : isStage4 || isRealStreet
        ? 'PHỐ SẠCH BÓNG!'
        : isStage3
          ? 'TIỆM HOA RỰC RỠ!'
          : isStage2
            ? 'TIỆM BÁNH THƠM LỪNG!'
            : 'TIỆM SẠCH BÓNG!'
      : isStage4
        ? 'PHỐ BỊ BÃO CUỐN'
        : isShopRoom
          ? 'TIỆM BỊ QUÁI TRÀN'
          : isRealStreet
          ? 'PHỐ BỊ QUÁI TRÀN'
          : isStage3
            ? 'GIÀN HOA BỊ HÉO'
            : isStage2
              ? 'KỆ BÁNH BỊ HỎNG'
              : 'KỆ GIÀY BỊ BẨN';
    const titleText = isWin
      ? isStage4
        ? 'Giữ Trọn Phố Đà Lạt!'
        : isRealStreet
          ? `Giữ Trọn ${stageName}!`
          : 'Giữ Tiệm Thành Công!'
      : isStage4
        ? 'Phố Dốc Bị Bão Cuốn'
        : `${stageName} Thất Thủ`;
    const unitLabel =
      isShopRoom
        ? 'điểm giữ tiệm'
        : isStage4 || isRealStreet
        ? 'điểm giữ phố'
        : isStage3
          ? 'chậu hoa'
          : isStage2
            ? 'ổ bánh'
            : 'đôi giày';
    // Gọn chữ (Claude 24/11): thắng chỉ báo còn lành; thua 1 mẹo ngắn
    const descText = isWin && this.assistUsed && !this.liveMode
      ? '🤖 Máy có chơi giúp nên không tính sao, không rơi đồ. Tự chơi trọn màn để lấy sao nhé!'
      : isWin
      ? `${stageName} • ${this.engine.getTotalWaves()} đợt • còn lành ${this.engine.lives}/${this.engine.maxLives} ${unitLabel}`
      : isStage4 || isRealStreet
        ? '💡 Mở 🎒 mặc đồ mới · chọn món khắc hành quái'
        : '💡 Đặt món gần cửa quái vào · mở 🎒 mặc đồ mới'
    ;

    const badgeIconUrl = getAtlasFrameDataUrl(this, 'icon_badge_giu_tron_pho');
    const stage4BadgeHtml =
      isWin && isStage4
        ? `
          <div class="td-result-badge-card" data-testid="td-result-badge">
            ${badgeIconUrl ? `<img class="td-result-badge-ico" src="${badgeIconUrl}" alt="Giữ trọn phố" />` : `<span aria-hidden="true">🏆</span>`}
            <div class="td-result-badge-text">
              <strong>Huy hiệu vàng: Giữ trọn phố</strong>
              <span>Huy hiệu Giữ trọn phố • Rơi chắc chắn 1 món Hàng hiệu ★</span>
            </div>
          </div>
        `
        : '';

    const chestClosedUrl = getGearAtlasFrameDataUrl(this, 'gear_chest_closed');
    const chestOpenUrl = getGearAtlasFrameDataUrl(this, 'gear_chest_open');

    let dropsHtml = '';
    if (isWin && this.lastDrops.length > 0) {
      const startOpen = this.reduceMotion;
      // So với món đang mặc ở cùng ô: mạnh hơn → mời "Mặc ngay" (anh Kha 25/11)
      const eqNow = getEquipped(loadTdSave());
      const cardsHtml = this.lastDrops
        .map((g, idx) => {
          const curItem = eqNow[g.slot];
          const dd = itemScoreDelta(eqNow, g);
          const cmpHtml = !curItem
            ? `<div class="td-drop-cmp up">🆕 Ô còn trống <button type="button" class="td-drop-equip" data-equip-drop="${g.uid}" data-equip-slot="${g.slot}" data-testid="drop-equip-${idx}">Mặc ngay</button></div>`
            : dd >= BETTER_MIN
              ? `<div class="td-drop-cmp up">▲ Mạnh hơn món đang mặc <button type="button" class="td-drop-equip" data-equip-drop="${g.uid}" data-equip-slot="${g.slot}" data-testid="drop-equip-${idx}">Mặc ngay</button></div>`
              : dd <= -BETTER_MIN
                ? `<div class="td-drop-cmp down">▼ Yếu hơn món đang mặc — cất vào 🎒</div>`
                : `<div class="td-drop-cmp">＝ Ngang món đang mặc — cất vào 🎒</div>`;
          const theme = RARITY_THEME[g.rarity];
          const elInfo = ELEMENT_INFO[g.element];
          const gearIconUrl = getGearAtlasFrameDataUrl(this, getGearIconFrameName(g.slot, g.element));
          const elIconUrl = getAtlasFrameDataUrl(this, `el_${g.element}`);
          const delayMs = this.reduceMotion ? 0 : 280 + idx * 140;
          const visibleLinesHtml = g.visible
            .map(
              (st) =>
                `<div class="td-drop-stat-line">${getStatMiniIconSvg(st.kind)}<span>${statText(st)}</span></div>`,
            )
            .join('');

          return `
            <div
              class="td-drop-card rarity-${g.rarity} ${this.reduceMotion ? 'no-anim' : ''}"
              data-testid="drop-card-${idx}"
              style="border-color:${theme.border};background:${theme.bg};animation-delay:${delayMs}ms"
            >
              <div class="td-drop-thumb" style="border-color:${theme.border}">
                ${gearIconUrl ? `<img src="${gearIconUrl}" alt="${g.name}" />` : ''}
                ${g.rarity === 'hieu' ? '<span class="td-hieu-crown" aria-hidden="true">★</span>' : ''}
              </div>
              <div class="td-drop-info">
                <div class="td-drop-name-row">
                  <strong>${g.rarity === 'hieu' ? '★ ' : ''}${g.name}</strong>
                </div>
                <div class="td-drop-badges">
                  <span class="td-rarity-pill" style="background:${theme.badgeBg};color:${theme.badgeText}">${RARITY_LABEL[g.rarity]}</span>
                  <span class="td-el-badge" style="background:${elInfo.colorHex}">
                    ${elIconUrl ? `<img class="td-badge-el-icon" src="${elIconUrl}" alt="" />` : ''}
                    ${elInfo.label}
                  </span>
                  <span class="td-drop-hidden-pill">+${g.hidden.length} dòng ẩn</span>
                </div>
                <div class="td-drop-stats">${visibleLinesHtml}</div>
                ${cmpHtml}
              </div>
            </div>
          `;
        })
        .join('');

      dropsHtml = `
        <div class="td-result-drops-box ${startOpen ? 'chest-opened' : ''} ${this.reduceMotion ? 'no-anim' : ''}" id="td-result-drops" data-testid="td-result-drops">
          <div class="td-drops-chest-head">
            <div class="td-chest-stage" id="td-chest-stage">
              ${
                chestClosedUrl && chestOpenUrl
                  ? `<img class="td-chest-img closed" src="${chestClosedUrl}" alt="Rương quà đóng" />
                     <img class="td-chest-img open" src="${chestOpenUrl}" alt="Rương quà mở" />`
                  : `<span class="td-chest-fallback" aria-hidden="true">🎁</span>`
              }
            </div>
            <div class="td-chest-caption">
              <strong>🎁 +${this.lastDrops.length} món${isStage4 ? ' • có ★' : ''}</strong>
              <span>đã cất vào 🎒</span>
            </div>
          </div>
          <div class="td-drop-card-list">${cardsHtml}</div>
        </div>
      `;
    }

    const retryLabel = isStage4
      ? 'Chơi Lại Trùm Phố'
      : isRealStreet
        ? 'Chơi Lại Phố Này'
        : `Chơi Lại Màn ${stageNum}`;

    // Phố thật (Claude): thắng màn tiệm → mời sang tiệm kế tiếp / ra phố đánh trùm
    const curStage = this.engine.stage;
    const streetShops = curStage.streetId ? REAL_STREET_SHOPS[curStage.streetId] ?? [] : [];
    // Phố Dốc cũng nối thẳng Màn 1 → 2 → 3 → Trùm (Antigravity rà 24/11)
    // Giữ xong 3 tiệm là mở phố Đà Lạt (anh Kha 25/11): thắng Tiệm Hoa → mời vào tiệm đầu phố thật; Trùm Phố Dốc thành thử thách phụ
    const PHO_DOC_NEXT: Record<string, StageId> = { stage_1: 'stage_2', stage_2: 'stage_3' };
    // Vừa đủ số tiệm mở trùm (nửa số tiệm) mà chưa thắng trùm → mời ra phố đánh trùm luôn
    const bossNow =
      isWin && curStage.shopIndex && curStage.streetId && !this.liveMode
        ? (() => {
            const sv = loadTdSave();
            return isStreetStageUnlocked(sv, curStage.streetId!) && !((sv.starsByStage[curStage.streetId!] ?? 0) > 0)
              ? STAGES[curStage.streetId!]
              : undefined;
          })()
        : undefined;
    // Thắng Trùm Phố Dốc / trùm 1 phố → mời vào tiệm kế tiếp chưa giữ (kiểm tra thực tế 24/11: trước đây chỉ có Chơi lại / Về)
    const nextOpenShop =
      isWin && !this.liveMode && (isStage4 || curStage.id === 'stage_3' || (isRealStreet && !curStage.shopIndex))
        ? (() => {
            const sv = loadTdSave();
            for (const street of REAL_STREET_STAGES) {
              const shop = (REAL_STREET_SHOPS[street.id] ?? []).find((sh) => !((sv.starsByStage[sh.id] ?? 0) > 0));
              if (shop && isStreetStageUnlocked(sv, shop.id)) return shop;
            }
            return undefined;
          })()
        : undefined;
    // ★ Khó (anh Kha 30/11: "đang chơi màn ★ qua rồi nó tự gợi ý tới màn thường ở dưới là ko hợp lý"):
    // đang Khó thì chỉ mời màn Khó kế tiếp (đã 3 sao thường, chưa thắng Khó, không phải màn chọn món); hết thì không mời
    const nextHardStage = (() => {
      if (!isWin || !this.hardMode || this.liveMode) return undefined;
      const sv = loadTdSave();
      const order: StageDefinition[] = curStage.streetId
        ? streetShops
        : (['stage_1', 'stage_2', 'stage_3'] as StageId[]).map((id) => STAGES[id]!).filter(Boolean);
      const idx = order.findIndex((x) => x.id === curStage.id);
      const rest = [...order.slice(idx + 1), ...order.slice(0, Math.max(0, idx))];
      return rest.find(
        (x) => !(x.loadoutSize && !x.shopIndex) && (sv.starsByStage[x.id] ?? 0) >= 3 && !((sv.hardStarsByStage?.[x.id] ?? 0) > 0),
      );
    })();
    const nextStreetStage = this.hardMode
      ? nextHardStage
      : isWin && curStage.shopIndex
        ? (bossNow ?? streetShops[curStage.shopIndex] ?? (curStage.streetId ? STAGES[curStage.streetId] : undefined))
        : isWin && PHO_DOC_NEXT[curStage.id]
          ? STAGES[PHO_DOC_NEXT[curStage.id]!]
          : nextOpenShop;

    this.modalRoot.innerHTML = `
      <div class="td-result-modal td-shoebox-panel" data-testid="td-result-modal">
        <div class="td-result-ribbon">${this.hardMode ? '★ KHÓ · ' : ''}${ribbonText}</div>
        <h2 class="td-result-title">${titleText}</h2>
        <div class="td-result-stars ${this.reduceMotion ? 'no-anim' : ''}" data-testid="td-result-stars">${starsHtml}</div>
        ${stage4BadgeHtml}
        ${isWin && this.lastVehicleUnlocked ? `<div class="td-result-badge-card" data-testid="td-result-vehicle">${vehicleIconHtml(this, VEHICLES[this.lastVehicleUnlocked])}<div class="td-result-badge-text"><strong>Nhận xe mới: ${VEHICLES[this.lastVehicleUnlocked].name}</strong><span>${VEHICLES[this.lastVehicleUnlocked].passiveText} • Chiêu: ${VEHICLES[this.lastVehicleUnlocked].activeName}</span></div></div>` : ''}
        <p class="td-result-desc">${descText}</p>
        ${this.challenge && !this.liveMode && !this.assistUsed && !this.hardMode && isWin ? `<div class="td-challenge-line ${this.chResult ? 'ok' : ''}" data-testid="td-challenge-result">🎯 ${this.challenge.text} ${this.chResult ? (this.chNew ? '✓ +1 món' : '✓') : '✗'}</div>` : ''}
        ${dropsHtml}
        ${nextStreetStage ? `<button id="btn-next-street-stage" data-testid="btn-next-street-stage" class="td-btn-primary td-result-next">▶ ${this.hardMode ? '★ ' : ''}${nextStreetStage.loadoutSize && !nextStreetStage.shopIndex ? 'Ra phố đánh trùm 👹' : nextStreetStage.name}</button>` : ''}
        <div class="td-result-actions">
          <button id="btn-retry-stage" data-testid="btn-retry-stage" class="${nextStreetStage ? 'td-btn-secondary' : 'td-btn-primary'}" title="${retryLabel}">↻ Chơi lại</button>
          <button id="btn-back-title" data-testid="btn-back-title" class="td-btn-secondary" title="Về màn chính">🏠 Về</button>
        </div>
      </div>
    `;

    if (isWin && this.lastDrops.length > 0) {
      const dropsBox = this.modalRoot.querySelector<HTMLDivElement>('#td-result-drops');
      const openChest = () => {
        if (!dropsBox || dropsBox.classList.contains('chest-opened')) return;
        dropsBox.classList.add('chest-opened');
        sound.playChestOpen();
      };
      if (this.reduceMotion) {
        sound.playChestOpen();
      } else {
        this.time.delayedCall(260, openChest);
        dropsBox?.querySelector('#td-chest-stage')?.addEventListener('click', openChest);
      }
      this.modalRoot.querySelectorAll<HTMLButtonElement>('[data-equip-drop]').forEach((b) => {
        b.onclick = () => {
          equipGear(b.dataset.equipSlot as GearSlotId, b.dataset.equipDrop!);
          sound.playBuildOrUpgrade();
          // ô đó đã có món mới: các nút cùng ô khác thôi mời
          this.modalRoot?.querySelectorAll<HTMLButtonElement>(`[data-equip-slot="${b.dataset.equipSlot}"]`).forEach((x) => {
            x.disabled = true;
            x.textContent = x === b ? '✔ Đã mặc' : '—';
          });
        };
      });
    }

    this.modalRoot.querySelector('#btn-next-street-stage')?.addEventListener('click', () => {
      if (!nextStreetStage) return;
      sound.playUiClick();
      // Màn cần chọn món (trùm phố / Trùm Phố Dốc): về màn chính mở sẵn bảng Chuẩn bị, không nhảy cóc
      if (nextStreetStage.loadoutSize && !nextStreetStage.shopIndex) {
        TitleScene.pendingLoadoutStage = nextStreetStage.id;
        this.scene.start(SCENE_KEYS.TITLE);
        return;
      }
      this.scene.restart({ stageId: nextStreetStage.id, hard: this.hardMode });
    });

    this.modalRoot.querySelector('#btn-retry-stage')?.addEventListener('click', () => {
      sound.playUiClick();
      this.scene.restart({ stageId: this.engine.stage.id, hard: this.hardMode });
    });

    this.modalRoot.querySelector('#btn-back-title')?.addEventListener('click', () => {
      sound.playUiClick();
      this.goToTitle();
    });
  }

  private startTutorial(): void {
    this.closePauseMenu();
    this.paused = false;
    this.selectedPadId = null;
    this.closePadModal();
    this.closeSynergyTooltip();
    this.tutorial = new TutorialController(() => {
      markTutorialDone();
    });
    this.refreshHud();
    this.syncTutorialOverlay();
  }

  private syncTutorialOverlay(): void {
    if (!this.tutorialView) return;
    const container = document.getElementById('game-container');
    if (!container) return;
    if (!this.tutorial) {
      this.tutorialView.sync({
        container,
        controller: {
          isActive: () => false,
          current: () => null,
          stepNumber: () => 0,
          totalSteps: () => 0,
          shouldPause: () => false,
          skip: () => {},
          sync: () => {},
          notify: () => {},
        } as unknown as TutorialController,
        reduceMotion: this.reduceMotion,
        getPadScreenPos: () => null,
        getElementIconUrl: () => '',
        onNext: () => {},
        onSkip: () => {},
      });
      return;
    }

    this.tutorialView.sync({
      container,
      controller: this.tutorial,
      reduceMotion: this.reduceMotion,
      getPadScreenPos: (padId: string) => {
        const pad = this.engine.stage.pads.find((p) => p.id === padId);
        return pad ? this.toScreen(pad.x, pad.y) : null;
      },
      getElementIconUrl: (el: ElementType) => getAtlasFrameDataUrl(this, `el_${el}`),
      onNext: () => {
        sound.playUiClick();
        this.tutorial?.notify('next');
        this.syncTutorialOverlay();
      },
      onSkip: () => {
        sound.playUiClick();
        this.tutorial?.skip();
        this.syncTutorialOverlay();
      },
    });
  }

  private showPauseMenu(): void {
    if (!this.pauseMenuRoot || this.engine.status !== 'playing') return;
    const stageName = this.engine.stage.name;
    const trackName = music.getTrackLabel() || stageName;
    const isStreet = this.engine.stage.id === 'stage_4' || (this.engine.stage.id.startsWith('street_') && !this.engine.stage.shopIndex);
    this.pauseMenuRoot.innerHTML = `
      <div class="td-pause-backdrop" data-testid="td-pause-menu">
        <div class="td-pause-card td-shoebox-panel">
          <div class="td-box-lid-label">
            <span class="td-tag-hole"></span>
            <span>TẠM DỪNG • ${stageName.toUpperCase()}</span>
          </div>
          <h2 class="td-pause-title">Nghỉ tay một chút</h2>
          <div class="td-pause-track-caption">♪ Giai điệu: ${trackName}</div>
          <div class="td-audio-toggle-row" data-testid="td-pause-audio-controls">
            <button
              type="button"
              id="btn-pause-music"
              data-testid="btn-toggle-music"
              class="td-audio-pill ${music.isMuted() ? 'muted' : ''}"
              aria-pressed="${music.isMuted() ? 'false' : 'true'}"
            >
              ${music.isMuted() ? '🔇 Nhạc: TẮT' : '🎵 Nhạc: BẬT'}
            </button>
            <button
              type="button"
              id="btn-pause-sfx"
              data-testid="btn-toggle-sfx"
              class="td-audio-pill ${sound.isMuted() ? 'muted' : ''}"
              aria-pressed="${sound.isMuted() ? 'false' : 'true'}"
            >
              ${sound.isMuted() ? '🔕 Tiếng: TẮT' : '🔊 Tiếng: BẬT'}
            </button>
          </div>
          <div class="td-pause-actions">
            <button type="button" id="btn-resume-game" data-testid="btn-resume-game" class="td-btn-primary">
              <img class="td-ui-ico-sm" src="./assets/ui/ui_tiep_tuc.webp" alt="" /> ${isStreet ? 'Tiếp tục giữ phố' : 'Tiếp tục giữ tiệm'}
            </button>
            <button type="button" id="btn-replay-tutorial" data-testid="btn-replay-tutorial" class="td-btn-secondary td-pause-btn">
              📖 Xem lại hướng dẫn
            </button>
            <button type="button" id="btn-pause-restart" data-testid="btn-pause-restart" class="td-btn-secondary td-pause-btn">
              <img class="td-ui-ico-sm" src="./assets/ui/ui_choi_lai.webp" alt="" /> Chơi lại màn này
            </button>
            <button type="button" id="btn-pause-title" data-testid="btn-pause-title" class="td-btn-secondary td-pause-btn">
              <img class="td-ui-ico-sm" src="./assets/ui/ui_ve_nha.webp" alt="" /> Về màn chính
            </button>
          </div>
        </div>
      </div>
    `;

    const syncPauseAudio = (): void => {
      const mBtn = this.pauseMenuRoot?.querySelector<HTMLButtonElement>('#btn-pause-music');
      if (mBtn) {
        const mOff = music.isMuted();
        mBtn.textContent = mOff ? '🔇 Nhạc: TẮT' : '🎵 Nhạc: BẬT';
        mBtn.classList.toggle('muted', mOff);
        mBtn.setAttribute('aria-pressed', mOff ? 'false' : 'true');
      }
      const sBtn = this.pauseMenuRoot?.querySelector<HTMLButtonElement>('#btn-pause-sfx');
      if (sBtn) {
        const sOff = sound.isMuted();
        sBtn.textContent = sOff ? '🔕 Tiếng: TẮT' : '🔊 Tiếng: BẬT';
        sBtn.classList.toggle('muted', sOff);
        sBtn.setAttribute('aria-pressed', sOff ? 'false' : 'true');
      }
    };

    this.pauseMenuRoot.querySelector('#btn-pause-music')?.addEventListener('click', () => {
      music.toggleMute();
      sound.playUiClick();
      syncPauseAudio();
    });

    this.pauseMenuRoot.querySelector('#btn-pause-sfx')?.addEventListener('click', () => {
      sound.toggleMute();
      if (!sound.isMuted()) sound.playUiClick();
      syncPauseAudio();
    });

    this.pauseMenuRoot.querySelector('#btn-resume-game')?.addEventListener('click', () => {
      sound.playUiClick();
      this.paused = false;
      this.closePauseMenu();
      this.refreshHud();
    });

    this.pauseMenuRoot.querySelector('#btn-replay-tutorial')?.addEventListener('click', () => {
      sound.playUiClick();
      const freshStage1 = this.engine.stage.id === 'stage_1' && this.engine.towers.length === 0 && this.engine.currentWaveIndex < 0;
      // Đang đánh dở: hỏi trước khi bỏ trận (Antigravity rà 24/11)
      if (!freshStage1 && !window.confirm('Bỏ trận đang chơi để xem lại hướng dẫn ở Màn 1?')) return;
      this.closePauseMenu();
      this.paused = false;
      if (
        this.engine.stage.id === 'stage_1' &&
        this.engine.towers.length === 0 &&
        this.engine.currentWaveIndex < 0
      ) {
        this.startTutorial();
      } else {
        this.scene.start(SCENE_KEYS.TD_STAGE, { stageId: 'stage_1', forceTutorial: true });
      }
    });

    this.pauseMenuRoot.querySelector('#btn-pause-restart')?.addEventListener('click', () => {
      sound.playUiClick();
      this.scene.restart({ stageId: this.engine.stage.id, hard: this.hardMode }); // giữ chế độ ★ Khó (đánh giá độc lập V14)
    });

    this.pauseMenuRoot.querySelector('#btn-pause-title')?.addEventListener('click', () => {
      sound.playUiClick();
      this.goToTitle();
    });
  }

  private closePauseMenu(): void {
    if (this.pauseMenuRoot) {
      this.pauseMenuRoot.innerHTML = '';
    }
  }

  private cleanupAllSprites(): void {
    for (const rec of this.towerSprites.values()) rec.sprite.destroy();
    this.towerSprites.clear();
    for (const rec of this.enemySprites.values()) rec.sprite.destroy();
    this.enemySprites.clear();
    for (const p of this.projectiles) p.sprite?.destroy();
    this.projectiles = [];
    for (const ds of this.dyingSprites) ds.sprite.destroy();
    this.dyingSprites = [];
    for (const fm of this.flyingMoney) fm.sprite?.destroy();
    this.flyingMoney = [];
    for (const fl of this.floatingLabels) fl.el.destroy();
    this.floatingLabels = [];
  }

  private unmountDom(): void {
    if (this.chainLabelsRoot) {
      this.chainLabelsRoot.remove();
      this.chainLabelsRoot = null;
    }
    this.lastChainLabelsKey = '';
    if (this.fullCycleBannerRoot) {
      this.fullCycleBannerRoot.remove();
      this.fullCycleBannerRoot = null;
    }
    if (this.ultButtonsRoot) {
      this.ultButtonsRoot.remove();
      this.ultButtonsRoot = null;
    }
    this.floatingUltEls.clear();
    if (this.hudRoot) {
      this.hudRoot.remove();
      this.hudRoot = null;
    }
    if (this.synergyTooltipRoot) {
      this.synergyTooltipRoot.remove();
      this.synergyTooltipRoot = null;
    }
    if (this.bossBannerRoot) {
      this.bossBannerRoot.remove();
      this.bossBannerRoot = null;
    }
    if (this.modalRoot) {
      this.modalRoot.remove();
      this.modalRoot = null;
    }
    if (this.tutorialView) {
      this.tutorialView.destroy();
      this.tutorialView = null;
    }
    if (this.pauseMenuRoot) {
      this.pauseMenuRoot.remove();
      this.pauseMenuRoot = null;
    }
  }
}
