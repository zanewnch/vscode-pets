import type { BongoAction } from '../common/bongo';
import type { DeskPose } from '../common/desk';
import { PetColor, PetType } from '../common/types';
import {
    floorSurface,
    HorizontalSurface,
    LEDGE,
    nextSurfaceUnder,
} from './ledge';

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
    playBongo(action: BongoAction): void;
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
    bodyWidth: number;
    floor: number;
    ceiling: number;
    label: string;
    surface: { left: number; right: number; bottom: number };
    considerLedge(allowInitialPlacement: boolean): void;
    landOn(surface: HorizontalSurface): void;
    occupyLedge(): void;
    leaveLedge(): void;
    isOnLedge: boolean;
    savedPosition(): { left: number; bottom: number };

    // Friends API
    name: string;
    emoji: string;
    hasFriend: boolean;
    friend: IPetType | undefined;
    makeFriendsWith(friend: IPetType): boolean;
    isPlaying: boolean;

    showSpeechBubble(message: string, duration: number): void;
    pendingTreats: number;
    showLocalReaction(reaction: string): boolean;
    showReminder(text: string): boolean;
    beginFocus(): boolean;
    endFocus(completed: boolean): boolean;
    /** Timer finished after the pose was lost. Still shows 「專注完成」 and keeps one treat. */
    rewardFocus(): boolean;
    giveTreat(): boolean;
    feedTreat(): boolean;
    /** Drop one unfed snack. 飽食 does not change. */
    dropTreat(): boolean;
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
    focusProgressMs?: number;
    // Snacks from a finished focus timer. 飽食 rises only when one is fed.
    pendingTreats?: number;
    // 口渴, 健康, 金錢, and 等級. 金錢 and 等級 are not capped at 100.
    thirst?: number;
    health?: number;
    money?: number;
    level?: number;
    xp?: number;
    thirstProgressMs?: number;
    healthProgressMs?: number;
    workProgressMs?: number;
    onLedge?: boolean;
    workUntil?: number;
    workDurationMs?: number;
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
    /** The one focus timer was running when the panel last saved. */
    focusPose?: boolean;
    /** The focus session that already gave its one treat. */
    lastFocusReward?: number;
    /** That treat was eaten here. A dropped copy does not set this. */
    eatenFocusReward?: number;
}

export enum HorizontalDirection {
    left,
    right,
    natural, // No change to current direction
}

export enum VerticalDirection {
    upright,
    inverted,
}

export const enum States {
    sitIdle = 'sit-idle',
    walkRight = 'walk-right',
    walkLeft = 'walk-left',
    runRight = 'run-right',
    runLeft = 'run-left',
    lie = 'lie',
    wallHangLeft = 'wall-hang-left',
    wallHangRight = 'wall-hang-right',
    wallDigLeft = 'wall-dig-left',
    wallNap = 'wall-nap',
    climbWallLeft = 'climb-wall-left',
    climbWallRight = 'climb-wall-right',
    jumpDownLeft = 'jump-down-left',
    jumpDownRight = 'jump-down-right',
    ceilingCrawlLeft = 'ceiling-crawl-left',
    ceilingCrawlRight = 'ceiling-crawl-right',
    land = 'land',
    swipe = 'swipe',
    idleWithBall = 'idle-with-ball',
    chase = 'chase',
    chaseFriend = 'chase-friend',
    chaseCursor = 'chase-cursor',
    bongo = 'bongo',
    focus = 'focus',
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
let pointerClientY: number | undefined;

export function setPointerClientX(
    clientX: number | undefined,
    clientY?: number,
): void {
    pointerClientX = clientX;
    if (clientX === undefined) {
        pointerClientY = undefined;
        return;
    }
    if (clientY !== undefined) {
        pointerClientY = clientY;
    }
}

export function getPointerClientX(): number | undefined {
    return pointerClientX;
}

export function getPointerClientY(): number | undefined {
    return pointerClientY;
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
        state === States.climbWallRight ||
        state === States.wallDigLeft ||
        state === States.wallNap ||
        state === States.jumpDownLeft ||
        state === States.jumpDownRight ||
        state === States.ceilingCrawlLeft ||
        state === States.ceilingCrawlRight ||
        state === States.land ||
        state === States.wallHangLeft ||
        state === States.wallHangRight
    );
}

/// A reload can rebuild this state. Ball chase, friend chase, cursor chase,
/// a bongo pose, and the writing pause are entered from outside and are not
/// saved as themselves.
export function isPersistablePetState(state: States): boolean {
    return (
        state !== States.chase &&
        state !== States.chaseFriend &&
        state !== States.chaseCursor &&
        state !== States.bongo &&
        state !== States.writingNotice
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
        case States.wallHangRight:
            return new WallHangRightState(pet);
        case States.wallDigLeft:
            return new WallDigLeftState(pet);
        case States.wallNap:
            return new WallNapState(pet);
        case States.climbWallLeft:
            return new ClimbWallLeftState(pet);
        case States.climbWallRight:
            return new ClimbWallRightState(pet);
        case States.jumpDownLeft:
            return new JumpDownLeftState(pet);
        case States.jumpDownRight:
            return new JumpDownRightState(pet);
        case States.ceilingCrawlLeft:
            return new CeilingCrawlLeftState(pet);
        case States.ceilingCrawlRight:
            return new CeilingCrawlRightState(pet);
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
        case States.focus:
            return new FocusState(pet);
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
    verticalDirection?: VerticalDirection;
    pet: IPetType;
    /** Wall scratch faces the wall. Other frames leave this unset. */
    facingOverride?: HorizontalDirection;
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

export const CURSOR_BESIDE_PX = 15;
export const CURSOR_ALERT_FRAMES = 6;
export const CURSOR_LIE_FRAMES = 25;
export const CURSOR_SCRATCH_FRAMES = 15;
export const CURSOR_WALL_PX = 32;

export type CursorCompass = 'N' | 'NE' | 'E' | 'SE' | 'S' | 'SW' | 'W' | 'NW';

/**
 * Eight-way direction from the pet toward the pointer.
 * diffX > 0 means the pointer is to the left. diffY > 0 means it is above.
 * A component counts only when it is more than half the distance, so the
 * step is one of N, NE, E, SE, S, SW, W, NW.
 */
export function chaseCompass(
    diffX: number,
    diffY: number,
): CursorCompass | undefined {
    const distance = Math.hypot(diffX, diffY);
    if (distance === 0) {
        return undefined;
    }
    let compass = '';
    const north = diffY / distance;
    const west = diffX / distance;
    if (north > 0.5) {
        compass = 'N';
    } else if (north < -0.5) {
        compass = 'S';
    }
    if (west > 0.5) {
        compass += 'W';
    } else if (west < -0.5) {
        compass += 'E';
    }
    return isCursorCompass(compass) ? compass : undefined;
}

function isCursorCompass(value: string): value is CursorCompass {
    return (
        value === 'N' ||
        value === 'NE' ||
        value === 'E' ||
        value === 'SE' ||
        value === 'S' ||
        value === 'SW' ||
        value === 'W' ||
        value === 'NW'
    );
}

function compassStep(compass: CursorCompass): { x: number; y: number } {
    let x = 0;
    let y = 0;
    if (compass.includes('E')) {
        x = 1;
    } else if (compass.includes('W')) {
        x = -1;
    }
    if (compass.includes('N')) {
        y = 1;
    } else if (compass.includes('S')) {
        y = -1;
    }
    if (x !== 0 && y !== 0) {
        x *= Math.SQRT1_2;
        y *= Math.SQRT1_2;
    }
    return { x, y };
}

function limitAxis(step: number, toward: number): number {
    if (toward === 0 || Math.sign(step) !== Math.sign(toward)) {
        return 0;
    }
    return Math.min(Math.abs(step), Math.abs(toward)) * Math.sign(toward);
}

/**
 * Compass step toward the pointer, shortened so a speed of a few pixels
 * cannot jump past a pointer that moved less than that.
 * diffX > 0 means the pointer is to the left, so left must decrease.
 * diffY > 0 means the pointer is above, so bottom must increase.
 */
function approachStep(
    diffX: number,
    diffY: number,
    speed: number,
    compass: CursorCompass,
): { x: number; y: number } {
    const unit = compassStep(compass);
    return {
        x: limitAxis(unit.x * speed, -diffX),
        y: limitAxis(unit.y * speed, diffY),
    };
}

function clamp(value: number, min: number, max: number): number {
    return Math.min(Math.max(value, min), max);
}

interface PanelBounds {
    minLeft: number;
    maxLeft: number;
    minBottom: number;
    maxBottom: number;
}

function panelBounds(pet: IPetType): PanelBounds {
    const span = pet.width > 0 ? pet.width : 0;
    const minLeft = 0;
    const minBottom = 0;
    return {
        minLeft,
        minBottom,
        maxLeft: Math.max(minLeft, window.innerWidth - span),
        maxBottom: Math.max(minBottom, window.innerHeight - span),
    };
}

function wallFacing(
    pet: IPetType,
    bounds: PanelBounds,
): HorizontalDirection | undefined {
    const atLeft = pet.left <= bounds.minLeft + CURSOR_WALL_PX;
    const atRight = pet.left >= bounds.maxLeft - CURSOR_WALL_PX;
    if (atLeft && !atRight) {
        return HorizontalDirection.left;
    }
    if (atRight && !atLeft) {
        return HorizontalDirection.right;
    }
    return undefined;
}

type ChasePhase = 'run' | 'lie' | 'scratch' | 'alert';

/** Standing still on the existing idle sprite until the one focus timer ends. */
export class FocusState implements IState {
    label = States.focus;
    spriteLabel = 'idle';
    horizontalDirection = HorizontalDirection.natural;
    pet: IPetType;

    constructor(pet: IPetType) {
        this.pet = pet;
    }

    nextFrame(): FrameResult {
        return FrameResult.stateContinue;
    }
}

export class ChaseCursorState implements IState {
    label = States.chaseCursor;
    spriteLabel = 'run';
    horizontalDirection = HorizontalDirection.left;
    facingOverride: HorizontalDirection | undefined = undefined;
    pet: IPetType;
    private phase: ChasePhase = 'run';
    private phaseFrame = 0;
    private lastTargetX: number | undefined;
    private lastTargetY: number | undefined;

    constructor(pet: IPetType) {
        this.pet = pet;
    }

    nextFrame(): FrameResult {
        const targetX = getPointerClientX();
        const targetY = getPointerClientY();
        if (targetX === undefined) {
            return FrameResult.stateCancel;
        }
        const cursorFromBottom =
            targetY === undefined
                ? this.pet.bottom
                : window.innerHeight - targetY;
        const diffX = this.pet.left - targetX;
        const diffY = cursorFromBottom - this.pet.bottom;
        const beside = Math.hypot(diffX, diffY) <= CURSOR_BESIDE_PX;
        const bounds = panelBounds(this.pet);
        const compass = chaseCompass(diffX, diffY);
        const step = compass
            ? approachStep(diffX, diffY, this.pet.speed, compass)
            : undefined;
        const nextLeft = step
            ? clamp(this.pet.left + step.x, bounds.minLeft, bounds.maxLeft)
            : this.pet.left;
        const nextBottom = step
            ? clamp(
                  this.pet.bottom + step.y,
                  bounds.minBottom,
                  bounds.maxBottom,
              )
            : this.pet.bottom;
        const blocked =
            nextLeft === this.pet.left && nextBottom === this.pet.bottom;
        const pointerStill =
            this.lastTargetX === targetX && this.lastTargetY === targetY;
        this.lastTargetX = targetX;
        this.lastTargetY = targetY;
        // Lie only after the pointer has stopped. A moving pointer, even one
        // the pet has already reached, keeps the run going.
        if (pointerStill && (beside || blocked || !compass)) {
            this.settle(bounds);
            return FrameResult.stateContinue;
        }
        if (this.phase === 'lie' || this.phase === 'scratch') {
            this.beginAlert();
            return FrameResult.stateContinue;
        }
        if (this.phase === 'alert' && this.tickAlert()) {
            return FrameResult.stateContinue;
        }
        if (!compass) {
            this.phase = 'run';
            this.phaseFrame = 0;
            this.spriteLabel = 'run';
            this.facingOverride = undefined;
            return FrameResult.stateContinue;
        }
        this.runToward(compass, nextLeft, nextBottom);
        return FrameResult.stateContinue;
    }

    private restSprite(): string {
        return this.pet.hasLie ? 'lie' : 'idle';
    }

    private settle(bounds: PanelBounds) {
        if (this.phase === 'run' || this.phase === 'alert') {
            this.phase = 'lie';
            this.phaseFrame = 0;
        }
        if (this.phase === 'scratch') {
            this.phaseFrame += 1;
            if (this.phaseFrame >= CURSOR_SCRATCH_FRAMES) {
                this.phase = 'lie';
                this.phaseFrame = 0;
                this.spriteLabel = this.restSprite();
                this.facingOverride = undefined;
                return;
            }
            this.applyScratch(bounds);
            return;
        }
        this.phase = 'lie';
        this.spriteLabel = this.restSprite();
        this.facingOverride = undefined;
        this.phaseFrame += 1;
        if (this.phaseFrame >= CURSOR_LIE_FRAMES) {
            this.phase = 'scratch';
            this.phaseFrame = 0;
            this.applyScratch(bounds);
        }
    }

    private applyScratch(bounds: PanelBounds) {
        this.spriteLabel = 'swipe';
        this.facingOverride = wallFacing(this.pet, bounds);
        if (this.facingOverride === HorizontalDirection.left) {
            this.horizontalDirection = HorizontalDirection.left;
        } else if (this.facingOverride === HorizontalDirection.right) {
            this.horizontalDirection = HorizontalDirection.right;
        } else {
            this.horizontalDirection = HorizontalDirection.natural;
        }
    }

    private beginAlert() {
        this.phase = 'alert';
        this.phaseFrame = CURSOR_ALERT_FRAMES;
        this.spriteLabel = 'idle';
        this.facingOverride = undefined;
        this.horizontalDirection = HorizontalDirection.natural;
    }

    private tickAlert(): boolean {
        this.spriteLabel = 'idle';
        this.facingOverride = undefined;
        this.horizontalDirection = HorizontalDirection.natural;
        this.phaseFrame -= 1;
        if (this.phaseFrame > 0) {
            return true;
        }
        this.phase = 'run';
        return false;
    }

    private runToward(compass: CursorCompass, left: number, bottom: number) {
        this.phase = 'run';
        this.phaseFrame = 0;
        this.spriteLabel = 'run';
        this.facingOverride = undefined;
        if (compass.includes('W')) {
            this.horizontalDirection = HorizontalDirection.left;
        } else if (compass.includes('E')) {
            this.horizontalDirection = HorizontalDirection.right;
        } else {
            this.horizontalDirection = HorizontalDirection.natural;
        }
        this.pet.positionLeft(left);
        this.pet.positionBottom(bottom);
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

function stepClimb(pet: IPetType, side: 'left' | 'right'): FrameResult {
    const floor = floorSurface(pet.floor);
    if (side === 'left') {
        pet.positionLeft(floor.left);
    } else {
        const maxLeft = Math.max(floor.left, floor.right - pet.bodyWidth);
        pet.positionLeft(maxLeft);
    }
    const ceiling = pet.ceiling;
    if (pet.bottom >= ceiling) {
        pet.positionBottom(ceiling);
        return FrameResult.stateComplete;
    }
    const before = pet.bottom;
    const step = Math.max(pet.climbSpeed, 0);
    const next = Math.min(ceiling, before + step);
    const hang = Math.min(pet.climbHeight, ceiling);
    // The first time a climb reaches the old hang height it still stops,
    // so wall-hang sequences keep their mid-wall pause. A later climb that
    // is already at that height continues to the ceiling.
    if (before < hang && next >= hang && hang < ceiling) {
        pet.positionBottom(hang);
        return FrameResult.stateComplete;
    }
    pet.positionBottom(next);
    if (next >= ceiling) {
        return FrameResult.stateComplete;
    }
    return FrameResult.stateContinue;
}

function fallToNextSurface(pet: IPetType): FrameResult {
    const target = nextSurfaceUnder(
        pet.label,
        pet.floor,
        pet.left,
        pet.left + pet.bodyWidth,
        pet.bottom,
    );
    const nextBottom = pet.bottom - Math.max(pet.fallSpeed, 0);
    if (nextBottom <= target.bottom) {
        pet.landOn(target);
        return FrameResult.stateComplete;
    }
    pet.positionBottom(nextBottom);
    return FrameResult.stateContinue;
}

function crawlAlongCeiling(
    pet: IPetType,
    direction: HorizontalDirection,
): FrameResult {
    pet.positionBottom(pet.ceiling);
    const floor = floorSurface(pet.floor);
    const maxLeft = Math.max(floor.left, floor.right - pet.bodyWidth);
    const movingRight = direction === HorizontalDirection.right;
    const before = pet.left;
    const stepped = movingRight ? before + pet.speed : before - pet.speed;
    const after = Math.min(Math.max(stepped, floor.left), maxLeft);
    pet.positionLeft(after);

    const dropAt = movingRight ? LEDGE.right - pet.bodyWidth : LEDGE.left;
    const crossed = movingRight
        ? before < dropAt && after >= dropAt
        : before > dropAt && after <= dropAt;
    if (crossed && pet.bottom > LEDGE.bottom) {
        const parked = movingRight
            ? Math.min(Math.max(dropAt, LEDGE.left), LEDGE.right - 1)
            : LEDGE.left;
        pet.positionLeft(Math.min(Math.max(parked, floor.left), maxLeft));
        return FrameResult.stateComplete;
    }
    if (movingRight ? after >= maxLeft : after <= floor.left) {
        return FrameResult.stateComplete;
    }
    return FrameResult.stateContinue;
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
        return stepClimb(this.pet, 'left');
    }
}

export class ClimbWallRightState implements IState {
    label = States.climbWallRight;
    spriteLabel = 'wallclimb';
    horizontalDirection = HorizontalDirection.right;
    pet: IPetType;

    constructor(pet: IPetType) {
        this.pet = pet;
    }

    nextFrame(): FrameResult {
        return stepClimb(this.pet, 'right');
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
        return fallToNextSurface(this.pet);
    }
}

export class BongoState implements IState {
    label = States.bongo;
    spriteLabel: string;
    horizontalDirection: HorizontalDirection;
    pet: IPetType;
    private frame = 0;
    private readonly holdFrames: number;

    constructor(
        pet: IPetType,
        spriteLabel: string,
        facing: 'left' | 'right' | 'natural',
        holdFrames: number,
    ) {
        this.pet = pet;
        this.spriteLabel = spriteLabel;
        this.holdFrames = holdFrames;
        if (facing === 'left') {
            this.horizontalDirection = HorizontalDirection.left;
        } else if (facing === 'right') {
            this.horizontalDirection = HorizontalDirection.right;
        } else {
            this.horizontalDirection = HorizontalDirection.natural;
        }
    }

    nextFrame(): FrameResult {
        this.frame++;
        if (this.frame >= this.holdFrames) {
            return FrameResult.stateComplete;
        }
        return FrameResult.stateContinue;
    }
}

export class JumpDownRightState implements IState {
    label = States.jumpDownRight;
    spriteLabel = 'fall_from_grab';
    horizontalDirection = HorizontalDirection.left;
    pet: IPetType;

    constructor(pet: IPetType) {
        this.pet = pet;
    }

    nextFrame(): FrameResult {
        return fallToNextSurface(this.pet);
    }
}

export class CeilingCrawlLeftState implements IState {
    label = States.ceilingCrawlLeft;
    spriteLabel = 'wallclimb';
    horizontalDirection = HorizontalDirection.left;
    verticalDirection = VerticalDirection.inverted;
    pet: IPetType;

    constructor(pet: IPetType) {
        this.pet = pet;
    }

    nextFrame(): FrameResult {
        return crawlAlongCeiling(this.pet, HorizontalDirection.left);
    }
}

export class CeilingCrawlRightState implements IState {
    label = States.ceilingCrawlRight;
    spriteLabel = 'wallclimb';
    horizontalDirection = HorizontalDirection.right;
    verticalDirection = VerticalDirection.inverted;
    pet: IPetType;

    constructor(pet: IPetType) {
        this.pet = pet;
    }

    nextFrame(): FrameResult {
        return crawlAlongCeiling(this.pet, HorizontalDirection.right);
    }
}

export class WallHangRightState extends AbstractStaticState {
    label = States.wallHangRight;
    spriteLabel = 'wallgrab';
    horizontalDirection = HorizontalDirection.right;
    holdTime = 50;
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

/** Holds an existing ground sprite. Used for work, illness, and being carried. */
export class StillSpriteState implements IState {
    horizontalDirection = HorizontalDirection.right;
    pet: IPetType;

    constructor(
        pet: IPetType,
        public label: States,
        public spriteLabel: string,
    ) {
        this.pet = pet;
    }

    nextFrame(): FrameResult {
        return FrameResult.stateContinue;
    }
}

/**
 * Walk upward onto the data ledge. The sprite is the pet's own walk GIF.
 * Pets without a wall-climb GIF, including 小黑狗 and 布丁狗, stay on that GIF.
 */
export class ClimbToLedgeState implements IState {
    label = States.walkRight;
    spriteLabel = 'walk';
    horizontalDirection = HorizontalDirection.right;
    pet: IPetType;

    constructor(pet: IPetType) {
        this.pet = pet;
    }

    nextFrame(): FrameResult {
        const maxLeft = Math.max(LEDGE.left, LEDGE.right - this.pet.width);
        if (this.pet.left < LEDGE.left) {
            this.horizontalDirection = HorizontalDirection.right;
            this.pet.positionLeft(
                Math.min(LEDGE.left, this.pet.left + this.pet.speed),
            );
        } else if (this.pet.left > maxLeft) {
            this.horizontalDirection = HorizontalDirection.left;
            this.pet.positionLeft(
                Math.max(maxLeft, this.pet.left - this.pet.speed),
            );
        }
        if (this.pet.bottom < LEDGE.bottom) {
            this.pet.positionBottom(
                Math.min(LEDGE.bottom, this.pet.bottom + this.pet.climbSpeed),
            );
        }
        const onX = this.pet.left >= LEDGE.left && this.pet.left <= maxLeft;
        if (onX && this.pet.bottom >= LEDGE.bottom) {
            this.pet.occupyLedge();
            return FrameResult.stateComplete;
        }
        return FrameResult.stateContinue;
    }
}

/** Drop onto the ledge or the floor while showing the idle GIF. */
export class SettleFallState implements IState {
    label = States.sitIdle;
    spriteLabel = 'idle';
    horizontalDirection = HorizontalDirection.right;
    pet: IPetType;

    constructor(
        pet: IPetType,
        private readonly targetBottom: number,
        private readonly ledge: boolean,
    ) {
        this.pet = pet;
    }

    nextFrame(): FrameResult {
        const next = this.pet.bottom - this.pet.fallSpeed;
        if (next <= this.targetBottom) {
            this.pet.positionBottom(this.targetBottom);
            if (this.ledge) {
                this.pet.occupyLedge();
            } else {
                this.pet.leaveLedge();
            }
            return FrameResult.stateComplete;
        }
        this.pet.positionBottom(next);
        return FrameResult.stateContinue;
    }
}
