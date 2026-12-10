import * as assert from 'assert';
import { PetSize, PetType } from '../../common/types';
import { LEDGE, nextSurfaceUnder } from '../../panel/ledge';
import * as pets from '../../panel/pets';
import { BasePetType } from '../../panel/basepettype';
import { setPointerClientX, States } from '../../panel/states';

function createPet(
    petType: PetType,
    left = 0,
    bottom = 0,
    floor = 0,
): { pet: BasePetType; image: HTMLImageElement } {
    const image = global.document.createElement('img') as HTMLImageElement;
    const collision = global.document.createElement('div') as HTMLDivElement;
    const speech = global.document.createElement('div') as HTMLDivElement;
    const pet = pets.createPet(
        String(petType),
        image,
        collision,
        speech,
        PetSize.medium,
        left,
        bottom,
        'https://test.com/pet',
        floor,
        'Tester',
    );
    return { pet: pet as BasePetType, image };
}

function assertClosedSequence(pet: BasePetType) {
    for (const node of pet.sequence.sequenceStates) {
        assert.ok(node.possibleNextStates.length > 0, pet.label);
        for (const next of node.possibleNextStates) {
            assert.ok(
                pet.sequence.sequenceStates.some(
                    (entry) => entry.state === next,
                ),
                `${pet.label} ${node.state} -> ${next}`,
            );
        }
    }
}

const AERIAL = [
    States.climbWallLeft,
    States.climbWallRight,
    States.jumpDownLeft,
    States.jumpDownRight,
    States.ceilingCrawlLeft,
    States.ceilingCrawlRight,
    States.wallHangLeft,
    States.wallHangRight,
];

suite('Next surface, right wall, and ceiling', () => {
    setup(() => {
        setPointerClientX(undefined);
    });

    teardown(() => {
        setPointerClientX(undefined);
    });

    test('picks the highest surface under a climbing pet', () => {
        const onLedge = nextSurfaceUnder('cat', 0, 80, 135, 200);
        assert.strictEqual(onLedge.bottom, LEDGE.bottom);
        const clingingToWall = nextSurfaceUnder('cat', 0, 0, 55, 200);
        assert.strictEqual(clingingToWall.bottom, 0);
        const beside = nextSurfaceUnder('cat', 0, 400, 455, 200);
        assert.strictEqual(beside.bottom, 0);
        const alreadyBelow = nextSurfaceUnder('cat', 0, 80, 135, 40);
        assert.strictEqual(alreadyBelow.bottom, 0);
        const dog = nextSurfaceUnder('black-dog', 0, 80, 135, 200);
        assert.strictEqual(dog.bottom, 0);
        const pudding = nextSurfaceUnder('pudding-dog', 0, 80, 135, 200);
        assert.strictEqual(pudding.bottom, 0);
    });

    test('a cat falling over the ledge lands on it', () => {
        const { pet, image } = createPet(PetType.cat, 80, 200, 0);
        pet.recoverState({ currentStateEnum: States.jumpDownLeft });
        pet.nextFrame();
        assert.ok(image.src.endsWith('fall_from_grab_8fps.gif'));
        for (
            let frame = 0;
            frame < 80 && pet.currentStateEnum === States.jumpDownLeft;
            frame++
        ) {
            pet.nextFrame();
        }
        assert.strictEqual(pet.currentStateEnum, States.land);
        assert.strictEqual(pet.bottom, LEDGE.bottom);
        assert.strictEqual(pet.surface.bottom, LEDGE.bottom);
    });

    test('a left-wall fall stays on the floor', () => {
        const { pet } = createPet(PetType.cat, 0, 200, 0);
        assert.ok(pet.bodyWidth > LEDGE.left);
        pet.recoverState({ currentStateEnum: States.jumpDownLeft });
        for (
            let frame = 0;
            frame < 80 && pet.currentStateEnum === States.jumpDownLeft;
            frame++
        ) {
            pet.nextFrame();
        }
        assert.strictEqual(pet.bottom, pet.floor);
        assert.strictEqual(pet.left, 0);
        assert.strictEqual(pet.surface.bottom, pet.floor);
    });

    test('a fall beside the ledge reaches the floor', () => {
        const { pet } = createPet(PetType.cat, 400, 200, 0);
        pet.recoverState({ currentStateEnum: States.jumpDownLeft });
        for (
            let frame = 0;
            frame < 80 && pet.currentStateEnum === States.jumpDownLeft;
            frame++
        ) {
            pet.nextFrame();
        }
        assert.strictEqual(pet.bottom, pet.floor);
        assert.strictEqual(pet.surface.bottom, pet.floor);
        assert.notStrictEqual(pet.surface.bottom, LEDGE.bottom);
    });

    test('a fall that starts below the ledge does not snap upward', () => {
        const { pet } = createPet(PetType.cat, 80, 40, 0);
        pet.recoverState({ currentStateEnum: States.jumpDownRight });
        for (
            let frame = 0;
            frame < 40 && pet.currentStateEnum === States.jumpDownRight;
            frame++
        ) {
            pet.nextFrame();
        }
        assert.strictEqual(pet.bottom, pet.floor);
        assert.strictEqual(pet.surface.bottom, pet.floor);
    });

    test('the right wall reuses the climb sprite and faces the wall', () => {
        const { pet, image } = createPet(PetType.cat, 10, 0, 0);
        pet.recoverState({ currentStateEnum: States.climbWallRight });
        const before = pet.bottom;
        pet.nextFrame();
        assert.ok(image.src.endsWith('wallclimb_8fps.gif'));
        assert.strictEqual(image.style.transform, 'scaleX(1)');
        assert.ok(pet.bottom > before);
        const floorRight = Math.floor(window.innerWidth * 0.95);
        const expectedLeft = Math.max(0, floorRight - pet.bodyWidth);
        assert.strictEqual(pet.left, expectedLeft);
    });

    test('the left wall still faces the wall', () => {
        const { pet, image } = createPet(PetType.cat, 40, 0, 0);
        pet.recoverState({ currentStateEnum: States.climbWallLeft });
        pet.nextFrame();
        assert.ok(image.src.endsWith('wallclimb_8fps.gif'));
        assert.strictEqual(image.style.transform, 'scaleX(-1)');
        assert.strictEqual(pet.left, 0);
        assert.ok(pet.bottom > 0);
    });

    test('the first climb still pauses at hang height', () => {
        const { pet } = createPet(PetType.cat, 0, 0, 0);
        pet.recoverState({ currentStateEnum: States.climbWallLeft });
        for (
            let frame = 0;
            frame < 2000 && pet.currentStateEnum === States.climbWallLeft;
            frame++
        ) {
            pet.nextFrame();
        }
        if (pet.ceiling > pet.climbHeight) {
            assert.strictEqual(pet.currentStateEnum, States.wallHangLeft);
            assert.strictEqual(pet.bottom, pet.climbHeight);
        } else {
            assert.strictEqual(pet.currentStateEnum, States.ceilingCrawlRight);
            assert.strictEqual(pet.bottom, pet.ceiling);
        }
    });

    test('climbing on from the hang reaches the ceiling upside down', () => {
        const { pet, image } = createPet(PetType.cat, 0, 0, 0);
        pet.recoverState({ currentStateEnum: States.climbWallLeft });
        pet.positionBottom(Math.max(pet.climbHeight, pet.ceiling - 5));
        for (
            let frame = 0;
            frame < 20 && pet.currentStateEnum === States.climbWallLeft;
            frame++
        ) {
            pet.nextFrame();
        }
        assert.strictEqual(pet.currentStateEnum, States.ceilingCrawlRight);
        assert.strictEqual(pet.bottom, pet.ceiling);
        pet.nextFrame();
        assert.ok(image.src.endsWith('wallclimb_8fps.gif'));
        assert.ok(image.style.transform.includes('scaleY(-1)'));
        assert.strictEqual(pet.bottom, pet.ceiling);
    });

    test('crossing the ledge along the ceiling starts a fall onto it', () => {
        const { pet } = createPet(PetType.totoro, 0, 0, 0);
        const floorRight = Math.floor(window.innerWidth * 0.95);
        const maxLeft = Math.max(0, floorRight - pet.bodyWidth);
        const dropAt = LEDGE.right - pet.bodyWidth;
        assert.ok(
            pet.ceiling > LEDGE.bottom && maxLeft >= dropAt,
            `panel is too small to cross the ledge (ceiling ${pet.ceiling}, maxLeft ${maxLeft})`,
        );
        pet.recoverState({ currentStateEnum: States.ceilingCrawlRight });
        pet.positionBottom(pet.ceiling);
        pet.positionLeft(dropAt - 1);
        pet.nextFrame();
        assert.strictEqual(pet.currentStateEnum, States.jumpDownRight);
        assert.ok(pet.left < LEDGE.right);
        assert.ok(pet.left + pet.bodyWidth > LEDGE.left);
        for (
            let frame = 0;
            frame < 400 && pet.currentStateEnum === States.jumpDownRight;
            frame++
        ) {
            pet.nextFrame();
        }
        assert.strictEqual(pet.bottom, LEDGE.bottom);
        assert.strictEqual(pet.surface.bottom, LEDGE.bottom);
    });

    test('a ledge end turns around instead of climbing', () => {
        const { pet } = createPet(PetType.cat, LEDGE.right, LEDGE.bottom, 0);
        pet.considerLedge(false);
        const random = Math.random;
        Math.random = () => 0.99;
        try {
            pet.recoverState({ currentStateEnum: States.walkRight });
            pet.positionLeft(LEDGE.right);
            pet.nextFrame();
            assert.notStrictEqual(pet.currentStateEnum, States.climbWallRight);
            assert.notStrictEqual(pet.currentStateEnum, States.climbWallLeft);
            assert.strictEqual(pet.surface.bottom, LEDGE.bottom);
        } finally {
            Math.random = random;
        }
    });

    test('dogs stay on the floor and keep the ground loop', () => {
        for (const petType of [PetType.blackDog, PetType.puddingDog]) {
            const { pet } = createPet(petType, 100, LEDGE.bottom, 0);
            pet.considerLedge(true);
            pet.recoverState({ currentStateEnum: States.sitIdle });
            assert.strictEqual(pet.bottom, pet.floor);
            assert.strictEqual(pet.surface.bottom, pet.floor);
            const used = pet.sequence.sequenceStates.flatMap((node) => [
                node.state,
                ...node.possibleNextStates,
            ]);
            for (const state of used) {
                assert.ok(!AERIAL.includes(state), `${pet.label} ${state}`);
            }
            assertClosedSequence(pet);
        }
    });

    test('cat, totoro, and squirrel sequences include both walls and the ceiling', () => {
        for (const petType of [PetType.cat, PetType.totoro, PetType.squirrel]) {
            const { pet } = createPet(petType);
            const used = new Set(
                pet.sequence.sequenceStates.flatMap((node) => [
                    node.state,
                    ...node.possibleNextStates,
                ]),
            );
            assert.ok(used.has(States.climbWallLeft), pet.label);
            assert.ok(used.has(States.climbWallRight), pet.label);
            assert.ok(used.has(States.jumpDownLeft), pet.label);
            assert.ok(used.has(States.jumpDownRight), pet.label);
            assert.ok(used.has(States.ceilingCrawlLeft), pet.label);
            assert.ok(used.has(States.ceilingCrawlRight), pet.label);
            assertClosedSequence(pet);
        }
    });
});
