import {
    DESK_PHRASE,
    isDeskPose,
    normalizeDeskSignal,
    permissionPrompt,
    type DeskPose,
} from '../common/desk';
import { PetColor, PetSize, PetSpeed, PetType } from '../common/types';
import { IPetType } from './states';
import { ISequenceTree } from './sequences';
import {
    States,
    IState,
    resolveState,
    PetInstanceState,
    isStateAboveGround,
    isFloorWanderState,
    BallState,
    ChaseState,
    ChaseCursorState,
    HorizontalDirection,
    FrameResult,
    WritingNoticeState,
    EDITOR_WRITING_LINE,
    getPointerClientX,
} from './states';
import { floorSurface, LEDGE, mayStandOnLedge } from './ledge';

export class InvalidStateError extends Error {
    fromState: States;
    petType: string;

    constructor(fromState: States, petType: string) {
        super(`Invalid state ${fromState} for pet type ${petType}`);
        this.fromState = fromState;
        this.petType = petType;
    }
}

export abstract class BasePetType implements IPetType {
    label: string = 'base';
    static count: number = 0;
    sequence: ISequenceTree = {
        startingState: States.sitIdle,
        sequenceStates: [],
    };
    static possibleColors: PetColor[];
    currentState: IState;
    currentStateEnum: States;
    holdState: IState | undefined;
    holdStateEnum: States | undefined;
    private wanderState: IState | undefined;
    private wanderStateEnum: States | undefined;
    private _onLedge = false;
    private el: HTMLImageElement;
    private collision: HTMLDivElement;
    private speech: HTMLDivElement;
    private _left: number;
    private _bottom: number;
    petRoot: string;
    _floor: number;
    _friend: IPetType | undefined;
    private _name: string;
    private _speed: number;
    private _size: PetSize;
    protected _climbSpeed: number = 1;
    protected _climbHeight: number = 100;
    protected _fallSpeed: number = 5;
    private speechTimer: ReturnType<typeof setTimeout> | undefined;
    private deskPose: DeskPose | undefined;
    private permissionText: string = DESK_PHRASE.decide;
    private permissionChoice: ((choice: string) => void) | undefined;
    dragging = false;
    dragSprite: 'idle' | 'walk' = 'idle';
    private dragFacing = HorizontalDirection.natural;

    constructor(
        spriteElement: HTMLImageElement,
        collisionElement: HTMLDivElement,
        speechElement: HTMLDivElement,
        size: PetSize,
        left: number,
        bottom: number,
        petRoot: string,
        floor: number,
        name: string,
        speed: number,
    ) {
        this.el = spriteElement;
        this.collision = collisionElement;
        this.speech = speechElement;
        this.petRoot = petRoot;
        this._floor = floor;
        this._left = left;
        this._bottom = bottom;
        this.initSprite(size, left, bottom);
        this.currentStateEnum = this.sequence.startingState;
        this.currentState = resolveState(this.currentStateEnum, this);

        this._name = name;
        this._size = size;
        this._speed = this.randomizeSpeed(speed);
        if (this._name.toLowerCase() === 'debug') {
            console.log(
                `Creating pet ${this._name} of size ${this._size} at position (${this._left}, ${this._bottom}) with speed ${this._speed}`,
            );
        }

        // Increment the static count of the Pet class that the constructor belongs to
        (this.constructor as any).count += 1;
    }

    initSprite(petSize: PetSize, left: number, bottom: number) {
        this.el.style.left = `${left}px`;
        this.el.style.bottom = `${bottom}px`;
        this.el.style.width = 'auto';
        this.el.style.height = 'auto';
        this.el.style.maxWidth = `${this.calculateSpriteWidth(petSize)}px`;
        this.el.style.maxHeight = `${this.calculateSpriteWidth(petSize)}px`;
        this.collision.style.left = `${left}px`;
        this.collision.style.bottom = `${bottom}px`;
        this.collision.style.width = `${this.calculateSpriteWidth(petSize)}px`;
        this.collision.style.height = `${this.calculateSpriteWidth(petSize)}px`;
        this.speech.style.left = `${left}px`;
        this.speech.style.bottom = `${
            bottom + this.calculateSpriteWidth(petSize)
        }px`;
        this.hideSpeechBubble();
    }

    get left(): number {
        return this._left;
    }

    get bottom(): number {
        return this._bottom;
    }

    private repositionAccompanyingElements() {
        this.collision.style.left = `${this._left}px`;
        this.collision.style.bottom = `${this._bottom}px`;
        this.speech.style.left = `${this._left}px`;
        this.speech.style.bottom = `${
            this._bottom + this.calculateSpriteWidth(this._size)
        }px`;
    }

    calculateSpriteWidth(size: PetSize): number {
        if (size === PetSize.nano) {
            return 30;
        } else if (size === PetSize.small) {
            return 40;
        } else if (size === PetSize.medium) {
            return 55;
        } else if (size === PetSize.large) {
            return 110;
        } else {
            return 30; // Shrug
        }
    }

    positionBottom(bottom: number): void {
        this._bottom = bottom;
        this.el.style.bottom = `${this._bottom}px`;
        this.repositionAccompanyingElements();
    }

    positionLeft(left: number): void {
        this._left = left;
        this.el.style.left = `${this._left}px`;
        this.repositionAccompanyingElements();
    }

    get width(): number {
        return this.el.width;
    }

    get floor(): number {
        return this._floor;
    }

    get surface() {
        if (this._onLedge) {
            return LEDGE;
        }
        return floorSurface(this._floor);
    }

    considerLedge(allowInitialPlacement: boolean): void {
        if (!mayStandOnLedge(this.label)) {
            return;
        }
        const inside =
            allowInitialPlacement &&
            this._left >= LEDGE.left &&
            this._left < LEDGE.right;
        if (this._bottom === LEDGE.bottom || inside) {
            this._onLedge = true;
            this.positionBottom(LEDGE.bottom);
        }
    }

    get hello(): string {
        // return the sound of the name of the animal
        return ` says hello 👋!`;
    }

    getState(): PetInstanceState {
        // Swipe keeps the interrupted state in holdStateEnum.
        // Cursor chase keeps the wander state and is not in the sequence.
        const wandered =
            this.currentStateEnum === States.chaseCursor
                ? this.wanderStateEnum
                : undefined;
        const saved: PetInstanceState = {
            currentStateEnum:
                this.holdStateEnum ?? wandered ?? this.currentStateEnum,
        };
        if (this.deskPose) {
            saved.deskPose = this.deskPose;
        }
        return saved;
    }

    get speed(): number {
        return this._speed;
    }

    randomizeSpeed(speed: number): number {
        const min = speed * 0.7;
        const max = speed * 1.3;
        const newSpeed = Math.random() * (max - min) + min;
        return newSpeed;
    }

    /**
     * The speed at which the pet can climb.
     * Default is 1.
     */
    get climbSpeed(): number {
        return this._climbSpeed;
    }

    /**
     * The height to which a pet can climb.
     * Default is 100.
     */
    get climbHeight(): number {
        return this._climbHeight;
    }

    /**
     * The speed at which the pet falls when it is in the air.
     * Default is 5.
     */
    get fallSpeed(): number {
        return this._fallSpeed;
    }

    get isMoving(): boolean {
        return this._speed !== PetSpeed.still;
    }

    recoverFriend(friend: IPetType) {
        // Recover friends..
        this._friend = friend;
    }

    recoverState(state: PetInstanceState) {
        // Pet may not have the recovered state in its sequence, leading to an invalid state
        const recoveredStateEnum =
            state.currentStateEnum ?? this.sequence.startingState;
        const hasRecoveredStateInSequence = this.sequence.sequenceStates.some(
            (s) => s.state === recoveredStateEnum,
        );
        this.currentStateEnum = hasRecoveredStateInSequence
            ? recoveredStateEnum
            : this.sequence.startingState;
        this.currentState = resolveState(this.currentStateEnum, this);

        if (!isStateAboveGround(this.currentStateEnum)) {
            // Floor pets follow the theme floor. A pet already on the ledge
            // keeps that surface instead of dropping.
            this.positionBottom(this.surface.bottom);
        }
        if (this.isExclusiveDog() && isDeskPose(state.deskPose)) {
            if (state.deskPose === 'permission') {
                this.permissionText = DESK_PHRASE.decide;
            }
            this.commitDesk(state.deskPose);
        }
    }

    get canSwipe() {
        if (
            this.dragging ||
            this.deskPose ||
            this.currentStateEnum === States.lookAround ||
            this.currentStateEnum === States.yawn
        ) {
            return false;
        }
        return (
            this.currentStateEnum !== States.writingNotice &&
            !isStateAboveGround(this.currentStateEnum) &&
            this.currentStateEnum !== States.chaseCursor
        );
    }

    get canChase() {
        return !isStateAboveGround(this.currentStateEnum) && this.isMoving;
    }

    private clearSpeechTimer() {
        if (this.speechTimer !== undefined) {
            clearTimeout(this.speechTimer);
            this.speechTimer = undefined;
        }
    }

    get hasLie(): boolean {
        return this.sequence.sequenceStates.some(
            (node) => node.state === States.lie,
        );
    }

    showSpeechBubble(message: string, duration: number = 3000) {
        if (this.currentStateEnum === States.writingNotice) {
            this.showWritingBubble();
            return;
        }
        this.clearSpeechTimer();
        this.speech.innerHTML = message;
        this.speech.style.display = 'block';
        if (duration <= 0) {
            return;
        }
        const timer = setTimeout(() => {
            if (this.speechTimer === timer) {
                this.speechTimer = undefined;
                this.speech.style.display = 'none';
            }
        }, duration);
        this.speechTimer = timer;
    }

    hideSpeechBubble() {
        this.clearSpeechTimer();
        this.speech.style.display = 'none';
    }

    private showWritingBubble() {
        this.clearSpeechTimer();
        this.speech.textContent = EDITOR_WRITING_LINE;
        this.speech.style.display = 'block';
    }

    private abandonWritingNotice() {
        if (this.currentStateEnum !== States.writingNotice) {
            return;
        }
        this.holdState = undefined;
        this.holdStateEnum = undefined;
        this.hideSpeechBubble();
    }

    /**
     * Editor text changed. Only 小黑狗 and 布丁狗 pause.
     * Ball chase and friend chase keep going. A cursor chase is held
     * and resumed. The bubble is only the fixed line.
     */
    noticeEditorWriting(): boolean {
        if (
            this.label !== PetType.blackDog &&
            this.label !== PetType.puddingDog
        ) {
            return false;
        }
        if (
            this.currentStateEnum === States.chase ||
            this.currentStateEnum === States.chaseFriend
        ) {
            return false;
        }
        if (
            this.hasFriend &&
            this.friend?.isPlaying &&
            this.isMoving &&
            !isStateAboveGround(this.currentStateEnum)
        ) {
            return false;
        }
        if (this.currentState instanceof WritingNoticeState) {
            this.currentState.idleCounter = 0;
            this.showWritingBubble();
            this.setAnimation('idle');
            return true;
        }
        if (
            this.currentStateEnum !== States.swipe ||
            this.holdState === undefined ||
            this.holdStateEnum === undefined
        ) {
            this.holdState = this.currentState;
            this.holdStateEnum = this.currentStateEnum;
        }
        this.currentStateEnum = States.writingNotice;
        this.currentState = resolveState(this.currentStateEnum, this);
        this.showWritingBubble();
        this.setAnimation('idle');
        return true;
    }

    swipe() {
        if (
            this.currentStateEnum === States.swipe ||
            this.currentStateEnum === States.writingNotice
        ) {
            return;
        }
        this.holdState = this.currentState;
        this.holdStateEnum = this.currentStateEnum;
        this.currentStateEnum = States.swipe;
        this.currentState = resolveState(this.currentStateEnum, this);
        this.showSpeechBubble('👋');
    }

    /// Other pets ignore a double-tap. Black dog and pudding dog override this.
    waveInPlace(): boolean {
        return false;
    }

    /// Play the existing swipe GIF in place, then resume the same floor action.
    /// Does not open a bubble, and does not start during chase or a script.
    /// A hover wave already uses that GIF; a double-tap during it replays the
    /// GIF without replacing the floor action or opening another bubble.
    protected waveOnFloor(): boolean {
        if (
            this.dragging ||
            this.deskPose ||
            this.currentStateEnum === States.lookAround ||
            this.currentStateEnum === States.yawn
        ) {
            return false;
        }
        if (this.hasFriend && this.friend?.isPlaying) {
            return false;
        }
        if (isFloorWanderState(this.currentStateEnum)) {
            this.holdState = this.currentState;
            this.holdStateEnum = this.currentStateEnum;
            this.currentStateEnum = States.swipe;
            this.currentState = resolveState(this.currentStateEnum, this);
            return true;
        }
        if (
            this.currentStateEnum === States.swipe &&
            this.holdState !== undefined &&
            this.holdStateEnum !== undefined &&
            isFloorWanderState(this.holdStateEnum)
        ) {
            this.currentState = resolveState(States.swipe, this);
            return true;
        }
        return false;
    }

    chase(ballState: BallState, canvas: HTMLCanvasElement) {
        this.dragging = false;
        this.abandonWritingNotice();
        this.currentStateEnum = States.chase;
        this.currentState = new ChaseState(this, ballState, canvas);
    }

    private isExclusiveDog(): boolean {
        return (
            this.label === PetType.blackDog || this.label === PetType.puddingDog
        );
    }

    private isChaseLocked(): boolean {
        return (
            this.currentStateEnum === States.chase ||
            this.currentStateEnum === States.chaseFriend ||
            this.currentStateEnum === States.idleWithBall ||
            this.currentStateEnum === States.chaseCursor
        );
    }

    private enterState(state: States) {
        this.currentStateEnum = state;
        this.currentState = resolveState(state, this);
    }

    private stateForPose(pose: DeskPose): States {
        if (pose === 'sleep') {
            return States.lie;
        }
        if (pose === 'type') {
            return States.stepInPlace;
        }
        return States.sitIdle;
    }

    private showHeldLine(line: string) {
        this.clearSpeechTimer();
        this.speech.textContent = line;
        this.speech.style.display = 'block';
    }

    private showPermissionLine(line: string) {
        this.clearSpeechTimer();
        this.speech.textContent = '';
        const label = document.createElement('div');
        label.textContent = line;
        const allow = document.createElement('button');
        allow.type = 'button';
        allow.className = 'desk-choice';
        allow.textContent = DESK_PHRASE.allow;
        allow.addEventListener('mousedown', (event) => {
            event.stopPropagation();
        });
        allow.addEventListener('click', (event) => {
            event.preventDefault();
            event.stopPropagation();
            this.choosePermission(true);
        });
        const decline = document.createElement('button');
        decline.type = 'button';
        decline.className = 'desk-choice secondary';
        decline.textContent = DESK_PHRASE.decline;
        decline.addEventListener('mousedown', (event) => {
            event.stopPropagation();
        });
        decline.addEventListener('click', (event) => {
            event.preventDefault();
            event.stopPropagation();
            this.choosePermission(false);
        });
        this.speech.append(label, allow, decline);
        this.speech.style.display = 'block';
    }

    private showDeskBubble() {
        if (this.deskPose === 'sleep') {
            this.showHeldLine(DESK_PHRASE.asleep);
            return;
        }
        if (this.deskPose === 'think') {
            this.showHeldLine(DESK_PHRASE.think);
            return;
        }
        if (this.deskPose === 'type') {
            this.hideSpeechBubble();
            return;
        }
        if (this.deskPose === 'permission') {
            this.showPermissionLine(this.permissionText);
        }
    }

    private commitDesk(pose: DeskPose) {
        this.deskPose = pose;
        this.dragging = false;
        this.enterState(this.stateForPose(pose));
        this.showDeskBubble();
    }

    private restartDesk() {
        if (!this.deskPose) {
            return;
        }
        this.enterState(this.stateForPose(this.deskPose));
    }

    private clearDesk() {
        const pose = this.deskPose;
        this.deskPose = undefined;
        this.permissionChoice = undefined;
        if (!pose) {
            return;
        }
        this.hideSpeechBubble();
        if (
            this.currentStateEnum === States.lie ||
            this.currentStateEnum === States.sitIdle ||
            this.currentStateEnum === States.stepInPlace
        ) {
            this.enterState(States.sitIdle);
        }
    }

    choosePermission(accepted: boolean) {
        if (this.deskPose !== 'permission') {
            return;
        }
        const label = accepted ? DESK_PHRASE.allow : DESK_PHRASE.decline;
        const choice = this.permissionChoice;
        this.clearDesk();
        if (choice) {
            choice(label);
        }
    }

    /// Four clicks. Other pets ignore it. A chase, a script, or a friend
    /// who is running keeps going.
    lookAround(): boolean {
        if (!this.isExclusiveDog() || this.dragging) {
            return false;
        }
        if (
            this.isChaseLocked() ||
            this.currentStateEnum === States.writingNotice
        ) {
            return false;
        }
        if (this.hasFriend && this.friend?.isPlaying) {
            return false;
        }
        if (this.currentStateEnum === States.lookAround) {
            return true;
        }
        const swipeHoldsFloor =
            this.currentStateEnum === States.swipe &&
            this.holdState !== undefined &&
            this.holdStateEnum !== undefined &&
            (isFloorWanderState(this.holdStateEnum) ||
                this.deskPose !== undefined);
        const onFloor =
            isFloorWanderState(this.currentStateEnum) ||
            this.deskPose !== undefined ||
            this.currentStateEnum === States.yawn;
        if (!swipeHoldsFloor && !onFloor) {
            return false;
        }
        if (!swipeHoldsFloor) {
            this.holdState = this.currentState;
            this.holdStateEnum = this.currentStateEnum;
        }
        this.enterState(States.lookAround);
        return true;
    }

    beginFloorDrag(): boolean {
        if (!this.isExclusiveDog() || this.isChaseLocked()) {
            return false;
        }
        if (this.currentStateEnum === States.writingNotice) {
            return false;
        }
        const held =
            isFloorWanderState(this.currentStateEnum) ||
            this.deskPose !== undefined ||
            this.currentStateEnum === States.lookAround ||
            this.currentStateEnum === States.yawn ||
            this.currentStateEnum === States.swipe;
        if (!held) {
            return false;
        }
        this.dragging = true;
        this.dragSprite = 'idle';
        this.dragFacing = HorizontalDirection.natural;
        return true;
    }

    /// Horizontal only. These dogs have no held or falling GIF, so they
    /// stay on the surface they were already standing on.
    moveFloorDrag(left: number): void {
        if (!this.dragging) {
            return;
        }
        const width = this.width > 0 ? this.width : 1;
        const min = this.surface.left;
        const max = Math.max(min, this.surface.right - width);
        const next = Math.min(max, Math.max(min, left));
        const dx = next - this.left;
        if (dx < 0) {
            this.dragFacing = HorizontalDirection.left;
            this.dragSprite = 'walk';
        } else if (dx > 0) {
            this.dragFacing = HorizontalDirection.right;
            this.dragSprite = 'walk';
        } else {
            this.dragSprite = 'idle';
        }
        this.positionLeft(next);
        this.paintDrag();
    }

    endFloorDrag(): void {
        this.dragging = false;
    }

    private paintDrag() {
        if (this.dragFacing === HorizontalDirection.left) {
            this.faceLeft();
        } else if (this.dragFacing === HorizontalDirection.right) {
            this.faceRight();
        }
        this.setAnimation(this.dragSprite);
    }

    /// One click while lying down. The lie GIF plays as a yawn, then the dog sits up.
    yawnToWake(): boolean {
        if (!this.isExclusiveDog() || this.dragging || this.isChaseLocked()) {
            return false;
        }
        if (this.currentStateEnum !== States.lie) {
            return false;
        }
        this.deskPose = undefined;
        this.permissionChoice = undefined;
        this.holdState = undefined;
        this.holdStateEnum = undefined;
        this.hideSpeechBubble();
        this.enterState(States.yawn);
        return true;
    }

    /**
     * Host desk signal. Build and helper numbers are recognized and ignored:
     * there is no work GIF, and the follower queue is not this slice.
     * Unknown text on a permission prompt is replaced with the generic sentence.
     */
    applyDeskSignal(
        signal: string,
        text?: string,
        onChoice?: (choice: string) => void,
    ): boolean {
        if (!this.isExclusiveDog()) {
            return false;
        }
        const normalized = normalizeDeskSignal(signal);
        if (
            !normalized ||
            normalized === 'build' ||
            normalized === 'helper' ||
            normalized === 'helpers'
        ) {
            return false;
        }
        if (this.isChaseLocked()) {
            return false;
        }
        if (normalized === 'clear') {
            this.clearDesk();
            return true;
        }
        if (normalized === 'celebrate') {
            if (this.deskPose === 'permission' || this.dragging) {
                return false;
            }
            this.swipe();
            return this.currentStateEnum === States.swipe;
        }
        if (normalized === 'permission') {
            this.permissionText = permissionPrompt(text);
            this.permissionChoice = onChoice;
            this.commitDesk('permission');
            return true;
        }
        if (!isDeskPose(normalized)) {
            return false;
        }
        this.commitDesk(normalized);
        return true;
    }

    observedSprite(): string {
        return this.dragging ? this.dragSprite : this.currentState.spriteLabel;
    }

    faceLeft() {
        this.el.style.transform = 'scaleX(-1)';
    }

    faceRight() {
        this.el.style.transform = 'scaleX(1)';
    }

    setAnimation(face: string) {
        if (this.el.src.endsWith(`_${face}_8fps.gif`)) {
            return;
        }
        this.el.src = `${this.petRoot}_${face}_8fps.gif`;
    }

    chooseNextState(fromState: States): States {
        // Work out next state
        var possibleNextStates: States[] | undefined = undefined;
        for (var i = 0; i < this.sequence.sequenceStates.length; i++) {
            if (this.sequence.sequenceStates[i].state === fromState) {
                possibleNextStates =
                    this.sequence.sequenceStates[i].possibleNextStates;
                break;
            }
        }
        if (!possibleNextStates) {
            throw new InvalidStateError(fromState, this.label);
        }
        // randomly choose the next state
        const idx = Math.floor(Math.random() * possibleNextStates.length);
        return possibleNextStates[idx];
    }

    nextFrame() {
        if (this.dragging) {
            this.paintDrag();
            return;
        }
        this.faceCurrentFrame();
        this.setAnimation(this.currentState.spriteLabel);

        // What's my buddy doing?
        if (
            this.hasFriend &&
            this.currentStateEnum !== States.chaseFriend &&
            this.isMoving
        ) {
            if (
                this.friend?.isPlaying &&
                !isStateAboveGround(this.currentStateEnum)
            ) {
                this.abandonWritingNotice();
                this.currentState = resolveState(States.chaseFriend, this);
                this.currentStateEnum = States.chaseFriend;
                return;
            }
        }

        this.maybeStartCursorChase();

        var frameResult = this.currentState.nextFrame();
        if (frameResult === FrameResult.stateComplete) {
            if (this.currentStateEnum === States.yawn) {
                this.deskPose = undefined;
                this.permissionChoice = undefined;
                this.holdState = undefined;
                this.holdStateEnum = undefined;
                this.hideSpeechBubble();
                this.enterState(States.sitIdle);
                return;
            }
            // A double-tap, hover wave, look-around, or writing pause holds
            // the interrupted action and resumes it. Ball chase and friend
            // chase follow their own sequence.
            const leavingWriting =
                this.currentStateEnum === States.writingNotice;
            const leavingLook = this.currentStateEnum === States.lookAround;
            if (
                (this.currentStateEnum === States.swipe ||
                    leavingWriting ||
                    leavingLook) &&
                this.holdState &&
                this.holdStateEnum
            ) {
                this.currentState = this.holdState;
                this.currentStateEnum = this.holdStateEnum;
                this.holdState = undefined;
                this.holdStateEnum = undefined;
                if (leavingWriting) {
                    this.hideSpeechBubble();
                    // The writing line replaced a desk prompt. Put that prompt back.
                    this.showDeskBubble();
                }
                return;
            }
            if (
                this.deskPose &&
                this.currentStateEnum === this.stateForPose(this.deskPose)
            ) {
                this.restartDesk();
                return;
            }
            if (
                this.deskPose &&
                this.currentStateEnum === States.idleWithBall
            ) {
                this.restartDesk();
                return;
            }
            this.holdState = undefined;
            this.holdStateEnum = undefined;

            var nextState = this.nextStateAfter(this.currentStateEnum);
            this.currentState = resolveState(nextState, this);
            this.currentStateEnum = nextState;
        } else if (frameResult === FrameResult.stateCancel) {
            this.holdState = undefined;
            this.holdStateEnum = undefined;
            if (
                this.currentStateEnum === States.chase ||
                this.currentStateEnum === States.chaseFriend
            ) {
                if (this.deskPose) {
                    this.restartDesk();
                    return;
                }
                var nextState = this.chooseNextState(States.idleWithBall);
                this.currentState = resolveState(nextState, this);
                this.currentStateEnum = nextState;
            } else if (this.currentStateEnum === States.chaseCursor) {
                this.resumeWander();
            }
        }
    }

    private nextStateAfter(fromState: States): States {
        if (
            this.isGroundLocomotion(fromState) &&
            this.reachedLedgeEndAwayFromLeftWall()
        ) {
            return this.sitOrTurn(fromState);
        }
        return this.chooseNextState(fromState);
    }

    private isGroundLocomotion(state: States): boolean {
        return (
            state === States.walkLeft ||
            state === States.walkRight ||
            state === States.runLeft ||
            state === States.runRight
        );
    }

    private reachedLedgeEndAwayFromLeftWall(): boolean {
        if (!this._onLedge) {
            return false;
        }
        const surface = this.surface;
        const atLeft = this.left <= surface.left;
        const atRight = this.left + this.width >= surface.right;
        if (atLeft && surface.left <= 0) {
            return false;
        }
        return atLeft || atRight;
    }

    private sitOrTurn(fromState: States): States {
        const goingLeft =
            fromState === States.walkLeft || fromState === States.runLeft;
        const candidates = [
            States.sitIdle,
            goingLeft ? States.walkRight : States.walkLeft,
            goingLeft ? States.runRight : States.runLeft,
        ];
        const options = candidates.filter((state) =>
            this.sequence.sequenceStates.some((node) => node.state === state),
        );
        if (options.length === 0) {
            return this.sequence.startingState;
        }
        const idx = Math.floor(Math.random() * options.length);
        return options[idx];
    }

    private maybeStartCursorChase() {
        if (
            this.dragging ||
            this.deskPose ||
            this.currentStateEnum === States.lookAround ||
            this.currentStateEnum === States.yawn
        ) {
            return;
        }
        if (getPointerClientX() === undefined || !this.canChase) {
            return;
        }
        if (
            this.currentStateEnum === States.chase ||
            this.currentStateEnum === States.chaseFriend ||
            this.currentStateEnum === States.swipe ||
            this.currentStateEnum === States.chaseCursor ||
            this.currentStateEnum === States.writingNotice
        ) {
            return;
        }
        this.wanderState = this.currentState;
        this.wanderStateEnum = this.currentStateEnum;
        this.currentStateEnum = States.chaseCursor;
        this.currentState = new ChaseCursorState(this);
    }

    private resumeWander() {
        const saved = this.wanderState;
        const savedEnum = this.wanderStateEnum;
        this.wanderState = undefined;
        this.wanderStateEnum = undefined;
        if (
            saved &&
            savedEnum &&
            this.sequence.sequenceStates.some(
                (node) => node.state === savedEnum,
            )
        ) {
            this.currentState = saved;
            this.currentStateEnum = savedEnum;
            return;
        }
        this.currentStateEnum = this.sequence.startingState;
        this.currentState = resolveState(this.currentStateEnum, this);
    }

    private faceCurrentFrame() {
        const pointerX = getPointerClientX();
        if (
            pointerX !== undefined &&
            this.currentStateEnum !== States.chase &&
            this.currentStateEnum !== States.chaseFriend &&
            this.currentStateEnum !== States.lookAround
        ) {
            if (this.left > pointerX) {
                this.faceLeft();
            } else {
                this.faceRight();
            }
            return;
        }
        if (
            this.currentState.horizontalDirection === HorizontalDirection.left
        ) {
            this.faceLeft();
        } else if (
            this.currentState.horizontalDirection === HorizontalDirection.right
        ) {
            this.faceRight();
        }
    }

    get hasFriend(): boolean {
        return this._friend !== undefined;
    }

    get friend(): IPetType | undefined {
        return this._friend;
    }

    get name(): string {
        return this._name;
    }

    makeFriendsWith(friend: IPetType): boolean {
        this._friend = friend;
        console.log(this.name, ": I'm now friends ❤️ with ", friend.name);
        return true;
    }

    get isPlaying(): boolean {
        return (
            this.isMoving &&
            (this.currentStateEnum === States.runRight ||
                this.currentStateEnum === States.runLeft)
        );
    }

    get emoji(): string {
        return '🐶';
    }

    get size(): PetSize {
        return this._size;
    }

    remove(): void {}
}
