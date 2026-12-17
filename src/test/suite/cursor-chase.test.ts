import * as assert from 'assert';
import { PetColor, PetSize, PetType } from '../../common/types';
import { BasePetType } from '../../panel/basepettype';
import { LEDGE } from '../../panel/ledge';
import * as pets from '../../panel/pets';
import {
    BallState,
    CURSOR_ALERT_FRAMES,
    CURSOR_LIE_FRAMES,
    CURSOR_SCRATCH_FRAMES,
    CursorCompass,
    States,
    chaseCompass,
    setPointerClientX,
} from '../../panel/states';

function mockPanelWindow() {
    if (
        global.document?.getElementById?.('petsContainer') &&
        global.document.getElementById('ballCanvas') &&
        global.document.getElementById('foreground') &&
        global.document.getElementById('background')
    ) {
        return;
    }
    // Same shell as the panel tests. Replacing a document that already has
    // the ball canvas would make a later throw look like a no-op.
    const html = `<!DOCTYPE html>
        <html><body>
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
    const document = new jsdom.JSDOM(html);
    const window = document.window;
    global.document = window.document;
    global.window = window;
    window.console = global.console;
}

mockPanelWindow();

function createPet(petType: PetType, color: PetColor, name: string) {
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
        `media/${petType}/${color}`,
        0,
        name,
    ) as BasePetType;
    return { pet, image, speech };
}

function pointAt(x: number, bottom: number) {
    setPointerClientX(x, window.innerHeight - bottom);
}

suite('Cursor chase oneko motions', () => {
    teardown(() => {
        setPointerClientX(undefined);
    });

    test('Names the eight compass directions', () => {
        assert.strictEqual(chaseCompass(0, 10), 'N');
        assert.strictEqual(chaseCompass(0, -10), 'S');
        assert.strictEqual(chaseCompass(-10, 0), 'E');
        assert.strictEqual(chaseCompass(10, 0), 'W');
        assert.strictEqual(chaseCompass(-10, 10), 'NE');
        assert.strictEqual(chaseCompass(10, 10), 'NW');
        assert.strictEqual(chaseCompass(-10, -10), 'SE');
        assert.strictEqual(chaseCompass(10, -10), 'SW');
        assert.strictEqual(chaseCompass(0, 0), undefined);
        const shallow = (20 * Math.PI) / 180;
        assert.strictEqual(
            chaseCompass(-Math.cos(shallow), Math.sin(shallow)),
            'E',
        );
        const diagonal = (50 * Math.PI) / 180;
        assert.strictEqual(
            chaseCompass(-Math.cos(diagonal), Math.sin(diagonal)),
            'NE',
        );
    });

    test('Runs in eight directions, including straight up and down, on the run gif', () => {
        assert.ok(
            window.innerWidth >= 400 && window.innerHeight >= 400,
            `panel is ${window.innerWidth}x${window.innerHeight}`,
        );
        const originX = Math.floor(window.innerWidth / 2);
        const originY = Math.floor(window.innerHeight / 2);
        const directions: Array<{
            compass: CursorCompass;
            x: number;
            y: number;
        }> = [
            { compass: 'N', x: 0, y: 1 },
            { compass: 'S', x: 0, y: -1 },
            { compass: 'E', x: 1, y: 0 },
            { compass: 'W', x: -1, y: 0 },
            { compass: 'NE', x: 1, y: 1 },
            { compass: 'NW', x: -1, y: 1 },
            { compass: 'SE', x: 1, y: -1 },
            { compass: 'SW', x: -1, y: -1 },
        ];
        for (const direction of directions) {
            const { pet, image } = createPet(
                PetType.blackDog,
                PetColor.black,
                'Zane',
            );
            pet.positionLeft(originX);
            pet.positionBottom(originY);
            pointAt(originX + direction.x * 180, originY + direction.y * 180);
            for (let frame = 0; frame < 8; frame++) {
                pet.nextFrame();
            }
            const movedX = pet.left - originX;
            const movedY = pet.bottom - originY;
            assert.strictEqual(
                pet.currentStateEnum,
                States.chaseCursor,
                direction.compass,
            );
            assert.strictEqual(pet.currentState.spriteLabel, 'run');
            assert.ok(image.src.endsWith('black_run_8fps.gif'));
            assert.strictEqual(pet.isPlaying, false);
            if (direction.x === 0) {
                assert.strictEqual(movedX, 0, direction.compass);
            } else {
                assert.strictEqual(
                    Math.sign(movedX),
                    direction.x,
                    direction.compass,
                );
            }
            if (direction.y === 0) {
                assert.strictEqual(movedY, 0, direction.compass);
            } else {
                assert.strictEqual(
                    Math.sign(movedY),
                    direction.y,
                    direction.compass,
                );
            }
            if (direction.x !== 0 && direction.y !== 0) {
                assert.ok(
                    Math.abs(Math.abs(movedX) - Math.abs(movedY)) < 0.001,
                    direction.compass,
                );
            }
            if (direction.x > 0) {
                assert.strictEqual(image.style.transform, 'scaleX(1)');
            } else if (direction.x < 0) {
                assert.strictEqual(image.style.transform, 'scaleX(-1)');
            }
        }
    });

    test('Lies beside a still pointer, alerts with idle, then runs again', () => {
        const { pet, image } = createPet(
            PetType.blackDog,
            PetColor.black,
            'Kuro',
        );
        pet.positionLeft(200);
        pet.positionBottom(120);
        pointAt(200, 120);
        pet.nextFrame();
        assert.strictEqual(pet.currentState.spriteLabel, 'run');
        pet.nextFrame();
        assert.strictEqual(pet.currentState.spriteLabel, 'lie');
        pet.nextFrame();
        assert.ok(image.src.endsWith('black_lie_8fps.gif'));
        assert.strictEqual(pet.left, 200);
        assert.strictEqual(pet.bottom, 120);

        pointAt(200, 320);
        pet.nextFrame();
        const parkedLeft = pet.left;
        const parkedBottom = pet.bottom;
        pet.nextFrame();
        assert.ok(image.src.endsWith('black_idle_8fps.gif'));
        assert.strictEqual(pet.currentState.spriteLabel, 'idle');
        assert.strictEqual(pet.left, parkedLeft);
        assert.strictEqual(pet.bottom, parkedBottom);
        for (let frame = 0; frame < CURSOR_ALERT_FRAMES - 2; frame++) {
            pet.nextFrame();
            assert.strictEqual(pet.currentState.spriteLabel, 'idle');
            assert.strictEqual(pet.left, parkedLeft);
            assert.strictEqual(pet.bottom, parkedBottom);
        }
        pet.nextFrame();
        assert.strictEqual(pet.currentState.spriteLabel, 'run');
        assert.ok(pet.bottom > parkedBottom);
        pet.nextFrame();
        assert.ok(image.src.endsWith('black_run_8fps.gif'));
    });

    test('Scratches with the swipe gif, facing a side wall, without a bubble', () => {
        const black = createPet(PetType.blackDog, PetColor.black, 'Shadow');
        black.pet.positionLeft(0);
        black.pet.positionBottom(80);
        pointAt(0, 80);
        black.pet.nextFrame();
        assert.strictEqual(black.pet.currentState.spriteLabel, 'run');
        for (let frame = 0; frame < CURSOR_LIE_FRAMES - 1; frame++) {
            black.pet.nextFrame();
            assert.strictEqual(black.pet.currentState.spriteLabel, 'lie');
        }
        black.pet.nextFrame();
        assert.strictEqual(black.pet.currentState.spriteLabel, 'swipe');
        black.pet.nextFrame();
        assert.ok(black.image.src.endsWith('black_swipe_8fps.gif'));
        assert.strictEqual(black.image.style.transform, 'scaleX(-1)');
        assert.strictEqual(black.speech.style.display, 'none');
        assert.strictEqual(
            black.pet.hello,
            'Woof! Exclusive companion for Zane and Luna! 🐾',
        );
        for (let frame = 0; frame < CURSOR_SCRATCH_FRAMES - 2; frame++) {
            black.pet.nextFrame();
            assert.strictEqual(black.pet.currentState.spriteLabel, 'swipe');
        }
        black.pet.nextFrame();
        assert.strictEqual(black.pet.currentState.spriteLabel, 'lie');

        const pudding = createPet(PetType.puddingDog, PetColor.yellow, 'Luna');
        pudding.pet.positionLeft(220);
        pudding.pet.positionBottom(80);
        pointAt(220, 80);
        pudding.pet.nextFrame();
        for (let frame = 0; frame < CURSOR_LIE_FRAMES; frame++) {
            pudding.pet.nextFrame();
        }
        assert.strictEqual(pudding.pet.currentState.spriteLabel, 'swipe');
        pudding.pet.nextFrame();
        assert.ok(pudding.image.src.endsWith('yellow_swipe_8fps.gif'));
        assert.strictEqual(pudding.speech.style.display, 'none');
        assert.notStrictEqual(pudding.speech.textContent, '🍮❤️');
        assert.strictEqual(
            pudding.pet.hello,
            'Purin~ Exclusive companion for Zane and Luna! 🍮',
        );
    });

    test('Pets without a lie gif rest on idle, then scratch with swipe', () => {
        const { pet, image } = createPet(
            PetType.chicken,
            PetColor.white,
            'Henry',
        );
        assert.strictEqual(pet.hasLie, false);
        pet.positionLeft(180);
        pet.positionBottom(40);
        pointAt(180, 40);
        pet.nextFrame();
        assert.strictEqual(pet.currentState.spriteLabel, 'run');
        pet.nextFrame();
        assert.strictEqual(pet.currentState.spriteLabel, 'idle');
        pet.nextFrame();
        assert.ok(image.src.endsWith('white_idle_8fps.gif'));
        for (let frame = 0; frame < CURSOR_LIE_FRAMES - 2; frame++) {
            pet.nextFrame();
        }
        assert.strictEqual(pet.currentState.spriteLabel, 'swipe');
    });

    test('Ball chase and leaving the panel return the dog to the floor', () => {
        const { pet } = createPet(PetType.blackDog, PetColor.black, 'Mochi');
        pet.positionLeft(180);
        pet.positionBottom(40);
        pointAt(180, 240);
        for (let frame = 0; frame < 8; frame++) {
            pet.nextFrame();
        }
        assert.ok(pet.bottom > 40);
        assert.strictEqual(pet.currentStateEnum, States.chaseCursor);
        assert.strictEqual(pet.savedPosition().bottom, pet.floor);

        const canvas = document.createElement('canvas');
        canvas.height = 400;
        pet.chase(new BallState(pet.left, 100, 0, 0), canvas);
        assert.strictEqual(pet.bottom, pet.floor);
        assert.strictEqual(pet.currentStateEnum, States.chase);

        const leaving = createPet(PetType.puddingDog, PetColor.yellow, 'Purin');
        leaving.pet.positionLeft(180);
        leaving.pet.positionBottom(40);
        pointAt(180, 240);
        for (let frame = 0; frame < 8; frame++) {
            leaving.pet.nextFrame();
        }
        assert.ok(leaving.pet.bottom > 40);
        setPointerClientX(undefined);
        leaving.pet.nextFrame();
        assert.strictEqual(leaving.pet.bottom, leaving.pet.floor);
        assert.strictEqual(leaving.pet.currentStateEnum, States.sitIdle);
    });

    test('A ball or a running friend lands a chase the writing pause held in the air', () => {
        const ball = createPet(PetType.blackDog, PetColor.black, 'Mochi');
        ball.pet.positionLeft(180);
        ball.pet.positionBottom(40);
        pointAt(180, 240);
        for (let frame = 0; frame < 8; frame++) {
            ball.pet.nextFrame();
        }
        assert.ok(ball.pet.bottom > 40);
        assert.strictEqual(ball.pet.noticeEditorWriting(), true);
        assert.strictEqual(ball.pet.currentStateEnum, States.writingNotice);
        const canvas = document.createElement('canvas');
        canvas.height = 400;
        ball.pet.chase(new BallState(ball.pet.left, 100, 0, 0), canvas);
        assert.strictEqual(ball.pet.bottom, ball.pet.floor);
        assert.strictEqual(ball.pet.currentStateEnum, States.chase);
        assert.strictEqual(ball.speech.style.display, 'none');

        const paused = createPet(PetType.blackDog, PetColor.black, 'Kuro');
        paused.pet.positionLeft(180);
        paused.pet.positionBottom(40);
        pointAt(180, 240);
        for (let frame = 0; frame < 8; frame++) {
            paused.pet.nextFrame();
        }
        assert.ok(paused.pet.bottom > 40);
        assert.strictEqual(paused.pet.noticeEditorWriting(), true);
        const friend = createPet(PetType.puddingDog, PetColor.yellow, 'Luna');
        friend.pet.recoverState({ currentStateEnum: States.runLeft });
        assert.ok(friend.pet.isPlaying);
        assert.ok(paused.pet.makeFriendsWith(friend.pet));
        paused.pet.nextFrame();
        assert.strictEqual(paused.pet.bottom, paused.pet.floor);
        assert.strictEqual(paused.pet.currentStateEnum, States.chaseFriend);
        assert.strictEqual(paused.speech.style.display, 'none');
    });

    test('Chasing the pointer does not count as playing, so friends stay out', () => {
        const leader = createPet(PetType.blackDog, PetColor.black, 'Zane');
        const friend = createPet(PetType.puddingDog, PetColor.yellow, 'Luna');
        leader.pet.positionLeft(150);
        friend.pet.positionLeft(260);
        leader.pet.positionBottom(30);
        friend.pet.positionBottom(30);
        assert.ok(leader.pet.makeFriendsWith(friend.pet));
        pointAt(420, 30);
        friend.pet.nextFrame();
        assert.strictEqual(friend.pet.currentStateEnum, States.chaseCursor);
        assert.strictEqual(friend.pet.isPlaying, false);
        leader.pet.nextFrame();
        assert.strictEqual(leader.pet.currentStateEnum, States.chaseCursor);
        assert.notStrictEqual(leader.pet.currentStateEnum, States.chaseFriend);
    });

    test('Follows a slower pointer without leaping past it', () => {
        const horizontal = createPet(PetType.blackDog, PetColor.black, 'Kuro');
        horizontal.pet.positionLeft(200);
        horizontal.pet.positionBottom(120);
        pointAt(200, 120);
        horizontal.pet.nextFrame();
        let cursorX = 200;
        for (let frame = 0; frame < 24; frame++) {
            cursorX += 1;
            pointAt(cursorX, 120);
            const before = horizontal.pet.left;
            horizontal.pet.nextFrame();
            assert.strictEqual(horizontal.pet.currentState.spriteLabel, 'run');
            assert.ok(horizontal.pet.left >= before);
            assert.ok(
                horizontal.pet.left <= cursorX,
                `left ${horizontal.pet.left} passed cursor ${cursorX}`,
            );
        }
        assert.strictEqual(horizontal.pet.left, cursorX);
        assert.strictEqual(horizontal.pet.bottom, 120);
        assert.strictEqual(horizontal.image.style.transform, 'scaleX(1)');
        horizontal.pet.nextFrame();
        assert.strictEqual(horizontal.pet.currentState.spriteLabel, 'lie');

        const vertical = createPet(PetType.blackDog, PetColor.black, 'Nero');
        vertical.pet.positionLeft(200);
        vertical.pet.positionBottom(120);
        pointAt(200, 120);
        vertical.pet.nextFrame();
        let cursorY = 120;
        for (let frame = 0; frame < 24; frame++) {
            cursorY += 1;
            pointAt(200, cursorY);
            const before = vertical.pet.bottom;
            vertical.pet.nextFrame();
            assert.strictEqual(vertical.pet.currentState.spriteLabel, 'run');
            assert.ok(vertical.pet.bottom >= before);
            assert.ok(
                vertical.pet.bottom <= cursorY,
                `bottom ${vertical.pet.bottom} passed cursor ${cursorY}`,
            );
            assert.strictEqual(vertical.pet.left, 200);
        }
        assert.strictEqual(vertical.pet.bottom, cursorY);
        vertical.pet.nextFrame();
        assert.strictEqual(vertical.pet.currentState.spriteLabel, 'lie');

        const diagonal = createPet(PetType.blackDog, PetColor.black, 'Dia');
        diagonal.pet.positionLeft(200);
        diagonal.pet.positionBottom(120);
        pointAt(202, 122);
        diagonal.pet.nextFrame();
        assert.ok(diagonal.pet.left > 200);
        assert.ok(diagonal.pet.left <= 202);
        assert.ok(diagonal.pet.bottom > 120);
        assert.ok(diagonal.pet.bottom <= 122);
        let cursorDiag = 202;
        for (let frame = 0; frame < 8; frame++) {
            cursorDiag += 1;
            pointAt(cursorDiag, cursorDiag - 80);
            diagonal.pet.nextFrame();
            assert.strictEqual(diagonal.pet.currentState.spriteLabel, 'run');
            assert.ok(diagonal.pet.left <= cursorDiag);
            assert.ok(diagonal.pet.bottom <= cursorDiag - 80);
        }
        assert.strictEqual(diagonal.pet.left, cursorDiag);
        assert.strictEqual(diagonal.pet.bottom, cursorDiag - 80);
    });

    test('Keeps running while the pointer is still moving', () => {
        const { pet } = createPet(PetType.blackDog, PetColor.black, 'Kuro');
        pet.positionLeft(200);
        pet.positionBottom(120);
        for (let frame = 0; frame < 12; frame++) {
            pointAt(200 + frame * 3, 120);
            pet.nextFrame();
            assert.strictEqual(pet.currentState.spriteLabel, 'run');
        }
        pet.nextFrame();
        assert.strictEqual(pet.currentState.spriteLabel, 'lie');
    });

    test('A cat that left the ledge while chasing comes back to that ledge', () => {
        const { pet } = createPet(PetType.cat, PetColor.black, 'Neko');
        pet.positionLeft(LEDGE.left + 10);
        pet.positionBottom(LEDGE.bottom);
        pet.considerLedge(true);
        assert.strictEqual(pet.bottom, LEDGE.bottom);
        pointAt(pet.left + 400, pet.bottom + 400);
        for (let frame = 0; frame < 200; frame++) {
            pet.nextFrame();
        }
        assert.ok(pet.bottom > LEDGE.bottom);
        assert.ok(pet.left >= LEDGE.right);
        setPointerClientX(undefined);
        pet.nextFrame();
        assert.strictEqual(pet.bottom, LEDGE.bottom);
        assert.ok(pet.left >= LEDGE.left);
        assert.ok(pet.left <= LEDGE.right);

        const chasing = createPet(PetType.cat, PetColor.gray, 'Sill');
        chasing.pet.positionLeft(LEDGE.left + 10);
        chasing.pet.positionBottom(LEDGE.bottom);
        chasing.pet.considerLedge(true);
        pointAt(chasing.pet.left + 80, chasing.pet.bottom + 80);
        for (let frame = 0; frame < 30; frame++) {
            chasing.pet.nextFrame();
        }
        assert.ok(chasing.pet.bottom > LEDGE.bottom);
        const saved = chasing.pet.savedPosition();
        assert.strictEqual(saved.bottom, LEDGE.bottom);
        assert.ok(saved.left >= LEDGE.left);
        assert.ok(saved.left <= LEDGE.right);

        const restored = createPet(PetType.cat, PetColor.gray, 'Restored');
        restored.pet.positionLeft(saved.left);
        restored.pet.positionBottom(saved.bottom);
        restored.pet.considerLedge(false);
        restored.pet.recoverState(chasing.pet.getState());
        assert.strictEqual(restored.pet.bottom, LEDGE.bottom);
        assert.strictEqual(restored.pet.surface.bottom, LEDGE.bottom);
    });
});
