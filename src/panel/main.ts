// This script will be run within the webview itself
import { randomName } from '../common/names';
import {
    PetSize,
    PetColor,
    PetType,
    Theme,
    ColorThemeKind,
    WebviewMessage,
} from '../common/types';
import { IPetType, States } from './states';
import {
    createPet,
    PetCollection,
    PetElement,
    IPetCollection,
    availableColors,
    InvalidPetException,
} from './pets';
import { BasePetType } from './basepettype';
import {
    FOCUS_LINE,
    applySoundSettings,
    completeFocus,
    followerLefts,
    isFollowQueueOn,
    isTravelingState,
    playPetSound,
    setFollowQueue,
} from './dyber';
import {
    actionForGamepadButton,
    actionForKeyboard,
    actionForMouseButton,
    bongoActionById,
    BongoAction,
    BongoGamepadMode,
    gamepadPressEdges,
    normalizeBongoGamepadMode,
    probeGamepadApi,
} from '../common/bongo';
import { PetElementState, PetPanelState, setPointerClientX } from './states';
import { THEMES } from './themes';
import { setActiveContent, treatById } from './care';
import { bindDogCare } from './care-input';
import { hasVitals, holdsFocusPose, rollCallLine, VitalsPet } from './vitals';
import {
    dynamicThrowOff,
    dynamicThrowOn,
    setupBallThrowing,
    throwAndChase,
} from './ball';

const FOREGROUND_EFFECT_CANVAS_ID = 'foregroundEffectCanvas';
const BACKGROUND_EFFECT_CANVAS_ID = 'backgroundEffectCanvas';
const PET_CANVAS_ID = 'ballCanvas';

/* This is how the VS Code API can be invoked from the panel */
declare global {
    interface VscodeStateApi {
        getState(): PetPanelState | undefined; // API is actually Any, but we want it to be typed.
        setState(state: PetPanelState): void;
        postMessage(message: WebviewMessage): void;
    }
    function acquireVsCodeApi(): VscodeStateApi;
}

export var allPets: IPetCollection = new PetCollection();

/** The extension host saw an editor text change. The text stays there. */
export function notifyEditorTextChanged(): void {
    allPets.pets.forEach((pet) => {
        pet.pet.noticeEditorWriting();
    });
}

export function applyDeskSignalToDogs(
    signal: string,
    text?: string,
    onChoice?: (choice: string) => void,
): void {
    allPets.pets.forEach((pet) => {
        pet.pet.applyDeskSignal(signal, text, onChoice);
    });
}
var petCounter: number;
var focusPose = false;
var lastFocusReward = 0;
var eatenFocusReward = 0;
var panelMessageListener: ((event: MessageEvent) => void) | undefined;

function handleMouseOver(e: MouseEvent) {
    var el = e.currentTarget as HTMLDivElement;
    allPets.pets.forEach((element) => {
        if (element.collision === el && element.pet.canSwipe) {
            element.pet.swipe();
        }
    });
}

/** Four clicks inside this span look around. One click, after it, yawns if lying. */
export const PET_CLICK_SPAN_MS = 700;

interface ClickTrack {
    times: number[];
    timer: ReturnType<typeof setTimeout> | undefined;
    quad: boolean;
}

const clickTracks = new WeakMap<HTMLElement, ClickTrack>();

interface ActiveDrag {
    collision: HTMLDivElement;
    pet: IPetType;
    startX: number;
    originLeft: number;
    pulled: boolean;
    dragging: boolean;
}

let activeDrag: ActiveDrag | undefined;
let dragListenersBound = false;

function petFromCollision(el: HTMLDivElement): IPetType | undefined {
    for (const element of allPets.pets) {
        if (element.collision === el) {
            return element.pet;
        }
    }
    return undefined;
}

function notePetClick(el: HTMLDivElement, pet: IPetType) {
    let track = clickTracks.get(el);
    if (!track) {
        track = { times: [], timer: undefined, quad: false };
        clickTracks.set(el, track);
    }
    const now = Date.now();
    track.times = track.times.filter((time) => now - time <= PET_CLICK_SPAN_MS);
    track.times.push(now);
    if (track.timer) {
        clearTimeout(track.timer);
        track.timer = undefined;
    }
    if (track.times.length >= 4) {
        track.times = [];
        track.quad = true;
        pet.lookAround();
        const finished = track;
        setTimeout(() => {
            finished.quad = false;
        }, 0);
        return;
    }
    track.timer = setTimeout(() => {
        const count = track?.times.length ?? 0;
        if (track) {
            track.times = [];
            track.timer = undefined;
        }
        if (count === 1) {
            pet.yawnToWake();
        }
    }, PET_CLICK_SPAN_MS);
}

function finishActiveDrag(countClick: boolean) {
    const drag = activeDrag;
    activeDrag = undefined;
    if (!drag) {
        return;
    }
    if (drag.dragging) {
        drag.pet.endFloorDrag();
        return;
    }
    if (countClick && !drag.pulled) {
        notePetClick(drag.collision, drag.pet);
    }
}

function bindDragListeners() {
    if (dragListenersBound) {
        return;
    }
    dragListenersBound = true;
    window.addEventListener('mousemove', (event) => {
        if (!activeDrag) {
            return;
        }
        // The button went up outside the webview, so this move is the release.
        if (event.buttons === 0) {
            finishActiveDrag(true);
            return;
        }
        const dx = event.clientX - activeDrag.startX;
        if (!activeDrag.pulled && Math.abs(dx) >= 4) {
            activeDrag.pulled = true;
            activeDrag.dragging = activeDrag.pet.beginFloorDrag();
        }
        if (activeDrag.dragging) {
            activeDrag.pet.moveFloorDrag(activeDrag.originLeft + dx);
        }
    });
    window.addEventListener('mouseup', () => {
        finishActiveDrag(true);
    });
    // Releasing past the webview edge never delivers mouseup here.
    document.documentElement.addEventListener('mouseleave', () => {
        finishActiveDrag(false);
    });
    window.addEventListener('blur', () => {
        finishActiveDrag(false);
    });
}

function handlePetMouseDown(event: MouseEvent) {
    if (event.button !== 0) {
        return;
    }
    const el = event.currentTarget as HTMLDivElement;
    const pet = petFromCollision(el);
    if (!pet) {
        return;
    }
    activeDrag = {
        collision: el,
        pet,
        startX: event.clientX,
        originLeft: pet.left,
        pulled: false,
        dragging: false,
    };
}

function handleDoubleClick(e: MouseEvent) {
    var el = e.currentTarget as HTMLDivElement;
    if (activeDrag && activeDrag.collision === el && !activeDrag.pulled) {
        activeDrag = undefined;
    }
    const track = clickTracks.get(el);
    allPets.pets.forEach((element) => {
        if (element.collision === el) {
            // A fourth click is look-around. Do not also wave.
            if (track?.quad) {
                track.quad = false;
                return;
            }
            element.pet.waveInPlace();
        }
    });
}

function startAnimations(
    collision: HTMLDivElement,
    pet: IPetType,
    stateApi?: VscodeStateApi,
) {
    if (!stateApi) {
        stateApi = acquireVsCodeApi();
    }

    bindDragListeners();
    collision.addEventListener('mouseover', handleMouseOver);
    collision.addEventListener('mousedown', handlePetMouseDown);
    collision.addEventListener('dblclick', handleDoubleClick);
    if (pet instanceof VitalsPet) {
        bindDogCare(collision, pet);
    }
}

function addPetToPanel(
    petType: PetType,
    basePetUri: string,
    petColor: PetColor,
    petSize: PetSize,
    left: number,
    bottom: number,
    floor: number,
    name: string,
    stateApi?: VscodeStateApi,
    allowInitialLedge = false,
): PetElement {
    var petSpriteElement: HTMLImageElement = document.createElement('img');
    petSpriteElement.className = 'pet';
    (document.getElementById('petsContainer') as HTMLDivElement).appendChild(
        petSpriteElement,
    );

    var collisionElement: HTMLDivElement = document.createElement('div');
    collisionElement.className = 'collision';
    (document.getElementById('petsContainer') as HTMLDivElement).appendChild(
        collisionElement,
    );

    var speechBubbleElement: HTMLDivElement = document.createElement('div');
    speechBubbleElement.className = `bubble bubble-${petSize}`;
    speechBubbleElement.innerText = 'Hello!';
    (document.getElementById('petsContainer') as HTMLDivElement).appendChild(
        speechBubbleElement,
    );

    const root = basePetUri + '/' + petType + '/' + petColor;
    console.log('Creating new pet : ', petType, root, petColor, petSize, name);
    try {
        if (!availableColors(petType).includes(petColor)) {
            throw new InvalidPetException('Invalid color for pet type');
        }
        var newPet = createPet(
            petType,
            petSpriteElement,
            collisionElement,
            speechBubbleElement,
            petSize,
            left,
            bottom,
            root,
            floor,
            name,
        );
        newPet.considerLedge(allowInitialLedge);
        petCounter++;
        startAnimations(collisionElement, newPet, stateApi);
    } catch (e: any) {
        // Remove elements
        petSpriteElement.remove();
        collisionElement.remove();
        speechBubbleElement.remove();
        throw e;
    }

    return new PetElement(
        petSpriteElement,
        collisionElement,
        speechBubbleElement,
        newPet,
        petColor,
        petType,
    );
}

export function saveState(stateApi?: VscodeStateApi) {
    if (!stateApi) {
        stateApi = acquireVsCodeApi();
    }
    var state = new PetPanelState();
    state.petStates = new Array();

    allPets.pets.forEach((petItem) => {
        const anchor = petItem.pet.savedPosition();
        state.petStates?.push({
            petName: petItem.pet.name,
            petColor: petItem.color,
            petType: petItem.type,
            petState: petItem.pet.getState(),
            petFriend: petItem.pet.friend?.name ?? undefined,
            elLeft: `${anchor.left}px`,
            elBottom: `${anchor.bottom}px`,
        });
    });
    state.petCounter = petCounter;
    state.focusPose = focusPose;
    state.lastFocusReward = lastFocusReward > 0 ? lastFocusReward : undefined;
    state.eatenFocusReward =
        eatenFocusReward > 0 ? eatenFocusReward : undefined;
    stateApi?.setState(state);
}

function recoverState(
    basePetUri: string,
    petSize: PetSize,
    floor: number,
    stateApi?: VscodeStateApi,
) {
    if (!stateApi) {
        stateApi = acquireVsCodeApi();
    }
    var state = stateApi?.getState();
    if (!state) {
        petCounter = 1;
    } else {
        if (state.petCounter === undefined || isNaN(state.petCounter)) {
            petCounter = 1;
        } else {
            petCounter = state.petCounter ?? 1;
        }
    }

    var recoveryMap: Map<IPetType, PetElementState> = new Map();
    state?.petStates?.forEach((p) => {
        // Fixes a bug related to duck animations
        if ((p.petType as string) === 'rubber duck') {
            (p.petType as string) = 'rubber-duck';
        }

        try {
            var newPet = addPetToPanel(
                p.petType ?? PetType.cat,
                basePetUri,
                p.petColor ?? PetColor.brown,
                petSize,
                parseInt(p.elLeft ?? '0'),
                parseInt(p.elBottom ?? '0'),
                floor,
                p.petName ?? randomName(p.petType ?? PetType.cat),
                stateApi,
            );
            allPets.push(newPet);
            recoveryMap.set(newPet.pet, p);
        } catch (InvalidPetException) {
            console.log(
                'State had invalid pet (' + p.petType + '), discarding.',
            );
        }
    });
    recoveryMap.forEach((state, pet) => {
        // Recover previous state.
        if (state.petState !== undefined) {
            pet.recoverState(state.petState);
        }

        // Resolve friend relationships
        var friend = undefined;
        if (state.petFriend) {
            friend = allPets.locate(state.petFriend);
            if (friend) {
                pet.recoverFriend(friend.pet);
            }
        }
    });
}

function randomStartPosition(): number {
    return Math.floor(Math.random() * (window.innerWidth * 0.7));
}

function initCanvas(name: string): HTMLCanvasElement | null {
    const canvas = document.getElementById(name) as HTMLCanvasElement;
    if (!canvas) {
        console.log('Canvas not ready');
        return null;
    }
    const ctx = canvas.getContext('2d') as CanvasRenderingContext2D;
    if (!ctx) {
        console.log('Canvas context not ready');
        return null;
    }
    ctx.canvas.width = window.innerWidth;
    ctx.canvas.height = window.innerHeight;
    return canvas;
}

let pointerListenersBound = false;
let bongoInputBound = false;
let bongoGamepadMode: BongoGamepadMode = 'on';
let gamepadReports = 0;
let gamepadProbeSettled = false;
const gamepadDown: boolean[][] = [];

function playBongoForPets(action: BongoAction) {
    for (const petEl of allPets.pets) {
        petEl.pet.playBongo(action);
    }
}

function gamepadHost(): {
    getGamepads?: () => Iterable<Gamepad | null> | null;
} {
    if (typeof navigator === 'undefined') {
        return {};
    }
    return navigator;
}

function publishGamepadAvailability(stateApi: VscodeStateApi) {
    if (gamepadProbeSettled || gamepadReports >= 2) {
        return;
    }
    gamepadReports += 1;
    const availability = probeGamepadApi(gamepadHost());
    stateApi.postMessage({
        command: 'bongo-gamepad',
        text: availability,
    });
}

function pollGamepadButtons() {
    if (bongoGamepadMode !== 'on') {
        return;
    }
    const host = gamepadHost();
    if (typeof host.getGamepads !== 'function') {
        return;
    }
    let pads: Array<Gamepad | null>;
    try {
        const polled = host.getGamepads();
        pads = polled ? Array.from(polled) : [];
    } catch {
        return;
    }
    pads.forEach((pad, padIndex) => {
        if (!pad) {
            gamepadDown[padIndex] = [];
            return;
        }
        const edges = gamepadPressEdges(
            pad.buttons,
            gamepadDown[padIndex] ?? [],
        );
        gamepadDown[padIndex] = edges.down;
        for (const index of edges.pressedIndexes) {
            playBongoForPets(actionForGamepadButton(index));
        }
    });
}

function bindBongoInput(stateApi: VscodeStateApi, mode: string | undefined) {
    if (mode !== undefined) {
        bongoGamepadMode = normalizeBongoGamepadMode(mode);
        gamepadReports = 0;
        gamepadProbeSettled = false;
    }
    publishGamepadAvailability(stateApi);
    if (bongoInputBound) {
        return;
    }
    bongoInputBound = true;
    document.addEventListener('keydown', (event) => {
        if (event.repeat) {
            return;
        }
        playBongoForPets(actionForKeyboard(event.code));
    });
    document.addEventListener('mousedown', (event) => {
        const target = event.target as {
            closest?: (selector: string) => unknown;
        } | null;
        if (
            target !== null &&
            typeof target.closest === 'function' &&
            target.closest('.collision, .pet') !== null
        ) {
            return;
        }
        playBongoForPets(actionForMouseButton(event.button));
    });
}

function bindPointerListeners() {
    if (pointerListenersBound) {
        return;
    }
    pointerListenersBound = true;
    // ball.ts assigns window.onmousemove while a throw is armed.
    document.addEventListener('mousemove', (event) => {
        setPointerClientX(event.clientX, event.clientY);
    });
    document.documentElement.addEventListener('mouseleave', () => {
        setPointerClientX(undefined);
    });
}

// It cannot access the main VS Code APIs directly.
export function petPanelApp(
    basePetUri: string,
    theme: Theme,
    themeKind: ColorThemeKind,
    petColor: PetColor,
    petSize: PetSize,
    petType: PetType,
    throwBallWithMouse: boolean,
    disableEffects: boolean,
    stateApi?: VscodeStateApi,
    initialBongoGamepadMode?: string,
) {
    if (!stateApi) {
        stateApi = acquireVsCodeApi();
    }
    const themeInfo = THEMES[theme];
    // Apply Theme backgrounds
    const foregroundEl = document.getElementById('foreground');
    const backgroundEl = document.getElementById('background');
    // eslint-disable-next-line @typescript-eslint/no-non-null-assertion
    backgroundEl!.style.backgroundImage = themeInfo.backgroundImageUrl(
        basePetUri,
        themeKind,
        petSize,
    );
    // eslint-disable-next-line @typescript-eslint/no-non-null-assertion
    foregroundEl!.style.backgroundImage = themeInfo.foregroundImageUrl(
        basePetUri,
        themeKind,
        petSize,
    );
    [backgroundEl, foregroundEl].forEach((element) => {
        if (element) {
            element.style.backgroundRepeat =
                themeInfo.backgroundRepeat ?? 'repeat-x';
        }
    });
    const floor = themeInfo.floor(petSize);
    bindPointerListeners();
    bindBongoInput(stateApi, initialBongoGamepadMode);

    console.log(
        'Starting pet session',
        petColor,
        basePetUri,
        petType,
        throwBallWithMouse,
        theme,
    );

    // New session
    var state = stateApi?.getState();
    focusPose = state?.focusPose === true;
    lastFocusReward =
        typeof state?.lastFocusReward === 'number' &&
        Number.isInteger(state.lastFocusReward) &&
        state.lastFocusReward > 0
            ? state.lastFocusReward
            : 0;
    eatenFocusReward =
        typeof state?.eatenFocusReward === 'number' &&
        Number.isInteger(state.eatenFocusReward) &&
        state.eatenFocusReward > 0
            ? state.eatenFocusReward
            : 0;
    if (!state) {
        console.log('No state, starting a new session.');
        petCounter = 1;
        allPets.push(
            addPetToPanel(
                petType,
                basePetUri,
                petColor,
                petSize,
                randomStartPosition(),
                floor,
                floor,
                randomName(petType),
                stateApi,
                true,
            ),
        );
        saveState(stateApi);
    } else {
        console.log('Recovering state - ', state);
        recoverState(basePetUri, petSize, floor, stateApi);
        if (focusPose) {
            allPets.pets.forEach((pet) => {
                pet.pet.beginFocus();
            });
        }
    }

    initCanvas(PET_CANVAS_ID);
    setupBallThrowing(PET_CANVAS_ID, petSize, floor);

    if (throwBallWithMouse) {
        dynamicThrowOn(allPets.pets);
    } else {
        dynamicThrowOff();
    }

    // Initialize any effects
    if (themeInfo.effect) {
        const foregroundEffectCanvas = initCanvas(FOREGROUND_EFFECT_CANVAS_ID);
        const backgroundEffectCanvas = initCanvas(BACKGROUND_EFFECT_CANVAS_ID);
        if (foregroundEffectCanvas && backgroundEffectCanvas) {
            themeInfo.effect.init(
                foregroundEffectCanvas,
                backgroundEffectCanvas,
                petSize,
                floor,
                themeKind,
            );
            if (!disableEffects) {
                themeInfo.effect.enable();
            }
        }
    }

    let windowLoaded = false;
    const onTick = () => {
        if (windowLoaded) {
            allPets.seekNewFriends();
            const finishedFocus = stepPets();
            if (finishedFocus) {
                stateApi?.postMessage({
                    command: 'info',
                    text: FOCUS_LINE,
                });
            }
            saveState(stateApi);
        }
    };

    window.addEventListener('load', () => {
        windowLoaded = true;
    });

    const snacksLeft = () =>
        allPets.pets.some((pet) => pet.pet.pendingTreats > 0);
    const rewardReport = (rewardId: number) =>
        `${rewardId}:${snacksLeft() ? '1' : '0'}`;

    // Handle messages sent from the extension to the webview.
    // A reloaded page replaces this listener so a saved event is handled once.
    if (panelMessageListener) {
        window.removeEventListener('message', panelMessageListener);
    }
    panelMessageListener = (event): void => {
        const message = event.data; // The json data that the extension sent
        switch (message.command) {
            case 'throw-with-mouse':
                if (message.enabled) {
                    dynamicThrowOn(allPets.pets);
                } else {
                    dynamicThrowOff();
                }
                break;
            case 'throw-ball':
                throwAndChase(allPets.pets);
                break;
            case 'spawn-pet':
                const spawned = addPetToPanel(
                    message.type,
                    basePetUri,
                    message.color,
                    petSize,
                    randomStartPosition(),
                    floor,
                    floor,
                    message.name ?? randomName(message.type),
                    stateApi,
                    true,
                );
                allPets.push(spawned);
                if (focusPose) {
                    spawned.pet.beginFocus();
                }
                saveState(stateApi);
                break;

            case 'list-pets':
                var pets = allPets.pets;
                stateApi?.postMessage({
                    command: 'list-pets',
                    text: pets
                        .map(
                            (pet) => `${pet.type},${pet.pet.name},${pet.color}`,
                        )
                        .join('\n'),
                });
                break;

            case 'roll-call':
                var pets = allPets.pets;
                // go through every single
                // pet and then print out their name
                pets.forEach((pet) => {
                    stateApi?.postMessage({
                        command: 'info',
                        text: rollCallLine(pet),
                    });
                });
                saveState(stateApi);
                break;

            case 'delete-pet':
                var pet = allPets.locatePet(
                    message.name,
                    message.type,
                    message.color,
                );
                if (pet) {
                    allPets.remove(pet);
                    saveState(stateApi);
                    stateApi?.postMessage({
                        command: 'info',
                        text: '👋 Removed pet ' + message.name,
                    });
                } else {
                    stateApi?.postMessage({
                        command: 'error',
                        text: `Could not find pet ${message.name}`,
                    });
                }
                break;
            case 'reset-pet':
                allPets.reset();
                petCounter = 0;
                saveState(stateApi);
                break;
            case 'pause-pet':
                petCounter = 1;
                saveState(stateApi);
                break;
            case 'disable-effects':
                if (themeInfo.effect && message.disabled) {
                    themeInfo.effect.disable();
                } else if (themeInfo.effect && !message.disabled) {
                    themeInfo.effect.enable();
                }
                break;
            case 'editor-text-changed':
                notifyEditorTextChanged();
                break;
            case 'desk-signal':
                applyDeskSignalToDogs(
                    String(message.signal ?? ''),
                    typeof message.text === 'string' ? message.text : undefined,
                    (choice) => {
                        stateApi?.postMessage({
                            command: 'desk-choice',
                            text: choice,
                        });
                    },
                );
                break;
            case 'tick':
                publishGamepadAvailability(stateApi);
                pollGamepadButtons();
                onTick();
                break;
            case 'dyber-config':
                setFollowQueue(message.followQueue === true);
                applySoundSettings({
                    enabled: message.soundEnabled === true,
                    volume: Number(message.soundVolume),
                    feedUrl: String(message.feedUrl ?? ''),
                    focusUrl: String(message.focusUrl ?? ''),
                });
                break;
            case 'set-vital':
                setDogVital(
                    message.stat === 'affection' ? 'affection' : 'satiety',
                    Number(message.value),
                    typeof message.name === 'string' ? message.name : undefined,
                    stateApi,
                );
                break;
            case 'bongo-input':
                playBongoForPets(bongoActionById(String(message.text ?? '')));
                break;
            case 'bongo-gamepad-mode':
                bongoGamepadMode = normalizeBongoGamepadMode(
                    String(message.text ?? ''),
                );
                gamepadProbeSettled = true;
                break;
            case 'local-reaction':
                allPets.pets.forEach((pet) => {
                    pet.pet.showLocalReaction(message.reaction);
                });
                break;
            case 'reminder':
                allPets.pets.forEach((pet) => {
                    pet.pet.showReminder(message.text);
                });
                break;
            case 'focus-start':
                focusPose = true;
                allPets.pets.forEach((pet) => {
                    pet.pet.beginFocus();
                });
                saveState(stateApi);
                break;
            case 'focus-complete': {
                const rewardId = Number(message.text);
                const knownReward = Number.isInteger(rewardId) && rewardId > 0;
                focusPose = false;
                if (knownReward && rewardId === lastFocusReward) {
                    allPets.pets.forEach((pet) => {
                        pet.pet.endFocus(false);
                    });
                    saveState(stateApi);
                    stateApi?.postMessage({
                        command: 'focus-rewarded',
                        text: rewardReport(rewardId),
                    });
                    break;
                }
                let treatGiven = false;
                allPets.pets.forEach((pet) => {
                    if (!pet.pet.endFocus(true)) {
                        return;
                    }
                    if (!treatGiven) {
                        treatGiven = pet.pet.giveTreat();
                    }
                });
                if (!treatGiven) {
                    for (const pet of allPets.pets) {
                        if (!pet.pet.rewardFocus()) {
                            continue;
                        }
                        if (!treatGiven) {
                            treatGiven = pet.pet.giveTreat();
                        }
                    }
                }
                if (knownReward) {
                    lastFocusReward = rewardId;
                }
                playPetSound('focus');
                saveState(stateApi);
                if (knownReward) {
                    stateApi?.postMessage({
                        command: 'focus-rewarded',
                        text: rewardReport(rewardId),
                    });
                }
                break;
            }
            case 'focus-cancel':
                focusPose = false;
                allPets.pets.forEach((pet) => {
                    pet.pet.endFocus(false);
                });
                saveState(stateApi);
                break;
            case 'feed-treat': {
                let fed = false;
                for (const pet of allPets.pets) {
                    if (pet.pet.feedTreat()) {
                        fed = true;
                        break;
                    }
                }
                if (!fed) {
                    stateApi?.postMessage({
                        command: 'info',
                        text: '還沒有點心',
                    });
                    break;
                }
                if (!snacksLeft() && lastFocusReward > 0) {
                    eatenFocusReward = lastFocusReward;
                }
                playPetSound('feed');
                saveState(stateApi);
                if (!snacksLeft() && lastFocusReward > 0) {
                    stateApi?.postMessage({
                        command: 'treat-fed',
                        text: String(lastFocusReward),
                    });
                }
                break;
            }
            case 'feed-held-treat': {
                const rewardId = Number(message.text);
                const known = Number.isInteger(rewardId) && rewardId > 0;
                if (!known) {
                    stateApi?.postMessage({
                        command: 'info',
                        text: '還沒有點心',
                    });
                    break;
                }
                if (eatenFocusReward === rewardId) {
                    stateApi?.postMessage({
                        command: 'info',
                        text: '還沒有點心',
                    });
                    stateApi?.postMessage({
                        command: 'treat-missed',
                        text: String(rewardId),
                    });
                    break;
                }
                const acknowledge = () => {
                    saveState(stateApi);
                    stateApi?.postMessage({
                        command: 'treat-fed',
                        text: String(rewardId),
                    });
                };
                if (lastFocusReward === rewardId && snacksLeft()) {
                    let fed = false;
                    for (const pet of allPets.pets) {
                        if (pet.pet.feedTreat()) {
                            fed = true;
                            break;
                        }
                    }
                    if (fed) {
                        if (!snacksLeft()) {
                            eatenFocusReward = rewardId;
                        }
                        acknowledge();
                        break;
                    }
                }
                let fed = false;
                for (const pet of allPets.pets) {
                    if (!pet.pet.giveTreat()) {
                        continue;
                    }
                    fed = pet.pet.feedTreat();
                    break;
                }
                if (!fed) {
                    stateApi?.postMessage({
                        command: 'info',
                        text: '還沒有點心',
                    });
                    stateApi?.postMessage({
                        command: 'treat-missed',
                        text: String(rewardId),
                    });
                    break;
                }
                lastFocusReward = rewardId;
                eatenFocusReward = rewardId;
                acknowledge();
                break;
            }
            case 'forget-reward': {
                const rewardId = Number(message.text);
                if (
                    !Number.isInteger(rewardId) ||
                    rewardId <= 0 ||
                    lastFocusReward !== rewardId
                ) {
                    break;
                }
                for (const pet of allPets.pets) {
                    if (pet.pet.dropTreat()) {
                        break;
                    }
                }
                saveState(stateApi);
                break;
            }
            case 'content-slot':
                setActiveContent({
                    phrases: stringList(message.phrases),
                    items: itemList(message.items),
                });
                break;
            case 'feed':
                withDog(message, (dog) => {
                    const treat = treatById(String(message.treatId ?? ''));
                    if (treat) {
                        dog.feed(treat);
                    }
                });
                saveState(stateApi);
                break;
            case 'work':
                withDog(message, (dog) => {
                    dog.startWork(Number(message.durationMs));
                });
                saveState(stateApi);
                break;
            case 'climb':
                withDog(message, (dog) => {
                    dog.startClimb();
                });
                saveState(stateApi);
                break;
        }
    };
    window.addEventListener('message', panelMessageListener);

    stateApi?.postMessage({ command: 'panel-ready', text: '' });

    window.addEventListener('resize', function () {
        initCanvas(PET_CANVAS_ID);
        initCanvas(FOREGROUND_EFFECT_CANVAS_ID);
        initCanvas(BACKGROUND_EFFECT_CANVAS_ID);

        if (themeInfo.effect) {
            themeInfo.effect.handleResize();
        }
    });

    stateApi?.postMessage({
        command: 'panel-ready',
        text: `${focusPose ? '1' : '0'}:${lastFocusReward}:${
            snacksLeft() ? '1' : '0'
        }`,
    });
}

function withDog(
    message: { name?: string; type?: string; color?: string },
    action: (dog: VitalsPet) => void,
): void {
    if (!message.name || !message.type || !message.color) {
        return;
    }
    const found = allPets.locatePet(message.name, message.type, message.color);
    if (found && found.pet instanceof VitalsPet) {
        action(found.pet);
    }
}

function stringList(value: unknown): string[] {
    if (!Array.isArray(value)) {
        return [];
    }
    return value.filter((entry): entry is string => typeof entry === 'string');
}

function itemList(value: unknown): { name: string; emoji: string }[] {
    if (!Array.isArray(value)) {
        return [];
    }
    const items: { name: string; emoji: string }[] = [];
    for (const entry of value) {
        if (!entry || typeof entry !== 'object') {
            continue;
        }
        const record = entry as { name?: unknown; emoji?: unknown };
        if (typeof record.name !== 'string' || record.name.length === 0) {
            continue;
        }
        items.push({
            name: record.name,
            emoji: typeof record.emoji === 'string' ? record.emoji : '🍪',
        });
    }
    return items;
}

export function stepPets(now = Date.now()): boolean {
    const finishedFocus = completeFocus(now);
    if (finishedFocus) {
        for (const item of allPets.pets) {
            if (item.pet instanceof VitalsPet) {
                item.pet.showSpeechBubble(FOCUS_LINE);
            }
        }
        playPetSound('focus');
    }
    const pets = allPets.pets;
    const queue = isFollowQueueOn() && pets.length > 1;
    pets.forEach((item, index) => {
        if (queue && index > 0 && linesUp(item.pet)) {
            return;
        }
        item.pet.nextFrame();
    });
    if (queue) {
        lineUp(pets);
    }
    return finishedFocus;
}

function linesUp(pet: IPetType): boolean {
    const state = (pet as BasePetType).currentStateEnum;
    if (state === States.chase || state === States.writingNotice) {
        return false;
    }
    return !holdsFocusPose(pet);
}

function lineUp(pets: PetElement[]): void {
    const leader = pets[0].pet as BasePetType;
    const queued = pets.slice(1).filter((item) => linesUp(item.pet));
    const maxRight = Math.max(leader.footprint, window.innerWidth);
    const slots = followerLefts(
        leader.left,
        leader.footprint,
        leader.facingLeft,
        queued.map((item) => (item.pet as BasePetType).footprint),
        0,
        maxRight,
    );
    const moving = isTravelingState(leader.currentStateEnum);
    queued.forEach((item, index) => {
        const pet = item.pet as BasePetType;
        const slot = slots[index];
        if (slot === undefined) {
            return;
        }
        pet.positionLeft(slot);
        pet.positionBottom(leader.bottom);
        const sprite = pet.showQueuedSprite(moving, leader.facingLeft);
        if (hasVitals(pet)) {
            pet.vitals.observe(sprite);
        }
    });
}

function dogElements(): PetElement[] {
    return allPets.pets.filter((item) => item.pet instanceof VitalsPet);
}

function setDogVital(
    which: 'satiety' | 'affection',
    value: number,
    name: string | undefined,
    stateApi?: VscodeStateApi,
): void {
    const dogs = dogElements().filter(
        (item) => !name || item.pet.name === name,
    );
    if (dogs.length === 0) {
        stateApi?.postMessage({
            command: 'info',
            text: '沒有小黑狗或布丁狗',
        });
        return;
    }
    const label = which === 'satiety' ? '飽食' : '好感';
    for (const item of dogs) {
        if (item.pet instanceof VitalsPet) {
            item.pet.vitals.setVital(which, value);
        }
    }
    const first = dogs[0];
    if (!first || !(first.pet instanceof VitalsPet)) {
        return;
    }
    const shown = first.pet.vitals[which];
    stateApi?.postMessage({
        command: 'info',
        text: `${label} ${shown}`,
    });
    saveState(stateApi);
}
