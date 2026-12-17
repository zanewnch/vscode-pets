import {
    BUBBLE_MS,
    LINE_FED,
    LINE_FOCUS_DONE,
    TREAT_SATIETY,
} from '../common/reactions';
import { BasePetType } from './basepettype';
import { IPetType, PetInstanceState, States } from './states';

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

export interface VitalsRecord {
    satiety?: number;
    energy?: number;
    affection?: number;
    vitalsUpdatedAt?: number;
    satietyProgressMs?: number;
    lieProgressMs?: number;
    moveProgressMs?: number;
    focusProgressMs?: number;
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
 * 飽食, 精力, and 好感 for one 小黑狗 or 布丁狗.
 * 好感 is stored and shown. Focus spends 精力. A treat raises 飽食 only when fed.
 */
export class PetVitals {
    satiety = VITAL_START;
    energy = VITAL_START;
    affection = VITAL_START;

    private updatedAt: number;
    private satietyMs = 0;
    private lieMs = 0;
    private moveMs = 0;
    private focusMs = 0;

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
        this.addSatiety(satietyElapsed);
        this.addEnergy(sprite, played);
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
        this.addSatiety(elapsed);
    }

    restore(state: VitalsRecord, now = Date.now()): void {
        const hasStoredVitals =
            isStoredVital(state.satiety) ||
            isStoredVital(state.energy) ||
            isStoredVital(state.affection) ||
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
        this.satietyMs = progressMs(state.satietyProgressMs);
        this.lieMs = progressMs(state.lieProgressMs);
        this.moveMs = progressMs(state.moveProgressMs);
        this.focusMs = progressMs(state.focusProgressMs);
        this.foldSatiety();
        this.foldLie();
        this.foldMove();
        this.foldFocus();
        if (
            typeof state.vitalsUpdatedAt === 'number' &&
            Number.isFinite(state.vitalsUpdatedAt)
        ) {
            this.addSatiety(now - state.vitalsUpdatedAt);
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
        };
    }

    /** Adds 飽食 immediately. Time decay keeps its own remainder. */
    grantSatiety(points: number): void {
        if (!Number.isFinite(points) || points <= 0) {
            return;
        }
        this.satiety = clampVital(this.satiety + Math.trunc(points));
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
    return `${greeting} ${SATIETY_LABEL} ${vitals.satiety} ${ENERGY_LABEL} ${vitals.energy} ${AFFECTION_LABEL} ${vitals.affection}`;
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

/** 小黑狗 and 布丁狗. Other pets do not carry these numbers. */
export abstract class VitalsPet extends BasePetType {
    readonly vitals = new PetVitals();

    nextFrame() {
        const sprite =
            this.currentStateEnum === States.focus
                ? 'focus'
                : this.currentState.spriteLabel;
        this.vitals.observe(sprite);
        super.nextFrame();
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

    getState(): PetInstanceState {
        return {
            ...super.getState(),
            ...this.vitals.snapshot(),
        };
    }

    recoverState(state: PetInstanceState) {
        super.recoverState(state);
        this.vitals.restore(state);
    }
}
