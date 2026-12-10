export interface HorizontalSurface {
    left: number;
    right: number;
    bottom: number;
}

/**
 * One extra surface. Coordinates are data, not pixels sampled from a theme.
 * bottom stays distinct from every themeInfo.floor value.
 */
export const LEDGE: HorizontalSurface = {
    left: 36,
    right: 280,
    bottom: 160,
};

const LEDGE_PETS = ['cat', 'totoro', 'squirrel'];

export function mayStandOnLedge(label: string): boolean {
    return LEDGE_PETS.includes(label);
}

export function floorSurface(floor: number): HorizontalSurface {
    return {
        left: 0,
        right: Math.floor(window.innerWidth * 0.95),
        bottom: floor,
    };
}
