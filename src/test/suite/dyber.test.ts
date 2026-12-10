import * as assert from 'assert';
import {
    ColorThemeKind,
    PetColor,
    PetSize,
    PetType,
    Theme,
} from '../../common/types';
import { PetElement } from '../../panel/pets';
import * as pets from '../../panel/pets';
import { BlackDog } from '../../panel/pets/blackdog';
import { Cat } from '../../panel/pets/cat';
import { PuddingDog } from '../../panel/pets/puddingdog';
import {
    BallState,
    ChaseCursorState,
    ChaseFriendState,
    ChaseState,
    EDITOR_WRITING_LINE,
    PetPanelState,
    States,
    setPointerClientX,
} from '../../panel/states';
import {
    BAND_HIGH_MIN,
    BAND_LOW_MAX,
    BAND_MID_MAX,
    FOCUS_LINE,
    SNACK_SATIETY,
    applySoundSettings,
    cancelFocus,
    hasPendingSnack,
    isFocusRunning,
    resetDyberSession,
    setFollowQueue,
    soundFor,
    startFocus,
    wanderStateForVitals,
} from '../../panel/dyber';
import { VitalsPet } from '../../panel/vitals';
import * as panel from '../../panel/main';

function mockPanelWindow() {
    if (global.document?.getElementById('background')) {
        return;
    }
    const html = `<!DOCTYPE html>
			<html lang="en"><body>
                <div id="petCanvasContainer">
                    <canvas id="ballCanvas"></canvas>
                    <canvas id="foregroundEffectCanvas"></canvas>
                    <canvas id="backgroundEffectCanvas"></canvas>
                </div>
				<div id="petsContainer"></div>
				<div id="foreground"></div>
                <div id="background"></div>
			</body></html>`;
    const jsdom = require('jsdom');
    const window = new jsdom.JSDOM(html, {
        url: 'http://localhost/',
    }).window;
    global.document = window.document;
    global.window = window;
    window.console = global.console;
}

mockPanelWindow();

const BLACK_HELLO = 'Woof! Exclusive companion for Zane and Luna! 🐾';
const PUDDING_HELLO = 'Purin~ Exclusive companion for Zane and Luna! 🍮';

function createDog(type: PetType.blackDog | PetType.puddingDog, name: string) {
    const color = type === PetType.blackDog ? PetColor.black : PetColor.yellow;
    const image = document.createElement('img') as HTMLImageElement;
    const speech = document.createElement('div') as HTMLDivElement;
    const pet = pets.createPet(
        type,
        image,
        document.createElement('div') as HTMLDivElement,
        speech,
        PetSize.small,
        120,
        0,
        `media/${type}/${color}`,
        0,
        name,
    );
    return { pet: pet as VitalsPet, image, speech, color };
}

function pushPet(
    type: PetType,
    color: PetColor,
    name: string,
    left: number,
): PetElement {
    const image = document.createElement('img') as HTMLImageElement;
    const collision = document.createElement('div') as HTMLDivElement;
    const speech = document.createElement('div') as HTMLDivElement;
    const pet = pets.createPet(
        type,
        image,
        collision,
        speech,
        PetSize.small,
        left,
        0,
        `media/${type}/${color}`,
        0,
        name,
    );
    const element = new PetElement(image, collision, speech, pet, color, type);
    panel.allPets.push(element);
    return element;
}

suite('DyberPet slice', () => {
    const random = Math.random;

    teardown(() => {
        Math.random = random;
        setPointerClientX(undefined);
        resetDyberSession();
        panel.allPets.reset();
    });

    test('飽食 and 好感 pick an existing floor state, and 精力 does not', () => {
        assert.strictEqual(
            wanderStateForVitals(
                BAND_LOW_MAX,
                BAND_HIGH_MIN,
                States.sitIdle,
                0.9,
                false,
                false,
            ),
            States.lie,
        );
        assert.strictEqual(
            wanderStateForVitals(
                BAND_LOW_MAX + 1,
                BAND_MID_MAX,
                States.walkRight,
                0,
                false,
                false,
            ),
            States.sitIdle,
        );
        assert.strictEqual(
            wanderStateForVitals(
                BAND_HIGH_MIN,
                BAND_MID_MAX,
                States.sitIdle,
                0.9,
                false,
                false,
            ),
            States.walkRight,
        );
        assert.strictEqual(
            wanderStateForVitals(
                BAND_HIGH_MIN,
                BAND_HIGH_MIN,
                States.sitIdle,
                0.1,
                false,
                false,
            ),
            States.runRight,
        );
        assert.strictEqual(
            wanderStateForVitals(
                BAND_HIGH_MIN,
                BAND_HIGH_MIN,
                States.walkRight,
                0.1,
                false,
                false,
            ),
            States.runLeft,
        );
        assert.strictEqual(
            wanderStateForVitals(40, 90, States.sitIdle, 0.99, false, false),
            undefined,
        );
        assert.strictEqual(
            wanderStateForVitals(0, 0, States.chase, 0, false, false),
            undefined,
        );

        for (const type of [PetType.blackDog, PetType.puddingDog] as const) {
            const { pet, image } = createDog(type, 'Mood');
            const hello = pet.hello;
            pet.vitals.satiety = 90;
            pet.vitals.affection = 90;
            pet.vitals.energy = 0;
            pet.recoverState({ currentStateEnum: States.sitIdle });
            assert.strictEqual(
                pet.chooseNextState(States.sitIdle),
                States.runRight,
            );
            pet.vitals.energy = 100;
            assert.strictEqual(
                pet.chooseNextState(States.sitIdle),
                States.runRight,
            );
            for (let frame = 0; frame < 55; frame++) {
                pet.nextFrame();
            }
            assert.strictEqual(pet.currentStateEnum, States.runRight);
            assert.ok(image.src.endsWith('_walk_fast_8fps.gif'));

            pet.vitals.satiety = 10;
            pet.vitals.affection = 50;
            pet.recoverState({ currentStateEnum: States.sitIdle });
            for (let frame = 0; frame < 55; frame++) {
                pet.nextFrame();
            }
            assert.strictEqual(pet.currentStateEnum, States.lie);
            assert.ok(image.src.endsWith('_lie_8fps.gif'));
            assert.strictEqual(pet.hello, hello);
        }
    });

    test('ball chase and friend chase keep the run sprite', () => {
        const { pet, image } = createDog(PetType.blackDog, 'Chaser');
        pet.vitals.satiety = 100;
        pet.vitals.affection = 100;
        assert.strictEqual(
            pet.chooseNextState(States.chase),
            States.idleWithBall,
        );

        const canvas = document.createElement('canvas') as HTMLCanvasElement;
        pet.chase(new BallState(10, 10, 0, 0), canvas);
        pet.nextFrame();
        assert.strictEqual(pet.currentStateEnum, States.chase);
        assert.ok(image.src.endsWith('_run_8fps.gif'));
        assert.strictEqual(
            new ChaseState(pet, new BallState(0, 0, 0, 0), canvas).spriteLabel,
            'run',
        );

        const friend = createDog(PetType.puddingDog, 'Friend');
        friend.pet.recoverState({ currentStateEnum: States.runRight });
        pet.makeFriendsWith(friend.pet);
        pet.recoverState({ currentStateEnum: States.sitIdle });
        pet.nextFrame();
        assert.strictEqual(pet.currentStateEnum, States.chaseFriend);
        pet.nextFrame();
        assert.ok(image.src.endsWith('_run_8fps.gif'));
        assert.strictEqual(new ChaseFriendState(pet).spriteLabel, 'run');
        assert.strictEqual(new ChaseCursorState(pet).spriteLabel, 'run');
        assert.strictEqual(friend.pet.hello, PUDDING_HELLO);
    });

    test('focus holds the stand pose, pauses cursor chase, and pays a snack only when fed', () => {
        const { pet, image } = createDog(PetType.blackDog, 'Focus');
        assert.strictEqual(pet.hello, BLACK_HELLO);
        const left = pet.left;
        setPointerClientX(0);
        startFocus(1_000, 0);
        pet.nextFrame();
        assert.strictEqual(pet.currentStateEnum, States.sitIdle);
        assert.ok(image.src.endsWith('_idle_8fps.gif'));
        pet.nextFrame();
        assert.strictEqual(pet.left, left);
        assert.strictEqual(pet.waveInPlace(), false);
        assert.strictEqual(pet.canSwipe, false);

        const canvas = document.createElement('canvas') as HTMLCanvasElement;
        pet.chase(new BallState(10, 10, 0, 0), canvas);
        pet.nextFrame();
        assert.strictEqual(pet.currentStateEnum, States.chase);
        assert.ok(image.src.endsWith('_run_8fps.gif'));

        assert.strictEqual(startFocus(1_000, 0), 'busy');
        assert.strictEqual(cancelFocus(), true);
        assert.strictEqual(hasPendingSnack(), false);
        pet.recoverState({ currentStateEnum: States.sitIdle });
        setPointerClientX(0);
        pet.nextFrame();
        assert.strictEqual(pet.currentStateEnum, States.chaseCursor);

        const messages: Array<{ command: string; text?: string }> = [];
        panel.allPets.reset();
        panel.petPanelApp(
            'https://test.com',
            Theme.none,
            ColorThemeKind.dark,
            PetColor.black,
            PetSize.small,
            PetType.blackDog,
            false,
            true,
            {
                getState: () => undefined,
                setState: () => undefined,
                postMessage: (message) => {
                    messages.push(message);
                },
            },
        );
        const element = panel.allPets.pets[0];
        const dog = element.pet as VitalsPet;
        dog.vitals.satiety = 40;
        const beforeEnergy = dog.vitals.energy;
        const beforeAffection = dog.vitals.affection;
        assert.strictEqual(startFocus(1_000, 0), 'started');
        assert.strictEqual(panel.stepPets(999), false);
        assert.notStrictEqual(element.speech.textContent, FOCUS_LINE);
        assert.strictEqual(panel.stepPets(1_000), true);
        assert.strictEqual(element.speech.textContent, FOCUS_LINE);
        assert.strictEqual(dog.hello, BLACK_HELLO);
        assert.strictEqual(hasPendingSnack(), true);
        assert.strictEqual(dog.vitals.satiety, 40);
        assert.strictEqual(dog.vitals.energy, beforeEnergy);
        assert.strictEqual(dog.vitals.affection, beforeAffection);

        window.dispatchEvent(
            new window.MessageEvent('message', {
                data: { command: 'feed-snack' },
            }),
        );
        assert.strictEqual(dog.vitals.satiety, 40 + SNACK_SATIETY);
        assert.strictEqual(dog.vitals.energy, beforeEnergy);
        assert.strictEqual(dog.vitals.affection, beforeAffection);
        assert.strictEqual(hasPendingSnack(), false);
        window.dispatchEvent(
            new window.MessageEvent('message', {
                data: { command: 'feed-snack' },
            }),
        );
        assert.strictEqual(dog.vitals.satiety, 40 + SNACK_SATIETY);
        assert.ok(messages.some((message) => message.text === '沒有點心'));
        dog.vitals.grantSatiety(1_000);
        assert.strictEqual(dog.vitals.satiety, 100);
    });

    test('a writing pause keeps its line while focus is running', () => {
        const { pet, speech } = createDog(PetType.puddingDog, 'Writer');
        startFocus(60_000, 0);
        pet.nextFrame();
        assert.strictEqual(pet.currentStateEnum, States.sitIdle);
        assert.strictEqual(pet.noticeEditorWriting(), true);
        pet.nextFrame();
        assert.strictEqual(pet.currentStateEnum, States.writingNotice);
        assert.strictEqual(speech.textContent, EDITOR_WRITING_LINE);
    });

    test('focus stands once a running friend stops, and does not chase the cursor', () => {
        const leader = pushPet(PetType.blackDog, PetColor.black, 'Runner', 80);
        const friend = pushPet(
            PetType.puddingDog,
            PetColor.yellow,
            'Partner',
            200,
        );
        leader.pet.makeFriendsWith(friend.pet);
        friend.pet.makeFriendsWith(leader.pet);
        leader.pet.recoverState({ currentStateEnum: States.runRight });
        friend.pet.recoverState({ currentStateEnum: States.runRight });
        setPointerClientX(0);
        const now = 1_000_000;
        startFocus(60_000, now);
        panel.stepPets(now);
        panel.stepPets(now + 1);
        const leaderPet = leader.pet as VitalsPet;
        const friendPet = friend.pet as VitalsPet;
        assert.strictEqual(leaderPet.currentStateEnum, States.sitIdle);
        assert.strictEqual(friendPet.currentStateEnum, States.sitIdle);
        assert.ok(leader.el.src.endsWith('_idle_8fps.gif'));
        assert.ok(friend.el.src.endsWith('_idle_8fps.gif'));
    });

    test('reloading the panel keeps the focus timer and the snack', () => {
        const saved: { state?: PetPanelState } = {};
        const api = {
            getState: () => saved.state,
            setState: (state: PetPanelState) => {
                saved.state = state;
            },
            postMessage: () => undefined,
        };
        panel.allPets.reset();
        panel.petPanelApp(
            'https://test.com',
            Theme.none,
            ColorThemeKind.dark,
            PetColor.black,
            PetSize.small,
            PetType.blackDog,
            false,
            true,
            api,
        );
        window.dispatchEvent(
            new window.MessageEvent('message', {
                data: { command: 'start-focus', durationMs: 5_000 },
            }),
        );
        const endsAt = saved.state?.focusEndsAt ?? 0;
        assert.ok(endsAt > Date.now());
        panel.allPets.reset();
        resetDyberSession();
        panel.petPanelApp(
            'https://test.com',
            Theme.none,
            ColorThemeKind.dark,
            PetColor.black,
            PetSize.small,
            PetType.blackDog,
            false,
            true,
            api,
        );
        assert.strictEqual(isFocusRunning(), true);
        assert.strictEqual(panel.stepPets(endsAt - 1), false);
        assert.strictEqual(panel.stepPets(endsAt), true);
        assert.strictEqual(hasPendingSnack(), true);
        panel.saveState(api);
        panel.allPets.reset();
        resetDyberSession();
        panel.petPanelApp(
            'https://test.com',
            Theme.none,
            ColorThemeKind.dark,
            PetColor.black,
            PetSize.small,
            PetType.blackDog,
            false,
            true,
            api,
        );
        assert.strictEqual(isFocusRunning(), false);
        assert.strictEqual(hasPendingSnack(), true);
    });

    test('sound stays off until the user turns it on and names a file', () => {
        assert.strictEqual(soundFor('feed'), undefined);
        assert.strictEqual(soundFor('focus'), undefined);
        applySoundSettings({
            enabled: false,
            volume: 100,
            feedUrl: 'https://example.com/feed.wav',
            focusUrl: 'https://example.com/focus.wav',
        });
        assert.strictEqual(soundFor('feed'), undefined);
        applySoundSettings({
            enabled: true,
            volume: 40,
            feedUrl: 'https://example.com/feed.wav',
            focusUrl: '',
        });
        assert.deepStrictEqual(soundFor('feed'), {
            url: 'https://example.com/feed.wav',
            volume: 0.4,
        });
        assert.strictEqual(soundFor('focus'), undefined);
        applySoundSettings({
            enabled: true,
            volume: 250,
            feedUrl: 'https://example.com/feed.wav',
            focusUrl: 'https://example.com/focus.wav',
        });
        assert.strictEqual(soundFor('focus')?.volume, 1);
    });

    test('the follow line uses the pets already on the panel', () => {
        setPointerClientX(undefined);
        const leader = pushPet(PetType.blackDog, PetColor.black, 'Leader', 200);
        const follower = pushPet(PetType.cat, PetColor.brown, 'Second', 20);
        assert.ok(leader.pet instanceof BlackDog);
        assert.ok(follower.pet instanceof Cat);
        setFollowQueue(true);
        panel.stepPets();
        const leaderPet = leader.pet as VitalsPet;
        assert.strictEqual(leaderPet.currentStateEnum, States.sitIdle);
        assert.strictEqual(follower.pet.left, 200 - 8 - 40);
        assert.ok(follower.el.src.endsWith('brown_idle_8fps.gif'));

        const friend = pushPet(
            PetType.puddingDog,
            PetColor.yellow,
            'Buddy',
            300,
        );
        (friend.pet as VitalsPet).recoverState({
            currentStateEnum: States.runRight,
        });
        leaderPet.makeFriendsWith(friend.pet);
        panel.stepPets();
        assert.notStrictEqual(leaderPet.currentStateEnum, States.chaseFriend);

        setFollowQueue(false);
        setPointerClientX(undefined);
        panel.stepPets();
        assert.strictEqual(leaderPet.currentStateEnum, States.chaseFriend);
        panel.stepPets();
        assert.ok(leader.el.src.endsWith('_run_8fps.gif'));
        assert.strictEqual((friend.pet as PuddingDog).hello, PUDDING_HELLO);
    });
});
