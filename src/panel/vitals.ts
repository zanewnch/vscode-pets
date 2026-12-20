import {
    BUBBLE_MS,
    LINE_FED,
    LINE_FOCUS_DONE,
    TREAT_SATIETY,
} from '../common/reactions';
import { BasePetType } from './basepettype';
import {
    isFocusRunning,
    isFollowQueueOn,
    isWanderChoice,
    wanderStateForVitals,
} from './dyber';
import {
    CURE_HEALTH,
    HEALTH_START,
    LEVEL_MINUTES,
    LEVEL_START,
    MONEY_START,
    PUT_DOWN_AFFECTION,
    SATIETY_LOW,
    THIRST_START,
    WORK_AFFECTION,
    BUBBLE_DONE,
    BUBBLE_SICK,
    BUBBLE_YUM,
    landingSurface,
    nextSpeechLine,
    workMinutes,
} from './care';
import {
    ClimbToLedgeState,
    FrameResult,
    getPointerClientX,
    IPetType,
    isStateAboveGround,
    PetInstanceState,
    resolveState,
    SettleFallState,
    States,
    StillSpriteState,
} from './states';

/** Whole points. 飽食, 精力, and 好感 all use this range and start in the middle. */
export const VITAL_MIN = 0;
export const VITAL_MAX = 100;
export const VITAL_START = 50;

/** 飽食 loses one point per minute of elapsed time. */
export const SATIETY_MS_PER_POINT = 60_000;

/**
 * 精力 gains one point per 30s of the lie animation and loses one point
 * per 30s of walk, walk_fast, run, or focus.
 */
export const ENERGY_MS_PER_POINT = 30_000;

/**
 * A tick is 100ms. Count 精力 only across a short live interval so a
 * closed panel does not pretend the animation kept playing.
 */
export const ENERGY_LIVE_MS = 2_000;

const SATIETY_LABEL = '飽食';
const ENERGY_LABEL = '精力';
const AFFECTION_LABEL = '好感';
const THIRST_LABEL = '口渴';
const HEALTH_LABEL = '健康';
const MONEY_LABEL = '金錢';
const LEVEL_LABEL = '等級';

export interface VitalsRecord {
    satiety?: number;
    energy?: number;
    affection?: number;
    vitalsUpdatedAt?: number;
    satietyProgressMs?: number;
    lieProgressMs?: number;
    moveProgressMs?: number;
    focusProgressMs?: number;
    thirst?: number;
    health?: number;
    money?: number;
    level?: number;
    xp?: number;
    thirstProgressMs?: number;
    healthProgressMs?: number;
    workProgressMs?: number;
}

function clampVital(value: number): number {
    if (!Number.isFinite(value)) {
        return VITAL_START;
    }
    return Math.min(VITAL_MAX, Math.max(VITAL_MIN, Math.trunc(value)));
}

function isStoredVital(value: number | undefined): value is number {
    return typeof value === 'number' && Number.isFinite(value);
}

function progressMs(value: number | undefined): number {
    if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0) {
        return 0;
    }
    return value;
}

/** lie restores 精力. walk, walk_fast, run, and focus spend it. */
function energyBucket(sprite: string): 'lie' | 'move' | 'focus' | 'none' {
    if (sprite === 'lie') {
        return 'lie';
    }
    if (sprite === 'walk' || sprite === 'walk_fast' || sprite === 'run') {
        return 'move';
    }
    if (sprite === 'focus') {
        return 'focus';
    }
    return 'none';
}

/**
 * Numbers for one 小黑狗 or 布丁狗.
 * Time changes 飽食, 口渴, 健康 (while 飽食 is low), and 精力 (focus also spends 精力).
 * A treat raises 飽食 only when fed. 好感 changes when work finishes or the dog is put down.
 * 金錢 and 等級 change when work finishes.
 */
export class PetVitals {
    satiety = VITAL_START;
    energy = VITAL_START;
    affection = VITAL_START;
    thirst = THIRST_START;
    health = HEALTH_START;
    money = MONEY_START;
    level = LEVEL_START;

    private updatedAt: number;
    private satietyMs = 0;
    private lieMs = 0;
    private moveMs = 0;
    private focusMs = 0;
    private thirstMs = 0;
    private healthMs = 0;
    private workMs = 0;
    private xp = 0;

    constructor(now = Date.now()) {
        this.updatedAt = now;
    }

    /**
     * Account for time since the last observation.
     * 飽食 uses the full gap. 精力 uses at most ENERGY_LIVE_MS of `sprite`.
     */
    observe(sprite: string, now = Date.now()): void {
        if (!(now > this.updatedAt)) {
            return;
        }
        const elapsed = now - this.updatedAt;
        this.updatedAt = now;
        this.advance(elapsed, sprite);
    }

    /**
     * Move the numbers by a known duration.
     * `elapsedMs` always reduces 飽食.
     * `energyMs` is how long `sprite` played. Omit it to count only a live tick.
     */
    advance(elapsedMs: number, sprite: string, energyMs?: number): void {
        const satietyElapsed = Math.max(0, elapsedMs);
        const played =
            energyMs === undefined
                ? Math.min(satietyElapsed, ENERGY_LIVE_MS)
                : Math.max(0, energyMs);
        this.passTime(satietyElapsed);
        this.addEnergy(sprite, played);
    }

    isIll(): boolean {
        return this.satiety < SATIETY_LOW;
    }

    /** Snack or water. 飽食 rises. A drink also lowers 口渴. */
    applyTreat(gain: { satiety: number; thirst: number }): void {
        const wasIll = this.isIll();
        this.satiety = clampVital(this.satiety + gain.satiety);
        this.thirst = clampVital(this.thirst + gain.thirst);
        if (wasIll && !this.isIll()) {
            this.health = clampVital(this.health + CURE_HEALTH);
        }
    }

    /** Work pose spends 精力. Idle outside of work does not. */
    spendWork(elapsedMs: number): void {
        if (elapsedMs <= 0) {
            return;
        }
        this.workMs += elapsedMs;
        const points = Math.floor(this.workMs / ENERGY_MS_PER_POINT);
        if (points <= 0) {
            return;
        }
        this.workMs -= points * ENERGY_MS_PER_POINT;
        this.energy = clampVital(this.energy - points);
    }

    notePutDown(): void {
        this.affection = clampVital(this.affection + PUT_DOWN_AFFECTION);
    }

    rewardWork(minutes: number): void {
        const gained = Math.max(1, Math.trunc(minutes));
        this.affection = clampVital(this.affection + WORK_AFFECTION);
        this.money = Math.max(0, this.money + gained);
        this.xp += gained;
        while (this.xp >= LEVEL_MINUTES) {
            this.xp -= LEVEL_MINUTES;
            this.level += 1;
        }
    }

    /**
     * 飽食 keeps falling while the panel is hidden and not ticking.
     * 精力 does not change: the animation was not playing.
     */
    catchUpSatiety(now = Date.now()): void {
        if (!(now > this.updatedAt)) {
            return;
        }
        const elapsed = now - this.updatedAt;
        this.updatedAt = now;
        this.passTime(elapsed);
    }

    restore(state: VitalsRecord, now = Date.now()): void {
        const hasStoredVitals =
            isStoredVital(state.satiety) ||
            isStoredVital(state.energy) ||
            isStoredVital(state.affection) ||
            isStoredVital(state.thirst) ||
            isStoredVital(state.health) ||
            isStoredVital(state.money) ||
            isStoredVital(state.level) ||
            isStoredVital(state.xp) ||
            (typeof state.vitalsUpdatedAt === 'number' &&
                Number.isFinite(state.vitalsUpdatedAt));
        // Animation recovery must not wipe numbers that were not saved.
        if (!hasStoredVitals) {
            return;
        }
        if (isStoredVital(state.satiety)) {
            this.satiety = clampVital(state.satiety);
        }
        if (isStoredVital(state.energy)) {
            this.energy = clampVital(state.energy);
        }
        if (isStoredVital(state.affection)) {
            this.affection = clampVital(state.affection);
        }
        if (isStoredVital(state.thirst)) {
            this.thirst = clampVital(state.thirst);
        }
        if (isStoredVital(state.health)) {
            this.health = clampVital(state.health);
        }
        if (isStoredVital(state.money)) {
            this.money = Math.max(0, Math.trunc(state.money));
        }
        if (isStoredVital(state.level)) {
            this.level = Math.max(LEVEL_START, Math.trunc(state.level));
        }
        if (isStoredVital(state.xp)) {
            this.xp = Math.max(0, Math.trunc(state.xp));
        }
        this.satietyMs = progressMs(state.satietyProgressMs);
        this.lieMs = progressMs(state.lieProgressMs);
        this.moveMs = progressMs(state.moveProgressMs);
        this.focusMs = progressMs(state.focusProgressMs);
        this.thirstMs = progressMs(state.thirstProgressMs);
        this.healthMs = progressMs(state.healthProgressMs);
        this.workMs = progressMs(state.workProgressMs);
        this.foldSatiety();
        this.foldLie();
        this.foldMove();
        this.foldFocus();
        this.foldThirst();
        this.foldHealth();
        this.foldWork();
        if (
            typeof state.vitalsUpdatedAt === 'number' &&
            Number.isFinite(state.vitalsUpdatedAt)
        ) {
            // Same hidden gap as catchUpSatiety: 飽食, 口渴, and 健康.
            this.passTime(now - state.vitalsUpdatedAt);
        }
        this.updatedAt = now;
    }

    snapshot(): VitalsRecord {
        return {
            satiety: this.satiety,
            energy: this.energy,
            affection: this.affection,
            vitalsUpdatedAt: this.updatedAt,
            satietyProgressMs: this.satietyMs,
            lieProgressMs: this.lieMs,
            moveProgressMs: this.moveMs,
            focusProgressMs: this.focusMs,
            thirst: this.thirst,
            health: this.health,
            money: this.money,
            level: this.level,
            xp: this.xp,
            thirstProgressMs: this.thirstMs,
            healthProgressMs: this.healthMs,
            workProgressMs: this.workMs,
        };
    }

    /** Adds 飽食 immediately. Time decay keeps its own remainder. */
    grantSatiety(points: number): void {
        if (!Number.isFinite(points) || points <= 0) {
            return;
        }
        this.satiety = clampVital(this.satiety + Math.trunc(points));
    }

    /** Store a 飽食 or 好感 the user typed. Same 0–100 clamp, no new stat. */
    setVital(which: 'satiety' | 'affection', value: number): void {
        const next = clampVital(value);
        if (which === 'satiety') {
            this.satiety = next;
        } else {
            this.affection = next;
        }
    }

    private passTime(elapsedMs: number): void {
        if (elapsedMs <= 0) {
            return;
        }
        const illMs = this.illDuration(elapsedMs);
        this.addSatiety(elapsedMs);
        this.addThirst(elapsedMs);
        this.addHealthDrain(illMs);
    }

    /**
     * 健康 falls only while 飽食 is already in the low band.
     * Time before the crossing does not count.
     */
    private illDuration(elapsedMs: number): number {
        if (this.isIll()) {
            return elapsedMs;
        }
        const pointsUntilIll = this.satiety - (SATIETY_LOW - 1);
        if (pointsUntilIll <= 0) {
            return elapsedMs;
        }
        const msUntilIll =
            SATIETY_MS_PER_POINT -
            this.satietyMs +
            (pointsUntilIll - 1) * SATIETY_MS_PER_POINT;
        if (elapsedMs <= msUntilIll) {
            return 0;
        }
        return elapsedMs - msUntilIll;
    }

    private addSatiety(elapsedMs: number): void {
        if (elapsedMs <= 0) {
            return;
        }
        this.satietyMs += elapsedMs;
        this.foldSatiety();
    }

    private addEnergy(sprite: string, elapsedMs: number): void {
        if (elapsedMs <= 0) {
            return;
        }
        const bucket = energyBucket(sprite);
        if (bucket === 'lie') {
            this.lieMs += elapsedMs;
            this.foldLie();
            return;
        }
        if (bucket === 'move') {
            this.moveMs += elapsedMs;
            this.foldMove();
            return;
        }
        if (bucket === 'focus') {
            this.focusMs += elapsedMs;
            this.foldFocus();
        }
    }

    private foldSatiety(): void {
        const points = Math.floor(this.satietyMs / SATIETY_MS_PER_POINT);
        if (points <= 0) {
            return;
        }
        this.satietyMs -= points * SATIETY_MS_PER_POINT;
        this.satiety = clampVital(this.satiety - points);
    }

    private foldLie(): void {
        const points = Math.floor(this.lieMs / ENERGY_MS_PER_POINT);
        if (points <= 0) {
            return;
        }
        this.lieMs -= points * ENERGY_MS_PER_POINT;
        this.energy = clampVital(this.energy + points);
    }

    private foldMove(): void {
        const points = Math.floor(this.moveMs / ENERGY_MS_PER_POINT);
        if (points <= 0) {
            return;
        }
        this.moveMs -= points * ENERGY_MS_PER_POINT;
        this.energy = clampVital(this.energy - points);
    }

    private foldFocus(): void {
        const points = Math.floor(this.focusMs / ENERGY_MS_PER_POINT);
        if (points <= 0) {
            return;
        }
        this.focusMs -= points * ENERGY_MS_PER_POINT;
        this.energy = clampVital(this.energy - points);
    }

    private addThirst(elapsedMs: number): void {
        if (elapsedMs <= 0) {
            return;
        }
        this.thirstMs += elapsedMs;
        this.foldThirst();
    }

    private addHealthDrain(elapsedMs: number): void {
        if (elapsedMs <= 0) {
            return;
        }
        this.healthMs += elapsedMs;
        this.foldHealth();
    }

    private foldThirst(): void {
        const points = Math.floor(this.thirstMs / SATIETY_MS_PER_POINT);
        if (points <= 0) {
            return;
        }
        this.thirstMs -= points * SATIETY_MS_PER_POINT;
        this.thirst = clampVital(this.thirst + points);
    }

    private foldHealth(): void {
        const points = Math.floor(this.healthMs / SATIETY_MS_PER_POINT);
        if (points <= 0) {
            return;
        }
        this.healthMs -= points * SATIETY_MS_PER_POINT;
        this.health = clampVital(this.health - points);
    }

    private foldWork(): void {
        const points = Math.floor(this.workMs / ENERGY_MS_PER_POINT);
        if (points <= 0) {
            return;
        }
        this.workMs -= points * ENERGY_MS_PER_POINT;
        this.energy = clampVital(this.energy - points);
    }
}

export function hasVitals(
    pet: IPetType,
): pet is IPetType & { vitals: PetVitals } {
    const candidate = pet as IPetType & { vitals?: PetVitals };
    return candidate.vitals instanceof PetVitals;
}

/** Roll call line. Greeting text stays intact; dogs gain the three numbers. */
export function formatRollCall(pet: {
    color: string;
    type: string;
    pet: IPetType;
}): string {
    const greeting = `${pet.pet.emoji} ${pet.pet.name} (${pet.color} ${pet.type}): ${pet.pet.hello}`;
    if (!hasVitals(pet.pet)) {
        return greeting;
    }
    const vitals = pet.pet.vitals;
    return `${greeting} ${SATIETY_LABEL} ${vitals.satiety} ${ENERGY_LABEL} ${vitals.energy} ${AFFECTION_LABEL} ${vitals.affection} ${THIRST_LABEL} ${vitals.thirst} ${HEALTH_LABEL} ${vitals.health} ${MONEY_LABEL} ${vitals.money} ${LEVEL_LABEL} ${vitals.level}`;
}

/**
 * Showing the numbers counts 飽食 for the time since the last tick.
 * A hidden panel does not tick, so this is what keeps 飽食 moving.
 */
export function rollCallLine(
    pet: {
        color: string;
        type: string;
        pet: IPetType;
    },
    now = Date.now(),
): string {
    if (hasVitals(pet.pet)) {
        pet.pet.vitals.catchUpSatiety(now);
    }
    return formatRollCall(pet);
}

type CareMode = 'free' | 'carry' | 'fall' | 'climb' | 'work' | 'feed';

/** 小黑狗 and 布丁狗. Other pets do not carry these numbers. */
export abstract class VitalsPet extends BasePetType {
    readonly vitals = new PetVitals();
    private mode: CareMode = 'free';
    private workUntil = 0;
    private workDurationMs = 0;
    private lastWorkAt = 0;
    private paidWorkUntil = 0;
    private speechIndex = 0;
    private illnessAnnounced = false;

    protected override blocksCursorChase(): boolean {
        return isFocusRunning();
    }

    override get canSwipe(): boolean {
        if (this.mode !== 'free' || this.vitals.isIll() || isFocusRunning()) {
            return false;
        }
        return super.canSwipe;
    }

    override chooseNextState(fromState: States): States {
        const atLeft = this.left <= this.surface.left;
        const atRight = this.left + this.width >= this.surface.right;
        const picked = wanderStateForVitals(
            this.vitals.satiety,
            this.vitals.affection,
            fromState,
            Math.random(),
            atLeft,
            atRight,
        );
        if (picked && isWanderChoice(fromState)) {
            return picked;
        }
        return super.chooseNextState(fromState);
    }

    override nextFrame() {
        if (this.mode !== 'free') {
            this.stepMode();
            return;
        }
        if (this.vitals.isIll()) {
            this.enterIllness();
            this.vitals.observe('lie');
            this.renderFrame();
            return;
        }
        if (holdsFocusPose(this)) {
            this.vitals.observe('idle');
            this.holdFocusPose();
            return;
        }
        this.illnessAnnounced = false;
        const sprite =
            this.currentStateEnum === States.focus
                ? 'focus'
                : this.observedSprite();
        this.vitals.observe(sprite);
        super.nextFrame();
    }

    private holdFocusPose(): void {
        if (this.currentStateEnum !== States.sitIdle) {
            this.beginFloorState(States.sitIdle);
        }
        this.setAnimation('idle');
        const pointerX = getPointerClientX();
        if (pointerX === undefined) {
            return;
        }
        if (this.left > pointerX) {
            this.faceLeft();
        } else {
            this.faceRight();
        }
    }

    giveTreat(): boolean {
        this.pendingTreats += 1;
        return true;
    }

    rewardFocus(): boolean {
        this.showFixedLine(LINE_FOCUS_DONE, BUBBLE_MS);
        return true;
    }

    feedTreat(): boolean {
        if (this.pendingTreats <= 0) {
            return false;
        }
        this.pendingTreats -= 1;
        const sprite =
            this.currentStateEnum === States.focus
                ? 'focus'
                : this.currentState.spriteLabel;
        this.vitals.observe(sprite);
        this.vitals.grantSatiety(TREAT_SATIETY);
        this.showFixedLine(LINE_FED, BUBBLE_MS);
        return true;
    }

    dropTreat(): boolean {
        if (this.pendingTreats <= 0) {
            return false;
        }
        this.pendingTreats -= 1;
        return true;
    }

    get canChase(): boolean {
        if (this.mode !== 'free' || this.vitals.isIll()) {
            return false;
        }
        return super.canChase;
    }

    chase(
        ballState: Parameters<BasePetType['chase']>[0],
        canvas: Parameters<BasePetType['chase']>[1],
    ) {
        if (!this.canChase) {
            return;
        }
        super.chase(ballState, canvas);
    }

    feed(treat: { satiety: number; thirst: number }): boolean {
        if (this.mode !== 'free' && this.mode !== 'feed') {
            return false;
        }
        this.vitals.applyTreat(treat);
        this.illnessAnnounced = false;
        this.showSpeechBubble(BUBBLE_YUM);
        this.holdState = this.currentState;
        this.holdStateEnum = this.currentStateEnum;
        this.currentState = resolveState(States.swipe, this);
        this.currentStateEnum = States.swipe;
        this.mode = 'feed';
        return true;
    }

    startWork(durationMs: number, now = Date.now()): boolean {
        if (this.mode !== 'free' || this.vitals.isIll()) {
            return false;
        }
        if (!Number.isFinite(durationMs) || durationMs <= 0) {
            return false;
        }
        this.mode = 'work';
        this.workDurationMs = durationMs;
        this.workUntil = now + durationMs;
        this.lastWorkAt = now;
        this.holdStill(States.sitIdle, 'idle');
        return true;
    }

    startClimb(): boolean {
        if (this.mode !== 'free' || this.vitals.isIll() || this.isOnLedge) {
            return false;
        }
        this.mode = 'climb';
        this.currentState = new ClimbToLedgeState(this);
        this.currentStateEnum = States.walkRight;
        return true;
    }

    speak(): void {
        const spoken = nextSpeechLine(this.speechIndex);
        this.speechIndex = spoken.next;
        this.showSpeechText(spoken.line);
    }

    beginCarry(left: number, bottom: number): boolean {
        if (
            this.mode === 'work' ||
            this.mode === 'climb' ||
            this.mode === 'fall' ||
            this.mode === 'feed'
        ) {
            return false;
        }
        this.mode = 'carry';
        this.positionLeft(left);
        this.positionBottom(bottom);
        this.holdStill(States.sitIdle, 'idle');
        return true;
    }

    dragCarry(left: number, bottom: number): void {
        if (this.mode !== 'carry') {
            return;
        }
        this.positionLeft(left);
        this.positionBottom(bottom);
    }

    dropCarry(left: number, bottom: number): boolean {
        if (this.mode !== 'carry') {
            return false;
        }
        this.positionLeft(left);
        this.positionBottom(bottom);
        const land = landingSurface(left, this.width, bottom, this.floor);
        this.currentState = new SettleFallState(this, land.bottom, land.ledge);
        this.currentStateEnum = States.sitIdle;
        this.mode = 'fall';
        return true;
    }

    getState(): PetInstanceState {
        const state: PetInstanceState = {
            ...super.getState(),
            ...this.vitals.snapshot(),
        };
        if (this.mode === 'work') {
            state.workUntil = this.workUntil;
            state.workDurationMs = this.workDurationMs;
        }
        return state;
    }

    recoverState(state: PetInstanceState) {
        super.recoverState(state);
        this.vitals.restore(state);
        if (typeof state.workUntil !== 'number') {
            return;
        }
        const duration = state.workDurationMs ?? 60_000;
        if (state.workUntil > Date.now()) {
            this.mode = 'work';
            this.workUntil = state.workUntil;
            this.workDurationMs = duration;
            this.lastWorkAt = Date.now();
            this.holdStill(States.sitIdle, 'idle');
            return;
        }
        if (this.paidWorkUntil === state.workUntil) {
            return;
        }
        this.paidWorkUntil = state.workUntil;
        this.vitals.rewardWork(workMinutes(duration));
        this.showSpeechBubble(BUBBLE_DONE);
    }

    private stepMode(): void {
        if (this.mode === 'carry') {
            this.vitals.observe('idle');
            this.renderFrame();
            return;
        }
        if (this.mode === 'fall') {
            this.vitals.observe('idle');
            const result = this.stepHeldFrame();
            if (result === FrameResult.stateComplete) {
                this.vitals.notePutDown();
                this.mode = 'free';
                this.finishPose();
            }
            return;
        }
        if (this.mode === 'climb') {
            this.vitals.observe('walk');
            const result = this.stepHeldFrame();
            if (result === FrameResult.stateComplete) {
                this.mode = 'free';
                this.finishPose();
            }
            return;
        }
        if (this.mode === 'work') {
            const now = Date.now();
            const delta = Math.min(
                ENERGY_LIVE_MS,
                Math.max(0, now - this.lastWorkAt),
            );
            this.lastWorkAt = now;
            this.vitals.spendWork(delta);
            this.vitals.observe('idle');
            this.stepHeldFrame();
            if (now >= this.workUntil) {
                this.mode = 'free';
                this.paidWorkUntil = this.workUntil;
                this.vitals.rewardWork(workMinutes(this.workDurationMs));
                this.showSpeechBubble(BUBBLE_DONE);
                this.finishPose();
            }
            return;
        }
        if (this.mode === 'feed') {
            this.vitals.observe('swipe');
            const result = this.stepHeldFrame();
            if (result === FrameResult.stateComplete) {
                this.mode = 'free';
                this.finishFeed();
            }
        }
    }

    private finishFeed(): void {
        if (this.vitals.isIll()) {
            this.enterIllness();
            this.renderFrame();
            return;
        }
        const held = this.holdStateEnum;
        if (
            this.holdState &&
            held &&
            this.sequence.sequenceStates.some((node) => node.state === held)
        ) {
            this.currentState = this.holdState;
            this.currentStateEnum = held;
        } else {
            this.currentStateEnum = States.sitIdle;
            this.currentState = resolveState(States.sitIdle, this);
        }
        this.holdState = undefined;
        this.holdStateEnum = undefined;
        this.renderFrame();
    }

    private finishPose(): void {
        if (this.vitals.isIll()) {
            this.enterIllness();
            this.renderFrame();
            return;
        }
        this.currentStateEnum = States.sitIdle;
        this.currentState = resolveState(States.sitIdle, this);
        this.renderFrame();
    }

    private enterIllness(): void {
        if (this.currentState.spriteLabel !== 'lie') {
            this.holdStill(States.lie, 'lie');
        }
        if (!this.illnessAnnounced) {
            this.showSpeechBubble(BUBBLE_SICK);
            this.illnessAnnounced = true;
        }
    }

    private holdStill(label: States, sprite: string): void {
        this.currentState = new StillSpriteState(this, label, sprite);
        this.currentStateEnum = label;
    }
}

/**
 * Dogs in focus stand still.
 * A ball chase, or a friend who is still running left or right, keeps going.
 * The writing pause also keeps its own timer.
 */
export function holdsFocusPose(pet: IPetType): boolean {
    if (!isFocusRunning() || !(pet instanceof VitalsPet)) {
        return false;
    }
    if (pet.currentStateEnum === States.chase) {
        return false;
    }
    if (pet.currentStateEnum === States.writingNotice) {
        return false;
    }
    return !friendStillRunning(pet);
}

/** Friend chase outranks focus only while that friend is running. */
function friendStillRunning(pet: VitalsPet): boolean {
    return (
        !isFollowQueueOn() &&
        pet.hasFriend &&
        pet.friend?.isPlaying === true &&
        pet.isMoving &&
        !isStateAboveGround(pet.currentStateEnum)
    );
}
