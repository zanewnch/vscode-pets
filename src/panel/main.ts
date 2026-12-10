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
    SNACK_SATIETY,
    applySoundSettings,
    cancelFocus,
    completeFocus,
    focusSession,
    followerLefts,
    hasPendingSnack,
    isFollowQueueOn,
    isTravelingState,
    playPetSound,
    restoreFocus,
    setFollowQueue,
    startFocus,
    takeSnack,
} from './dyber';
import { PetElementState, PetPanelState, setPointerClientX } from './states';
import { THEMES } from './themes';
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
var petCounter: number;

function handleMouseOver(e: MouseEvent) {
    var el = e.currentTarget as HTMLDivElement;
    allPets.pets.forEach((element) => {
        if (element.collision === el && element.pet.canSwipe) {
            element.pet.swipe();
        }
    });
}

function handleDoubleClick(e: MouseEvent) {
    var el = e.currentTarget as HTMLDivElement;
    allPets.pets.forEach((element) => {
        if (element.collision === el) {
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

    collision.addEventListener('mouseover', handleMouseOver);
    collision.addEventListener('dblclick', handleDoubleClick);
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
        state.petStates?.push({
            petName: petItem.pet.name,
            petColor: petItem.color,
            petType: petItem.type,
            petState: petItem.pet.getState(),
            petFriend: petItem.pet.friend?.name ?? undefined,
            elLeft: petItem.el.style.left,
            elBottom: petItem.el.style.bottom,
        });
    });
    state.petCounter = petCounter;
    const session = focusSession();
    state.focusEndsAt = session.endsAt;
    state.focusSnack = session.snack;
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
    if (state?.focusEndsAt !== undefined || state?.focusSnack !== undefined) {
        restoreFocus(state.focusEndsAt ?? 0, state.focusSnack === true);
    }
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

function bindPointerListeners() {
    if (pointerListenersBound) {
        return;
    }
    pointerListenersBound = true;
    // ball.ts assigns window.onmousemove while a throw is armed.
    document.addEventListener('mousemove', (event) => {
        setPointerClientX(event.clientX);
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

    // Handle messages sent from the extension to the webview
    window.addEventListener('message', (event): void => {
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
                allPets.push(
                    addPetToPanel(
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
                    ),
                );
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
            case 'tick':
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
            case 'start-focus':
                postFocusStart(
                    startFocus(Number(message.durationMs), Date.now()),
                    stateApi,
                );
                saveState(stateApi);
                break;
            case 'cancel-focus':
                stateApi?.postMessage({
                    command: 'info',
                    text: cancelFocus() ? '專注已取消' : '現在沒有專注',
                });
                saveState(stateApi);
                break;
            case 'feed-snack':
                feedPendingSnack(stateApi);
                saveState(stateApi);
                break;
            case 'set-vital':
                setDogVital(
                    message.stat === 'affection' ? 'affection' : 'satiety',
                    Number(message.value),
                    typeof message.name === 'string' ? message.name : undefined,
                    stateApi,
                );
                break;
        }
    });

    stateApi?.postMessage({ command: 'panel-ready', text: '' });

    window.addEventListener('resize', function () {
        initCanvas(PET_CANVAS_ID);
        initCanvas(FOREGROUND_EFFECT_CANVAS_ID);
        initCanvas(BACKGROUND_EFFECT_CANVAS_ID);

        if (themeInfo.effect) {
            themeInfo.effect.handleResize();
        }
    });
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

function postFocusStart(
    result: 'started' | 'busy' | 'invalid',
    stateApi?: VscodeStateApi,
): void {
    if (result === 'busy') {
        stateApi?.postMessage({ command: 'info', text: '已經在專注' });
    }
}

function feedPendingSnack(stateApi?: VscodeStateApi): void {
    if (!hasPendingSnack()) {
        stateApi?.postMessage({ command: 'info', text: '沒有點心' });
        return;
    }
    const dogs = dogElements();
    if (dogs.length === 0) {
        stateApi?.postMessage({
            command: 'info',
            text: '沒有小黑狗或布丁狗',
        });
        return;
    }
    const leader = allPets.pets[0];
    const target = leader && leader.pet instanceof VitalsPet ? leader : dogs[0];
    if (!target || !(target.pet instanceof VitalsPet)) {
        return;
    }
    if (!takeSnack()) {
        return;
    }
    const dog = target.pet;
    dog.vitals.grantSatiety(SNACK_SATIETY);
    dog.waveInPlace();
    playPetSound('feed');
    stateApi?.postMessage({
        command: 'info',
        text: `飽食 ${dog.vitals.satiety}`,
    });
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
