import { BasePetType } from './basepettype';
import {
    isFocusRunning,
    isFollowQueueOn,
    isWanderChoice,
    wanderStateForVitals,
} from './dyber';
import {
    IPetType,
    PetInstanceState,
    States,
    getPointerClientX,
    isStateAboveGround,
} from './states';

/** Whole points. 飽食, 精力, and 好感 all use this range and start in the middle. */
export const VITAL_MIN = 0;
export const VITAL_MAX = 100;
export const VITAL_START = 50;

/** 飽食 loses one point per minute of elapsed time. */
export const SATIETY_MS_PER_POINT = 60_000;

/**
 * 精力 gains one point per 30s of the lie animation and loses one point
 * per 30s of walk, walk_fast, or run.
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

/** lie restores 精力. walk, walk_fast, and run spend it. Other sprites do neither. */
function energyBucket(sprite: string): 'lie' | 'move' | 'none' {
    if (sprite === 'lie') {
        return 'lie';
    }
    if (sprite === 'walk' || sprite === 'walk_fast' || sprite === 'run') {
        return 'move';
    }
    return 'none';
}

/**
 * 飽食, 精力, and 好感 for one 小黑狗 or 布丁狗.
 * 好感 is stored and shown. Nothing in this slice changes it.
 */
export class PetVitals {
    satiety = VITAL_START;
    energy = VITAL_START;
    affection = VITAL_START;

    private updatedAt: number;
    private satietyMs = 0;
    private lieMs = 0;
    private moveMs = 0;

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
        this.foldSatiety();
        this.foldLie();
        this.foldMove();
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
        };
    }

    /** Raise 飽食 by whole points. The 0–100 range is unchanged. */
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

    protected override blocksCursorChase(): boolean {
        return isFocusRunning();
    }

    override get canSwipe(): boolean {
        if (isFocusRunning()) {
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
        if (holdsFocusPose(this)) {
            this.vitals.observe('idle');
            this.holdFocusPose();
            return;
        }
        this.vitals.observe(this.currentState.spriteLabel);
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
