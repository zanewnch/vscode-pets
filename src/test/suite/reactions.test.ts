import * as assert from 'assert';
import * as path from 'path';
import { readFileSync } from 'fs';
import * as vscode from 'vscode';
import {
    ColorThemeKind,
    PetColor,
    PetSize,
    PetType,
    Theme,
    WebviewMessage,
} from '../../common/types';
import {
    BUBBLE_MS,
    classifyTaskGroup,
    durationMs,
    focusDeliveryTarget,
    focusFeedTarget,
    focusResume,
    focusRewardAudience,
    focusStartDecision,
    focusSurfaceAction,
    focusTreatClaim,
    LINE_FAIL,
    LINE_FED,
    LINE_FOCUS_DONE,
    LINE_SUCCESS,
    LINE_TEST,
    fixedReactionLine,
    localReactionMessage,
    normalizeReminder,
    reactionForTask,
    reactionForTestResults,
    reminderMessage,
    shellLooksLikeTest,
    SingleTimer,
    RunTracker,
    TREAT_SATIETY,
} from '../../common/reactions';
import { BasePetType } from '../../panel/basepettype';
import {
    BallState,
    PetPanelState,
    States,
    setPointerClientX,
} from '../../panel/states';
import * as pets from '../../panel/pets';
import { BlackDog } from '../../panel/pets/blackdog';
import { Cat } from '../../panel/pets/cat';
import { PuddingDog } from '../../panel/pets/puddingdog';
import {
    ENERGY_MS_PER_POINT,
    PetVitals,
    VITAL_START,
    VitalsPet,
} from '../../panel/vitals';
import * as panel from '../../panel/main';

function mockPanelWindow() {
    const html = `<!DOCTYPE html><html><body>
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
    const window = new jsdom.JSDOM(html).window;
    global.document = window.document;
    global.window = window;
    window.console = global.console;
}

const BLACK_HELLO = 'Woof! Exclusive companion for Zane and Luna! 🐾';
const PUDDING_HELLO = 'Purin~ Exclusive companion for Zane and Luna! 🍮';
const SECRET = 'C:/secret/notes.ts';
const ERROR_TEXT = 'Error: expected 1 to equal 2 token=abc';

function createPet(type: PetType, color: PetColor, name: string) {
    const image = document.createElement('img');
    const speech = document.createElement('div');
    const pet = pets.createPet(
        type,
        image,
        document.createElement('div'),
        speech,
        PetSize.small,
        40,
        0,
        `media/${type}/${color}`,
        0,
        name,
    );
    assert.ok(pet instanceof BasePetType);
    return { pet, image, speech };
}

function asDog(pet: BasePetType): VitalsPet {
    assert.ok(pet instanceof VitalsPet);
    return pet;
}

class MockState {
    sent: WebviewMessage[] = [];
    getState() {
        return undefined;
    }
    setState() {
        return undefined;
    }
    postMessage(message: WebviewMessage) {
        this.sent.push(message);
    }
}

class SavedState {
    sent: WebviewMessage[] = [];
    saved: PetPanelState | undefined;
    getState() {
        return this.saved;
    }
    setState(state: PetPanelState) {
        this.saved = state;
    }
    postMessage(message: WebviewMessage) {
        this.sent.push(message);
    }
}

suite('Local reactions', () => {
    test('program lines are fixed, and a failure carries no path or error', () => {
        const leaked = `${SECRET} ${ERROR_TEXT}`;
        const counts = reactionForTestResults([
            {
                completedAt: 5,
                output: leaked,
                results: [
                    {
                        label: 'adds numbers',
                        uri: SECRET,
                        taskStates: [
                            {
                                state: 4,
                                messages: [{ message: ERROR_TEXT }],
                            },
                        ],
                        children: [
                            {
                                label: leaked,
                                taskStates: [{ state: 6, messages: [leaked] }],
                            },
                        ],
                    },
                ],
            },
        ]);
        assert.strictEqual(counts, 'fail');
        const message = localReactionMessage(counts);
        const encoded = JSON.stringify(message);
        assert.deepStrictEqual(message, {
            command: 'local-reaction',
            reaction: 'fail',
        });
        assert.strictEqual(encoded.includes(SECRET), false);
        assert.strictEqual(encoded.includes('token'), false);
        assert.strictEqual(encoded.includes('expected'), false);
        assert.strictEqual(localReactionMessage(leaked), undefined);
        assert.strictEqual(fixedReactionLine(message?.reaction), LINE_FAIL);

        assert.strictEqual(
            reactionForTestResults([
                {
                    results: [
                        {
                            label: SECRET,
                            taskStates: [{ state: 2 }],
                        },
                    ],
                },
            ]),
            'test',
        );
        assert.strictEqual(
            reactionForTestResults([
                {
                    results: [
                        {
                            label: SECRET,
                            taskStates: [{ state: 3 }],
                        },
                    ],
                },
            ]),
            'success',
        );
        assert.strictEqual(
            localReactionMessage('success')?.reaction,
            'success',
        );
        assert.strictEqual(fixedReactionLine('success'), LINE_SUCCESS);
        assert.strictEqual(fixedReactionLine('test'), LINE_TEST);
    });

    test('tasks and shell commands choose a line without returning the command', () => {
        const runs = new RunTracker();
        const first = {};
        const second = {};
        const stray = {};
        assert.strictEqual(runs.begin(first), 'test');
        assert.strictEqual(runs.begin(second), 'test');
        runs.noteExit(first, 1);
        assert.strictEqual(runs.finish(first), undefined);
        runs.noteExit(second, 0);
        assert.strictEqual(runs.finish(second), 'fail');
        runs.noteExit(stray, 0);
        assert.strictEqual(runs.finish(stray), undefined);

        const flaky = {};
        runs.begin(flaky);
        runs.noteExit(flaky, 1);
        runs.noteExit(flaky, 0);
        assert.strictEqual(runs.finish(flaky), 'fail');

        const cancelled = {};
        assert.strictEqual(runs.begin(cancelled), 'test');
        runs.noteExit(cancelled, undefined);
        assert.strictEqual(runs.finish(cancelled), 'clear');

        const passed = {};
        runs.begin(passed);
        runs.noteExit(passed, 0);
        assert.strictEqual(runs.finish(passed), 'success');
        assert.strictEqual(localReactionMessage('clear')?.reaction, 'clear');
        assert.strictEqual(fixedReactionLine('clear'), undefined);

        assert.strictEqual(
            reactionForTask({
                group: 'build',
                background: false,
                phase: 'process-end',
                exitCode: 0,
            }),
            'success',
        );
        assert.strictEqual(
            reactionForTask({
                group: 'build',
                background: true,
                phase: 'process-end',
                exitCode: 1,
            }),
            undefined,
        );
        assert.strictEqual(classifyTaskGroup(undefined, 'test', 'npm'), 'test');
        assert.strictEqual(classifyTaskGroup('build', 'watch', 'npm'), 'build');
        assert.strictEqual(
            reactionForTask({
                group: 'other',
                background: false,
                phase: 'process-end',
                exitCode: 1,
            }),
            undefined,
        );

        const command = `npm test -- ${SECRET}`;
        assert.strictEqual(shellLooksLikeTest(command), true);
        assert.strictEqual(shellLooksLikeTest('npm install'), false);
        assert.strictEqual(shellLooksLikeTest('npm run test:unit'), true);
        const shown = localReactionMessage('fail');
        assert.strictEqual(JSON.stringify(shown).includes(SECRET), false);
        assert.strictEqual(JSON.stringify(shown).includes('npm'), false);
    });

    test('a reminder keeps the user sentence, and focus has one timer', () => {
        assert.strictEqual(normalizeReminder('  喝水  '), '喝水');
        assert.strictEqual(normalizeReminder('   '), undefined);
        assert.deepStrictEqual(reminderMessage(`  ${SECRET}  `), {
            command: 'reminder',
            text: SECRET,
        });
        assert.strictEqual(reminderMessage(''), undefined);
        assert.strictEqual(durationMs(1), 60_000);
        assert.strictEqual(durationMs(2), undefined);
        assert.strictEqual(BUBBLE_MS, 3000);

        const timer = new SingleTimer();
        assert.strictEqual(timer.start(), true);
        assert.strictEqual(timer.start(), false);
        assert.strictEqual(timer.running, true);
        assert.strictEqual(timer.complete(), true);
        assert.strictEqual(timer.complete(), false);
        assert.strictEqual(timer.cancel(), false);
        assert.strictEqual(timer.start(), true);
        assert.strictEqual(timer.cancel(), true);
        assert.strictEqual(focusResume(1_000, 400, false), 'resume');
        assert.strictEqual(focusResume(400, 400, false), 'complete');
        assert.strictEqual(focusResume(undefined, 400, true), 'release');
        assert.strictEqual(focusResume(undefined, 400, false), 'idle');
        assert.strictEqual(focusRewardAudience(undefined, 'explorer'), 'pin');
        assert.strictEqual(
            focusRewardAudience('explorer', 'explorer'),
            'retry',
        );
        assert.strictEqual(focusRewardAudience('explorer', 'panel'), 'ignore');
        assert.strictEqual(
            focusSurfaceAction('resume', 'panel', 'explorer', true),
            'release',
        );
        assert.strictEqual(
            focusSurfaceAction('complete', 'panel', 'explorer', false),
            'reward',
        );
        assert.strictEqual(
            focusSurfaceAction('release', undefined, 'explorer', false),
            'release',
        );
        assert.strictEqual(
            focusSurfaceAction('idle', undefined, 'panel', false),
            'ignore',
        );
        assert.strictEqual(
            focusDeliveryTarget('panel', ['explorer']),
            'explorer',
        );
        assert.strictEqual(
            focusDeliveryTarget('panel', ['panel', 'explorer']),
            'panel',
        );
        assert.strictEqual(focusDeliveryTarget(undefined, []), undefined);
        assert.deepStrictEqual(
            focusFeedTarget('panel', 4, 0, 0, ['explorer']),
            { action: 'move', surface: 'explorer' },
        );
        assert.deepStrictEqual(
            focusFeedTarget('panel', 4, 0, 4, ['explorer']),
            {
                action: 'wait',
            },
        );
        assert.deepStrictEqual(
            focusFeedTarget('panel', 4, 4, 0, ['explorer']),
            {
                action: 'wait',
            },
        );
        assert.deepStrictEqual(
            focusFeedTarget(undefined, 0, 0, 0, ['explorer']),
            { action: 'feed', surface: 'explorer' },
        );
        assert.strictEqual(
            focusTreatClaim(undefined, 'panel', false, false),
            'ignore',
        );
        assert.strictEqual(
            focusTreatClaim(undefined, 'panel', true, false),
            'adopt',
        );
        assert.strictEqual(
            focusTreatClaim('explorer', 'panel', true, false),
            'forget',
        );
        assert.strictEqual(
            focusTreatClaim('panel', 'panel', true, true),
            'forget',
        );
        assert.strictEqual(
            focusStartDecision(true, undefined, 400, false),
            'running',
        );
        assert.strictEqual(
            focusStartDecision(false, 800, 400, false),
            'running',
        );
        assert.strictEqual(focusStartDecision(false, 0, 400, false), 'deliver');
        assert.strictEqual(focusStartDecision(false, 0, 400, true), 'start');
    });

    test('focus spends 精力 and a treat raises only 飽食', () => {
        const vitals = new PetVitals(0);
        vitals.advance(0, 'focus', ENERGY_MS_PER_POINT);
        assert.strictEqual(vitals.energy, VITAL_START - 1);
        assert.strictEqual(vitals.satiety, VITAL_START);
        assert.strictEqual(vitals.affection, VITAL_START);
        vitals.grantSatiety(TREAT_SATIETY);
        assert.strictEqual(vitals.satiety, VITAL_START + TREAT_SATIETY);
        assert.strictEqual(vitals.energy, VITAL_START - 1);
        assert.strictEqual(vitals.affection, VITAL_START);
        const loaded = new PetVitals(0);
        loaded.restore(vitals.snapshot(), 0);
        assert.strictEqual(loaded.energy, VITAL_START - 1);
        assert.strictEqual(loaded.satiety, VITAL_START + TREAT_SATIETY);
    });
});

suite('Dog reactions', () => {
    suiteSetup(() => {
        mockPanelWindow();
    });

    teardown(() => {
        setPointerClientX(undefined);
        panel.allPets.reset();
    });

    test('test, success, and fail bubbles stay on the two dogs', () => {
        const black = createPet(PetType.blackDog, PetColor.black, 'Zane');
        const pudding = createPet(PetType.puddingDog, PetColor.yellow, 'Luna');
        const cat = createPet(PetType.cat, PetColor.brown, 'Jerry');
        assert.ok(black.pet instanceof BlackDog);
        assert.ok(pudding.pet instanceof PuddingDog);
        assert.ok(cat.pet instanceof Cat);
        black.pet.recoverState({ currentStateEnum: States.walkRight });
        const wandering = black.pet.currentState;

        assert.strictEqual(black.pet.showLocalReaction('test'), true);
        assert.strictEqual(black.speech.textContent, LINE_TEST);
        assert.strictEqual(black.speech.style.display, 'block');
        assert.strictEqual(black.pet.currentState, wandering);
        assert.strictEqual(black.pet.hello, BLACK_HELLO);

        assert.strictEqual(
            black.pet.showLocalReaction(`${SECRET} ${ERROR_TEXT}`),
            false,
        );
        assert.strictEqual(black.speech.textContent, LINE_TEST);
        assert.strictEqual(black.speech.textContent?.includes(SECRET), false);

        assert.strictEqual(pudding.pet.showLocalReaction('fail'), true);
        assert.strictEqual(pudding.speech.textContent, LINE_FAIL);
        assert.strictEqual(pudding.speech.childElementCount, 0);
        assert.strictEqual(pudding.pet.hello, PUDDING_HELLO);

        assert.strictEqual(cat.pet.showLocalReaction('fail'), false);
        assert.notStrictEqual(cat.speech.textContent, LINE_FAIL);

        assert.strictEqual(black.pet.showLocalReaction('success'), true);
        assert.strictEqual(black.speech.textContent, LINE_SUCCESS);
        assert.strictEqual(asDog(black.pet).vitals.satiety, VITAL_START);
        assert.strictEqual(asDog(black.pet).vitals.affection, VITAL_START);

        assert.strictEqual(black.pet.showLocalReaction('clear'), true);
        assert.strictEqual(black.speech.textContent, LINE_SUCCESS);
        assert.strictEqual(black.speech.style.display, 'block');
        assert.strictEqual(black.pet.showLocalReaction('test'), true);
        assert.strictEqual(black.pet.showLocalReaction('clear'), true);
        assert.strictEqual(black.speech.style.display, 'none');
        assert.strictEqual(cat.pet.showLocalReaction('clear'), false);
    });

    test('a reminder shows the typed sentence and nothing else', () => {
        const { pet, speech } = createPet(
            PetType.puddingDog,
            PetColor.yellow,
            'Purin',
        );
        assert.strictEqual(pet.showReminder('  喝水  '), true);
        assert.strictEqual(speech.textContent, '喝水');
        assert.strictEqual(speech.childElementCount, 0);
        const markup = `<img src="${SECRET}">`;
        assert.strictEqual(pet.showReminder(markup), true);
        assert.strictEqual(speech.textContent, markup);
        assert.strictEqual(speech.childElementCount, 0);
        assert.strictEqual(pet.showReminder('   '), false);
        assert.strictEqual(pet.hello, PUDDING_HELLO);
    });

    test('focus holds the idle pose, then one treat can be fed', () => {
        const black = createPet(PetType.blackDog, PetColor.black, 'Kuro');
        const pudding = createPet(
            PetType.puddingDog,
            PetColor.yellow,
            'Caramel',
        );
        const cat = createPet(PetType.cat, PetColor.brown, 'Jerry');
        black.pet.recoverState({ currentStateEnum: States.walkRight });
        pudding.pet.recoverState({ currentStateEnum: States.runLeft });
        const left = black.pet.left;
        assert.strictEqual(black.pet.beginFocus(), true);
        assert.strictEqual(pudding.pet.beginFocus(), true);
        assert.strictEqual(cat.pet.beginFocus(), false);
        assert.strictEqual(black.pet.currentStateEnum, States.focus);
        assert.ok(black.image.src.endsWith('black_idle_8fps.gif'));
        assert.strictEqual(black.pet.canSwipe, false);
        black.pet.swipe();
        assert.strictEqual(black.pet.currentStateEnum, States.focus);
        assert.notStrictEqual(black.speech.textContent, '❤️');

        setPointerClientX(black.pet.left + 180);
        for (let frame = 0; frame < 5; frame++) {
            black.pet.nextFrame();
        }
        assert.strictEqual(black.pet.currentStateEnum, States.focus);
        assert.strictEqual(black.pet.left, left);
        assert.strictEqual(black.pet.hello, BLACK_HELLO);

        assert.strictEqual(cat.pet.currentStateEnum === States.focus, false);

        let treatGiven = false;
        for (const pet of [black.pet, pudding.pet, cat.pet]) {
            if (!pet.endFocus(true)) {
                continue;
            }
            if (!treatGiven) {
                treatGiven = pet.giveTreat();
            }
        }
        assert.strictEqual(treatGiven, true);
        assert.strictEqual(black.speech.textContent, LINE_FOCUS_DONE);
        assert.strictEqual(pudding.speech.textContent, LINE_FOCUS_DONE);
        assert.strictEqual(black.pet.pendingTreats, 1);
        assert.strictEqual(pudding.pet.pendingTreats, 0);
        assert.strictEqual(asDog(black.pet).vitals.satiety, VITAL_START);
        assert.strictEqual(asDog(black.pet).vitals.affection, VITAL_START);
        assert.strictEqual(black.pet.currentStateEnum, States.walkRight);

        assert.strictEqual(black.pet.feedTreat(), true);
        assert.strictEqual(black.speech.textContent, LINE_FED);
        assert.strictEqual(
            asDog(black.pet).vitals.satiety,
            VITAL_START + TREAT_SATIETY,
        );
        assert.strictEqual(asDog(black.pet).vitals.affection, VITAL_START);
        assert.strictEqual(black.pet.pendingTreats, 0);
        assert.strictEqual(black.pet.feedTreat(), false);
        assert.strictEqual(cat.pet.feedTreat(), false);

        const saved = black.pet.getState();
        black.pet.giveTreat();
        const withTreat = black.pet.getState();
        const restored = createPet(PetType.blackDog, PetColor.black, 'Mochi');
        restored.pet.recoverState(withTreat);
        assert.strictEqual(restored.pet.pendingTreats, 1);
        assert.notStrictEqual(saved.currentStateEnum, States.focus);
        assert.strictEqual(restored.pet.hello, BLACK_HELLO);
    });

    test('cancelling focus leaves no treat and no completion line', () => {
        const { pet, speech, image } = createPet(
            PetType.blackDog,
            PetColor.black,
            'Shadow',
        );
        pet.recoverState({ currentStateEnum: States.lie });
        pet.beginFocus();
        assert.ok(image.src.endsWith('black_idle_8fps.gif'));
        assert.strictEqual(pet.endFocus(false), true);
        assert.strictEqual(pet.pendingTreats, 0);
        assert.notStrictEqual(speech.textContent, LINE_FOCUS_DONE);
        assert.strictEqual(pet.currentStateEnum, States.lie);
        assert.strictEqual(asDog(pet).vitals.satiety, VITAL_START);
        assert.strictEqual(pet.endFocus(true), false);
    });

    test('a ball still wins, then the same focus pose returns', () => {
        const { pet, image } = createPet(
            PetType.blackDog,
            PetColor.black,
            'Zane',
        );
        image.width = 40;
        pet.recoverState({ currentStateEnum: States.walkRight });
        pet.beginFocus();
        const canvas = document.createElement('canvas');
        canvas.height = 100;
        pet.chase(new BallState(pet.left + pet.speed / 2, 100, 0, 0), canvas);
        assert.strictEqual(pet.currentStateEnum, States.chase);
        pet.nextFrame();
        assert.strictEqual(pet.currentStateEnum, States.focus);
        assert.ok(pet.canChase);
        const left = pet.left;
        pet.nextFrame();
        assert.strictEqual(pet.left, left);
    });

    test('a running friend is chased, then focus resumes', () => {
        const chaser = createPet(PetType.puddingDog, PetColor.yellow, 'Luna');
        const friend = createPet(PetType.blackDog, PetColor.black, 'Zane');
        chaser.pet.recoverState({ currentStateEnum: States.walkRight });
        friend.pet.recoverState({ currentStateEnum: States.runRight });
        chaser.pet.beginFocus();
        assert.ok(chaser.pet.makeFriendsWith(friend.pet));
        chaser.pet.nextFrame();
        assert.strictEqual(chaser.pet.currentStateEnum, States.chaseFriend);
        friend.pet.recoverState({ currentStateEnum: States.sitIdle });
        chaser.pet.nextFrame();
        assert.strictEqual(chaser.pet.currentStateEnum, States.focus);
        chaser.pet.endFocus(false);
        assert.strictEqual(chaser.pet.currentStateEnum, States.walkRight);
        assert.strictEqual(chaser.pet.pendingTreats, 0);
    });

    test('cursor chase pauses for focus and continues afterwards', () => {
        const { pet, image } = createPet(
            PetType.blackDog,
            PetColor.black,
            'Mochi',
        );
        pet.recoverState({ currentStateEnum: States.walkRight });
        setPointerClientX(pet.left + 200);
        pet.nextFrame();
        assert.strictEqual(pet.currentStateEnum, States.chaseCursor);
        const left = pet.left;
        pet.beginFocus();
        assert.strictEqual(pet.currentStateEnum, States.focus);
        assert.ok(image.src.endsWith('black_idle_8fps.gif'));
        pet.nextFrame();
        assert.strictEqual(pet.left, left);
        pet.endFocus(false);
        assert.strictEqual(pet.currentStateEnum, States.chaseCursor);
        pet.nextFrame();
        assert.ok(pet.left > left);
        assert.ok(image.src.endsWith('black_run_8fps.gif'));
    });

    test('the panel shows only the fixed failure line and the typed reminder', () => {
        const state = new MockState();
        panel.allPets.reset();
        panel.petPanelApp(
            'https://test.com',
            Theme.none,
            ColorThemeKind.dark,
            PetColor.black,
            PetSize.medium,
            PetType.blackDog,
            false,
            false,
            state,
        );
        const cat = createPet(PetType.cat, PetColor.brown, 'Jerry');
        panel.allPets.push(
            new pets.PetElement(
                cat.image,
                document.createElement('div'),
                cat.speech,
                cat.pet,
                PetColor.brown,
                PetType.cat,
            ),
        );
        window.dispatchEvent(
            new window.MessageEvent('message', {
                data: {
                    command: 'local-reaction',
                    reaction: 'fail',
                    text: `${SECRET} ${ERROR_TEXT}`,
                },
            }),
        );
        const dog = panel.allPets.pets.find(
            (pet) => pet.type === PetType.blackDog,
        );
        assert.ok(dog);
        const dogPet = dog.pet;
        assert.ok(dogPet instanceof VitalsPet);
        assert.strictEqual(dog.speech.textContent, LINE_FAIL);
        assert.strictEqual(dog.speech.textContent?.includes(SECRET), false);
        assert.strictEqual(dog.speech.textContent?.includes('token'), false);
        assert.notStrictEqual(cat.speech.textContent, LINE_FAIL);
        assert.strictEqual(dogPet.hello, BLACK_HELLO);

        window.dispatchEvent(
            new window.MessageEvent('message', {
                data: { command: 'reminder', text: '喝水' },
            }),
        );
        assert.strictEqual(dog.speech.textContent, '喝水');

        window.dispatchEvent(
            new window.MessageEvent('message', {
                data: { command: 'focus-start' },
            }),
        );
        assert.strictEqual(dogPet.currentStateEnum, States.focus);
        window.dispatchEvent(
            new window.MessageEvent('message', {
                data: { command: 'focus-complete' },
            }),
        );
        assert.strictEqual(dog.speech.textContent, LINE_FOCUS_DONE);
        assert.strictEqual(dogPet.pendingTreats, 1);
        window.dispatchEvent(
            new window.MessageEvent('message', {
                data: { command: 'feed-treat' },
            }),
        );
        assert.strictEqual(dog.speech.textContent, LINE_FED);
        assert.strictEqual(dogPet.vitals.satiety, VITAL_START + TREAT_SATIETY);
        assert.strictEqual(dogPet.vitals.affection, VITAL_START);
        window.dispatchEvent(
            new window.MessageEvent('message', {
                data: { command: 'feed-treat' },
            }),
        );
        assert.ok(
            state.sent.some(
                (message) =>
                    message.command === 'info' && message.text === '還沒有點心',
            ),
        );
        assert.ok(
            state.sent.some((message) => message.command === 'panel-ready'),
        );
    });

    test('a reloaded panel is still in focus and can finish it', () => {
        const state = new SavedState();
        panel.allPets.reset();
        panel.petPanelApp(
            'https://test.com',
            Theme.none,
            ColorThemeKind.dark,
            PetColor.black,
            PetSize.medium,
            PetType.blackDog,
            false,
            false,
            state,
        );
        window.dispatchEvent(
            new window.MessageEvent('message', {
                data: { command: 'focus-start' },
            }),
        );
        assert.strictEqual(state.saved?.focusPose, true);
        panel.allPets.reset();
        panel.petPanelApp(
            'https://test.com',
            Theme.none,
            ColorThemeKind.dark,
            PetColor.black,
            PetSize.medium,
            PetType.blackDog,
            false,
            false,
            state,
        );
        const dog = panel.allPets.pets.find(
            (pet) => pet.type === PetType.blackDog,
        );
        assert.ok(dog);
        const dogPet = dog.pet;
        assert.ok(dogPet instanceof VitalsPet);
        assert.strictEqual(dogPet.currentStateEnum, States.focus);
        window.dispatchEvent(
            new window.MessageEvent('message', {
                data: { command: 'focus-complete' },
            }),
        );
        assert.strictEqual(dog.speech.textContent, LINE_FOCUS_DONE);
        assert.strictEqual(dogPet.pendingTreats, 1);
        assert.strictEqual(state.saved?.focusPose, false);
    });

    test('a lost focus pose still says 專注完成 and keeps one treat', () => {
        const state = new MockState();
        panel.allPets.reset();
        panel.petPanelApp(
            'https://test.com',
            Theme.none,
            ColorThemeKind.dark,
            PetColor.black,
            PetSize.medium,
            PetType.blackDog,
            false,
            false,
            state,
        );
        const pudding = createPet(PetType.puddingDog, PetColor.yellow, 'Luna');
        const cat = createPet(PetType.cat, PetColor.brown, 'Jerry');
        panel.allPets.push(
            new pets.PetElement(
                pudding.image,
                document.createElement('div'),
                pudding.speech,
                pudding.pet,
                PetColor.yellow,
                PetType.puddingDog,
            ),
        );
        panel.allPets.push(
            new pets.PetElement(
                cat.image,
                document.createElement('div'),
                cat.speech,
                cat.pet,
                PetColor.brown,
                PetType.cat,
            ),
        );
        window.dispatchEvent(
            new window.MessageEvent('message', {
                data: { command: 'focus-complete' },
            }),
        );
        const dog = panel.allPets.pets.find(
            (pet) => pet.type === PetType.blackDog,
        );
        assert.ok(dog);
        const dogPet = dog.pet;
        assert.ok(dogPet instanceof VitalsPet);
        assert.ok(pudding.pet instanceof VitalsPet);
        assert.strictEqual(dog.speech.textContent, LINE_FOCUS_DONE);
        assert.strictEqual(pudding.speech.textContent, LINE_FOCUS_DONE);
        assert.notStrictEqual(cat.speech.textContent, LINE_FOCUS_DONE);
        assert.strictEqual(dogPet.pendingTreats, 1);
        assert.strictEqual(pudding.pet.pendingTreats, 0);
        assert.strictEqual(dogPet.vitals.satiety, VITAL_START);
    });

    test('the same focus completion does not give a second treat', () => {
        const state = new MockState();
        panel.allPets.reset();
        panel.petPanelApp(
            'https://test.com',
            Theme.none,
            ColorThemeKind.dark,
            PetColor.black,
            PetSize.medium,
            PetType.blackDog,
            false,
            false,
            state,
        );
        window.dispatchEvent(
            new window.MessageEvent('message', {
                data: { command: 'focus-complete', text: '4' },
            }),
        );
        const dog = panel.allPets.pets.find(
            (pet) => pet.type === PetType.blackDog,
        );
        assert.ok(dog);
        const dogPet = dog.pet;
        assert.ok(dogPet instanceof VitalsPet);
        assert.strictEqual(dogPet.pendingTreats, 1);
        window.dispatchEvent(
            new window.MessageEvent('message', {
                data: { command: 'focus-complete', text: '4' },
            }),
        );
        assert.strictEqual(dogPet.pendingTreats, 1);
        assert.strictEqual(dog.speech.textContent, LINE_FOCUS_DONE);
        assert.ok(
            state.sent.some(
                (message) =>
                    message.command === 'panel-ready' &&
                    message.text === '0:0:0',
            ),
        );
        assert.strictEqual(
            state.sent.filter(
                (message) =>
                    message.command === 'focus-rewarded' &&
                    message.text === '4:1',
            ).length,
            2,
        );
    });

    test('forget-reward drops an unfed snack', () => {
        const state = new MockState();
        panel.allPets.reset();
        panel.petPanelApp(
            'https://test.com',
            Theme.none,
            ColorThemeKind.dark,
            PetColor.black,
            PetSize.medium,
            PetType.blackDog,
            false,
            false,
            state,
        );
        window.dispatchEvent(
            new window.MessageEvent('message', {
                data: { command: 'focus-complete', text: '4' },
            }),
        );
        const dog = panel.allPets.pets.find(
            (pet) => pet.type === PetType.blackDog,
        );
        assert.ok(dog);
        const dogPet = dog.pet;
        assert.ok(dogPet instanceof VitalsPet);
        assert.strictEqual(dogPet.pendingTreats, 1);
        window.dispatchEvent(
            new window.MessageEvent('message', {
                data: { command: 'forget-reward', text: '4' },
            }),
        );
        assert.strictEqual(dogPet.pendingTreats, 0);
        assert.strictEqual(dogPet.vitals.satiety, VITAL_START);
        window.dispatchEvent(
            new window.MessageEvent('message', {
                data: { command: 'focus-complete', text: '4' },
            }),
        );
        assert.strictEqual(dogPet.pendingTreats, 0);
    });

    test('feed-held-treat eats a snack saved on another view', () => {
        const state = new MockState();
        panel.allPets.reset();
        panel.petPanelApp(
            'https://test.com',
            Theme.none,
            ColorThemeKind.dark,
            PetColor.black,
            PetSize.medium,
            PetType.blackDog,
            false,
            false,
            state,
        );
        const dog = panel.allPets.pets.find(
            (pet) => pet.type === PetType.blackDog,
        );
        assert.ok(dog);
        const dogPet = dog.pet;
        assert.ok(dogPet instanceof VitalsPet);
        window.dispatchEvent(
            new window.MessageEvent('message', {
                data: { command: 'feed-held-treat', text: '4' },
            }),
        );
        assert.strictEqual(dog.speech.textContent, LINE_FED);
        assert.strictEqual(dogPet.pendingTreats, 0);
        assert.strictEqual(dogPet.vitals.satiety, VITAL_START + TREAT_SATIETY);
        assert.ok(
            state.sent.some(
                (message) =>
                    message.command === 'treat-fed' && message.text === '4',
            ),
        );
        window.dispatchEvent(
            new window.MessageEvent('message', {
                data: { command: 'feed-held-treat', text: '4' },
            }),
        );
        assert.strictEqual(dogPet.pendingTreats, 0);
        assert.strictEqual(dogPet.vitals.satiety, VITAL_START + TREAT_SATIETY);
        assert.ok(
            state.sent.some(
                (message) =>
                    message.command === 'info' && message.text === '還沒有點心',
            ),
        );
        window.dispatchEvent(
            new window.MessageEvent('message', {
                data: { command: 'focus-complete', text: '4' },
            }),
        );
        assert.strictEqual(dogPet.pendingTreats, 0);
        assert.strictEqual(dogPet.vitals.satiety, VITAL_START + TREAT_SATIETY);
    });

    test('a dropped copy can still take the held snack', () => {
        const state = new MockState();
        panel.allPets.reset();
        panel.petPanelApp(
            'https://test.com',
            Theme.none,
            ColorThemeKind.dark,
            PetColor.black,
            PetSize.medium,
            PetType.blackDog,
            false,
            false,
            state,
        );
        window.dispatchEvent(
            new window.MessageEvent('message', {
                data: { command: 'focus-complete', text: '4' },
            }),
        );
        window.dispatchEvent(
            new window.MessageEvent('message', {
                data: { command: 'forget-reward', text: '4' },
            }),
        );
        const dog = panel.allPets.pets.find(
            (pet) => pet.type === PetType.blackDog,
        );
        assert.ok(dog);
        const dogPet = dog.pet;
        assert.ok(dogPet instanceof VitalsPet);
        assert.strictEqual(dogPet.pendingTreats, 0);
        window.dispatchEvent(
            new window.MessageEvent('message', {
                data: { command: 'feed-held-treat', text: '4' },
            }),
        );
        assert.strictEqual(dog.speech.textContent, LINE_FED);
        assert.strictEqual(dogPet.pendingTreats, 0);
        assert.strictEqual(dogPet.vitals.satiety, VITAL_START + TREAT_SATIETY);
        assert.ok(
            state.sent.some(
                (message) =>
                    message.command === 'treat-fed' && message.text === '4',
            ),
        );
    });

    test('a handoff is acknowledged while an older snack remains', () => {
        const state = new MockState();
        panel.allPets.reset();
        panel.petPanelApp(
            'https://test.com',
            Theme.none,
            ColorThemeKind.dark,
            PetColor.black,
            PetSize.medium,
            PetType.blackDog,
            false,
            false,
            state,
        );
        window.dispatchEvent(
            new window.MessageEvent('message', {
                data: { command: 'focus-complete', text: '3' },
            }),
        );
        window.dispatchEvent(
            new window.MessageEvent('message', {
                data: { command: 'focus-complete', text: '4' },
            }),
        );
        const dog = panel.allPets.pets.find(
            (pet) => pet.type === PetType.blackDog,
        );
        assert.ok(dog);
        const dogPet = dog.pet;
        assert.ok(dogPet instanceof VitalsPet);
        assert.strictEqual(dogPet.pendingTreats, 2);
        window.dispatchEvent(
            new window.MessageEvent('message', {
                data: { command: 'feed-held-treat', text: '4' },
            }),
        );
        assert.strictEqual(dogPet.pendingTreats, 1);
        assert.strictEqual(dogPet.vitals.satiety, VITAL_START + TREAT_SATIETY);
        assert.ok(
            state.sent.some(
                (message) =>
                    message.command === 'treat-fed' && message.text === '4',
            ),
        );
    });
});

suite('Reaction commands', () => {
    suiteSetup(async () => {
        await vscode.extensions
            .getExtension('tonybaloney.vscode-pets')
            ?.activate();
    });

    test('focus, reminder, and treat commands are registered', async () => {
        const commands = await vscode.commands.getCommands(true);
        for (const command of [
            'vscode-pets.start-focus',
            'vscode-pets.cancel-focus',
            'vscode-pets.feed-treat',
            'vscode-pets.set-reminder',
        ]) {
            assert.ok(commands.includes(command), command);
        }
        const root = path.resolve(__dirname, '../../..');
        const manifest = JSON.parse(
            readFileSync(path.join(root, 'package.json'), 'utf8'),
        ) as {
            contributes: { commands: { command: string }[] };
        };
        const titles = JSON.parse(
            readFileSync(path.join(root, 'package.nls.zh-tw.json'), 'utf8'),
        ) as Record<string, string>;
        assert.strictEqual(titles['vscode-pets.start-focus.title'], '開始專注');
        assert.ok(
            manifest.contributes.commands.some(
                (command) => command.command === 'vscode-pets.set-reminder',
            ),
        );
    });
});
