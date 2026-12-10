import type { DeskPose } from '../common/desk';
import { PetColor, PetType } from '../common/types';

export interface IPetType {
    nextFrame(): void;

    // Special methods for actions
    canSwipe: boolean;
    canChase: boolean;
    hasLie: boolean;
    swipe(): void;
    waveInPlace(): boolean;
    lookAround(): boolean;
    beginFloorDrag(): boolean;
    moveFloorDrag(left: number): void;
    endFloorDrag(): void;
    yawnToWake(): boolean;
    applyDeskSignal(
        signal: string,
        text?: string,
        onChoice?: (choice: string) => void,
    ): boolean;
    chase(ballState: BallState, canvas: HTMLCanvasElement): void;
    speed: number;
    climbSpeed: number;
    climbHeight: number;
    fallSpeed: number;
    isMoving: boolean;
    hello: string;

    // State API
    getState(): PetInstanceState;
    recoverState(state: PetInstanceState): void;
    recoverFriend(friend: IPetType): void;

    // Positioning
    bottom: number;
    left: number;
    positionBottom(bottom: number): void;
    positionLeft(left: number): void;
    width: number;
    floor: number;
    surface: { left: number; right: number; bottom: number };
    considerLedge(allowInitialPlacement: boolean): void;

    // Friends API
    name: string;
    emoji: string;
    hasFriend: boolean;
    friend: IPetType | undefined;
    makeFriendsWith(friend: IPetType): boolean;
    isPlaying: boolean;

    showSpeechBubble(message: string, duration: number): void;
    noticeEditorWriting(): boolean;
    remove(): void;
}

export class PetInstanceState {
    currentStateEnum: States | undefined;
    // 飽食, 精力, and 好感 for 小黑狗 and 布丁狗. Whole points, 0–100.
    satiety?: number;
    energy?: number;
    affection?: number;
    // Bookkeeping so a reload keeps counting the same minute.
    vitalsUpdatedAt?: number;
    satietyProgressMs?: number;
    // Leftover lie and walk time are kept apart, so a short lie still adds up.
    lieProgressMs?: number;
    moveProgressMs?: number;
    // Held desk pose for 小黑狗 and 布丁狗. Absent for every other pet.
    deskPose?: DeskPose;
}

export class PetElementState {
    petState: PetInstanceState | undefined;
    petType: PetType | undefined;
    petColor: PetColor | undefined;
    elLeft: string | undefined;
    elBottom: string | undefined;
    petName: string | undefined;
    petFriend: string | undefined;
}

export class PetPanelState {
    petStates: Array<PetElementState> | undefined;
    petCounter: number | undefined;
}

export enum HorizontalDirection {
    left,
    right,
    natural, // No change to current direction
}

export const enum States {
    sitIdle = 'sit-idle',
    walkRight = 'walk-right',
    walkLeft = 'walk-left',
    runRight = 'run-right',
    runLeft = 'run-left',
    lie = 'lie',
    wallHangLeft = 'wall-hang-left',
    wallDigLeft = 'wall-dig-left',
    wallNap = 'wall-nap',
    climbWallLeft = 'climb-wall-left',
    jumpDownLeft = 'jump-down-left',
    land = 'land',
    swipe = 'swipe',
    idleWithBall = 'idle-with-ball',
    chase = 'chase',
    chaseFriend = 'chase-friend',
    chaseCursor = 'chase-cursor',
    standRight = 'stand-right',
    standLeft = 'stand-left',
    writingNotice = 'writing-notice',
    lookAround = 'look-around',
    yawn = 'yawn',
    stepInPlace = 'step-in-place',
}

export enum FrameResult {
    stateContinue,
    stateComplete,
    // Special states
    stateCancel,
}

let pointerClientX: number | undefined;

export function setPointerClientX(clientX: number | undefined): void {
    pointerClientX = clientX;
}

export function getPointerClientX(): number | undefined {
    return pointerClientX;
}

export class BallState {
    cx: number;
    cy: number;
    vx: number;
    vy: number;
    paused: boolean;

    constructor(cx: number, cy: number, vx: number, vy: number) {
        this.cx = cx;
        this.cy = cy;
        this.vx = vx;
        this.vy = vy;
        this.paused = false;
    }
}

export function isStateAboveGround(state: States): boolean {
    return (
        state === States.climbWallLeft ||
        state === States.wallDigLeft ||
        state === States.wallNap ||
        state === States.jumpDownLeft ||
        state === States.land ||
        state === States.wallHangLeft
    );
}

/// Floor wandering is the random sit, lie, walk, and run loop.
/// Ball chase, friend chase, holding the ball, and scripted sequences are not.
export function isFloorWanderState(state: States): boolean {
    return (
        state === States.sitIdle ||
        state === States.lie ||
        state === States.walkRight ||
        state === States.walkLeft ||
        state === States.runRight ||
        state === States.runLeft
    );
}

export function resolveState(state: string, pet: IPetType): IState {
    switch (state) {
        case States.sitIdle:
            return new SitIdleState(pet);
        case States.walkRight:
            return new WalkRightState(pet);
        case States.walkLeft:
            return new WalkLeftState(pet);
        case States.runRight:
            return new RunRightState(pet);
        case States.runLeft:
            return new RunLeftState(pet);
        case States.lie:
            return new LieState(pet);
        case States.wallHangLeft:
            return new WallHangLeftState(pet);
        case States.wallDigLeft:
            return new WallDigLeftState(pet);
        case States.wallNap:
            return new WallNapState(pet);
        case States.climbWallLeft:
            return new ClimbWallLeftState(pet);
        case States.jumpDownLeft:
            return new JumpDownLeftState(pet);
        case States.land:
            return new LandState(pet);
        case States.swipe:
            return new SwipeState(pet);
        case States.writingNotice:
            return new WritingNoticeState(pet);
        case States.lookAround:
            return new LookAroundState(pet);
        case States.yawn:
            return new YawnState(pet);
        case States.stepInPlace:
            return new StepInPlaceState(pet);
        case States.idleWithBall:
            return new IdleWithBallState(pet);
        case States.chaseFriend:
            return new ChaseFriendState(pet);
        case States.standRight:
            return new StandRightState(pet);
        case States.standLeft:
            return new StandLeftState(pet);
    }
    return new SitIdleState(pet);
}

export interface IState {
    label: string;
    spriteLabel: string;
    horizontalDirection: HorizontalDirection;
    pet: IPetType;
    nextFrame(): FrameResult;
}

class AbstractStaticState implements IState {
    label = States.sitIdle;
    idleCounter: number;
    spriteLabel = 'idle';
    holdTime = 50;
    pet: IPetType;

    horizontalDirection = HorizontalDirection.left;

    constructor(pet: IPetType) {
        this.idleCounter = 0;
        this.pet = pet;
    }

    nextFrame(): FrameResult {
        this.idleCounter++;
        if (this.idleCounter > this.holdTime) {
            return FrameResult.stateComplete;
        }
        return FrameResult.stateContinue;
    }
}

export class SitIdleState extends AbstractStaticState {
    label = States.sitIdle;
    spriteLabel = 'idle';
    horizontalDirection = HorizontalDirection.right;
    holdTime = 50;
}

export class LieState extends AbstractStaticState {
    label = States.lie;
    spriteLabel = 'lie';
    horizontalDirection = HorizontalDirection.right;
    holdTime = 50;
}

export class WallHangLeftState extends AbstractStaticState {
    label = States.wallHangLeft;
    spriteLabel = 'wallgrab';
    horizontalDirection = HorizontalDirection.left;
    holdTime = 50;
}

export class WallDigLeftState extends AbstractStaticState {
    label = States.wallDigLeft;
    spriteLabel = 'walldig';
    horizontalDirection = HorizontalDirection.left;
    holdTime = 60;
}

export class WallNapState extends AbstractStaticState {
    label = States.wallNap;
    spriteLabel = 'wallnap';
    horizontalDirection = HorizontalDirection.right;
    holdTime = 50;
}

export class LandState extends AbstractStaticState {
    label = States.land;
    spriteLabel = 'land';
    horizontalDirection = HorizontalDirection.left;
    holdTime = 10;
}

export class SwipeState extends AbstractStaticState {
    label = States.swipe;
    spriteLabel = 'swipe';
    horizontalDirection = HorizontalDirection.natural;
    holdTime = 15;
}

/** The panel ticks every 100ms, so 30 ticks is about 3 seconds. */
export const WRITING_NOTICE_FRAMES = 30;

export const EDITOR_WRITING_LINE = '你在寫東西';

export class WritingNoticeState extends AbstractStaticState {
    label = States.writingNotice;
    spriteLabel = 'idle';
    horizontalDirection = HorizontalDirection.natural;
    holdTime = WRITING_NOTICE_FRAMES - 1;
}

/** Idle GIF, turning left and right in place. Uses no extra artwork. */
export class LookAroundState implements IState {
    label = States.lookAround;
    spriteLabel = 'idle';
    horizontalDirection = HorizontalDirection.left;
    pet: IPetType;
    private ticks = 0;
    holdTime = 24;

    constructor(pet: IPetType) {
        this.pet = pet;
    }

    nextFrame(): FrameResult {
        this.ticks++;
        if (this.ticks % 6 === 0) {
            this.horizontalDirection =
                this.horizontalDirection === HorizontalDirection.left
                    ? HorizontalDirection.right
                    : HorizontalDirection.left;
        }
        if (this.ticks > this.holdTime) {
            return FrameResult.stateComplete;
        }
        return FrameResult.stateContinue;
    }
}

/** The lie GIF is the yawn. It ends by waking, not by going back to sleep. */
export class YawnState extends AbstractStaticState {
    label = States.yawn;
    spriteLabel = 'lie';
    horizontalDirection = HorizontalDirection.right;
    holdTime = 18;
}

/** The walk GIF, without changing position. */
export class StepInPlaceState extends AbstractStaticState {
    label = States.stepInPlace;
    spriteLabel = 'walk';
    horizontalDirection = HorizontalDirection.natural;
    holdTime = 40;
}

export class IdleWithBallState extends AbstractStaticState {
    label = States.idleWithBall;
    spriteLabel = 'with_ball';
    horizontalDirection = HorizontalDirection.left;
    holdTime = 30;
}

export class WalkRightState implements IState {
    label = States.walkRight;
    pet: IPetType;
    spriteLabel = 'walk';
    horizontalDirection = HorizontalDirection.right;
    speedMultiplier = 1;
    idleCounter: number;
    holdTime = 60;

    constructor(pet: IPetType) {
        this.pet = pet;
        this.idleCounter = 0;
    }

    nextFrame(): FrameResult {
        this.idleCounter++;
        const maxRight = this.pet.surface.right - this.pet.width;
        const newLeft = this.pet.left + this.pet.speed * this.speedMultiplier;
        this.pet.positionLeft(newLeft > maxRight ? maxRight : newLeft);
        if (this.pet.isMoving && this.pet.left >= maxRight) {
            return FrameResult.stateComplete;
        } else if (!this.pet.isMoving && this.idleCounter > this.holdTime) {
            return FrameResult.stateComplete;
        }
        return FrameResult.stateContinue;
    }
}

export class WalkLeftState implements IState {
    label = States.walkLeft;
    spriteLabel = 'walk';
    horizontalDirection = HorizontalDirection.left;
    pet: IPetType;
    speedMultiplier = 1;
    idleCounter: number;
    holdTime = 60;

    constructor(pet: IPetType) {
        this.pet = pet;
        this.idleCounter = 0;
    }

    nextFrame(): FrameResult {
        this.idleCounter++;
        const minLeft = this.pet.surface.left;
        const newLeft = this.pet.left - this.pet.speed * this.speedMultiplier;
        this.pet.positionLeft(newLeft < minLeft ? minLeft : newLeft);
        if (this.pet.isMoving && this.pet.left <= minLeft) {
            return FrameResult.stateComplete;
        } else if (!this.pet.isMoving && this.idleCounter > this.holdTime) {
            return FrameResult.stateComplete;
        }
        return FrameResult.stateContinue;
    }
}

export class RunRightState extends WalkRightState {
    label = States.runRight;
    spriteLabel = 'walk_fast';
    speedMultiplier = 1.6;
    holdTime = 130;
}

export class RunLeftState extends WalkLeftState {
    label = States.runLeft;
    spriteLabel = 'walk_fast';
    speedMultiplier = 1.6;
    holdTime = 130;
}

export class ChaseState implements IState {
    label = States.chase;
    spriteLabel = 'run';
    horizontalDirection = HorizontalDirection.left;
    ballState: BallState;
    canvas: HTMLCanvasElement;
    pet: IPetType;

    constructor(
        pet: IPetType,
        ballState: BallState,
        canvas: HTMLCanvasElement,
    ) {
        this.pet = pet;
        this.ballState = ballState;
        this.canvas = canvas;
    }

    nextFrame(): FrameResult {
        if (this.ballState.paused) {
            return FrameResult.stateCancel; // Ball is already caught
        }
        if (this.pet.left > this.ballState.cx) {
            this.horizontalDirection = HorizontalDirection.left;
            this.pet.positionLeft(this.pet.left - this.pet.speed);
        } else {
            this.horizontalDirection = HorizontalDirection.right;
            this.pet.positionLeft(this.pet.left + this.pet.speed);
        }

        if (
            this.canvas.height - this.ballState.cy <
                this.pet.width + this.pet.floor &&
            this.ballState.cx < this.pet.left &&
            this.pet.left < this.ballState.cx + 15
        ) {
            // hide ball
            this.canvas.style.display = 'none';
            this.ballState.paused = true;
            return FrameResult.stateComplete;
        }
        return FrameResult.stateContinue;
    }
}

const CURSOR_BESIDE_PX = 15;

export class ChaseCursorState implements IState {
    label = States.chaseCursor;
    spriteLabel = 'run';
    horizontalDirection = HorizontalDirection.left;
    pet: IPetType;
    private lastTargetX: number | undefined;

    constructor(pet: IPetType) {
        this.pet = pet;
    }

    nextFrame(): FrameResult {
        const targetX = getPointerClientX();
        if (targetX === undefined) {
            return FrameResult.stateCancel;
        }
        this.horizontalDirection =
            this.pet.left > targetX
                ? HorizontalDirection.left
                : HorizontalDirection.right;
        const xUnchanged = this.lastTargetX === targetX;
        this.lastTargetX = targetX;
        const minLeft = this.pet.surface.left;
        const maxLeft = Math.max(
            minLeft,
            this.pet.surface.right - this.pet.width,
        );
        const stepped =
            this.pet.left > targetX
                ? this.pet.left - this.pet.speed
                : this.pet.left + this.pet.speed;
        const nextLeft = Math.min(Math.max(stepped, minLeft), maxLeft);
        const beside = Math.abs(this.pet.left - targetX) <= CURSOR_BESIDE_PX;
        const blocked = nextLeft === this.pet.left;
        if (xUnchanged && (beside || blocked)) {
            this.spriteLabel = this.pet.hasLie ? 'lie' : 'idle';
            return FrameResult.stateContinue;
        }
        this.spriteLabel = 'run';
        this.pet.positionLeft(nextLeft);
        return FrameResult.stateContinue;
    }
}

export class ChaseFriendState implements IState {
    label = States.chaseFriend;
    spriteLabel = 'run';
    horizontalDirection = HorizontalDirection.left;
    pet: IPetType;

    constructor(pet: IPetType) {
        this.pet = pet;
    }

    nextFrame(): FrameResult {
        if (!this.pet.hasFriend || !this.pet.friend?.isPlaying) {
            return FrameResult.stateCancel; // Friend is no longer playing.
        }
        // eslint-disable-next-line @typescript-eslint/no-non-null-assertion
        if (this.pet.left > this.pet.friend!.left) {
            this.horizontalDirection = HorizontalDirection.left;
            this.pet.positionLeft(this.pet.left - this.pet.speed);
        } else {
            this.horizontalDirection = HorizontalDirection.right;
            this.pet.positionLeft(this.pet.left + this.pet.speed);
        }

        return FrameResult.stateContinue;
    }
}

export class ClimbWallLeftState implements IState {
    label = States.climbWallLeft;
    spriteLabel = 'wallclimb';
    horizontalDirection = HorizontalDirection.left;
    pet: IPetType;

    constructor(pet: IPetType) {
        this.pet = pet;
    }

    nextFrame(): FrameResult {
        this.pet.positionBottom(this.pet.bottom + this.pet.climbSpeed);
        if (this.pet.bottom >= this.pet.climbHeight) {
            return FrameResult.stateComplete;
        }
        return FrameResult.stateContinue;
    }
}

export class JumpDownLeftState implements IState {
    label = States.jumpDownLeft;
    spriteLabel = 'fall_from_grab';
    horizontalDirection = HorizontalDirection.right;
    pet: IPetType;

    constructor(pet: IPetType) {
        this.pet = pet;
    }

    nextFrame(): FrameResult {
        this.pet.positionBottom(this.pet.bottom - this.pet.fallSpeed);
        if (this.pet.bottom <= this.pet.floor) {
            this.pet.positionBottom(this.pet.floor);
            return FrameResult.stateComplete;
        }
        return FrameResult.stateContinue;
    }
}

export class StandRightState extends AbstractStaticState {
    label = States.standRight;
    spriteLabel = 'stand';
    horizontalDirection = HorizontalDirection.right;
    holdTime = 60;
}

export class StandLeftState extends AbstractStaticState {
    label = States.standLeft;
    spriteLabel = 'stand';
    horizontalDirection = HorizontalDirection.left;
    holdTime = 60;
}
