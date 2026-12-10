// Poses use GIFs this extension already ships. Each listed keyboard key, mouse
// button, and gamepad button gets a different pose. Anything not listed uses
// the default pose. The extension host cannot see OS keystrokes outside the
// pets panel; editor typing is mapped from the text that actually changed.

export const BONGO_SPRITES = [
    'idle',
    'lie',
    'run',
    'swipe',
    'walk',
    'walk_fast',
    'with_ball',
] as const;

export type BongoSprite = (typeof BONGO_SPRITES)[number];
export type BongoFacing = 'left' | 'right' | 'natural';
export type BongoGamepadMode = 'on' | 'off' | 'unavailable';

export interface BongoAction {
    id: string;
    sprite: BongoSprite;
    facing: BongoFacing;
    holdFrames: number;
}

export const BONGO_DEFAULT_ACTION: BongoAction = {
    id: 'default',
    sprite: 'swipe',
    facing: 'natural',
    holdFrames: 10,
};

const HOLDS = [8, 10, 12, 16, 18];

export function bongoVisualSignature(action: BongoAction): string {
    return `${action.sprite}|${action.facing}|${action.holdFrames}`;
}

const usedSignatures = new Set<string>([
    bongoVisualSignature(BONGO_DEFAULT_ACTION),
]);

function allocate(id: string, facing: BongoFacing): BongoAction {
    for (const holdFrames of HOLDS) {
        for (const sprite of BONGO_SPRITES) {
            const action: BongoAction = { id, sprite, facing, holdFrames };
            const signature = bongoVisualSignature(action);
            if (!usedSignatures.has(signature)) {
                usedSignatures.add(signature);
                return action;
            }
        }
    }
    throw new Error(`No distinct GIF pose left for ${id}`);
}

const keyboard = new Map<string, BongoAction>();
const mouse = new Map<number, BongoAction>();
const gamepad = new Map<number, BongoAction>();
const actionsById = new Map<string, BongoAction>([
    [BONGO_DEFAULT_ACTION.id, BONGO_DEFAULT_ACTION],
]);

function bindKey(code: string, facing: BongoFacing): BongoAction {
    const action = allocate(`key:${code}`, facing);
    keyboard.set(code, action);
    actionsById.set(action.id, action);
    return action;
}

function aliasKey(code: string, action: BongoAction): void {
    keyboard.set(code, action);
}

for (const letter of 'QWERTASDFGZXCVB') {
    bindKey(`Key${letter}`, 'left');
}
for (const letter of 'YUIOPHJKLNM') {
    bindKey(`Key${letter}`, 'right');
}
for (const digit of '0123456789') {
    const action = bindKey(`Digit${digit}`, 'natural');
    aliasKey(`Numpad${digit}`, action);
}

const enter = bindKey('Enter', 'natural');
aliasKey('NumpadEnter', enter);
bindKey('Space', 'natural');
bindKey('Backspace', 'natural');
bindKey('Tab', 'natural');
bindKey('Escape', 'natural');
bindKey('ArrowLeft', 'left');
bindKey('ArrowRight', 'right');
bindKey('ArrowUp', 'natural');
bindKey('ArrowDown', 'natural');

for (const button of [0, 1, 2, 3, 4]) {
    const action = allocate(`mouse:${button}`, 'natural');
    mouse.set(button, action);
    actionsById.set(action.id, action);
}

const GAMEPAD_FACING: readonly BongoFacing[] = [
    'natural',
    'right',
    'left',
    'natural',
    'left',
    'right',
    'left',
    'right',
    'natural',
    'natural',
    'left',
    'right',
    'natural',
    'natural',
    'left',
    'right',
    'natural',
];

GAMEPAD_FACING.forEach((facing, index) => {
    const action = allocate(`pad:${index}`, facing);
    gamepad.set(index, action);
    actionsById.set(action.id, action);
});

export function actionForKeyboard(code: string): BongoAction {
    return keyboard.get(code) ?? BONGO_DEFAULT_ACTION;
}

export function actionForMouseButton(button: number): BongoAction {
    return mouse.get(button) ?? BONGO_DEFAULT_ACTION;
}

export function actionForGamepadButton(index: number): BongoAction {
    return gamepad.get(index) ?? BONGO_DEFAULT_ACTION;
}

export function bongoActionById(id: string): BongoAction {
    return actionsById.get(id) ?? BONGO_DEFAULT_ACTION;
}

export function actionForTypedText(text: string): BongoAction {
    if (text === '\n' || text === '\r' || text === '\r\n') {
        return actionForKeyboard('Enter');
    }
    const last = Array.from(text).at(-1);
    if (!last) {
        return BONGO_DEFAULT_ACTION;
    }
    if (last === '\n' || last === '\r') {
        return actionForKeyboard('Enter');
    }
    if (last === '\t') {
        return actionForKeyboard('Tab');
    }
    if (last === ' ') {
        return actionForKeyboard('Space');
    }
    if (last >= '0' && last <= '9') {
        return actionForKeyboard(`Digit${last}`);
    }
    const upper = last.toUpperCase();
    if (upper >= 'A' && upper <= 'Z') {
        return actionForKeyboard(`Key${upper}`);
    }
    return BONGO_DEFAULT_ACTION;
}

export function actionForEditorChange(change: {
    text: string;
    rangeLength: number;
}): BongoAction | undefined {
    if (
        change.text === '\n' ||
        change.text === '\r' ||
        change.text === '\r\n'
    ) {
        return actionForKeyboard('Enter');
    }
    if (change.text.length > 8) {
        return undefined;
    }
    if (change.text.length > 0) {
        return actionForTypedText(change.text);
    }
    if (change.rangeLength > 0) {
        return actionForKeyboard('Backspace');
    }
    return undefined;
}

export function editorSchemeIsUserTyping(scheme: string): boolean {
    return scheme !== 'output' && !scheme.endsWith('-output');
}

export function normalizeBongoGamepadMode(
    value: string | undefined,
): BongoGamepadMode {
    if (value === 'off' || value === 'unavailable') {
        return value;
    }
    return 'on';
}

export function probeGamepadApi(host: {
    getGamepads?: () => unknown;
}): 'available' | 'unavailable' {
    if (typeof host.getGamepads !== 'function') {
        return 'unavailable';
    }
    try {
        host.getGamepads();
        return 'available';
    } catch {
        return 'unavailable';
    }
}

export interface GamepadButtonSample {
    pressed: boolean;
    value: number;
}

export function gamepadPressEdges(
    buttons: readonly GamepadButtonSample[],
    previouslyDown: readonly boolean[],
): { pressedIndexes: number[]; down: boolean[] } {
    const down = buttons.map((button) => button.pressed || button.value >= 0.5);
    const pressedIndexes: number[] = [];
    down.forEach((isDown, index) => {
        if (isDown && !previouslyDown[index]) {
            pressedIndexes.push(index);
        }
    });
    return { pressedIndexes, down };
}

const BASE_SPRITES: readonly BongoSprite[] = [
    'idle',
    'run',
    'swipe',
    'walk',
    'walk_fast',
    'with_ball',
];

const HAS_LIE = new Set([
    'black-dog',
    'pudding-dog',
    'bunny',
    'dog',
    'panda',
    'raccoon',
    'totoro',
    'turtle',
]);

const WITHOUT: Record<string, readonly BongoSprite[]> = {
    deno: ['walk_fast'],
    monkey: ['walk_fast'],
    raccoon: ['walk_fast'],
    rocky: ['with_ball'],
    skeleton: ['walk_fast'],
    totoro: ['walk_fast'],
    turtle: ['swipe', 'walk_fast'],
};

const SPRITE_FALLBACK: readonly BongoSprite[] = [
    'swipe',
    'walk',
    'idle',
    'run',
    'with_ball',
    'walk_fast',
    'lie',
];

export function spriteForPet(
    label: string,
    preferred: BongoSprite,
): BongoSprite {
    const owned = new Set<BongoSprite>(BASE_SPRITES);
    if (HAS_LIE.has(label)) {
        owned.add('lie');
    }
    for (const missing of WITHOUT[label] ?? []) {
        owned.delete(missing);
    }
    if (owned.has(preferred)) {
        return preferred;
    }
    for (const candidate of SPRITE_FALLBACK) {
        if (owned.has(candidate)) {
            return candidate;
        }
    }
    return 'idle';
}
