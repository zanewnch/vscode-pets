import { LEDGE } from './ledge';

/** 飽食 below this is the low band: the dog lies down until fed back above it. */
export const SATIETY_LOW = 20;

export const THIRST_START = 50;
export const HEALTH_START = 100;
export const MONEY_START = 0;
export const LEVEL_START = 1;

/** Completed work minutes required to gain one 等級. */
export const LEVEL_MINUTES = 10;

export const WORK_AFFECTION = 5;
export const PUT_DOWN_AFFECTION = 5;
export const CURE_HEALTH = 10;

export const BUBBLE_YUM = '好吃';
export const BUBBLE_SICK = '不舒服';
export const BUBBLE_DONE = '做完了';

export const BUILTIN_LINES = ['在這邊', '汪', '陪你'] as const;

const MAX_PHRASE = 80;
const MAX_ITEM = 40;
const MAX_LINES = 40;

export interface Treat {
    id: string;
    name: string;
    emoji: string;
    /** Added to 飽食. Water includes a small gain too. */
    satiety: number;
    /** Added to 口渴. Negative means a drink. */
    thirst: number;
}

export const BUILTIN_TREATS: readonly Treat[] = [
    { id: 'biscuit', name: '餅乾', emoji: '🍪', satiety: 30, thirst: 0 },
    { id: 'jerky', name: '肉乾', emoji: '🍖', satiety: 30, thirst: 0 },
    { id: 'water', name: '水', emoji: '💧', satiety: 10, thirst: -40 },
];

export const WORK_CHOICES: readonly { label: string; ms: number }[] = [
    { label: '1 分鐘', ms: 60_000 },
    { label: '5 分鐘', ms: 5 * 60_000 },
    { label: '15 分鐘', ms: 15 * 60_000 },
];

export interface ContentItem {
    name: string;
    emoji: string;
}

export interface ContentSlot {
    phrases: string[];
    items: ContentItem[];
}

export function emptyContent(): ContentSlot {
    return { phrases: [], items: [] };
}

export function workMinutes(durationMs: number): number {
    if (!Number.isFinite(durationMs) || durationMs <= 0) {
        return 1;
    }
    return Math.max(1, Math.round(durationMs / 60_000));
}

/**
 * Where a carried pet lands. A release above the ledge, and horizontally
 * over it, stays on that ledge. Anything else falls to the floor.
 */
export function landingSurface(
    left: number,
    width: number,
    bottom: number,
    floor: number,
): { bottom: number; ledge: boolean } {
    const span = Math.max(0, width);
    const over = left < LEDGE.right && left + span > LEDGE.left;
    if (over && bottom >= LEDGE.bottom) {
        return { bottom: LEDGE.bottom, ledge: true };
    }
    return { bottom: floor, ledge: false };
}

let activePhrases: string[] = [];
let activeItems: ContentItem[] = [];

export function setActiveContent(slot: ContentSlot): void {
    activePhrases = slot.phrases.slice(0, MAX_LINES);
    activeItems = slot.items.slice(0, MAX_LINES).map((item) => ({
        name: item.name,
        emoji: item.emoji,
    }));
}

export function activeContent(): ContentSlot {
    return {
        phrases: activePhrases.slice(),
        items: activeItems.map((item) => ({ ...item })),
    };
}

export function menuTreats(slot?: ContentSlot): Treat[] {
    const items = slot ? slot.items : activeItems;
    const extras = items.map((item, index) => ({
        id: `slot-${index}`,
        name: item.name,
        emoji: item.emoji,
        satiety: 30,
        thirst: 0,
    }));
    return [...BUILTIN_TREATS, ...extras];
}

export function treatById(id: string, slot?: ContentSlot): Treat | undefined {
    return menuTreats(slot).find((treat) => treat.id === id);
}

export function nextSpeechLine(index: number): { line: string; next: number } {
    const lines = activePhrases.length > 0 ? activePhrases : [...BUILTIN_LINES];
    const safe = ((index % lines.length) + lines.length) % lines.length;
    return { line: lines[safe], next: (safe + 1) % lines.length };
}

/** speech.txt, lines.txt, items.txt, and behavior.json text. Code files are skipped. */
export function isContentFileName(name: string): boolean {
    const base = name.split(/[/\\]/).pop() ?? name;
    return (
        /^(speech|lines)\.txt$/i.test(base) ||
        /^items\.txt$/i.test(base) ||
        /^behavior\.json$/i.test(base)
    );
}

export function parseContentFiles(
    files: { name: string; text: string }[],
): ContentSlot {
    const phrases: string[] = [];
    const items: ContentItem[] = [];
    for (const file of files) {
        const base = file.name.split(/[/\\]/).pop() ?? file.name;
        if (!isContentFileName(base)) {
            continue;
        }
        if (/^(speech|lines)\.txt$/i.test(base)) {
            phrases.push(...textLines(file.text));
        } else if (/^items\.txt$/i.test(base)) {
            for (const line of textLines(file.text)) {
                const item = parseItemLine(line);
                if (item) {
                    items.push(item);
                }
            }
        } else if (/^behavior\.json$/i.test(base)) {
            absorbBehaviorText(file.text, phrases, items);
        }
    }
    return {
        phrases: phrases.slice(0, MAX_LINES),
        items: items.slice(0, MAX_LINES),
    };
}

function textLines(text: string): string[] {
    return text
        .split(/\r?\n/)
        .map((line) => line.trim())
        .filter((line) => line.length > 0 && line.length <= MAX_PHRASE);
}

function parseItemLine(line: string): ContentItem | undefined {
    const parts = line.split(/\s+/).filter((part) => part.length > 0);
    if (parts.length === 0) {
        return undefined;
    }
    const last = parts[parts.length - 1];
    if (parts.length >= 2 && isEmojiToken(last)) {
        const name = parts.slice(0, -1).join(' ').slice(0, MAX_ITEM);
        if (!name) {
            return undefined;
        }
        return { name, emoji: last };
    }
    return { name: line.slice(0, MAX_ITEM), emoji: '🍪' };
}

function isEmojiToken(token: string): boolean {
    return /^\p{Extended_Pictographic}/u.test(token);
}

/**
 * Read speech strings and item names out of a behavior file.
 * The JSON is data. Nothing in it is called or evaluated.
 */
function absorbBehaviorText(
    text: string,
    phrases: string[],
    items: ContentItem[],
): void {
    let data: unknown;
    try {
        data = JSON.parse(text) as unknown;
    } catch {
        return;
    }
    if (!data || typeof data !== 'object' || Array.isArray(data)) {
        return;
    }
    const record = data as { speech?: unknown; items?: unknown };
    if (Array.isArray(record.speech)) {
        for (const entry of record.speech) {
            if (typeof entry !== 'string') {
                continue;
            }
            const trimmed = entry.trim();
            if (trimmed.length > 0 && trimmed.length <= MAX_PHRASE) {
                phrases.push(trimmed);
            }
        }
    }
    if (Array.isArray(record.items)) {
        for (const entry of record.items) {
            if (typeof entry !== 'string') {
                continue;
            }
            const trimmed = entry.trim();
            if (trimmed.length > 0) {
                items.push({
                    name: trimmed.slice(0, MAX_ITEM),
                    emoji: '🍪',
                });
            }
        }
    }
}
