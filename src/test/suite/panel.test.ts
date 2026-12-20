import * as assert from 'assert';
import { readFileSync } from 'fs';
import * as path from 'path';

// You can import and use all API from the 'vscode' module
// as well as import your extension to test it
import * as vscode from 'vscode';
import {
    PetSize,
    PetType,
    PetColor,
    Theme,
    ColorThemeKind,
    WebviewMessage,
    ALL_PETS,
    ALL_THEMES,
    ALL_COLORS,
    ALL_SCALES,
    EXCLUSIVE_PETS,
    EXCLUSIVE_PETS_LABEL,
    PetSpeed,
} from '../../common/types';
import { DESK_PHRASE } from '../../common/desk';
import {
    actionForEditorChange,
    actionForGamepadButton,
    actionForKeyboard,
    actionForMouseButton,
    actionForTypedText,
    BongoAction,
    bongoVisualSignature,
    BONGO_DEFAULT_ACTION,
    editorSchemeIsUserTyping,
    gamepadPressEdges,
    probeGamepadApi,
    spriteForPet,
} from '../../common/bongo';
import {
    BallState,
    FrameResult,
    HorizontalDirection,
    IPetType,
    IState,
    PetElementState,
    PetPanelState,
    setPointerClientX,
    States,
    WRITING_NOTICE_FRAMES,
} from '../../panel/states';
import * as pets from '../../panel/pets';
import { randomName } from '../../common/names';
import {
    messageForEditorTextChange,
    PetSpecification,
} from '../../extension/extension';
import { BlackDog, BLACK_DOG_NAMES } from '../../panel/pets/blackdog';
import { Finley } from '../../panel/pets/finley';
import { PuddingDog, PUDDING_DOG_NAMES } from '../../panel/pets/puddingdog';

function mockPanelWindow() {
    const html = `<!DOCTYPE html>
			<html lang="en">
			<head>
				<meta charset="UTF-8">
				<!--
					Use a content security policy to only allow loading images from https or from our extension directory,
					and only allow scripts that have a specific nonce.
				-->
				<meta name="viewport" content="width=device-width, initial-scale=1.0">
				<title>VS Code Pets</title>
			</head>
			<body>
                <div id="petCanvasContainer">
                    <canvas id="ballCanvas"></canvas>
                    <canvas id="foregroundEffectCanvas"></canvas>
                    <canvas id="backgroundEffectCanvas"></canvas>
                </div>
				<div id="petsContainer"></div>
				<div id="foreground"></div>
                <div id="background"></div>
			</body>
			</html>`;

    var jsdom = require('jsdom');
    var document = new jsdom.JSDOM(html);
    var window = document.window;

    global.document = window.document;
    global.window = window;
    window.console = global.console;
}

class MockState implements VscodeStateApi {
    counter: number = 1;
    states: Array<PetElementState> | undefined = undefined;
    sentMessages: Array<WebviewMessage> = [];

    getState(): PetPanelState | undefined {
        if (!this.states) {
            return undefined;
        }
        return {
            petCounter: this.counter,
            petStates: this.states,
        };
    }

    setState(state: PetPanelState): void {
        this.counter = state.petCounter ?? this.counter;
        this.states = state.petStates ?? this.states;
    }

    postMessage(message: WebviewMessage): void {
        this.sentMessages.push(message);
    }

    getMessages(): Array<WebviewMessage> {
        return this.sentMessages;
    }

    reset() {
        this.counter = 1;
        this.states = undefined;
    }
}

mockPanelWindow();

import * as panel from '../../panel/main';
import { Cat } from '../../panel/pets/cat';
import { Chicken } from '../../panel/pets/chicken';

suite('Pets Test Suite', () => {
    void vscode.window.showInformationMessage('Start all tests.');

    test('Test pet collection', () => {
        var collection = new pets.PetCollection();
        const petImageEl = global.document.createElement(
            'image',
        ) as HTMLImageElement;
        const petDivEl = global.document.createElement('div') as HTMLDivElement;
        const petSpeechEl = global.document.createElement(
            'div',
        ) as HTMLDivElement;
        const testPet = pets.createPet(
            'cat',
            petImageEl,
            petDivEl,
            petSpeechEl,
            PetSize.medium,
            0,
            0,
            'testPet',
            0,
            'Jerry',
        );
        assert.ok(testPet instanceof Cat);
        assert.equal(testPet.emoji, '🐱');
        assert.equal(testPet.name, 'Jerry');

        const testPetElement = new pets.PetElement(
            petImageEl,
            petDivEl,
            petSpeechEl,
            testPet,
            PetColor.brown,
            PetType.cat,
        );
        assert.strictEqual(testPetElement.color, PetColor.brown);
        assert.strictEqual(testPetElement.type, PetType.cat);

        assert.strictEqual(collection.locate('Jerry'), undefined);

        collection.push(testPetElement);
        assert.strictEqual(collection.locate('Jerry'), testPetElement);

        collection.remove(testPetElement);
        assert.strictEqual(collection.locate('Jerry'), undefined);
    });

    ALL_THEMES.forEach((theme) => {
        ALL_PETS.forEach((petType) => {
            test(
                'Test panel app initialization with theme and ' +
                    String(petType) +
                    ' and ' +
                    String(theme),
                () => {
                    const mockState = new MockState();
                    const color = pets.normalizeColor(PetColor.black, petType);
                    panel.allPets.reset();
                    mockState.reset();
                    panel.petPanelApp(
                        'https://test.com',
                        theme,
                        ColorThemeKind.dark,
                        color,
                        PetSize.large,
                        petType,
                        false,
                        false,
                        mockState,
                    );

                    if (theme !== Theme.none) {
                        assert.notStrictEqual(
                            document.getElementById('background')?.style
                                .backgroundImage,
                            '',
                        );
                        assert.notStrictEqual(
                            document.getElementById('foreground')?.style
                                .backgroundImage,
                            '',
                        );
                    } else {
                        assert.strictEqual(
                            document.getElementById('background')?.style
                                .backgroundImage,
                            '',
                        );
                        assert.strictEqual(
                            document.getElementById('foreground')?.style
                                .backgroundImage,
                            '',
                        );
                    }

                    assert.equal(mockState.getState()?.petStates?.length, 1);

                    const firstPet: PetElementState = (mockState.getState()
                        ?.petStates ?? [])[0];
                    assert.equal(firstPet.petType, petType);
                    assert.equal(firstPet.petColor, color);

                    const createdPets = panel.allPets.pets;
                    assert.notEqual(createdPets.at(0), undefined);

                    assert.equal(createdPets.at(0)?.color, color);

                    /// Cycle 1000 frames
                    for (var i = 0; i < 1000; i++) {
                        createdPets.at(0)?.pet.nextFrame();
                        assert.notEqual(
                            createdPets.at(0)?.pet.getState(),
                            undefined,
                        );
                    }
                },
            );
        });
    });

    test('Test panel app initialization with no theme', () => {
        const mockState = new MockState();
        panel.allPets.reset();
        mockState.reset();
        panel.petPanelApp(
            'https://test.com',
            Theme.none,
            ColorThemeKind.dark,
            PetColor.black,
            PetSize.large,
            PetType.cat,
            false,
            false,
            mockState,
        );

        assert.strictEqual(
            document.getElementById('background')?.style.backgroundImage,
            '',
        );
        assert.strictEqual(
            document.getElementById('foreground')?.style.backgroundImage,
            '',
        );
    });

    test('Uses archived filenames for new and restored cats of every color', () => {
        assert.deepStrictEqual(Cat.possibleColors.slice(0, 6), [
            'black',
            'brown',
            'gray',
            'lightbrown',
            'orange',
            'white',
        ]);
        const baseUri = 'https://test.com/media';
        const sprites = [
            'idle',
            'walk',
            'walk_fast',
            'run',
            'swipe',
            'with_ball',
            'wallclimb',
            'wallgrab',
            'fall_from_grab',
            'land',
        ];
        for (const color of Cat.possibleColors) {
            const mockState = new MockState();
            for (const phase of ['new', 'restored']) {
                panel.allPets.reset();
                panel.petPanelApp(
                    baseUri,
                    Theme.none,
                    ColorThemeKind.dark,
                    color,
                    PetSize.large,
                    PetType.cat,
                    false,
                    false,
                    mockState,
                );
                const element = panel.allPets.pets[0];
                const cat = element.pet;
                assert.ok(cat instanceof Cat);
                assert.strictEqual(element.color, color, phase);
                assert.strictEqual(
                    mockState.states?.[0]?.petColor,
                    color,
                    phase,
                );
                for (const sprite of sprites) {
                    cat.setAnimation(sprite);
                    assert.strictEqual(
                        element.el.src,
                        `${baseUri}/cat/${color}_${sprite}_8fps.gif`,
                        phase,
                    );
                }
            }
        }
    });

    test('Test post message to panel', () => {
        const mockState = new MockState();
        panel.allPets.reset();
        mockState.reset();
        panel.petPanelApp(
            'https://test.com',
            Theme.none,
            ColorThemeKind.dark,
            PetColor.black,
            PetSize.large,
            PetType.cat,
            false,
            false,
            mockState,
        );

        assert.strictEqual(
            document.getElementById('background')?.style.backgroundImage,
            '',
        );
        assert.strictEqual(
            document.getElementById('foreground')?.style.backgroundImage,
            '',
        );
        const message = new MessageEvent('command', {
            data: { message: 'roll-call' },
        });
        window.postMessage(message, '/');

        // assert.notEqual(mockState.getMessages().length, 0);
    });
});

suite('Finley Test Suite', () => {
    const extensionRoot = path.resolve(__dirname, '../../..');
    const mediaRoot = path.join(extensionRoot, 'media', 'finley');
    const spriteNames = [
        'idle',
        'walk',
        'walk_fast',
        'run',
        'swipe',
        'with_ball',
    ];

    function createFinley(size: PetSize = PetSize.small) {
        const image = document.createElement('img');
        const speech = document.createElement('div');
        image.width = 30;
        const pet = pets.createPet(
            PetType.finley,
            image,
            document.createElement('div'),
            speech,
            size,
            100,
            0,
            path.join(mediaRoot, 'blue'),
            0,
            'Finley Custom',
        );
        assert.ok(pet instanceof Finley);
        return { pet, image, speech };
    }

    test('Registers Finley with the original color and default name', () => {
        const { pet } = createFinley();
        assert.ok(ALL_PETS.includes(PetType.finley));
        assert.ok(ALL_COLORS.includes(PetColor.blue));
        assert.deepStrictEqual(pets.availableColors(PetType.finley), [
            PetColor.blue,
        ]);
        assert.strictEqual(
            pets.normalizeColor(PetColor.blue, PetType.finley),
            PetColor.blue,
        );
        assert.strictEqual(
            pets.normalizeColor(PetColor.brown, PetType.finley),
            PetColor.blue,
        );
        assert.strictEqual(randomName(PetType.finley), 'Finley');
        assert.strictEqual(pet.name, 'Finley Custom');
        assert.strictEqual(pet.label, 'finley');
        assert.strictEqual(pet.emoji, '🔷');
        assert.ok(pet.hello.includes('Finley'));
        assert.ok(pet.speed >= PetSpeed.normal * 0.7);
        assert.ok(pet.speed <= PetSpeed.normal * 1.3);
        assert.ok(pet.canChase);
        assert.ok(pet.canSwipe);
    });

    ALL_SCALES.forEach((size, index) => {
        test(`Supports Finley at ${size} size`, () => {
            const { image } = createFinley(size);
            const width = `${[30, 40, 55, 110][index]}px`;
            assert.strictEqual(image.style.maxWidth, width);
            assert.strictEqual(image.style.maxHeight, width);
        });
    });

    test('Maps ground states to the correct sprites and directions', () => {
        const { pet, image } = createFinley();
        const states: [States, string, string][] = [
            [States.sitIdle, 'idle', 'scaleX(1)'],
            [States.walkRight, 'walk', 'scaleX(1)'],
            [States.walkLeft, 'walk', 'scaleX(-1)'],
            [States.runRight, 'walk_fast', 'scaleX(1)'],
            [States.runLeft, 'walk_fast', 'scaleX(-1)'],
            [States.idleWithBall, 'with_ball', 'scaleX(-1)'],
        ];
        for (const [state, sprite, direction] of states) {
            pet.recoverState({ currentStateEnum: state });
            pet.nextFrame();
            assert.ok(image.src.endsWith(`blue_${sprite}_8fps.gif`));
            assert.strictEqual(image.style.transform, direction);
        }
        for (const state of pet.sequence.sequenceStates) {
            assert.ok(state.possibleNextStates.length > 0);
            for (const next of state.possibleNextStates) {
                assert.ok(
                    pet.sequence.sequenceStates.some(
                        (entry) => entry.state === next,
                    ),
                );
            }
        }
    });

    test('Waves on hover and restores the interrupted movement', () => {
        const { pet, image, speech } = createFinley();
        pet.recoverState({ currentStateEnum: States.walkRight });
        const interrupted = pet.currentState;
        pet.swipe();
        pet.nextFrame();
        assert.ok(image.src.endsWith('blue_swipe_8fps.gif'));
        assert.strictEqual(speech.textContent, 'Hi! 👋');
        pet.swipe();
        for (let frame = 0; frame < 15; frame++) {
            pet.nextFrame();
        }
        assert.strictEqual(pet.currentStateEnum, States.walkRight);
        assert.strictEqual(pet.currentState, interrupted);
        pet.nextFrame();
        assert.ok(image.src.endsWith('blue_walk_8fps.gif'));
        pet.showSpeechBubble('❤️');
        assert.strictEqual(speech.textContent, '❤️');
    });

    test('Dribbles after catching a ball, and handles cancelled chases', () => {
        const { pet, image } = createFinley();
        const canvas = document.createElement('canvas');
        canvas.height = 100;
        const ball = new BallState(pet.left + pet.speed / 2, 100, 0, 0);
        pet.chase(ball, canvas);
        pet.nextFrame();
        assert.ok(image.src.endsWith('blue_run_8fps.gif'));
        assert.strictEqual(ball.paused, true);
        assert.strictEqual(canvas.style.display, 'none');
        assert.strictEqual(pet.currentStateEnum, States.idleWithBall);
        pet.nextFrame();
        assert.ok(image.src.endsWith('blue_with_ball_8fps.gif'));
        for (let frame = 0; frame < 30; frame++) {
            pet.nextFrame();
        }
        assert.notStrictEqual(pet.currentStateEnum, States.idleWithBall);
        pet.chase(ball, canvas);
        pet.nextFrame();
        assert.notStrictEqual(pet.currentStateEnum, States.chase);
    });

    test('Plays chase with friends and returns to normal behavior', () => {
        const { pet, image } = createFinley();
        const friend = createFinley().pet;
        friend.positionLeft(200);
        friend.recoverState({ currentStateEnum: States.runRight });
        assert.ok(pet.makeFriendsWith(friend));
        pet.nextFrame();
        assert.strictEqual(pet.currentStateEnum, States.chaseFriend);
        pet.nextFrame();
        assert.ok(image.src.endsWith('blue_run_8fps.gif'));
        friend.recoverState({ currentStateEnum: States.sitIdle });
        pet.nextFrame();
        assert.notStrictEqual(pet.currentStateEnum, States.chaseFriend);
    });

    test('Persists Finley identity, custom name, color and ground state', () => {
        const mockState = new MockState();
        const { pet, image } = createFinley();
        pet.recoverState({ currentStateEnum: States.walkLeft });
        panel.allPets.reset();
        panel.allPets.push(
            new pets.PetElement(
                image,
                document.createElement('div'),
                document.createElement('div'),
                pet,
                PetColor.blue,
                PetType.finley,
            ),
        );
        panel.saveState(mockState);
        panel.allPets.reset();
        panel.petPanelApp(
            vscode.Uri.file(path.join(extensionRoot, 'media')).toString(),
            Theme.none,
            ColorThemeKind.dark,
            PetColor.blue,
            PetSize.small,
            PetType.finley,
            false,
            true,
            mockState,
        );
        assert.strictEqual(panel.allPets.pets.length, 1);
        const restored = panel.allPets.pets[0];
        assert.ok(restored.pet instanceof Finley);
        assert.strictEqual(restored.pet.name, 'Finley Custom');
        assert.strictEqual(restored.type, PetType.finley);
        assert.strictEqual(restored.color, PetColor.blue);
        assert.strictEqual(
            restored.pet.getState().currentStateEnum,
            States.walkLeft,
        );
        restored.pet.nextFrame();
        assert.ok(restored.el.src.endsWith('blue_walk_8fps.gif'));
        panel.allPets.reset();
    });

    test('Ships every required GIF, icon and Microsoft license', () => {
        for (const color of Finley.possibleColors) {
            for (const sprite of spriteNames) {
                const gif = readFileSync(
                    path.join(mediaRoot, `${color}_${sprite}_8fps.gif`),
                );
                assert.strictEqual(gif.toString('ascii', 0, 6), 'GIF89a');
                assert.strictEqual(gif.readUInt16LE(6), 128);
                assert.strictEqual(gif.readUInt16LE(8), 128);
                assert.ok(gif.includes(Buffer.from('NETSCAPE2.0')));
            }
        }
        const icon = readFileSync(path.join(mediaRoot, 'icon.png'));
        assert.strictEqual(icon.toString('ascii', 1, 4), 'PNG');
        assert.strictEqual(icon.readUInt32BE(16), 32);
        assert.strictEqual(icon.readUInt32BE(20), 32);
        const license = readFileSync(path.join(mediaRoot, 'LICENSE'), 'utf8');
        assert.ok(license.includes('Copyright (c) Microsoft Corporation.'));
        assert.ok(license.includes('Permission is hereby granted'));
    });

    test('Uses distinct sprint and fast-walk animations', () => {
        assert.notDeepStrictEqual(
            readFileSync(path.join(mediaRoot, 'blue_run_8fps.gif')),
            readFileSync(path.join(mediaRoot, 'blue_walk_fast_8fps.gif')),
        );
    });

    test('Keeps native pixel drawings and integer frame compositions editable', () => {
        interface PixelFrame {
            layers: { sprite: string; x: number; y: number }[];
        }
        const source: {
            width: number;
            height: number;
            baseline: number;
            palette: Record<string, string>;
            sprites: Record<string, string[]>;
            animations: Record<string, { frames: PixelFrame[] }>;
            icon: PixelFrame;
            provenance: { model: string; reasoningEffort: string };
        } = JSON.parse(
            readFileSync(path.join(mediaRoot, 'pixel-art.json'), 'utf8'),
        );
        assert.strictEqual(source.width, 32);
        assert.strictEqual(source.height, 32);
        assert.strictEqual(source.baseline, 30);
        assert.ok(Object.keys(source.palette).length <= 32);
        assert.ok(Object.values(source.palette).includes('#2ED851FF'));
        for (const color of Object.values(source.palette)) {
            assert.match(color, /^#[0-9a-f]{6}(00|ff)$/i);
        }
        assert.strictEqual(source.provenance.model, 'gpt-6-astra');
        assert.strictEqual(source.provenance.reasoningEffort, 'xhigh');
        assert.deepStrictEqual(
            Object.keys(source.animations).sort(),
            [...spriteNames].sort(),
        );
        for (const rows of Object.values(source.sprites)) {
            assert.ok(rows.length > 0 && rows.length <= 32);
            assert.ok(rows[0].length > 0 && rows[0].length <= 32);
            for (const row of rows) {
                assert.strictEqual(row.length, rows[0].length);
                assert.ok([...row].every((pixel) => pixel in source.palette));
            }
        }
        const frames = [source.icon];
        for (const animation of Object.values(source.animations)) {
            assert.ok(animation.frames.length >= 2);
            assert.strictEqual(animation.frames.length % 2, 0);
            frames.push(...animation.frames);
        }
        for (const frame of frames) {
            assert.ok(frame.layers.length > 0);
            for (const layer of frame.layers) {
                const sprite = source.sprites[layer.sprite];
                assert.ok(sprite);
                assert.ok(Number.isInteger(layer.x) && layer.x >= 0);
                assert.ok(Number.isInteger(layer.y) && layer.y >= 0);
                assert.ok(layer.x + sprite[0].length <= 32);
                assert.ok(layer.y + sprite.length <= 32);
            }
        }
    });

    test('Aligns settings entries and localized labels', () => {
        const manifest: {
            contributes: {
                configuration: {
                    properties: Record<
                        string,
                        { enum: string[]; enumItemLabels: string[] }
                    >;
                }[];
            };
        } = JSON.parse(
            readFileSync(path.join(extensionRoot, 'package.json'), 'utf8'),
        );
        const labels: Record<string, string> = JSON.parse(
            readFileSync(path.join(extensionRoot, 'package.nls.json'), 'utf8'),
        );
        for (const [setting, value] of [
            ['petType', 'finley'],
            ['petColor', 'blue'],
        ]) {
            const property =
                manifest.contributes.configuration[0].properties[
                    `vscode-pets.${setting}`
                ];
            const index = property.enum.indexOf(value);
            const key = `vscode-pets.${setting}.${value}`;
            assert.ok(index >= 0);
            assert.strictEqual(
                property.enum.length,
                property.enumItemLabels.length,
            );
            assert.strictEqual(property.enumItemLabels[index], `%${key}%`);
            assert.ok(labels[key]);
        }
        const runtimeLabels: Record<string, string> = JSON.parse(
            readFileSync(
                path.join(extensionRoot, 'l10n', 'bundle.l10n.json'),
                'utf8',
            ),
        );
        assert.strictEqual(runtimeLabels.finley, 'Finley');
    });

    test('Accepts blue Finley from extension configuration', async () => {
        const configuration = vscode.workspace.getConfiguration('vscode-pets');
        const originalType =
            configuration.inspect<PetType>('petType')?.globalValue;
        const originalColor =
            configuration.inspect<PetColor>('petColor')?.globalValue;
        try {
            await configuration.update(
                'petType',
                PetType.finley,
                vscode.ConfigurationTarget.Global,
            );
            for (const color of Finley.possibleColors) {
                await configuration.update(
                    'petColor',
                    color,
                    vscode.ConfigurationTarget.Global,
                );
                const pet = PetSpecification.fromConfiguration();
                assert.strictEqual(pet.type, PetType.finley);
                assert.strictEqual(pet.color, color);
                assert.strictEqual(pet.name, 'Finley');
            }
        } finally {
            await configuration.update(
                'petType',
                originalType,
                vscode.ConfigurationTarget.Global,
            );
            await configuration.update(
                'petColor',
                originalColor,
                vscode.ConfigurationTarget.Global,
            );
        }
    });
});

suite('Exclusive Pets (Zane & Luna) Test Suite', () => {
    const extensionRoot = path.resolve(__dirname, '../../..');
    const spriteNames = [
        'idle',
        'lie',
        'walk',
        'walk_fast',
        'run',
        'swipe',
        'with_ball',
    ];

    function createExclusivePet(
        petType: PetType.blackDog | PetType.puddingDog,
        color: PetColor,
        name: string,
    ) {
        const image = document.createElement('img');
        const speech = document.createElement('div');
        image.width = 30;
        const pet = pets.createPet(
            petType,
            image,
            document.createElement('div'),
            speech,
            PetSize.small,
            100,
            0,
            path.join(extensionRoot, 'media', petType, color),
            0,
            name,
        );
        assert.ok(pet instanceof BlackDog || pet instanceof PuddingDog);
        return { pet, image, speech };
    }

    test('Registers Black Dog and Pudding Dog as Exclusive to Zane and Luna', () => {
        assert.strictEqual(EXCLUSIVE_PETS_LABEL, 'Exclusive to Zane and Luna');
        assert.deepStrictEqual(EXCLUSIVE_PETS, [
            PetType.blackDog,
            PetType.puddingDog,
        ]);
        assert.ok(ALL_PETS.includes(PetType.blackDog));
        assert.ok(ALL_PETS.includes(PetType.puddingDog));
        assert.deepStrictEqual(pets.availableColors(PetType.blackDog), [
            PetColor.black,
        ]);
        assert.deepStrictEqual(pets.availableColors(PetType.puddingDog), [
            PetColor.yellow,
        ]);
        assert.ok(BLACK_DOG_NAMES.includes(randomName(PetType.blackDog)));
        assert.ok(PUDDING_DOG_NAMES.includes(randomName(PetType.puddingDog)));
    });

    test('Creates BlackDog and PuddingDog instances with exclusive greetings and swipe bubbles', () => {
        const black = createExclusivePet(
            PetType.blackDog,
            PetColor.black,
            'Zane',
        );
        assert.ok(black.pet instanceof BlackDog);
        assert.strictEqual(black.pet.label, 'black-dog');
        assert.strictEqual(black.pet.emoji, '🐶');
        assert.ok(black.pet.hello.includes('Zane and Luna'));
        black.pet.swipe();
        black.pet.nextFrame();
        assert.ok(black.image.src.endsWith('black_swipe_8fps.gif'));
        assert.strictEqual(black.speech.textContent, '❤️');

        const pudding = createExclusivePet(
            PetType.puddingDog,
            PetColor.yellow,
            'Luna',
        );
        assert.ok(pudding.pet instanceof PuddingDog);
        assert.strictEqual(pudding.pet.label, 'pudding-dog');
        assert.strictEqual(pudding.pet.emoji, '🍮');
        assert.ok(pudding.pet.hello.includes('Zane and Luna'));
        pudding.pet.swipe();
        pudding.pet.nextFrame();
        assert.ok(pudding.image.src.endsWith('yellow_swipe_8fps.gif'));
        assert.strictEqual(pudding.speech.textContent, '🍮❤️');
    });

    test('Double-tap waves in place during floor wandering, then resumes that action', () => {
        const dogs: [
            PetType.blackDog | PetType.puddingDog,
            PetColor,
            string,
            string,
            string,
        ][] = [
            [
                PetType.blackDog,
                PetColor.black,
                'black',
                '❤️',
                'Woof! Exclusive companion for Zane and Luna! 🐾',
            ],
            [
                PetType.puddingDog,
                PetColor.yellow,
                'yellow',
                '🍮❤️',
                'Purin~ Exclusive companion for Zane and Luna! 🍮',
            ],
        ];
        const floorStates = [
            States.sitIdle,
            States.lie,
            States.walkRight,
            States.walkLeft,
            States.runRight,
            States.runLeft,
        ];
        for (const [petType, color, spriteColor, heart, hello] of dogs) {
            for (const state of floorStates) {
                const { pet, image, speech } = createExclusivePet(
                    petType,
                    color,
                    'Tester',
                );
                assert.ok(pet instanceof BlackDog || pet instanceof PuddingDog);
                pet.recoverState({ currentStateEnum: state });
                const floorAction = pet.currentState;
                const left = pet.left;
                const bottom = pet.bottom;
                speech.textContent = 'kept';
                assert.strictEqual(pet.hello, hello);
                assert.strictEqual(pet.waveInPlace(), true);
                assert.strictEqual(pet.waveInPlace(), true);
                assert.strictEqual(pet.currentStateEnum, States.swipe);
                assert.strictEqual(pet.getState().currentStateEnum, state);
                assert.strictEqual(speech.textContent, 'kept');
                assert.strictEqual(speech.style.display, 'none');

                let resumed = false;
                for (let frame = 0; frame < 30 && !resumed; frame++) {
                    pet.nextFrame();
                    assert.strictEqual(pet.left, left);
                    assert.strictEqual(pet.bottom, bottom);
                    if (frame === 0) {
                        assert.ok(
                            image.src.endsWith(`${spriteColor}_swipe_8fps.gif`),
                        );
                    }
                    resumed = pet.currentStateEnum !== States.swipe;
                }
                assert.strictEqual(pet.currentStateEnum, state);
                assert.strictEqual(pet.currentState, floorAction);
                assert.strictEqual(pet.hello, hello);
                assert.strictEqual(speech.textContent, 'kept');
                assert.strictEqual(speech.style.display, 'none');

                pet.nextFrame();
                if (state === States.walkRight || state === States.runRight) {
                    assert.ok(pet.left > left);
                } else if (
                    state === States.walkLeft ||
                    state === States.runLeft
                ) {
                    assert.ok(pet.left < left);
                } else {
                    assert.strictEqual(pet.left, left);
                }

                pet.swipe();
                assert.strictEqual(speech.textContent, heart);
                assert.strictEqual(speech.style.display, 'block');
                const hovered = pet.currentState;
                const leftDuringHover = pet.left;
                const bottomDuringHover = pet.bottom;
                assert.strictEqual(pet.waveInPlace(), true);
                assert.notStrictEqual(pet.currentState, hovered);
                assert.strictEqual(pet.currentStateEnum, States.swipe);
                assert.strictEqual(pet.getState().currentStateEnum, state);
                assert.strictEqual(speech.textContent, heart);
                let hoverResumed = false;
                for (let frame = 0; frame < 30 && !hoverResumed; frame++) {
                    pet.nextFrame();
                    assert.strictEqual(pet.left, leftDuringHover);
                    assert.strictEqual(pet.bottom, bottomDuringHover);
                    hoverResumed = pet.currentStateEnum !== States.swipe;
                }
                assert.strictEqual(pet.currentState, floorAction);
                assert.strictEqual(speech.textContent, heart);
            }
        }
    });

    test('Double-tap does not interrupt ball chase, friend chase, or a scripted sequence', () => {
        const { pet, image, speech } = createExclusivePet(
            PetType.blackDog,
            PetColor.black,
            'Zane',
        );
        assert.ok(pet instanceof BlackDog);
        const canvas = document.createElement('canvas');
        canvas.height = 100;
        canvas.style.display = 'block';
        pet.recoverState({ currentStateEnum: States.walkRight });
        const floorAction = pet.currentState;
        speech.textContent = 'kept';
        assert.strictEqual(pet.waveInPlace(), true);

        const ball = new BallState(pet.left - 5, canvas.height - 10, 0, 0);
        pet.chase(ball, canvas);
        assert.strictEqual(pet.currentStateEnum, States.chase);
        assert.strictEqual(pet.waveInPlace(), false);
        assert.strictEqual(speech.textContent, 'kept');
        pet.nextFrame();
        assert.strictEqual(ball.paused, true);
        assert.strictEqual(pet.currentStateEnum, States.idleWithBall);
        pet.nextFrame();
        assert.ok(image.src.endsWith('black_with_ball_8fps.gif'));
        assert.strictEqual(pet.waveInPlace(), false);
        assert.strictEqual(pet.currentStateEnum, States.idleWithBall);
        for (let frame = 0; frame < 40; frame++) {
            pet.nextFrame();
        }
        assert.notStrictEqual(pet.currentState, floorAction);
        assert.notStrictEqual(pet.currentStateEnum, States.swipe);

        const chasing = createExclusivePet(
            PetType.blackDog,
            PetColor.black,
            'Mochi',
        );
        assert.ok(chasing.pet instanceof BlackDog);
        chasing.pet.recoverState({ currentStateEnum: States.walkRight });
        const chaseCanvas = document.createElement('canvas');
        chaseCanvas.height = 400;
        chasing.pet.chase(new BallState(800, 10, 0, 0), chaseCanvas);
        chasing.pet.swipe();
        assert.strictEqual(chasing.pet.currentStateEnum, States.swipe);
        assert.strictEqual(chasing.speech.textContent, '❤️');
        assert.strictEqual(chasing.pet.waveInPlace(), false);
        assert.strictEqual(chasing.speech.textContent, '❤️');
        assert.strictEqual(
            chasing.pet.getState().currentStateEnum,
            States.walkRight,
        );

        const chaser = createExclusivePet(
            PetType.puddingDog,
            PetColor.yellow,
            'Luna',
        );
        const friend = createExclusivePet(
            PetType.blackDog,
            PetColor.black,
            'Kuro',
        );
        assert.ok(chaser.pet instanceof PuddingDog);
        assert.ok(friend.pet instanceof BlackDog);
        chaser.pet.recoverState({ currentStateEnum: States.walkLeft });
        friend.pet.recoverState({ currentStateEnum: States.runRight });
        assert.ok(chaser.pet.makeFriendsWith(friend.pet));
        chaser.speech.textContent = 'kept';
        assert.strictEqual(chaser.pet.waveInPlace(), false);
        assert.strictEqual(chaser.pet.currentStateEnum, States.walkLeft);
        chaser.pet.nextFrame();
        assert.strictEqual(chaser.pet.currentStateEnum, States.chaseFriend);
        assert.strictEqual(chaser.pet.waveInPlace(), false);
        assert.strictEqual(chaser.speech.textContent, 'kept');

        const waver = createExclusivePet(
            PetType.blackDog,
            PetColor.black,
            'Shadow',
        );
        assert.ok(waver.pet instanceof BlackDog);
        waver.pet.recoverState({ currentStateEnum: States.walkRight });
        const wavedAction = waver.pet.currentState;
        assert.strictEqual(waver.pet.waveInPlace(), true);
        friend.pet.recoverState({ currentStateEnum: States.runRight });
        assert.ok(waver.pet.makeFriendsWith(friend.pet));
        waver.pet.nextFrame();
        assert.strictEqual(waver.pet.currentStateEnum, States.chaseFriend);
        friend.pet.recoverState({ currentStateEnum: States.sitIdle });
        waver.pet.nextFrame();
        assert.notStrictEqual(waver.pet.currentStateEnum, States.chaseFriend);
        assert.notStrictEqual(waver.pet.currentStateEnum, States.swipe);
        for (let frame = 0; frame < 200; frame++) {
            waver.pet.nextFrame();
            assert.notStrictEqual(waver.pet.currentState, wavedAction);
            assert.notStrictEqual(waver.pet.currentStateEnum, States.swipe);
        }

        const chickenImage = document.createElement('img');
        chickenImage.width = 30;
        const chicken = pets.createPet(
            PetType.chicken,
            chickenImage,
            document.createElement('div'),
            document.createElement('div'),
            PetSize.small,
            100,
            0,
            'pet',
            0,
            'Hen',
        );
        assert.ok(chicken instanceof Chicken);
        chicken.recoverState({ currentStateEnum: States.swipe });
        assert.strictEqual(chicken.waveInPlace(), false);
        for (let frame = 0; frame < 20; frame++) {
            chicken.nextFrame();
        }
        assert.strictEqual(chicken.currentStateEnum, States.sitIdle);

        const catImage = document.createElement('img');
        catImage.width = 30;
        const cat = pets.createPet(
            PetType.cat,
            catImage,
            document.createElement('div'),
            document.createElement('div'),
            PetSize.small,
            100,
            0,
            'pet',
            0,
            'Cat',
        );
        assert.ok(cat instanceof Cat);
        cat.recoverState({ currentStateEnum: States.walkRight });
        assert.strictEqual(cat.waveInPlace(), false);
        assert.strictEqual(cat.currentStateEnum, States.walkRight);
    });

    test('Panel double-tap waves the dogs without a bubble and leaves hover and throws alone', () => {
        const dogs: [
            PetType.blackDog | PetType.puddingDog,
            PetColor,
            string,
        ][] = [
            [PetType.blackDog, PetColor.black, '❤️'],
            [PetType.puddingDog, PetColor.yellow, '🍮❤️'],
        ];
        for (const [petType, color, heart] of dogs) {
            const mockState = new MockState();
            panel.allPets.reset();
            mockState.reset();
            panel.petPanelApp(
                'https://test.com',
                Theme.none,
                ColorThemeKind.dark,
                color,
                PetSize.small,
                petType,
                true,
                true,
                mockState,
            );
            const element = panel.allPets.pets[0];
            assert.ok(
                element.pet instanceof BlackDog ||
                    element.pet instanceof PuddingDog,
            );
            const hello = element.pet.hello;
            const left = element.pet.left;
            const speechBefore = element.speech.textContent;
            assert.notStrictEqual(speechBefore, heart);
            assert.strictEqual(element.speech.style.display, 'none');

            element.collision.dispatchEvent(
                new window.MouseEvent('mousedown', {
                    bubbles: true,
                    clientX: 8,
                    clientY: 8,
                }),
            );
            assert.strictEqual(element.pet.currentStateEnum, States.sitIdle);

            element.collision.dispatchEvent(
                new window.MouseEvent('dblclick', { bubbles: true }),
            );
            assert.strictEqual(element.pet.currentStateEnum, States.swipe);
            assert.strictEqual(element.speech.textContent, speechBefore);
            assert.strictEqual(element.speech.style.display, 'none');
            let resumed = false;
            for (let frame = 0; frame < 30 && !resumed; frame++) {
                element.pet.nextFrame();
                assert.strictEqual(element.pet.left, left);
                if (frame === 0) {
                    assert.ok(
                        element.el.src.endsWith(`${color}_swipe_8fps.gif`),
                    );
                }
                resumed = element.pet.currentStateEnum !== States.swipe;
            }
            assert.strictEqual(element.pet.currentStateEnum, States.sitIdle);
            assert.strictEqual(element.pet.hello, hello);
            assert.strictEqual(element.speech.textContent, speechBefore);

            element.collision.dispatchEvent(
                new window.MouseEvent('mouseover', { bubbles: true }),
            );
            assert.strictEqual(element.speech.textContent, heart);
            assert.strictEqual(element.speech.style.display, 'block');
            element.collision.dispatchEvent(
                new window.MouseEvent('dblclick', { bubbles: true }),
            );
            assert.strictEqual(element.pet.currentStateEnum, States.swipe);
            assert.strictEqual(
                element.pet.getState().currentStateEnum,
                States.sitIdle,
            );
            assert.strictEqual(element.speech.textContent, heart);

            document.body.dispatchEvent(
                new window.MouseEvent('mousedown', {
                    bubbles: true,
                    clientX: 40,
                    clientY: 40,
                }),
            );
            assert.strictEqual(element.pet.currentStateEnum, States.chase);
            assert.strictEqual(element.speech.textContent, heart);
            element.collision.dispatchEvent(
                new window.MouseEvent('dblclick', { bubbles: true }),
            );
            assert.strictEqual(element.pet.currentStateEnum, States.chase);
            assert.strictEqual(element.speech.textContent, heart);
        }

        const mockState = new MockState();
        panel.allPets.reset();
        mockState.reset();
        panel.petPanelApp(
            'https://test.com',
            Theme.none,
            ColorThemeKind.dark,
            PetColor.brown,
            PetSize.small,
            PetType.cat,
            true,
            true,
            mockState,
        );
        const cat = panel.allPets.pets[0];
        assert.ok(cat.pet instanceof Cat);
        const catSpeech = cat.speech.textContent;
        cat.collision.dispatchEvent(
            new window.MouseEvent('dblclick', { bubbles: true }),
        );
        assert.strictEqual(cat.pet.currentStateEnum, States.sitIdle);
        assert.strictEqual(cat.speech.textContent, catSpeech);
        assert.strictEqual(cat.speech.style.display, 'none');
        panel.allPets.reset();
    });

    test('Maps ground states to the correct sprites and directions for both exclusive pets', () => {
        const cases: [PetType.blackDog | PetType.puddingDog, PetColor][] = [
            [PetType.blackDog, PetColor.black],
            [PetType.puddingDog, PetColor.yellow],
        ];
        const states: [States, string, string][] = [
            [States.sitIdle, 'idle', 'scaleX(1)'],
            [States.lie, 'lie', 'scaleX(1)'],
            [States.walkRight, 'walk', 'scaleX(1)'],
            [States.walkLeft, 'walk', 'scaleX(-1)'],
            [States.runRight, 'walk_fast', 'scaleX(1)'],
            [States.runLeft, 'walk_fast', 'scaleX(-1)'],
            [States.idleWithBall, 'with_ball', 'scaleX(-1)'],
        ];
        for (const [petType, color] of cases) {
            const { pet, image } = createExclusivePet(petType, color, 'Tester');
            for (const [state, sprite, direction] of states) {
                pet.recoverState({ currentStateEnum: state });
                pet.nextFrame();
                assert.ok(image.src.endsWith(`${color}_${sprite}_8fps.gif`));
                assert.strictEqual(image.style.transform, direction);
            }
        }
    });

    test('Ships valid 128x128 GIF89a sprites and 32x32 PNG icons for both exclusive pets', () => {
        const specs: [string, string][] = [
            ['black-dog', 'black'],
            ['pudding-dog', 'yellow'],
        ];
        for (const [folder, color] of specs) {
            const mediaRoot = path.join(extensionRoot, 'media', folder);
            for (const sprite of spriteNames) {
                const gif = readFileSync(
                    path.join(mediaRoot, `${color}_${sprite}_8fps.gif`),
                );
                assert.strictEqual(gif.toString('ascii', 0, 6), 'GIF89a');
                assert.strictEqual(gif.readUInt16LE(6), 128);
                assert.strictEqual(gif.readUInt16LE(8), 128);
                assert.ok(gif.includes(Buffer.from('NETSCAPE2.0')));
            }
            assert.notDeepStrictEqual(
                readFileSync(path.join(mediaRoot, `${color}_run_8fps.gif`)),
                readFileSync(
                    path.join(mediaRoot, `${color}_walk_fast_8fps.gif`),
                ),
            );
            for (const iconName of ['icon.png', `icon_${color}.png`]) {
                const icon = readFileSync(path.join(mediaRoot, iconName));
                assert.strictEqual(icon.toString('ascii', 1, 4), 'PNG');
                assert.strictEqual(icon.readUInt32BE(16), 32);
                assert.strictEqual(icon.readUInt32BE(20), 32);
            }
        }
    });

    test('Aligns settings entries and localized Exclusive to Zane and Luna labels', () => {
        const manifest: {
            contributes: {
                configuration: {
                    properties: Record<
                        string,
                        { enum: string[]; enumItemLabels: string[] }
                    >;
                }[];
            };
        } = JSON.parse(
            readFileSync(path.join(extensionRoot, 'package.json'), 'utf8'),
        );
        const labels: Record<string, string> = JSON.parse(
            readFileSync(path.join(extensionRoot, 'package.nls.json'), 'utf8'),
        );
        const runtimeLabels: Record<string, string> = JSON.parse(
            readFileSync(
                path.join(extensionRoot, 'l10n', 'bundle.l10n.json'),
                'utf8',
            ),
        );
        const property =
            manifest.contributes.configuration[0].properties[
                'vscode-pets.petType'
            ];
        assert.strictEqual(
            property.enum.length,
            property.enumItemLabels.length,
        );
        for (const petId of ['black-dog', 'pudding-dog']) {
            const index = property.enum.indexOf(petId);
            const key = `vscode-pets.petType.${petId}`;
            assert.ok(index >= 0);
            assert.strictEqual(property.enumItemLabels[index], `%${key}%`);
            assert.ok(labels[key]?.includes('Exclusive to Zane and Luna'));
            assert.ok(runtimeLabels[petId]);
        }
        assert.strictEqual(runtimeLabels['All Pets'], 'All Pets');
    });

    class PausableCursorChase implements IState {
        label = States.chaseCursor;
        spriteLabel = 'run';
        horizontalDirection = HorizontalDirection.right;
        pet: IPetType;
        steps = 0;

        constructor(pet: IPetType) {
            this.pet = pet;
        }

        nextFrame(): FrameResult {
            this.steps += 1;
            this.pet.positionLeft(this.pet.left + this.pet.speed);
            return FrameResult.stateContinue;
        }
    }

    function vitalNumbers(pet: BlackDog | PuddingDog) {
        return {
            satiety: pet.vitals.satiety,
            energy: pet.vitals.energy,
            affection: pet.vitals.affection,
        };
    }

    test('Pauses wandering on an edit, then returns to the same wander and greeting', () => {
        const cases: [
            PetType.blackDog | PetType.puddingDog,
            PetColor,
            string,
            string,
        ][] = [
            [
                PetType.blackDog,
                PetColor.black,
                'black',
                'Woof! Exclusive companion for Zane and Luna! 🐾',
            ],
            [
                PetType.puddingDog,
                PetColor.yellow,
                'yellow',
                'Purin~ Exclusive companion for Zane and Luna! 🍮',
            ],
        ];
        for (const [petType, color, colorName, greeting] of cases) {
            const { pet, image, speech } = createExclusivePet(
                petType,
                color,
                'Tester',
            );
            pet.recoverState({ currentStateEnum: States.walkRight });
            const wandering = pet.currentState;
            const left = pet.left;
            const vitals = vitalNumbers(pet);
            assert.strictEqual(pet.noticeEditorWriting(), true);
            assert.strictEqual(pet.currentStateEnum, States.writingNotice);
            assert.ok(image.src.endsWith(`${colorName}_idle_8fps.gif`));
            assert.strictEqual(speech.textContent, '你在寫東西');
            assert.strictEqual(speech.style.display, 'block');
            assert.strictEqual(pet.hello, greeting);
            assert.strictEqual(pet.canSwipe, false);
            assert.deepStrictEqual(vitalNumbers(pet), vitals);

            pet.swipe();
            assert.strictEqual(pet.currentStateEnum, States.writingNotice);
            assert.strictEqual(speech.textContent, '你在寫東西');

            for (let frame = 0; frame < WRITING_NOTICE_FRAMES - 1; frame++) {
                pet.nextFrame();
            }
            assert.strictEqual(pet.currentStateEnum, States.writingNotice);
            assert.strictEqual(pet.left, left);
            assert.strictEqual(speech.textContent, '你在寫東西');

            pet.nextFrame();
            assert.strictEqual(pet.currentState, wandering);
            assert.strictEqual(pet.currentStateEnum, States.walkRight);
            assert.strictEqual(speech.style.display, 'none');
            assert.strictEqual(pet.hello, greeting);
            assert.deepStrictEqual(vitalNumbers(pet), vitals);
            pet.nextFrame();
            assert.ok(image.src.endsWith(`${colorName}_walk_8fps.gif`));
            assert.ok(pet.left > left);
        }
    });

    test('Another edit restarts the three seconds without changing the greeting', () => {
        const { pet, speech } = createExclusivePet(
            PetType.blackDog,
            PetColor.black,
            'Kuro',
        );
        pet.recoverState({ currentStateEnum: States.lie });
        const lying = pet.currentState;
        pet.noticeEditorWriting();
        for (let frame = 0; frame < 20; frame++) {
            pet.nextFrame();
        }
        assert.strictEqual(pet.currentStateEnum, States.writingNotice);
        assert.strictEqual(pet.noticeEditorWriting(), true);
        assert.strictEqual(speech.textContent, '你在寫東西');
        for (let frame = 0; frame < WRITING_NOTICE_FRAMES - 1; frame++) {
            pet.nextFrame();
        }
        assert.strictEqual(pet.currentStateEnum, States.writingNotice);
        pet.nextFrame();
        assert.strictEqual(pet.currentState, lying);
        assert.strictEqual(
            pet.hello,
            'Woof! Exclusive companion for Zane and Luna! 🐾',
        );
    });

    test('Ball chase and friend chase are not interrupted', () => {
        const { pet, speech } = createExclusivePet(
            PetType.puddingDog,
            PetColor.yellow,
            'Luna',
        );
        const canvas = document.createElement('canvas');
        canvas.height = 400;
        const ball = new BallState(400, 10, 0, 0);
        pet.positionLeft(20);
        pet.chase(ball, canvas);
        const ballChase = pet.currentState;
        const left = pet.left;
        assert.strictEqual(pet.noticeEditorWriting(), false);
        assert.strictEqual(pet.currentState, ballChase);
        assert.strictEqual(pet.currentStateEnum, States.chase);
        assert.notStrictEqual(speech.textContent, '你在寫東西');
        pet.nextFrame();
        assert.strictEqual(pet.currentStateEnum, States.chase);
        assert.ok(pet.left > left);

        const chaser = createExclusivePet(
            PetType.blackDog,
            PetColor.black,
            'Zane',
        );
        const friend = createExclusivePet(
            PetType.blackDog,
            PetColor.black,
            'Shadow',
        ).pet;
        friend.positionLeft(200);
        friend.recoverState({ currentStateEnum: States.runRight });
        assert.ok(chaser.pet.makeFriendsWith(friend));
        chaser.pet.nextFrame();
        assert.strictEqual(chaser.pet.currentStateEnum, States.chaseFriend);
        const friendChase = chaser.pet.currentState;
        assert.strictEqual(chaser.pet.noticeEditorWriting(), false);
        assert.strictEqual(chaser.pet.currentState, friendChase);
        assert.notStrictEqual(chaser.speech.textContent, '你在寫東西');
        chaser.pet.nextFrame();
        assert.strictEqual(chaser.pet.currentStateEnum, States.chaseFriend);
    });

    test('A cursor chase pauses, then the same chase continues', () => {
        const { pet, image, speech } = createExclusivePet(
            PetType.blackDog,
            PetColor.black,
            'Mochi',
        );
        const cursorChase = new PausableCursorChase(pet);
        pet.currentState = cursorChase;
        pet.currentStateEnum = States.chaseCursor;
        const left = pet.left;
        assert.strictEqual(pet.noticeEditorWriting(), true);
        assert.ok(image.src.endsWith('black_idle_8fps.gif'));
        assert.strictEqual(speech.textContent, '你在寫東西');
        for (let frame = 0; frame < WRITING_NOTICE_FRAMES; frame++) {
            pet.nextFrame();
        }
        assert.strictEqual(cursorChase.steps, 0);
        assert.strictEqual(pet.left, left);
        assert.strictEqual(pet.currentState, cursorChase);
        assert.strictEqual(pet.currentStateEnum, States.chaseCursor);
        assert.strictEqual(speech.style.display, 'none');
        pet.nextFrame();
        assert.strictEqual(cursorChase.steps, 1);
        assert.ok(pet.left > left);
        assert.ok(image.src.endsWith('black_run_8fps.gif'));
        assert.strictEqual(
            pet.hello,
            'Woof! Exclusive companion for Zane and Luna! 🐾',
        );
    });

    test('A thrown ball or a friend who starts running takes over the pause', () => {
        const { pet, speech } = createExclusivePet(
            PetType.puddingDog,
            PetColor.yellow,
            'Purin',
        );
        pet.recoverState({ currentStateEnum: States.walkLeft });
        pet.noticeEditorWriting();
        const canvas = document.createElement('canvas');
        canvas.height = 400;
        pet.chase(new BallState(400, 10, 0, 0), canvas);
        assert.strictEqual(pet.currentStateEnum, States.chase);
        assert.strictEqual(pet.holdState, undefined);
        assert.strictEqual(speech.style.display, 'none');

        const paused = createExclusivePet(
            PetType.blackDog,
            PetColor.black,
            'Kuro',
        );
        paused.pet.recoverState({ currentStateEnum: States.sitIdle });
        paused.pet.noticeEditorWriting();
        const friend = createExclusivePet(
            PetType.puddingDog,
            PetColor.yellow,
            'Caramel',
        ).pet;
        friend.recoverState({ currentStateEnum: States.runLeft });
        assert.ok(paused.pet.makeFriendsWith(friend));
        paused.pet.nextFrame();
        assert.strictEqual(paused.pet.currentStateEnum, States.chaseFriend);
        assert.strictEqual(paused.pet.holdState, undefined);
        assert.strictEqual(paused.speech.style.display, 'none');
    });

    test('A ball thrown during the pause still reaches the dog', () => {
        const { pet, image, speech } = createExclusivePet(
            PetType.blackDog,
            PetColor.black,
            'Zane',
        );
        pet.recoverState({ currentStateEnum: States.walkRight });
        pet.noticeEditorWriting();
        assert.strictEqual(pet.canChase, true);
        const canvas = document.createElement('canvas');
        canvas.height = 400;
        if (pet.canChase && canvas) {
            pet.chase(new BallState(400, 10, 0, 0), canvas);
        }
        assert.strictEqual(pet.currentStateEnum, States.chase);
        assert.strictEqual(speech.style.display, 'none');
        pet.nextFrame();
        assert.ok(image.src.endsWith('black_run_8fps.gif'));
    });

    test('The pointer does not start a cursor chase during the pause', () => {
        const { pet, speech } = createExclusivePet(
            PetType.puddingDog,
            PetColor.yellow,
            'Luna',
        );
        pet.recoverState({ currentStateEnum: States.walkRight });
        const vitals = vitalNumbers(pet);
        setPointerClientX(180);
        try {
            assert.strictEqual(pet.noticeEditorWriting(), true);
            pet.nextFrame();
            assert.strictEqual(pet.currentStateEnum, States.writingNotice);
            assert.strictEqual(speech.textContent, '你在寫東西');
            assert.deepStrictEqual(vitalNumbers(pet), vitals);
        } finally {
            setPointerClientX(undefined);
        }
    });

    test('Making friends does not replace the writing line', async () => {
        const writer = createExclusivePet(
            PetType.blackDog,
            PetColor.black,
            'Zane',
        );
        const other = createExclusivePet(
            PetType.puddingDog,
            PetColor.yellow,
            'Luna',
        );
        writer.pet.recoverState({ currentStateEnum: States.sitIdle });
        writer.pet.noticeEditorWriting();
        writer.pet.positionLeft(0);
        other.pet.positionLeft(10);
        writer.pet.showSpeechBubble('❤️', 1);
        const collection = new pets.PetCollection();
        collection.push(
            new pets.PetElement(
                writer.image,
                document.createElement('div'),
                writer.speech,
                writer.pet,
                PetColor.black,
                PetType.blackDog,
            ),
        );
        collection.push(
            new pets.PetElement(
                other.image,
                document.createElement('div'),
                other.speech,
                other.pet,
                PetColor.yellow,
                PetType.puddingDog,
            ),
        );
        collection.seekNewFriends();
        assert.strictEqual(writer.speech.textContent, '你在寫東西');
        assert.strictEqual(writer.speech.style.display, 'block');
        assert.strictEqual(writer.pet.currentStateEnum, States.writingNotice);
        await new Promise((resolve) => setTimeout(resolve, 20));
        assert.strictEqual(writer.speech.textContent, '你在寫東西');
        assert.strictEqual(writer.speech.style.display, 'block');
    });

    test('Other pets ignore the edit', () => {
        const image = document.createElement('img');
        const speech = document.createElement('div');
        const cat = pets.createPet(
            PetType.cat,
            image,
            document.createElement('div'),
            speech,
            PetSize.medium,
            10,
            0,
            'testPet',
            0,
            'Jerry',
        );
        assert.ok(cat instanceof Cat);
        cat.recoverState({ currentStateEnum: States.walkRight });
        const walking = cat.currentState;
        assert.strictEqual(cat.noticeEditorWriting(), false);
        assert.strictEqual(cat.currentState, walking);
        assert.notStrictEqual(speech.textContent, '你在寫東西');
    });

    test('The panel message pauses the dogs and leaves roll call greetings', () => {
        const mockState = new MockState();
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
            mockState,
        );
        const catImage = document.createElement('img');
        const catSpeech = document.createElement('div');
        const cat = pets.createPet(
            PetType.cat,
            catImage,
            document.createElement('div'),
            catSpeech,
            PetSize.medium,
            10,
            0,
            'testPet',
            0,
            'Jerry',
        );
        assert.ok(cat instanceof Cat);
        panel.allPets.push(
            new pets.PetElement(
                catImage,
                document.createElement('div'),
                catSpeech,
                cat,
                PetColor.brown,
                PetType.cat,
            ),
        );
        const puddingImage = document.createElement('img');
        const puddingSpeech = document.createElement('div');
        const pudding = pets.createPet(
            PetType.puddingDog,
            puddingImage,
            document.createElement('div'),
            puddingSpeech,
            PetSize.medium,
            30,
            0,
            path.join(extensionRoot, 'media', 'pudding-dog', 'yellow'),
            0,
            'Luna',
        );
        assert.ok(pudding instanceof PuddingDog);
        panel.allPets.push(
            new pets.PetElement(
                puddingImage,
                document.createElement('div'),
                puddingSpeech,
                pudding,
                PetColor.yellow,
                PetType.puddingDog,
            ),
        );
        const dog = panel.allPets.pets.find(
            (pet) => pet.type === PetType.blackDog,
        );
        assert.ok(dog);
        assert.ok(dog.pet instanceof BlackDog);
        dog.pet.recoverState({ currentStateEnum: States.walkRight });
        const wandering = dog.pet.currentState;
        cat.recoverState({ currentStateEnum: States.runRight });
        window.dispatchEvent(
            new window.MessageEvent('message', {
                data: {
                    command: 'editor-text-changed',
                    text: 'C:\\secret\\notes.ts boom',
                },
            }),
        );
        assert.strictEqual(dog.pet.currentStateEnum, States.writingNotice);
        assert.strictEqual(dog.speech.textContent, '你在寫東西');
        assert.strictEqual(pudding.currentStateEnum, States.writingNotice);
        assert.strictEqual(puddingSpeech.textContent, '你在寫東西');
        assert.strictEqual(cat.currentStateEnum, States.runRight);
        assert.notStrictEqual(catSpeech.textContent, '你在寫東西');
        for (let frame = 0; frame < WRITING_NOTICE_FRAMES; frame++) {
            dog.pet.nextFrame();
            pudding.nextFrame();
        }
        assert.strictEqual(dog.pet.currentState, wandering);
        assert.strictEqual(dog.speech.style.display, 'none');
        assert.strictEqual(
            dog.pet.hello,
            'Woof! Exclusive companion for Zane and Luna! 🐾',
        );
        assert.strictEqual(
            pudding.hello,
            'Purin~ Exclusive companion for Zane and Luna! 🍮',
        );
        window.dispatchEvent(
            new window.MessageEvent('message', {
                data: { command: 'roll-call' },
            }),
        );
        const infos = mockState
            .getMessages()
            .filter((message) => message.command === 'info')
            .map((message) => message.text);
        assert.ok(
            infos.some((text) =>
                text.includes(
                    'Woof! Exclusive companion for Zane and Luna! 🐾',
                ),
            ),
        );
        assert.ok(
            infos.some((text) =>
                text.includes(
                    'Purin~ Exclusive companion for Zane and Luna! 🍮',
                ),
            ),
        );
        assert.ok(infos.every((text) => !text.includes('你在寫東西')));
        assert.ok(infos.every((text) => !text.includes('secret')));
    });

    function readState(pet: IPetType): States {
        return (pet as unknown as { currentStateEnum: States })
            .currentStateEnum;
    }

    function readBubble(speech: HTMLElement): string {
        return speech.textContent ?? '';
    }

    function clickPet(el: HTMLElement, clientX: number) {
        el.dispatchEvent(
            new window.MouseEvent('mousedown', {
                button: 0,
                clientX,
                bubbles: true,
            }),
        );
        window.dispatchEvent(
            new window.MouseEvent('mouseup', {
                button: 0,
                clientX,
                bubbles: true,
            }),
        );
    }

    test('Quad-click looks around in place, then resumes the floor action', () => {
        setPointerClientX(undefined);
        const dogs: [
            PetType.blackDog | PetType.puddingDog,
            PetColor,
            string,
        ][] = [
            [PetType.blackDog, PetColor.black, 'black'],
            [PetType.puddingDog, PetColor.yellow, 'yellow'],
        ];
        const floorStates = [
            States.sitIdle,
            States.lie,
            States.walkRight,
            States.walkLeft,
            States.runRight,
            States.runLeft,
        ];
        for (const [petType, color, spriteColor] of dogs) {
            for (const state of floorStates) {
                const { pet, image, speech } = createExclusivePet(
                    petType,
                    color,
                    'Tester',
                );
                pet.recoverState({ currentStateEnum: state });
                const floorAction = pet.currentState;
                const hello = pet.hello;
                const left = pet.left;
                const bottom = pet.bottom;
                speech.textContent = 'kept';
                speech.style.display = 'none';
                assert.strictEqual(pet.lookAround(), true);
                assert.strictEqual(pet.currentStateEnum, States.lookAround);
                assert.strictEqual(pet.getState().currentStateEnum, state);
                const faces = new Set<string>();
                let resumed = false;
                for (let frame = 0; frame < 40 && !resumed; frame++) {
                    pet.nextFrame();
                    assert.strictEqual(pet.left, left);
                    assert.strictEqual(pet.bottom, bottom);
                    faces.add(image.style.transform);
                    if (frame === 0) {
                        assert.ok(
                            image.src.endsWith(`${spriteColor}_idle_8fps.gif`),
                        );
                    }
                    resumed = pet.currentStateEnum !== States.lookAround;
                }
                assert.ok(resumed);
                assert.strictEqual(pet.currentStateEnum, state);
                assert.strictEqual(pet.currentState, floorAction);
                assert.ok(faces.has('scaleX(-1)'));
                assert.ok(faces.has('scaleX(1)'));
                assert.strictEqual(pet.hello, hello);
                assert.strictEqual(speech.textContent, 'kept');
                assert.strictEqual(speech.style.display, 'none');
            }
        }

        const chasing = createExclusivePet(
            PetType.blackDog,
            PetColor.black,
            'Zane',
        );
        const canvas = document.createElement('canvas');
        canvas.height = 100;
        chasing.pet.recoverState({ currentStateEnum: States.walkRight });
        chasing.pet.chase(new BallState(10, 10, 0, 0), canvas);
        assert.strictEqual(chasing.pet.lookAround(), false);
        assert.strictEqual(chasing.pet.currentStateEnum, States.chase);

        const catImage = document.createElement('img');
        const cat = pets.createPet(
            PetType.cat,
            catImage,
            document.createElement('div'),
            document.createElement('div'),
            PetSize.small,
            40,
            0,
            'pet',
            0,
            'Cat',
        );
        cat.recoverState({ currentStateEnum: States.sitIdle });
        assert.strictEqual(cat.lookAround(), false);
        assert.strictEqual(readState(cat), States.sitIdle);
    });

    test('Panel quad-click looks around and does not also finish on a wave', () => {
        setPointerClientX(undefined);
        const mockState = new MockState();
        panel.allPets.reset();
        mockState.reset();
        panel.petPanelApp(
            'https://test.com',
            Theme.none,
            ColorThemeKind.dark,
            PetColor.black,
            PetSize.small,
            PetType.blackDog,
            true,
            true,
            mockState,
        );
        const element = panel.allPets.pets[0];
        const hello = element.pet.hello;
        for (let click = 1; click <= 4; click++) {
            clickPet(element.collision, 12);
            if (click === 2 || click === 4) {
                element.collision.dispatchEvent(
                    new window.MouseEvent('dblclick', { bubbles: true }),
                );
            }
        }
        assert.strictEqual(readState(element.pet), States.lookAround);
        assert.strictEqual(element.speech.style.display, 'none');
        assert.strictEqual(element.pet.hello, hello);
        panel.allPets.reset();
    });

    test('Dragging a dog slides it along the floor and does not throw the ball', () => {
        setPointerClientX(undefined);
        window.innerWidth = 800;
        const dogs: [PetType.blackDog | PetType.puddingDog, PetColor][] = [
            [PetType.blackDog, PetColor.black],
            [PetType.puddingDog, PetColor.yellow],
        ];
        for (const [petType, color] of dogs) {
            const { pet, image } = createExclusivePet(petType, color, 'Tester');
            pet.recoverState({ currentStateEnum: States.walkRight });
            const floorAction = pet.currentState;
            const bottom = pet.bottom;
            pet.positionLeft(20);
            assert.strictEqual(pet.beginFloorDrag(), true);
            pet.moveFloorDrag(80);
            assert.strictEqual(pet.left, 80);
            assert.strictEqual(pet.bottom, bottom);
            pet.nextFrame();
            assert.strictEqual(pet.left, 80);
            assert.ok(image.src.endsWith(`${color}_walk_8fps.gif`));
            pet.moveFloorDrag(-40);
            assert.strictEqual(pet.left, 0);
            pet.endFloorDrag();
            assert.strictEqual(pet.currentState, floorAction);
            assert.strictEqual(pet.hello.includes('Zane and Luna'), true);
        }

        const mockState = new MockState();
        panel.allPets.reset();
        mockState.reset();
        panel.petPanelApp(
            'https://test.com',
            Theme.none,
            ColorThemeKind.dark,
            PetColor.yellow,
            PetSize.small,
            PetType.puddingDog,
            true,
            true,
            mockState,
        );
        const element = panel.allPets.pets[0];
        element.pet.positionLeft(30);
        element.collision.dispatchEvent(
            new window.MouseEvent('mousedown', {
                button: 0,
                clientX: 30,
                bubbles: true,
            }),
        );
        assert.strictEqual(readState(element.pet), States.sitIdle);
        window.dispatchEvent(
            new window.MouseEvent('mousemove', {
                clientX: 90,
                buttons: 1,
                bubbles: true,
            }),
        );
        window.dispatchEvent(
            new window.MouseEvent('mouseup', { bubbles: true }),
        );
        assert.strictEqual(element.pet.left, 90);
        assert.notStrictEqual(readState(element.pet), States.chase);
        document.body.dispatchEvent(
            new window.MouseEvent('mousedown', {
                bubbles: true,
                clientX: 200,
                clientY: 40,
            }),
        );
        assert.strictEqual(readState(element.pet), States.chase);
        assert.strictEqual(element.pet.beginFloorDrag(), false);
        panel.allPets.reset();

        const cat = pets.createPet(
            PetType.cat,
            document.createElement('img'),
            document.createElement('div'),
            document.createElement('div'),
            PetSize.small,
            10,
            0,
            'pet',
            0,
            'Cat',
        );
        assert.strictEqual(cat.beginFloorDrag(), false);
    });

    test('One click on a lying dog yawns with the lie GIF, then sits up', async () => {
        setPointerClientX(undefined);
        const dogs: [
            PetType.blackDog | PetType.puddingDog,
            PetColor,
            string,
        ][] = [
            [PetType.blackDog, PetColor.black, 'black'],
            [PetType.puddingDog, PetColor.yellow, 'yellow'],
        ];
        for (const [petType, color, spriteColor] of dogs) {
            const { pet, image, speech } = createExclusivePet(
                petType,
                color,
                'Tester',
            );
            pet.recoverState({ currentStateEnum: States.walkRight });
            assert.strictEqual(pet.yawnToWake(), false);
            assert.strictEqual(pet.currentStateEnum, States.walkRight);
            pet.recoverState({ currentStateEnum: States.lie });
            const hello = pet.hello;
            const left = pet.left;
            assert.strictEqual(pet.yawnToWake(), true);
            pet.nextFrame();
            assert.ok(image.src.endsWith(`${spriteColor}_lie_8fps.gif`));
            assert.strictEqual(pet.left, left);
            let awake = false;
            for (let frame = 0; frame < 30 && !awake; frame++) {
                pet.nextFrame();
                assert.strictEqual(pet.left, left);
                awake = readState(pet) === States.sitIdle;
            }
            assert.ok(awake);
            pet.nextFrame();
            assert.ok(image.src.endsWith(`${spriteColor}_idle_8fps.gif`));
            assert.strictEqual(pet.hello, hello);
            assert.strictEqual(speech.style.display, 'none');
        }

        const mockState = new MockState();
        panel.allPets.reset();
        mockState.reset();
        panel.petPanelApp(
            'https://test.com',
            Theme.none,
            ColorThemeKind.dark,
            PetColor.black,
            PetSize.small,
            PetType.blackDog,
            false,
            true,
            mockState,
        );
        const element = panel.allPets.pets[0];
        element.pet.recoverState({ currentStateEnum: States.lie });
        clickPet(element.collision, 16);
        assert.strictEqual(readState(element.pet), States.lie);
        await new Promise((resolve) =>
            setTimeout(resolve, panel.PET_CLICK_SPAN_MS + 40),
        );
        assert.strictEqual(readState(element.pet), States.yawn);
        panel.allPets.reset();
    });

    test('Desk signals use the existing GIFs and only the allowed sentences', () => {
        setPointerClientX(undefined);
        const dogs: [
            PetType.blackDog | PetType.puddingDog,
            PetColor,
            string,
            string,
        ][] = [
            [PetType.blackDog, PetColor.black, 'black', '❤️'],
            [PetType.puddingDog, PetColor.yellow, 'yellow', '🍮❤️'],
        ];
        for (const [petType, color, spriteColor, heart] of dogs) {
            const { pet, image, speech } = createExclusivePet(
                petType,
                color,
                'Tester',
            );
            const hello = pet.hello;
            pet.recoverState({ currentStateEnum: States.walkRight });
            const left = pet.left;
            assert.strictEqual(pet.applyDeskSignal('sleep'), true);
            assert.strictEqual(pet.currentStateEnum, States.lie);
            assert.strictEqual(speech.textContent, DESK_PHRASE.asleep);
            pet.nextFrame();
            assert.ok(image.src.endsWith(`${spriteColor}_lie_8fps.gif`));
            for (let frame = 0; frame < 80; frame++) {
                pet.nextFrame();
                assert.strictEqual(pet.left, left);
                assert.strictEqual(pet.currentStateEnum, States.lie);
            }
            assert.strictEqual(speech.textContent, DESK_PHRASE.asleep);
            assert.strictEqual(pet.canSwipe, false);
            assert.strictEqual(pet.hello, hello);

            assert.strictEqual(pet.applyDeskSignal('2'), true);
            assert.strictEqual(pet.currentStateEnum, States.sitIdle);
            assert.strictEqual(speech.textContent, DESK_PHRASE.think);
            pet.nextFrame();
            assert.ok(image.src.endsWith(`${spriteColor}_idle_8fps.gif`));

            assert.strictEqual(pet.applyDeskSignal('type'), true);
            assert.strictEqual(pet.currentStateEnum, States.stepInPlace);
            assert.strictEqual(speech.style.display, 'none');
            pet.nextFrame();
            assert.ok(image.src.endsWith(`${spriteColor}_walk_8fps.gif`));
            assert.strictEqual(pet.left, left);

            assert.strictEqual(pet.applyDeskSignal('celebrate'), true);
            assert.strictEqual(pet.currentStateEnum, States.swipe);
            assert.strictEqual(speech.textContent, heart);
            assert.strictEqual(pet.hello, hello);

            const secret = 'C:\\secret\\notes.ts token';
            let chosen = '';
            assert.strictEqual(
                pet.applyDeskSignal('permission', secret, (choice) => {
                    chosen = choice;
                }),
                true,
            );
            const shown = readBubble(speech);
            assert.strictEqual(shown.includes(DESK_PHRASE.decide), true);
            assert.strictEqual(shown.includes('secret'), false);
            assert.strictEqual(shown.includes('notes'), false);
            const buttons = speech.querySelectorAll('button');
            assert.strictEqual(buttons.length, 2);
            assert.strictEqual(buttons[0].textContent, DESK_PHRASE.allow);
            assert.strictEqual(buttons[1].textContent, DESK_PHRASE.decline);
            buttons[0].dispatchEvent(
                new window.MouseEvent('click', { bubbles: true }),
            );
            assert.strictEqual(chosen, DESK_PHRASE.allow);
            assert.strictEqual(pet.currentStateEnum, States.sitIdle);
            assert.strictEqual(speech.style.display, 'none');

            pet.recoverState({ currentStateEnum: States.walkLeft });
            assert.strictEqual(
                pet.applyDeskSignal('permission', DESK_PHRASE.ask),
                true,
            );
            assert.strictEqual(
                readBubble(speech).includes(DESK_PHRASE.ask),
                true,
            );
            assert.strictEqual(pet.applyDeskSignal('build'), false);
            assert.strictEqual(pet.applyDeskSignal('5'), false);
            assert.strictEqual(pet.currentStateEnum, States.sitIdle);
            assert.strictEqual(pet.applyDeskSignal('clear'), true);
            pet.swipe();
            assert.strictEqual(speech.textContent, heart);

            const canvas = document.createElement('canvas');
            canvas.height = 80;
            pet.recoverState({ currentStateEnum: States.walkRight });
            pet.chase(new BallState(10, 10, 0, 0), canvas);
            assert.strictEqual(pet.applyDeskSignal('sleep'), false);
            assert.strictEqual(pet.currentStateEnum, States.chase);
            assert.strictEqual(pet.yawnToWake(), false);
            assert.strictEqual(pet.lookAround(), false);
        }

        const cat = pets.createPet(
            PetType.cat,
            document.createElement('img'),
            document.createElement('div'),
            document.createElement('div'),
            PetSize.small,
            10,
            0,
            'pet',
            0,
            'Cat',
        );
        cat.recoverState({ currentStateEnum: States.sitIdle });
        assert.strictEqual(cat.applyDeskSignal('think'), false);
        assert.strictEqual(readState(cat), States.sitIdle);

        const mockState = new MockState();
        panel.allPets.reset();
        mockState.reset();
        panel.petPanelApp(
            'https://test.com',
            Theme.none,
            ColorThemeKind.dark,
            PetColor.black,
            PetSize.small,
            PetType.blackDog,
            false,
            true,
            mockState,
        );
        window.dispatchEvent(
            new window.MessageEvent('message', {
                data: {
                    command: 'desk-signal',
                    signal: 7,
                    text: '/tmp/secret-path',
                },
            }),
        );
        const element = panel.allPets.pets[0];
        const shown = readBubble(element.speech);
        assert.strictEqual(shown.includes(DESK_PHRASE.decide), true);
        assert.strictEqual(shown.includes('secret'), false);
        element.speech
            .querySelectorAll('button')[1]
            .dispatchEvent(new window.MouseEvent('click', { bubbles: true }));
        const choice = mockState
            .getMessages()
            .find((message) => message.command === 'desk-choice');
        assert.strictEqual(choice?.text, DESK_PHRASE.decline);
        panel.allPets.reset();
    });

    test('A permission button press does not throw the ball', () => {
        setPointerClientX(undefined);
        const mockState = new MockState();
        panel.allPets.reset();
        mockState.reset();
        panel.petPanelApp(
            'https://test.com',
            Theme.none,
            ColorThemeKind.dark,
            PetColor.black,
            PetSize.small,
            PetType.blackDog,
            true,
            true,
            mockState,
        );
        window.dispatchEvent(
            new window.MessageEvent('message', {
                data: { command: 'desk-signal', signal: 'permission' },
            }),
        );
        const element = panel.allPets.pets[0];
        const button = element.speech.querySelector('button');
        assert.ok(button);
        button.dispatchEvent(
            new window.MouseEvent('mousedown', {
                button: 0,
                clientX: 12,
                clientY: 12,
                bubbles: true,
            }),
        );
        assert.strictEqual(readState(element.pet), States.sitIdle);
        panel.allPets.reset();
    });

    test('Leaving the panel releases a floor drag', () => {
        setPointerClientX(undefined);
        window.innerWidth = 800;
        const mockState = new MockState();
        panel.allPets.reset();
        mockState.reset();
        panel.petPanelApp(
            'https://test.com',
            Theme.none,
            ColorThemeKind.dark,
            PetColor.black,
            PetSize.small,
            PetType.blackDog,
            false,
            true,
            mockState,
        );
        const element = panel.allPets.pets[0];
        element.pet.recoverState({ currentStateEnum: States.walkRight });
        element.pet.positionLeft(40);
        element.collision.dispatchEvent(
            new window.MouseEvent('mousedown', {
                button: 0,
                clientX: 40,
                bubbles: true,
            }),
        );
        window.dispatchEvent(
            new window.MouseEvent('mousemove', {
                clientX: 100,
                buttons: 1,
                bubbles: true,
            }),
        );
        assert.strictEqual(element.pet.left, 100);
        document.documentElement.dispatchEvent(
            new window.MouseEvent('mouseleave', { bubbles: true }),
        );
        setPointerClientX(undefined);
        const parked = element.pet.left;
        element.pet.nextFrame();
        assert.ok(element.pet.left > parked);
        panel.allPets.reset();
    });

    test('A writing pause gives the desk prompt back', () => {
        setPointerClientX(undefined);
        const { pet, speech } = createExclusivePet(
            PetType.blackDog,
            PetColor.black,
            'Zane',
        );
        pet.recoverState({ currentStateEnum: States.walkRight });
        assert.strictEqual(pet.applyDeskSignal('think'), true);
        assert.strictEqual(pet.noticeEditorWriting(), true);
        assert.strictEqual(speech.textContent, '你在寫東西');
        for (let frame = 0; frame < WRITING_NOTICE_FRAMES; frame++) {
            pet.nextFrame();
        }
        assert.strictEqual(speech.textContent, DESK_PHRASE.think);
        assert.strictEqual(pet.currentStateEnum, States.sitIdle);

        let chosen = '';
        assert.strictEqual(
            pet.applyDeskSignal('permission', DESK_PHRASE.ask, (choice) => {
                chosen = choice;
            }),
            true,
        );
        assert.strictEqual(pet.noticeEditorWriting(), true);
        for (let frame = 0; frame < WRITING_NOTICE_FRAMES; frame++) {
            pet.nextFrame();
        }
        assert.strictEqual(readBubble(speech).includes(DESK_PHRASE.ask), true);
        const decline = speech.querySelectorAll('button')[1];
        decline.dispatchEvent(
            new window.MouseEvent('click', { bubbles: true }),
        );
        assert.strictEqual(chosen, DESK_PHRASE.decline);
    });

    test('The speech bubble stacks above the foreground layer', () => {
        const css = readFileSync(
            path.join(extensionRoot, 'media', 'pets.css'),
            'utf8',
        );
        const bubble = Number(css.match(/--bubble-z-index:\s*(\d+)/)?.[1]);
        const foreground = Number(
            css.match(/--foreground-z-index:\s*(\d+)/)?.[1],
        );
        assert.ok(bubble > foreground);
    });
});

suite('Pet State Recovery Test Suite', () => {
    function createTestPet(petType: PetType) {
        const petImageEl = global.document.createElement(
            'img',
        ) as HTMLImageElement;
        const petDivEl = global.document.createElement('div') as HTMLDivElement;
        const petSpeechEl = global.document.createElement(
            'div',
        ) as HTMLDivElement;
        return pets.createPet(
            String(petType),
            petImageEl,
            petDivEl,
            petSpeechEl,
            PetSize.medium,
            0,
            0,
            'testPet',
            0,
            'Tester',
        );
    }

    /// Every state a pet can be saved in: the states of its own sequence, plus
    /// the ones entered from outside it by hovering, balls and friends.
    function persistableStates(petType: PetType): States[] {
        const sequence = (createTestPet(petType) as any).sequence;
        const states = new Set<States>([sequence.startingState]);
        sequence.sequenceStates.forEach((node: any) => {
            states.add(node.state);
            node.possibleNextStates.forEach((next: States) => states.add(next));
        });
        states.add(States.swipe);
        states.add(States.chase);
        states.add(States.chaseFriend);
        return [...states];
    }

    ALL_PETS.forEach((petType) => {
        test(
            'Test ' + String(petType) + ' recovers from every saved state',
            () => {
                persistableStates(petType).forEach((state) => {
                    const pet = createTestPet(petType);
                    pet.recoverState({ currentStateEnum: state });
                    /// Long enough for the state to run out and pick a
                    /// successor, which is where an unrecoverable state throws.
                    for (let i = 0; i < 200; i++) {
                        pet.nextFrame();
                    }
                });
            },
        );
    });

    test('Test a swiping pet saves the state it was interrupted in', () => {
        const pet = createTestPet(PetType.cat);
        pet.recoverState({ currentStateEnum: States.walkRight });
        pet.swipe();

        assert.strictEqual(pet.getState().currentStateEnum, States.walkRight);
    });

    test('Test a pet interrupted mid-swipe survives a reload', () => {
        const pet = createTestPet(PetType.cat);
        pet.recoverState({ currentStateEnum: States.walkRight });
        pet.swipe();

        /// The panel is torn down and rebuilt while the pet is mid-swipe.
        const restored = createTestPet(PetType.cat);
        restored.recoverState(pet.getState());
        for (let i = 0; i < 200; i++) {
            restored.nextFrame();
        }

        assert.notStrictEqual(
            restored.getState().currentStateEnum,
            States.swipe,
        );
    });
});

suite('Change Theme Test Suite', () => {
    const COMMAND = 'vscode-pets.change-theme';
    const originalShowQuickPick = vscode.window.showQuickPick;

    suiteSetup(async () => {
        await vscode.extensions
            .getExtension('tonybaloney.vscode-pets')
            ?.activate();
    });

    teardown(async () => {
        (vscode.window as any).showQuickPick = originalShowQuickPick;
        await vscode.workspace
            .getConfiguration('vscode-pets')
            .update('theme', Theme.none, vscode.ConfigurationTarget.Global);
    });

    test('Test change-theme command is registered', async () => {
        const commands = await vscode.commands.getCommands(true);
        assert.ok(commands.includes(COMMAND));
    });

    test('Test change-theme QuickPick lists all themes', async () => {
        let captured: any[] = [];
        (vscode.window as any).showQuickPick = (items: any[]) => {
            captured = items;
            return Promise.resolve(undefined);
        };
        await vscode.commands.executeCommand(COMMAND);
        assert.deepStrictEqual(
            captured.map((i) => i.value),
            ALL_THEMES,
        );
    });

    ALL_THEMES.forEach((theme) => {
        test('Test change-theme persists ' + String(theme), async () => {
            (vscode.window as any).showQuickPick = () =>
                Promise.resolve({ label: String(theme), value: theme });
            await vscode.commands.executeCommand(COMMAND);
            assert.strictEqual(
                vscode.workspace
                    .getConfiguration('vscode-pets')
                    .get<Theme>('theme'),
                theme,
            );
        });
    });

    test('Test change-theme cancel leaves theme unchanged', async () => {
        await vscode.workspace
            .getConfiguration('vscode-pets')
            .update('theme', Theme.forest, vscode.ConfigurationTarget.Global);
        (vscode.window as any).showQuickPick = () => Promise.resolve(undefined);
        await vscode.commands.executeCommand(COMMAND);
        assert.strictEqual(
            vscode.workspace
                .getConfiguration('vscode-pets')
                .get<Theme>('theme'),
            Theme.forest,
        );
    });
});

suite('Editor Text Change Test Suite', () => {
    suiteSetup(async () => {
        await vscode.extensions
            .getExtension('tonybaloney.vscode-pets')
            ?.activate();
    });

    test('An open editor edit becomes a command with no document text', async () => {
        const doc = await vscode.workspace.openTextDocument({
            content: 'hello',
            language: 'plaintext',
        });
        const editor = await vscode.window.showTextDocument(doc);
        let captured: vscode.TextDocumentChangeEvent | undefined;
        const subscription = vscode.workspace.onDidChangeTextDocument(
            (event) => {
                if (event.document === doc && event.contentChanges.length > 0) {
                    captured = event;
                }
            },
        );
        const typed = 'typed-secret-token';
        await editor.edit((builder) => {
            builder.insert(new vscode.Position(0, 0), typed);
        });
        subscription.dispose();
        assert.ok(captured);
        const message = messageForEditorTextChange(captured);
        assert.deepStrictEqual(message, {
            command: 'editor-text-changed',
        });
        const encoded = JSON.stringify(message);
        assert.strictEqual(encoded.includes(typed), false);
        assert.strictEqual(encoded.includes('hello'), false);
        assert.strictEqual(encoded.includes(doc.uri.toString()), false);
    });

    test('Hidden documents and empty edits do not notify the panel', async () => {
        const hidden = await vscode.workspace.openTextDocument({
            content: 'hidden-file-name.ts',
        });
        await vscode.commands.executeCommand(
            'workbench.action.closeAllEditors',
        );
        let hiddenEvent: vscode.TextDocumentChangeEvent | undefined;
        const subscription = vscode.workspace.onDidChangeTextDocument(
            (event) => {
                if (event.document === hidden) {
                    hiddenEvent = event;
                }
            },
        );
        const edit = new vscode.WorkspaceEdit();
        edit.insert(hidden.uri, new vscode.Position(0, 0), 'z');
        await vscode.workspace.applyEdit(edit);
        if (!hiddenEvent) {
            await new Promise((resolve) => setTimeout(resolve, 50));
        }
        subscription.dispose();
        // A newer VS Code may reveal the untitled document while applying
        // the edit. Close it again so the check is about a hidden document.
        await vscode.commands.executeCommand(
            'workbench.action.closeAllEditors',
        );
        assert.ok(hiddenEvent);
        assert.strictEqual(
            vscode.window.visibleTextEditors.some(
                (editor) => editor.document === hidden,
            ),
            false,
        );
        assert.strictEqual(messageForEditorTextChange(hiddenEvent), undefined);
        assert.strictEqual(
            messageForEditorTextChange({
                document: hidden,
                contentChanges: [],
                reason: undefined,
            } as unknown as vscode.TextDocumentChangeEvent),
            undefined,
        );
    });
});

suite('Bongo input poses', () => {
    const extensionRoot = path.resolve(__dirname, '../../..');

    function signatureSet(actions: BongoAction[]) {
        const signatures = new Set<string>();
        for (const action of actions) {
            assert.notStrictEqual(action.id, BONGO_DEFAULT_ACTION.id);
            const signature = bongoVisualSignature(action);
            assert.ok(!signatures.has(signature), signature);
            signatures.add(signature);
        }
        return signatures;
    }

    test('Gives each letter, mouse button, and gamepad button its own pose', () => {
        const letters = [];
        for (const letter of 'ABCDEFGHIJKLMNOPQRSTUVWXYZ') {
            const action = actionForKeyboard(`Key${letter}`);
            letters.push(action);
            assert.strictEqual(
                actionForTypedText(letter.toLowerCase()).id,
                action.id,
            );
            assert.strictEqual(actionForTypedText(letter).id, action.id);
        }
        signatureSet(letters);
        assert.strictEqual(actionForKeyboard('KeyA').facing, 'left');
        assert.strictEqual(actionForKeyboard('KeyL').facing, 'right');
        assert.notStrictEqual(
            bongoVisualSignature(actionForKeyboard('KeyA')),
            bongoVisualSignature(actionForKeyboard('KeyL')),
        );

        const keys = [
            'Space',
            'Enter',
            'Backspace',
            'Tab',
            'Escape',
            'ArrowLeft',
            'ArrowRight',
            'ArrowUp',
            'ArrowDown',
        ];
        for (const digit of '0123456789') {
            keys.push(`Digit${digit}`);
        }
        signatureSet(keys.map((code) => actionForKeyboard(code)));
        assert.strictEqual(
            actionForKeyboard('NumpadEnter').id,
            actionForKeyboard('Enter').id,
        );
        assert.strictEqual(
            actionForKeyboard('Numpad3').id,
            actionForKeyboard('Digit3').id,
        );
        assert.strictEqual(actionForKeyboard('F5').id, 'default');
        assert.strictEqual(actionForKeyboard('ShiftLeft').id, 'default');
        assert.strictEqual(actionForKeyboard('F5').sprite, 'swipe');

        const mouse = [0, 1, 2, 3, 4].map((button) =>
            actionForMouseButton(button),
        );
        signatureSet(mouse);
        assert.strictEqual(actionForMouseButton(5).id, 'default');

        const pads = [];
        for (let index = 0; index <= 16; index++) {
            pads.push(actionForGamepadButton(index));
        }
        signatureSet(pads);
        assert.strictEqual(actionForGamepadButton(17).id, 'default');
    });

    test('Maps editor text the host can see and ignores output and pastes', () => {
        assert.strictEqual(
            actionForEditorChange({ text: 'a', rangeLength: 0 })?.id,
            actionForKeyboard('KeyA').id,
        );
        assert.strictEqual(
            actionForEditorChange({ text: '\n', rangeLength: 0 })?.id,
            actionForKeyboard('Enter').id,
        );
        assert.strictEqual(
            actionForEditorChange({ text: '', rangeLength: 1 })?.id,
            actionForKeyboard('Backspace').id,
        );
        assert.strictEqual(
            actionForEditorChange({ text: 'k', rangeLength: 4 })?.id,
            actionForKeyboard('KeyK').id,
        );
        assert.strictEqual(
            actionForEditorChange({ text: 'clipboard text', rangeLength: 0 }),
            undefined,
        );
        assert.strictEqual(actionForTypedText('.').id, 'default');
        assert.strictEqual(editorSchemeIsUserTyping('file'), true);
        assert.strictEqual(editorSchemeIsUserTyping('untitled'), true);
        assert.strictEqual(editorSchemeIsUserTyping('output'), false);
        assert.strictEqual(
            editorSchemeIsUserTyping('vscode-notebook-cell-output'),
            false,
        );
    });

    test('Falls back to a GIF the pet actually has', () => {
        assert.strictEqual(spriteForPet('black-dog', 'lie'), 'lie');
        assert.strictEqual(spriteForPet('pudding-dog', 'swipe'), 'swipe');
        assert.strictEqual(spriteForPet('turtle', 'swipe'), 'swipe');
        assert.strictEqual(spriteForPet('turtle', 'walk_fast'), 'walk_fast');
        assert.strictEqual(spriteForPet('deno', 'walk_fast'), 'walk_fast');
        assert.strictEqual(spriteForPet('raccoon', 'walk_fast'), 'walk_fast');
        assert.strictEqual(spriteForPet('fox', 'lie'), 'lie');
        assert.strictEqual(spriteForPet('monkey', 'walk_fast'), 'swipe');
        assert.strictEqual(spriteForPet('rocky', 'with_ball'), 'swipe');
    });

    test('Reports whether the panel can receive a gamepad', () => {
        assert.strictEqual(probeGamepadApi({}), 'unavailable');
        assert.strictEqual(
            probeGamepadApi({
                getGamepads: () => {
                    throw new Error('blocked');
                },
            }),
            'unavailable',
        );
        assert.strictEqual(
            probeGamepadApi({ getGamepads: () => [] }),
            'available',
        );
        const edges = gamepadPressEdges(
            [
                { pressed: true, value: 1 },
                { pressed: false, value: 0.2 },
                { pressed: false, value: 0.8 },
            ],
            [true, false, false],
        );
        assert.deepStrictEqual(edges.pressedIndexes, [2]);
        assert.deepStrictEqual(edges.down, [true, false, true]);
    });

    test('Plays distinct GIF poses for keys without interrupting a ball chase', () => {
        const image = document.createElement('img');
        const speech = document.createElement('div');
        const pet = pets.createPet(
            PetType.blackDog,
            image,
            document.createElement('div'),
            speech,
            PetSize.small,
            40,
            0,
            path.join(extensionRoot, 'media', 'black-dog', 'black'),
            0,
            'Zane',
        );
        assert.ok(pet instanceof BlackDog);
        setPointerClientX(400);
        try {
            pet.recoverState({ currentStateEnum: States.walkRight });
            const leftKey = actionForKeyboard('KeyA');
            const rightKey = actionForKeyboard('KeyL');
            pet.playBongo(leftKey);
            assert.strictEqual(pet.canSwipe, false);
            pet.nextFrame();
            assert.strictEqual(pet.currentStateEnum, States.bongo);
            assert.ok(
                image.src.endsWith(
                    `black_${spriteForPet('black-dog', leftKey.sprite)}_8fps.gif`,
                ),
            );
            assert.strictEqual(image.style.transform, 'scaleX(-1)');
            assert.notStrictEqual(speech.style.display, 'block');
            assert.strictEqual(
                pet.getState().currentStateEnum,
                States.walkRight,
            );

            pet.playBongo(rightKey);
            pet.nextFrame();
            assert.ok(
                image.src.endsWith(
                    `black_${spriteForPet('black-dog', rightKey.sprite)}_8fps.gif`,
                ),
            );
            assert.strictEqual(image.style.transform, 'scaleX(1)');
            for (let frame = 0; frame < rightKey.holdFrames - 1; frame++) {
                pet.nextFrame();
            }
            assert.strictEqual(pet.currentStateEnum, States.walkRight);

            const canvas = document.createElement('canvas');
            canvas.height = 400;
            const ball = new BallState(10, 10, 0, 0);
            pet.chase(ball, canvas);
            pet.playBongo(leftKey);
            assert.strictEqual(pet.currentStateEnum, States.chase);

            const natural = actionForKeyboard('Space');
            pet.recoverState({ currentStateEnum: States.sitIdle });
            setPointerClientX(0);
            pet.playBongo(natural);
            pet.nextFrame();
            assert.strictEqual(image.style.transform, 'scaleX(-1)');
            setPointerClientX(500);
            pet.nextFrame();
            assert.strictEqual(image.style.transform, 'scaleX(1)');
        } finally {
            setPointerClientX(undefined);
        }
    });

    test('A chase keeps the floor action a pose already saved', () => {
        function blackDog(name: string) {
            const pet = pets.createPet(
                PetType.blackDog,
                document.createElement('img'),
                document.createElement('div'),
                document.createElement('div'),
                PetSize.small,
                40,
                0,
                path.join(extensionRoot, 'media', 'black-dog', 'black'),
                0,
                name,
            );
            assert.ok(pet instanceof BlackDog);
            return pet;
        }
        const canvas = document.createElement('canvas');
        canvas.height = 400;
        const ball = new BallState(10, 10, 0, 0);

        const posing = blackDog('Zane');
        posing.recoverState({ currentStateEnum: States.walkRight });
        posing.playBongo(actionForKeyboard('KeyA'));
        posing.chase(ball, canvas);
        assert.strictEqual(posing.currentStateEnum, States.chase);
        assert.strictEqual(
            posing.getState().currentStateEnum,
            States.walkRight,
        );

        const waving = blackDog('Kuro');
        waving.recoverState({ currentStateEnum: States.walkLeft });
        waving.swipe();
        waving.chase(ball, canvas);
        assert.strictEqual(waving.getState().currentStateEnum, States.walkLeft);

        const following = blackDog('Shadow');
        setPointerClientX(400);
        try {
            following.recoverState({ currentStateEnum: States.sitIdle });
            following.nextFrame();
            assert.strictEqual(following.currentStateEnum, States.chaseCursor);
            following.chase(ball, canvas);
            assert.strictEqual(
                following.getState().currentStateEnum,
                States.sitIdle,
            );
        } finally {
            setPointerClientX(undefined);
        }

        const leader = blackDog('Luna');
        const buddy = blackDog('Mochi');
        leader.recoverState({ currentStateEnum: States.walkRight });
        leader.playBongo(actionForKeyboard('KeyA'));
        buddy.recoverState({ currentStateEnum: States.runRight });
        assert.ok(leader.makeFriendsWith(buddy));
        leader.nextFrame();
        assert.strictEqual(leader.currentStateEnum, States.chaseFriend);
        assert.strictEqual(
            leader.getState().currentStateEnum,
            States.walkRight,
        );
    });

    test('A later chase saves the floor action it just interrupted', () => {
        const pet = pets.createPet(
            PetType.blackDog,
            document.createElement('img'),
            document.createElement('div'),
            document.createElement('div'),
            PetSize.small,
            40,
            0,
            path.join(extensionRoot, 'media', 'black-dog', 'black'),
            0,
            'Zane',
        );
        assert.ok(pet instanceof BlackDog);
        const canvas = document.createElement('canvas');
        canvas.height = 400;
        setPointerClientX(400);
        try {
            pet.recoverState({ currentStateEnum: States.walkRight });
            pet.nextFrame();
            assert.strictEqual(pet.currentStateEnum, States.chaseCursor);
            const firstBall = new BallState(10, 10, 0, 0);
            pet.chase(firstBall, canvas);
            assert.strictEqual(
                pet.getState().currentStateEnum,
                States.walkRight,
            );
            firstBall.paused = true;
            pet.nextFrame();
            assert.notStrictEqual(pet.currentStateEnum, States.chase);
        } finally {
            setPointerClientX(undefined);
        }
        pet.recoverState({ currentStateEnum: States.runLeft });
        pet.chase(new BallState(10, 10, 0, 0), canvas);
        assert.strictEqual(pet.currentStateEnum, States.chase);
        assert.strictEqual(pet.getState().currentStateEnum, States.runLeft);
    });

    test('A chase saves standing, the ball, a sequence swipe, and a writing floor', () => {
        function makePet(type: PetType, name: string, root: string) {
            return pets.createPet(
                type,
                document.createElement('img'),
                document.createElement('div'),
                document.createElement('div'),
                PetSize.small,
                40,
                0,
                root,
                0,
                name,
            );
        }
        const canvas = document.createElement('canvas');
        canvas.height = 400;
        const ball = new BallState(800, 10, 0, 0);

        const standing = makePet(
            PetType.skeleton,
            'Bones',
            path.join(extensionRoot, 'media', 'skeleton', 'white'),
        );
        standing.recoverState({ currentStateEnum: States.standRight });
        standing.chase(ball, canvas);
        assert.strictEqual(
            standing.getState().currentStateEnum,
            States.standRight,
        );

        const holding = makePet(
            PetType.blackDog,
            'Zane',
            path.join(extensionRoot, 'media', 'black-dog', 'black'),
        );
        holding.recoverState({ currentStateEnum: States.idleWithBall });
        holding.chase(ball, canvas);
        assert.strictEqual(
            holding.getState().currentStateEnum,
            States.idleWithBall,
        );

        const chicken = makePet(
            PetType.chicken,
            'Nugget',
            path.join(extensionRoot, 'media', 'chicken', 'white'),
        );
        chicken.recoverState({ currentStateEnum: States.swipe });
        chicken.chase(ball, canvas);
        assert.strictEqual(chicken.getState().currentStateEnum, States.swipe);

        const writer = makePet(
            PetType.blackDog,
            'Kuro',
            path.join(extensionRoot, 'media', 'black-dog', 'black'),
        );
        assert.ok(writer instanceof BlackDog);
        setPointerClientX(400);
        try {
            writer.recoverState({ currentStateEnum: States.sitIdle });
            writer.nextFrame();
            assert.strictEqual(writer.currentStateEnum, States.chaseCursor);
            assert.strictEqual(writer.noticeEditorWriting(), true);
            writer.chase(ball, canvas);
            assert.strictEqual(writer.currentStateEnum, States.chase);
            assert.strictEqual(writer.holdState, undefined);
            assert.strictEqual(
                writer.getState().currentStateEnum,
                States.sitIdle,
            );
        } finally {
            setPointerClientX(undefined);
        }

        const hovered = makePet(
            PetType.blackDog,
            'Luna',
            path.join(extensionRoot, 'media', 'black-dog', 'black'),
        );
        assert.ok(hovered instanceof BlackDog);
        hovered.recoverState({ currentStateEnum: States.walkLeft });
        hovered.chase(ball, canvas);
        hovered.swipe();
        assert.strictEqual(hovered.currentStateEnum, States.swipe);
        assert.strictEqual(
            hovered.getState().currentStateEnum,
            States.walkLeft,
        );
        for (let frame = 0; frame < 20; frame++) {
            hovered.nextFrame();
        }
        assert.strictEqual(hovered.currentStateEnum, States.chase);
        assert.strictEqual(
            hovered.getState().currentStateEnum,
            States.walkLeft,
        );
    });

    test('Panel keydown uses the existing GIF and editor ids round-trip', () => {
        const mockState = new MockState();
        panel.allPets.reset();
        panel.petPanelApp(
            'https://test.com',
            Theme.none,
            ColorThemeKind.dark,
            PetColor.yellow,
            PetSize.small,
            PetType.puddingDog,
            false,
            true,
            mockState,
            'on',
        );
        const created = panel.allPets.pets[0];
        assert.ok(created);
        assert.ok(created.pet instanceof PuddingDog);
        created.pet.recoverState({ currentStateEnum: States.sitIdle });
        document.dispatchEvent(
            new window.KeyboardEvent('keydown', {
                code: 'KeyW',
                bubbles: true,
            }),
        );
        created.pet.nextFrame();
        const action = actionForKeyboard('KeyW');
        assert.strictEqual(created.pet.currentStateEnum, States.bongo);
        assert.ok(
            created.el.src.endsWith(
                `yellow_${spriteForPet('pudding-dog', action.sprite)}_8fps.gif`,
            ),
        );
        document.dispatchEvent(
            new window.MouseEvent('mousedown', { button: 2, bubbles: true }),
        );
        created.pet.nextFrame();
        const mouse = actionForMouseButton(2);
        assert.ok(
            created.el.src.endsWith(
                `yellow_${spriteForPet('pudding-dog', mouse.sprite)}_8fps.gif`,
            ),
        );
        assert.notStrictEqual(action.id, mouse.id);
        const reported = mockState
            .getMessages()
            .some((message) => message.command === 'bongo-gamepad');
        assert.strictEqual(reported, true);
        panel.allPets.reset();
        setPointerClientX(undefined);
    });

    test('Shows the gamepad setting as unavailable when the panel cannot receive one', () => {
        const manifest: {
            contributes: {
                configuration: {
                    properties: Record<
                        string,
                        {
                            enum?: string[];
                            enumItemLabels?: string[];
                            default?: string;
                        }
                    >;
                }[];
            };
        } = JSON.parse(
            readFileSync(path.join(extensionRoot, 'package.json'), 'utf8'),
        );
        const setting =
            manifest.contributes.configuration[0].properties[
                'vscode-pets.bongoGamepad'
            ];
        assert.deepStrictEqual(setting.enum, ['on', 'off', 'unavailable']);
        assert.strictEqual(setting.default, 'on');
        assert.strictEqual(
            setting.enum?.length,
            setting.enumItemLabels?.length,
        );
        const labels: Record<string, string> = JSON.parse(
            readFileSync(path.join(extensionRoot, 'package.nls.json'), 'utf8'),
        );
        assert.ok(labels['vscode-pets.bongoGamepad.unavailable']);
        const traditional: Record<string, string> = JSON.parse(
            readFileSync(
                path.join(extensionRoot, 'package.nls.zh-tw.json'),
                'utf8',
            ),
        );
        assert.ok(
            traditional['vscode-pets.bongoGamepad.description'].includes(
                '不可用',
            ),
        );
        assert.ok(
            traditional['vscode-pets.bongoGamepad.description'].includes(
                '鍵盤',
            ),
        );
    });
});
