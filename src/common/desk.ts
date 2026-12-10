/**
 * Slice 6 desk signals for 小黑狗 and 布丁狗.
 * Event numbers are the host contract. The phrases are fixed.
 * A signal never carries a path, a file name, or a secret.
 */

export const SLEEP_AFTER_QUIET_MS = 20_000;

export const DESK_EVENT_ID = {
    sleep: 1,
    think: 2,
    type: 3,
    build: 4,
    helper: 5,
    helpers: 6,
    permission: 7,
    celebrate: 8,
} as const;

export const DESK_PHRASE = {
    asleep: '睡著了',
    think: '在想',
    ask: '可以繼續嗎？',
    decide: '有一件事要你決定',
    allow: '可以',
    decline: '先不要',
} as const;

export type DeskPose = 'sleep' | 'think' | 'type' | 'permission';

const POSES = new Set<string>(['sleep', 'think', 'type', 'permission']);

const SIGNAL_NAMES = new Set<string>([
    'sleep',
    'think',
    'type',
    'build',
    'helper',
    'helpers',
    'permission',
    'celebrate',
    'clear',
]);

const SIGNAL_BY_ID: Record<number, string> = {
    [DESK_EVENT_ID.sleep]: 'sleep',
    [DESK_EVENT_ID.think]: 'think',
    [DESK_EVENT_ID.type]: 'type',
    [DESK_EVENT_ID.build]: 'build',
    [DESK_EVENT_ID.helper]: 'helper',
    [DESK_EVENT_ID.helpers]: 'helpers',
    [DESK_EVENT_ID.permission]: 'permission',
    [DESK_EVENT_ID.celebrate]: 'celebrate',
};

export function normalizeDeskSignal(signal: unknown): string | undefined {
    if (typeof signal === 'number' && Number.isInteger(signal)) {
        return SIGNAL_BY_ID[signal];
    }
    if (typeof signal !== 'string') {
        return undefined;
    }
    const trimmed = signal.trim();
    if (SIGNAL_NAMES.has(trimmed)) {
        return trimmed;
    }
    if (trimmed === '' || !/^\d+$/.test(trimmed)) {
        return undefined;
    }
    return SIGNAL_BY_ID[Number(trimmed)];
}

export function isDeskPose(value: unknown): value is DeskPose {
    return typeof value === 'string' && POSES.has(value);
}

/** Anything outside the two allowed sentences becomes the generic one. */
export function permissionPrompt(text: unknown): string {
    if (text === DESK_PHRASE.ask) {
        return DESK_PHRASE.ask;
    }
    return DESK_PHRASE.decide;
}

/**
 * Editor quiet time. Sleep is sent once, after an edit and then a pause.
 * The next edit clears it. No edit yet means we do not guess that the dog is asleep.
 */
export class DeskQuietClock {
    private lastEditAt: number | undefined;
    private sleeping = false;

    noteEdit(now: number): 'clear' | undefined {
        this.lastEditAt = now;
        if (!this.sleeping) {
            return undefined;
        }
        this.sleeping = false;
        return 'clear';
    }

    poll(now: number): 'sleep' | undefined {
        if (this.lastEditAt === undefined || this.sleeping) {
            return undefined;
        }
        if (now - this.lastEditAt < SLEEP_AFTER_QUIET_MS) {
            return undefined;
        }
        this.sleeping = true;
        return 'sleep';
    }
}
