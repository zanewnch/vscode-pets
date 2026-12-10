import { States, isFloorWanderState } from './states';

/**
 * Floor animation bands for 飽食 and 好感.
 * The numbers themselves stay 0–100 as stored by the vitals module.
 * 精力 is not an input.
 *
 * 低段 0–33, 中段 34–66, 高段 67–100.
 * 飽食低段 wins, then both high, then 好感中段.
 */
export const BAND_LOW_MAX = 33;
export const BAND_MID_MIN = 34;
export const BAND_MID_MAX = 66;
export const BAND_HIGH_MIN = 67;

/** One snack from a finished focus. Whole points, still clamped to 0–100. */
export const SNACK_SATIETY = 20;

export const FOCUS_LINE = '專注完成';
export const FOLLOW_GAP = 8;

export function isVitalLow(value: number): boolean {
    return value <= BAND_LOW_MAX;
}

export function isVitalMid(value: number): boolean {
    return value >= BAND_MID_MIN && value <= BAND_MID_MAX;
}

export function isVitalHigh(value: number): boolean {
    return value >= BAND_HIGH_MIN;
}

/** Wander transitions, including the step back onto the floor after the ball. */
export function isWanderChoice(state: States): boolean {
    return isFloorWanderState(state) || state === States.idleWithBall;
}

function directed(
    from: States,
    atLeft: boolean,
    atRight: boolean,
    leftState: States,
    rightState: States,
): States {
    if (atLeft && !atRight) {
        return rightState;
    }
    if (atRight && !atLeft) {
        return leftState;
    }
    if (from === States.walkRight || from === States.runRight) {
        return leftState;
    }
    if (from === States.walkLeft || from === States.runLeft) {
        return rightState;
    }
    return rightState;
}

/**
 * Next existing floor state, or undefined to keep the pet's own sequence.
 * Ball chase and friend chase are not chosen here; those states keep run.
 */
export function wanderStateForVitals(
    satiety: number,
    affection: number,
    from: States,
    roll: number,
    atLeft: boolean,
    atRight: boolean,
): States | undefined {
    if (!isWanderChoice(from)) {
        return undefined;
    }
    if (isVitalLow(satiety)) {
        return States.lie;
    }
    if (isVitalHigh(satiety) && isVitalHigh(affection)) {
        return directed(from, atLeft, atRight, States.runLeft, States.runRight);
    }
    if (isVitalMid(affection)) {
        if (roll < 0.5) {
            return States.sitIdle;
        }
        return directed(
            from,
            atLeft,
            atRight,
            States.walkLeft,
            States.walkRight,
        );
    }
    return undefined;
}

export function followerLefts(
    leaderLeft: number,
    leaderFootprint: number,
    leaderFacingLeft: boolean,
    followerFootprints: readonly number[],
    minLeft: number,
    maxRight: number,
): number[] {
    const slots: number[] = [];
    let cursor = leaderFacingLeft ? leaderLeft + leaderFootprint : leaderLeft;
    for (const width of followerFootprints) {
        let slot: number;
        if (leaderFacingLeft) {
            slot = cursor + FOLLOW_GAP;
            cursor = slot + width;
        } else {
            slot = cursor - FOLLOW_GAP - width;
            cursor = slot;
        }
        const maxLeft = Math.max(minLeft, maxRight - width);
        if (slot < minLeft) {
            slot = minLeft;
        } else if (slot > maxLeft) {
            slot = maxLeft;
        }
        slots.push(slot);
    }
    return slots;
}

export function isTravelingState(state: States): boolean {
    return (
        state === States.walkLeft ||
        state === States.walkRight ||
        state === States.runLeft ||
        state === States.runRight ||
        state === States.chase ||
        state === States.chaseFriend ||
        state === States.chaseCursor
    );
}

let followQueue = false;

export function isFollowQueueOn(): boolean {
    return followQueue;
}

export function setFollowQueue(enabled: boolean): void {
    followQueue = enabled;
}

export interface PetSoundSettings {
    enabled: boolean;
    /** 0–100. Stored playback uses 0–1. */
    volume: number;
    feedUrl: string;
    focusUrl: string;
}

export interface SoundCue {
    url: string;
    volume: number;
}

const soundOff: PetSoundSettings = {
    enabled: false,
    volume: 50,
    feedUrl: '',
    focusUrl: '',
};

let sound: {
    enabled: boolean;
    volume: number;
    feedUrl: string;
    focusUrl: string;
} = {
    enabled: false,
    volume: 0.5,
    feedUrl: '',
    focusUrl: '',
};

export function applySoundSettings(next: PetSoundSettings): void {
    const raw = Number.isFinite(next.volume) ? next.volume : soundOff.volume;
    const percent = Math.min(100, Math.max(0, raw));
    sound = {
        enabled: next.enabled === true,
        volume: percent / 100,
        feedUrl: next.feedUrl ?? '',
        focusUrl: next.focusUrl ?? '',
    };
}

/** Undefined when sound is off or that event has no file. */
export function soundFor(event: 'feed' | 'focus'): SoundCue | undefined {
    if (!sound.enabled) {
        return undefined;
    }
    const url = event === 'feed' ? sound.feedUrl : sound.focusUrl;
    if (!url) {
        return undefined;
    }
    return { url, volume: sound.volume };
}

export function playPetSound(event: 'feed' | 'focus'): void {
    const cue = soundFor(event);
    if (!cue || typeof Audio === 'undefined') {
        return;
    }
    try {
        const audio = new Audio(cue.url);
        audio.volume = cue.volume;
        const pending = audio.play();
        void Promise.resolve(pending).catch(() => undefined);
    } catch {
        return;
    }
}

type FocusStart = 'started' | 'busy' | 'invalid';

class FocusClock {
    private running = false;
    private endsAt = 0;
    private snack = false;

    start(durationMs: number, now: number): FocusStart {
        if (!(durationMs > 0) || !Number.isFinite(durationMs)) {
            return 'invalid';
        }
        if (this.running) {
            return 'busy';
        }
        this.running = true;
        this.endsAt = now + durationMs;
        return 'started';
    }

    cancel(): boolean {
        if (!this.running) {
            return false;
        }
        this.running = false;
        return true;
    }

    /** True on the tick that finishes the one running session. */
    complete(now: number): boolean {
        if (!this.running || now < this.endsAt) {
            return false;
        }
        this.running = false;
        this.snack = true;
        return true;
    }

    get isRunning(): boolean {
        return this.running;
    }

    get hasSnack(): boolean {
        return this.snack;
    }

    takeSnack(): boolean {
        if (!this.snack) {
            return false;
        }
        this.snack = false;
        return true;
    }

    /** endsAt is 0 when the timer is not running. The snack is separate. */
    session(): { endsAt: number; snack: boolean } {
        return {
            endsAt: this.running ? this.endsAt : 0,
            snack: this.snack,
        };
    }

    restore(endsAt: number, snack: boolean): void {
        this.snack = snack;
        if (endsAt > 0 && Number.isFinite(endsAt)) {
            this.running = true;
            this.endsAt = endsAt;
            return;
        }
        this.running = false;
        this.endsAt = 0;
    }

    reset(): void {
        this.running = false;
        this.endsAt = 0;
        this.snack = false;
    }
}

const focus = new FocusClock();

export function isFocusRunning(): boolean {
    return focus.isRunning;
}

export function hasPendingSnack(): boolean {
    return focus.hasSnack;
}

export function startFocus(durationMs: number, now: number): FocusStart {
    return focus.start(durationMs, now);
}

export function cancelFocus(): boolean {
    return focus.cancel();
}

export function completeFocus(now: number): boolean {
    return focus.complete(now);
}

export function takeSnack(): boolean {
    return focus.takeSnack();
}

export function focusSession(): { endsAt: number; snack: boolean } {
    return focus.session();
}

export function restoreFocus(endsAt: number, snack: boolean): void {
    focus.restore(endsAt, snack);
}

export function resetDyberSession(): void {
    focus.reset();
    followQueue = false;
    applySoundSettings(soundOff);
}
