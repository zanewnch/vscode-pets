import { BongoAction, spriteForPet } from '../common/bongo';
import {
    DESK_PHRASE,
    isDeskPose,
    normalizeDeskSignal,
    permissionPrompt,
    type DeskPose,
} from '../common/desk';
import { PetColor, PetSize, PetSpeed, PetType } from '../common/types';
import {
    BUBBLE_MS,
    fixedReactionLine,
    LINE_FOCUS_DONE,
    LINE_TEST,
    normalizeReminder,
} from '../common/reactions';
import { IPetType } from './states';
import { ISequenceTree } from './sequences';
import {
    States,
    IState,
    resolveState,
    PetInstanceState,
    isStateAboveGround,
    isFloorWanderState,
    isPersistablePetState,
    BallState,
    BongoState,
    ChaseState,
    ChaseCursorState,
    FocusState,
    HorizontalDirection,
    VerticalDirection,
    FrameResult,
    WritingNoticeState,
    EDITOR_WRITING_LINE,
    getPointerClientX,
} from './states';
import { isFollowQueueOn } from './dyber';
import {
    floorSurface,
    HorizontalSurface,
    LEDGE,
    mayStandOnLedge,
} from './ledge';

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
    private focusActive = false;
    private focusHeld: IState | undefined;
    private focusHeldEnum: States | undefined;
    private speechTimer: ReturnType<typeof setTimeout> | undefined;
    pendingTreats = 0;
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

    /** Size-based width. The image width is 0 until the GIF loads. */
    get footprint(): number {
        return this.calculateSpriteWidth(this._size);
    }

    get facingLeft(): boolean {
        return this.el.style.transform === 'scaleX(-1)';
    }

    showQueuedSprite(moving: boolean, facingLeft: boolean): string {
        if (facingLeft) {
            this.faceLeft();
        } else {
            this.faceRight();
        }
        const sprite = moving ? 'walk' : 'idle';
        this.setAnimation(sprite);
        return sprite;
    }

    get floor(): number {
        return this._floor;
    }

    get bodyWidth(): number {
        return Math.max(this.width, this.calculateSpriteWidth(this._size));
    }

    get ceiling(): number {
        const top = window.innerHeight - this.calculateSpriteWidth(this._size);
        return Math.max(this._floor, top);
    }

    get surface() {
        if (this._onLedge) {
            return LEDGE;
        }
        return floorSurface(this._floor);
    }

    savedPosition(): { left: number; bottom: number } {
        // Chase is not stored. Persist the floor or ledge the pet returns to,
        // so a reload does not treat the in-air sprite as its home surface.
        if (this.currentStateEnum !== States.chaseCursor) {
            return { left: this._left, bottom: this._bottom };
        }
        return this.surfaceAnchor();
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

    landOn(surface: HorizontalSurface): void {
        this._onLedge =
            mayStandOnLedge(this.label) &&
            surface.left === LEDGE.left &&
            surface.right === LEDGE.right &&
            surface.bottom === LEDGE.bottom;
        const maxLeft = Math.max(surface.left, surface.right - this.bodyWidth);
        const clamped = Math.min(Math.max(this._left, surface.left), maxLeft);
        this.positionLeft(clamped);
        this.positionBottom(surface.bottom);
    }

    get hello(): string {
        // return the sound of the name of the animal
        return ` says hello 👋!`;
    }

    getState(): PetInstanceState {
        // Hold is the action a wave or bongo pose will resume. A chase also
        // keeps the action it interrupted in wanderState, because a hover
        // swipe replaces hold with the chase itself. Chase, cursor chase,
        // bongo, focus, and the writing pause are not rebuilt by resolveState.
        const hold = this.persistableEnum(this.holdStateEnum);
        const wandered = this.readsPinnedFloor()
            ? this.persistableEnum(this.wanderStateEnum)
            : undefined;
        const focused =
            this.currentStateEnum === States.focus
                ? this.focusHeldEnum
                : undefined;
        const underFocus =
            focused === States.chaseCursor
                ? this.persistableEnum(this.wanderStateEnum)
                : this.persistableEnum(focused);
        const current = this.persistableEnum(this.currentStateEnum);
        const saved: PetInstanceState = {
            currentStateEnum:
                hold ??
                wandered ??
                underFocus ??
                current ??
                this.sequence.startingState,
            pendingTreats:
                this.pendingTreats > 0 ? this.pendingTreats : undefined,
            ...(this._onLedge ? { onLedge: true } : {}),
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

    occupyLedge(): void {
        this._onLedge = true;
        this.positionBottom(LEDGE.bottom);
        const maxLeft = Math.max(LEDGE.left, LEDGE.right - this.width);
        if (this._left < LEDGE.left) {
            this.positionLeft(LEDGE.left);
        } else if (this._left > maxLeft) {
            this.positionLeft(maxLeft);
        }
    }

    leaveLedge(): void {
        this._onLedge = false;
    }

    get isOnLedge(): boolean {
        return this._onLedge;
    }

    protected renderFrame(): void {
        this.faceCurrentFrame();
        this.setAnimation(this.currentState.spriteLabel);
    }

    protected stepHeldFrame(): FrameResult {
        this.renderFrame();
        return this.currentState.nextFrame();
    }

    recoverState(state: PetInstanceState) {
        // Older saves have no flag. considerLedge already kept a cat,
        // totoro, or squirrel that was standing on the ledge.
        if (state.onLedge === true) {
            this._onLedge = true;
        }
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
        if (
            typeof state.pendingTreats === 'number' &&
            Number.isFinite(state.pendingTreats) &&
            state.pendingTreats > 0
        ) {
            this.pendingTreats = Math.trunc(state.pendingTreats);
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
            !this.focusActive &&
            this.currentStateEnum !== States.writingNotice &&
            !isStateAboveGround(this.currentStateEnum) &&
            this.currentStateEnum !== States.chaseCursor &&
            this.currentStateEnum !== States.bongo
        );
    }

    get canChase() {
        return !isStateAboveGround(this.currentStateEnum) && this.isMoving;
    }

    get hasLie(): boolean {
        return this.sequence.sequenceStates.some(
            (node) => node.state === States.lie,
        );
    }

    private clearSpeechTimer() {
        if (this.speechTimer !== undefined) {
            clearTimeout(this.speechTimer);
            this.speechTimer = undefined;
        }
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

    /** User-written lines are text, not HTML. */
    showSpeechText(message: string, duration: number = 3000) {
        this.speech.textContent = message;
        this.speech.style.display = 'block';
        setTimeout(() => {
            this.hideSpeechBubble();
        }, duration);
    }

    hideSpeechBubble() {
        this.clearSpeechTimer();
        this.speech.style.display = 'none';
    }

    protected showFixedLine(line: string, duration: number) {
        this.clearSpeechTimer();
        this.speech.textContent = line;
        this.speech.style.display = 'block';
        if (duration <= 0) {
            return;
        }
        const timer = setTimeout(() => {
            if (this.speechTimer === timer) {
                this.speechTimer = undefined;
                if (this.speech.textContent === line) {
                    this.speech.style.display = 'none';
                }
            }
        }, duration);
        this.speechTimer = timer;
    }

    private isExclusive(): boolean {
        return (
            this.label === PetType.blackDog || this.label === PetType.puddingDog
        );
    }

    showLocalReaction(reaction: string): boolean {
        if (!this.isExclusive()) {
            return false;
        }
        if (reaction === 'clear') {
            if (this.speech.textContent === LINE_TEST) {
                this.hideSpeechBubble();
            }
            return true;
        }
        const line = fixedReactionLine(reaction);
        if (line === undefined) {
            return false;
        }
        this.showFixedLine(line, reaction === 'test' ? 0 : BUBBLE_MS);
        return true;
    }

    showReminder(text: string): boolean {
        if (!this.isExclusive()) {
            return false;
        }
        const line = normalizeReminder(text);
        if (line === undefined) {
            return false;
        }
        this.showFixedLine(line, BUBBLE_MS);
        return true;
    }

    protected swipeBlocked(): boolean {
        return (
            this.currentStateEnum === States.swipe ||
            this.currentStateEnum === States.writingNotice ||
            this.focusActive
        );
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
     * A ball or a running friend replaces a cursor chase, including one
     * the writing pause is holding. Land on the floor or ledge first.
     * The pause still resumes that chase when it ends by itself.
     */
    private endCursorChaseForTakeover() {
        const chasingCursor =
            this.currentStateEnum === States.chaseCursor ||
            (this.currentStateEnum === States.writingNotice &&
                this.holdStateEnum === States.chaseCursor);
        this.abandonWritingNotice();
        if (chasingCursor) {
            this.landOnSurface();
        }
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
        if (this.focusActive) {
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
        if (this.currentStateEnum === States.bongo) {
            if (
                (this.holdState === undefined ||
                    this.holdStateEnum === undefined) &&
                this.wanderState &&
                this.wanderStateEnum
            ) {
                this.holdState = this.wanderState;
                this.holdStateEnum = this.wanderStateEnum;
            }
            this.wanderState = undefined;
            this.wanderStateEnum = undefined;
            if (
                this.holdState === undefined ||
                this.holdStateEnum === undefined
            ) {
                this.holdStateEnum = this.sequence.startingState;
                this.holdState = resolveState(this.holdStateEnum, this);
            }
        } else if (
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
        if (this.swipeBlocked()) {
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
        this.pinFloorForChase();
        this.endCursorChaseForTakeover();
        this.abandonWritingNotice();
        this.currentStateEnum = States.chase;
        this.currentState = new ChaseState(this, ballState, canvas);
    }

    playBongo(action: BongoAction): void {
        if (
            isStateAboveGround(this.currentStateEnum) ||
            this.currentStateEnum === States.chase ||
            this.currentStateEnum === States.chaseFriend
        ) {
            return;
        }
        if (this.currentStateEnum === States.writingNotice) {
            this.hideSpeechBubble();
        }
        const pose = new BongoState(
            this,
            spriteForPet(this.label, action.sprite),
            action.facing,
            action.holdFrames,
        );
        if (this.currentStateEnum === States.bongo) {
            this.currentState = pose;
            return;
        }
        if (this.currentStateEnum !== States.chaseCursor && !this.holdState) {
            this.holdState = this.currentState;
            this.holdStateEnum = this.currentStateEnum;
        }
        this.currentState = pose;
        this.currentStateEnum = States.bongo;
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
        this.applyHorizontalScale(-1);
    }

    faceRight() {
        this.applyHorizontalScale(1);
    }

    private applyHorizontalScale(scaleX: number) {
        const inverted =
            this.currentState.verticalDirection === VerticalDirection.inverted;
        this.el.style.transform = inverted
            ? `scaleX(${scaleX}) scaleY(-1)`
            : `scaleX(${scaleX})`;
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

    beginFocus(): boolean {
        if (!this.isExclusive()) {
            return false;
        }
        this.focusActive = true;
        if (
            this.currentStateEnum === States.chase ||
            this.currentStateEnum === States.chaseFriend
        ) {
            return true;
        }
        this.enterFocusPose();
        return true;
    }

    endFocus(completed: boolean): boolean {
        if (!this.focusActive) {
            return false;
        }
        this.focusActive = false;
        if (this.currentStateEnum === States.focus) {
            this.resumeFocusHeld();
        }
        this.focusHeld = undefined;
        this.focusHeldEnum = undefined;
        if (completed) {
            this.showFixedLine(LINE_FOCUS_DONE, BUBBLE_MS);
        }
        return true;
    }

    rewardFocus(): boolean {
        return false;
    }

    giveTreat(): boolean {
        return false;
    }

    feedTreat(): boolean {
        return false;
    }

    dropTreat(): boolean {
        return false;
    }

    private enterFocusPose(): void {
        if (this.currentStateEnum === States.focus) {
            return;
        }
        if (
            this.currentStateEnum !== States.chase &&
            this.currentStateEnum !== States.chaseFriend
        ) {
            if (
                (this.currentStateEnum === States.swipe ||
                    this.currentStateEnum === States.writingNotice) &&
                this.holdState &&
                this.holdStateEnum
            ) {
                this.focusHeld = this.holdState;
                this.focusHeldEnum = this.holdStateEnum;
                this.holdState = undefined;
                this.holdStateEnum = undefined;
                if (this.currentStateEnum === States.writingNotice) {
                    this.hideSpeechBubble();
                }
            } else if (this.currentStateEnum !== States.writingNotice) {
                this.focusHeld = this.currentState;
                this.focusHeldEnum = this.currentStateEnum;
            }
        }
        this.poseFocus();
    }

    private poseFocus(): void {
        this.currentStateEnum = States.focus;
        this.currentState = new FocusState(this);
        this.setAnimation('idle');
    }

    private resumeFocusHeld(): void {
        const saved = this.focusHeld;
        const savedEnum = this.focusHeldEnum;
        if (saved && savedEnum === States.chaseCursor) {
            this.currentState = saved;
            this.currentStateEnum = savedEnum;
            return;
        }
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

    nextFrame() {
        if (this.dragging) {
            this.paintDrag();
            return;
        }
        this.faceCurrentFrame();
        this.setAnimation(this.currentState.spriteLabel);

        // What's my buddy doing?
        if (
            !this.blocksFriendChase() &&
            this.hasFriend &&
            this.currentStateEnum !== States.chaseFriend &&
            this.isMoving
        ) {
            if (
                this.friend?.isPlaying &&
                !isStateAboveGround(this.currentStateEnum)
            ) {
                this.pinFloorForChase();
                this.endCursorChaseForTakeover();
                this.abandonWritingNotice();
                this.currentState = resolveState(States.chaseFriend, this);
                this.currentStateEnum = States.chaseFriend;
                return;
            }
        }

        if (this.focusActive) {
            if (
                this.currentStateEnum !== States.focus &&
                this.currentStateEnum !== States.chase &&
                this.currentStateEnum !== States.chaseFriend
            ) {
                this.enterFocusPose();
            }
        } else {
            this.maybeStartCursorChase();
        }

        var frameResult = this.currentState.nextFrame();
        if (
            this.focusActive &&
            frameResult !== FrameResult.stateContinue &&
            (this.currentStateEnum === States.chase ||
                this.currentStateEnum === States.chaseFriend)
        ) {
            this.poseFocus();
            return;
        }
        if (frameResult === FrameResult.stateComplete) {
            if (this.currentStateEnum === States.bongo) {
                this.finishBongo();
                return;
            }
            if (this.currentStateEnum === States.yawn) {
                this.deskPose = undefined;
                this.permissionChoice = undefined;
                this.holdState = undefined;
                this.holdStateEnum = undefined;
                this.hideSpeechBubble();
                this.enterState(States.sitIdle);
                return;
            }
            // A double-tap, hover wave, look-around, bongo, or writing pause
            // holds the interrupted action and resumes it. Ball chase and
            // friend chase follow their own sequence.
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
            if (
                this.currentStateEnum === States.chase ||
                this.currentStateEnum === States.chaseFriend
            ) {
                this.wanderState = undefined;
                this.wanderStateEnum = undefined;
            }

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
                this.wanderState = undefined;
                this.wanderStateEnum = undefined;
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
        const aerial = this.aerialSuccessor(fromState);
        if (aerial) {
            return aerial;
        }
        return this.chooseNextState(fromState);
    }

    private hasSequenceState(state: States): boolean {
        return this.sequence.sequenceStates.some(
            (node) => node.state === state,
        );
    }

    private aerialSuccessor(fromState: States): States | undefined {
        if (
            (fromState === States.climbWallLeft ||
                fromState === States.climbWallRight) &&
            this.bottom >= this.ceiling
        ) {
            const across =
                fromState === States.climbWallLeft
                    ? States.ceilingCrawlRight
                    : States.ceilingCrawlLeft;
            if (this.hasSequenceState(across)) {
                return across;
            }
        }
        if (
            fromState !== States.ceilingCrawlLeft &&
            fromState !== States.ceilingCrawlRight
        ) {
            return undefined;
        }
        const movingRight = fromState === States.ceilingCrawlRight;
        const fall = movingRight ? States.jumpDownRight : States.jumpDownLeft;
        const hang = movingRight ? States.wallHangRight : States.wallHangLeft;
        if (this.aboveLedge() && this.hasSequenceState(fall)) {
            return fall;
        }
        if (this.hasSequenceState(hang)) {
            return hang;
        }
        if (this.hasSequenceState(fall)) {
            return fall;
        }
        return undefined;
    }

    private aboveLedge(): boolean {
        if (!mayStandOnLedge(this.label) || this.bottom <= LEDGE.bottom) {
            return false;
        }
        return this.left >= LEDGE.left && this.left < LEDGE.right;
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

    protected blocksCursorChase(): boolean {
        return false;
    }

    protected blocksFriendChase(): boolean {
        return isFollowQueueOn();
    }

    /** Leave a chase or wander and stand in an existing floor state. */
    protected beginFloorState(state: States): void {
        this.wanderState = undefined;
        this.wanderStateEnum = undefined;
        this.holdState = undefined;
        this.holdStateEnum = undefined;
        this.currentStateEnum = state;
        this.currentState = resolveState(state, this);
    }

    private maybeStartCursorChase() {
        if (
            this.dragging ||
            this.deskPose ||
            this.currentStateEnum === States.lookAround ||
            this.currentStateEnum === States.yawn
        ) {
            return false;
        }
        if (
            getPointerClientX() === undefined ||
            !this.canChase ||
            this.blocksCursorChase()
        ) {
            return;
        }
        if (
            this.currentStateEnum === States.chase ||
            this.currentStateEnum === States.chaseFriend ||
            this.currentStateEnum === States.swipe ||
            this.currentStateEnum === States.chaseCursor ||
            this.currentStateEnum === States.writingNotice ||
            this.currentStateEnum === States.bongo
        ) {
            return;
        }
        this.wanderState = this.currentState;
        this.wanderStateEnum = this.currentStateEnum;
        this.currentStateEnum = States.chaseCursor;
        this.currentState = new ChaseCursorState(this);
    }

    private resumeWander() {
        this.landOnSurface();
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

    private persistableEnum(state: States | undefined): States | undefined {
        if (state !== undefined && isPersistablePetState(state)) {
            return state;
        }
        return undefined;
    }

    private readsPinnedFloor(): boolean {
        return (
            this.currentStateEnum === States.chase ||
            this.currentStateEnum === States.chaseFriend ||
            this.currentStateEnum === States.chaseCursor ||
            this.currentStateEnum === States.bongo ||
            this.currentStateEnum === States.swipe ||
            this.currentStateEnum === States.writingNotice
        );
    }

    /// Remember the action this chase interrupted. Standing, holding the
    /// ball, and a sequence swipe count, not only the sit/lie/walk/run loop.
    /// The copy lives in wanderState so a later hover swipe can replace hold
    /// without erasing it. A newer floor action wins over an older cursor chase.
    private pinFloorForChase(): void {
        const held = this.persistableEnum(this.holdStateEnum);
        const current = this.persistableEnum(this.currentStateEnum);
        const wandered = this.persistableEnum(this.wanderStateEnum);
        if (held && this.holdState) {
            this.wanderState = this.holdState;
            this.wanderStateEnum = held;
            return;
        }
        if (current) {
            this.wanderState = this.currentState;
            this.wanderStateEnum = current;
            return;
        }
        if (wandered && this.wanderState) {
            this.wanderStateEnum = wandered;
            return;
        }
        this.wanderState = undefined;
        this.wanderStateEnum = undefined;
    }

    private finishBongo() {
        if (this.holdState && this.holdStateEnum) {
            this.currentState = this.holdState;
            this.currentStateEnum = this.holdStateEnum;
            this.holdState = undefined;
            this.holdStateEnum = undefined;
            return;
        }
        if (getPointerClientX() !== undefined && this.canChase) {
            this.currentStateEnum = States.chaseCursor;
            this.currentState = new ChaseCursorState(this);
            return;
        }
        this.resumeWander();
    }

    private surfaceAnchor(): { left: number; bottom: number } {
        const surface = this.surface;
        const maxLeft = Math.max(surface.left, surface.right - this.width);
        return {
            left: Math.min(Math.max(this._left, surface.left), maxLeft),
            bottom: surface.bottom,
        };
    }

    private landOnSurface() {
        const anchor = this.surfaceAnchor();
        this.positionBottom(anchor.bottom);
        if (anchor.left !== this.left) {
            this.positionLeft(anchor.left);
        }
    }

    private faceCurrentFrame() {
        if (
            this.currentStateEnum === States.bongo &&
            this.currentState.horizontalDirection !==
                HorizontalDirection.natural
        ) {
            if (
                this.currentState.horizontalDirection ===
                HorizontalDirection.left
            ) {
                this.faceLeft();
            } else {
                this.faceRight();
            }
            return;
        }
        const override = this.currentState.facingOverride;
        if (override === HorizontalDirection.left) {
            this.faceLeft();
            return;
        }
        if (override === HorizontalDirection.right) {
            this.faceRight();
            return;
        }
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
