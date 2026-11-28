// Zero-dependency pixel-art GIF89a & PNG generator for Exclusive Zane & Luna pets.
// Run with: npm run generate:exclusive-pets
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { deflateSync } from 'node:zlib';

const CANVAS_SIZE = 32;
const GIF_SCALE = 4; // 32x32 -> 128x128

const ROOT_DIR = dirname(dirname(fileURLToPath(import.meta.url)));
const MEDIA_DIR = join(ROOT_DIR, 'media');

// ---- CRC32 & PNG Encoder (RGBA 8-bit) ----
const CRC_TABLE = (() => {
    const table = new Uint32Array(256);
    for (let i = 0; i < 256; i++) {
        let c = i;
        for (let k = 0; k < 8; k++) {
            c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
        }
        table[i] = c >>> 0;
    }
    return table;
})();

function crc32(buf) {
    let c = 0xffffffff;
    for (let i = 0; i < buf.length; i++) {
        c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
    }
    return (c ^ 0xffffffff) >>> 0;
}

function pngChunk(type, data) {
    const typeBuf = Buffer.from(type, 'ascii');
    const lenBuf = Buffer.alloc(4);
    lenBuf.writeUInt32BE(data.length, 0);
    const crcInput = Buffer.concat([typeBuf, data]);
    const crcBuf = Buffer.alloc(4);
    crcBuf.writeUInt32BE(crc32(crcInput), 0);
    return Buffer.concat([lenBuf, typeBuf, data, crcBuf]);
}

function encodePngRgba(width, height, rgba) {
    const signature = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
    const ihdr = Buffer.alloc(13);
    ihdr.writeUInt32BE(width, 0);
    ihdr.writeUInt32BE(height, 4);
    ihdr[8] = 8; // bit depth
    ihdr[9] = 6; // color type: RGBA
    ihdr[10] = 0; // compression
    ihdr[11] = 0; // filter
    ihdr[12] = 0; // interlace

    const stride = width * 4;
    const raw = Buffer.alloc((stride + 1) * height);
    for (let y = 0; y < height; y++) {
        const rowStart = y * (stride + 1);
        raw[rowStart] = 0; // filter type None
        rgba.copy(raw, rowStart + 1, y * stride, (y + 1) * stride);
    }
    const compressed = deflateSync(raw, { level: 9 });
    return Buffer.concat([
        signature,
        pngChunk('IHDR', ihdr),
        pngChunk('IDAT', compressed),
        pngChunk('IEND', Buffer.alloc(0)),
    ]);
}

// ---- GIF89a Encoder (Indexed with transparent index 0 + NETSCAPE2.0 loop) ----
function lzwEncode(indices, minCodeSize) {
    const clearCode = 1 << minCodeSize;
    const endCode = clearCode + 1;

    const bytes = [];
    let bitBuf = 0;
    let bitCount = 0;

    function writeBits(code, width) {
        bitBuf |= code << bitCount;
        bitCount += width;
        while (bitCount >= 8) {
            bytes.push(bitBuf & 0xff);
            bitBuf >>>= 8;
            bitCount -= 8;
        }
    }

    let codeSize = minCodeSize + 1;
    let nextCode = endCode + 1;
    let dict = new Map();

    function resetDict() {
        dict = new Map();
        for (let i = 0; i < clearCode; i++) {
            dict.set(String(i), i);
        }
        codeSize = minCodeSize + 1;
        nextCode = endCode + 1;
    }

    resetDict();
    writeBits(clearCode, codeSize);

    let prefix = String(indices[0]);
    for (let i = 1; i < indices.length; i++) {
        const k = indices[i];
        const combined = `${prefix},${k}`;
        if (dict.has(combined)) {
            prefix = combined;
        } else {
            writeBits(dict.get(prefix), codeSize);
            if (nextCode < 4096) {
                dict.set(combined, nextCode);
                nextCode++;
                if (nextCode > 1 << codeSize && codeSize < 12) {
                    codeSize++;
                }
            } else {
                writeBits(clearCode, codeSize);
                resetDict();
            }
            prefix = String(k);
        }
    }

    writeBits(dict.get(prefix), codeSize);
    writeBits(endCode, codeSize);
    if (bitCount > 0) {
        bytes.push(bitBuf & 0xff);
    }

    // Split into sub-blocks <= 255 bytes
    const subBlocks = [minCodeSize];
    for (let i = 0; i < bytes.length; i += 255) {
        const slice = bytes.slice(i, i + 255);
        subBlocks.push(slice.length, ...slice);
    }
    subBlocks.push(0); // block terminator
    return Buffer.from(subBlocks);
}

function encodeGif89a(width, height, paletteRgb, framesIndices) {
    // Palette size must be power of 2 between 4 and 256 (minCodeSize >= 2)
    let colorBits = 2;
    while (1 << colorBits < paletteRgb.length) {
        colorBits++;
    }
    const tableCount = 1 << colorBits;
    const minCodeSize = colorBits;

    const header = Buffer.from('GIF89a', 'ascii');
    const lsd = Buffer.alloc(7);
    lsd.writeUInt16LE(width, 0);
    lsd.writeUInt16LE(height, 2);
    // Global Color Table Flag (1) | Color Resolution (7) | Sort (0) | Size (colorBits - 1)
    lsd[4] = 0x80 | ((colorBits - 1) << 4) | (colorBits - 1);
    lsd[5] = 0; // Background color index 0
    lsd[6] = 0; // Pixel aspect ratio

    const gct = Buffer.alloc(tableCount * 3);
    for (let i = 0; i < paletteRgb.length; i++) {
        gct[i * 3] = paletteRgb[i][0];
        gct[i * 3 + 1] = paletteRgb[i][1];
        gct[i * 3 + 2] = paletteRgb[i][2];
    }

    // Netscape 2.0 Application Extension for infinite looping
    const netscapeExt = Buffer.from([
        0x21,
        0xff,
        0x0b,
        ...Buffer.from('NETSCAPE2.0', 'ascii'),
        0x03,
        0x01,
        0x00,
        0x00,
        0x00,
    ]);

    const chunks = [header, lsd, gct, netscapeExt];

    framesIndices.forEach((indices, frameIdx) => {
        const delay = frameIdx % 2 === 0 ? 12 : 13; // ~8fps
        const gce = Buffer.alloc(8);
        gce[0] = 0x21;
        gce[1] = 0xf9;
        gce[2] = 0x04;
        gce[3] = 0x09; // Disposal=2 (Restore to Background) + Transparent Color Flag=1
        gce.writeUInt16LE(delay, 4);
        gce[6] = 0; // Transparent index = 0
        gce[7] = 0;

        const imgDesc = Buffer.alloc(10);
        imgDesc[0] = 0x2c;
        imgDesc.writeUInt16LE(0, 1);
        imgDesc.writeUInt16LE(0, 3);
        imgDesc.writeUInt16LE(width, 5);
        imgDesc.writeUInt16LE(height, 7);
        imgDesc[9] = 0; // No local color table

        const lzwData = lzwEncode(indices, minCodeSize);
        chunks.push(gce, imgDesc, lzwData);
    });

    chunks.push(Buffer.from([0x3b])); // GIF Trailer
    return Buffer.concat(chunks);
}

// ---- Grid Rendering Helpers ----
function parseHexPalette(paletteDef) {
    const entries = Object.entries(paletteDef);
    if (entries[0][0] !== '.') {
        throw new Error('Palette must start with "." as transparent background');
    }
    const charToIndex = new Map();
    const paletteRgba = [];
    const paletteRgb = [];

    entries.forEach(([ch, hex], idx) => {
        charToIndex.set(ch, idx);
        const r = parseInt(hex.slice(1, 3), 16);
        const g = parseInt(hex.slice(3, 5), 16);
        const b = parseInt(hex.slice(5, 7), 16);
        const a = parseInt(hex.slice(7, 9), 16);
        paletteRgba.push([r, g, b, a]);
        paletteRgb.push([r, g, b]);
    });

    return { charToIndex, paletteRgba, paletteRgb };
}

function createCanvas() {
    return Array.from({ length: CANVAS_SIZE }, () =>
        Array(CANVAS_SIZE).fill('.'),
    );
}

function stampSprite(canvas, rows, offsetX, offsetY) {
    for (let y = 0; y < rows.length; y++) {
        const row = rows[y];
        const cy = offsetY + y;
        if (cy < 0 || cy >= CANVAS_SIZE) {
            continue;
        }
        for (let x = 0; x < row.length; x++) {
            const ch = row[x];
            if (ch === '.') {
                continue;
            }
            const cx = offsetX + x;
            if (cx < 0 || cx >= CANVAS_SIZE) {
                continue;
            }
            canvas[cy][cx] = ch;
        }
    }
}

function canvasToRgba32(canvas, paletteInfo) {
    const buf = Buffer.alloc(CANVAS_SIZE * CANVAS_SIZE * 4);
    for (let y = 0; y < CANVAS_SIZE; y++) {
        for (let x = 0; x < CANVAS_SIZE; x++) {
            const idx = paletteInfo.charToIndex.get(canvas[y][x]) ?? 0;
            const [r, g, b, a] = paletteInfo.paletteRgba[idx];
            const pos = (y * CANVAS_SIZE + x) * 4;
            buf[pos] = r;
            buf[pos + 1] = g;
            buf[pos + 2] = b;
            buf[pos + 3] = a;
        }
    }
    return buf;
}

function canvasToScaledIndices(canvas, paletteInfo, scale) {
    const outW = CANVAS_SIZE * scale;
    const outH = CANVAS_SIZE * scale;
    const indices = new Uint8Array(outW * outH);
    for (let y = 0; y < outH; y++) {
        const sy = Math.floor(y / scale);
        for (let x = 0; x < outW; x++) {
            const sx = Math.floor(x / scale);
            const idx = paletteInfo.charToIndex.get(canvas[sy][sx]) ?? 0;
            indices[y * outW + x] = idx;
        }
    }
    return indices;
}

function renderFrame(layers, paletteInfo) {
    const canvas = createCanvas();
    for (const [rows, x, y] of layers) {
        stampSprite(canvas, rows, x, y);
    }
    return canvas;
}

// Shared small props
const HEART_SMALL = [
    '.hh.hh.',
    'hhhhhhh',
    'hhhhhhh',
    '.hhhhh.',
    '..hhh..',
    '...h...',
];

const BALL_SPRITE = [
    '.ooo.',
    'oWWwo',
    'owwwo',
    'oWWwo',
    '.ooo.',
];

// ============================================================
// 1. Black Dog (小黑狗) - Charcoal black fur, bright eyes, red collar & gold bell
// ============================================================
const BLACK_DOG_PALETTE = {
    '.': '#00000000', // transparent
    k: '#111319ff', // outline
    b: '#252A36ff', // main black fur
    s: '#1A1E28ff', // dark shadow fur
    l: '#3E4659ff', // fur highlight
    w: '#FFFFFFFF', // eye shine / ball white
    p: '#FF8DA1ff', // pink tongue / blush
    r: '#E5484Dff', // red collar
    g: '#F5C451ff', // gold bell
    h: '#FF5D8Fff', // heart
    o: '#2E6FD8ff', // ball outline
};

const BD_HEAD_IDLE = [
    '...kk......kk...',
    '..kbbk....kbbk..',
    '..kbllk..kllbk..',
    '..kbbbbkkbbbbk..',
    '.kbbllbllbbllbk.',
    '.kbbbbbbbbbbbbk.',
    '.kbbkwkbbkwkbbk.',
    '.kbbkkkbbkkkbbk.',
    '.kbbpbbbbbbpbbk.',
    '..kbbbbkkbbbbk..',
    '..kbbbkkkkbbbk..',
    '...kbbbbbbbbk...',
];

const BD_HEAD_HAPPY = [
    '...kk......kk...',
    '..kbbk....kbbk..',
    '..kbllk..kllbk..',
    '..kbbbbkkbbbbk..',
    '.kbbllbllbbllbk.',
    '.kbbbbbbbbbbbbk.',
    '.kbbkkbbbbkkbbk.',
    '.kbbwkkbbkkwbbk.',
    '.kbbpbbbbbbpbbk.',
    '..kbbbbkkbbbbk..',
    '..kbbbkkkkbbbk..',
    '...kbbkppkbbk...',
    '......kppk......',
];

const BD_HEAD_PERK = [
    '..kk........kk..',
    '..kllk....kllk..',
    '..kbbk....kbbk..',
    '..kbbbbkkbbbbk..',
    '.kbbllbllbbllbk.',
    '.kbbbbbbbbbbbbk.',
    '.kbbkwkbbkwkbbk.',
    '.kbbkkkbbkkkbbk.',
    '.kbbpbbbbbbpbbk.',
    '..kbbbbkkbbbbk..',
    '..kbbbkkkkbbbk..',
    '...kbbbbbbbbk...',
];

const BD_HEAD_SLEEP = [
    '...kk......kk...',
    '..kbbk....kbbk..',
    '..kbbbbkkbbbbk..',
    '.kbbllbllbbllbk.',
    '.kbbbbbbbbbbbbk.',
    '.kbbkkkbbkkkbbk.',
    '.kbbbbbbbbbbbbk.',
    '.kbbpbbbbbbpbbk.',
    '..kbbbbkkbbbbk..',
    '...kbbbbbbbbk...',
];

const BD_BODY_STAND = [
    '...krrrrrrk...',
    '..kbbgbbbbbkk.',
    '.kbbbbbbbbbbbk',
    '.kbbllbbbbllbk',
    '.kbbbbbbbbbbbk',
    '.kssbbbbbbbbbk',
    '..ksskkkksssk.',
    '..kbbk..kbbk..',
    '..kbbk..kbbk..',
    '..kllk..kllk..',
    '..kkkk..kkkk..',
];

const BD_BODY_WALK_A = [
    '...krrrrrrk...',
    '..kbbgbbbbbkk.',
    '.kbbbbbbbbbbbk',
    '.kbbllbbbbllbk',
    '.kbbbbbbbbbbbk',
    '.kssbbbbbbbbbk',
    '..ksskkkksssk.',
    '.kbbk....kbbk.',
    '.kllk....kllk.',
    '.kkkk....kkkk.',
];

const BD_BODY_WALK_B = [
    '...krrrrrrk...',
    '..kbbgbbbbbkk.',
    '.kbbbbbbbbbbbk',
    '.kbbllbbbbllbk',
    '.kbbbbbbbbbbbk',
    '.kssbbbbbbbbbk',
    '..ksskkkksssk.',
    '...kbbkkbbk...',
    '...kllkkllk...',
    '...kkkkkkkk...',
];

const BD_BODY_RUN_LEAP = [
    '...krrrrrrk...',
    '..kbbgbbbbbbkk',
    '.kbbllbbbbllbk',
    '.kbbbbbbbbbbbk',
    '.kssbbbbbbbbbk',
    'kbbk......kbbk',
    'kllk......kllk',
    'kkkk......kkkk',
];

const BD_BODY_RUN_TUCK = [
    '...krrrrrrk...',
    '..kbbgbbbbbbkk',
    '.kbbllbbbbllbk',
    '.kbbbbbbbbbbbk',
    '.kssbbbbbbbbbk',
    '..ksskkkksssk.',
    '...kbbkkbbk...',
    '...kllkkllk...',
    '...kkkkkkkk...',
];

const BD_BODY_LIE = [
    '..krrrrrrkk...',
    '.kbbgbbbbbbkk.',
    'kbbllbbbbllbbk',
    'kbbbbbbbbbbbbk',
    'kssssssssssssk',
    '.kkkkkkkkkkkk.',
];

const BD_TAIL_UP = ['..kk', '.kbb', 'kbb.', 'kkk.'];
const BD_TAIL_WAG = ['.kk.', 'kbb.', 'kbb.', '.kkk'];
const BD_TAIL_BACK = ['kkk.', '.kbb', '..kk'];

function buildBlackDogAnimations() {
    const p = parseHexPalette(BLACK_DOG_PALETTE);
    const states = {
        idle: [
            renderFrame(
                [
                    [BD_TAIL_UP, 5, 17],
                    [BD_BODY_STAND, 7, 19],
                    [BD_HEAD_IDLE, 11, 9],
                ],
                p,
            ),
            renderFrame(
                [
                    [BD_TAIL_WAG, 5, 17],
                    [BD_BODY_STAND, 7, 19],
                    [BD_HEAD_IDLE, 11, 9],
                ],
                p,
            ),
            renderFrame(
                [
                    [BD_TAIL_UP, 5, 17],
                    [BD_BODY_STAND, 7, 19],
                    [BD_HEAD_HAPPY, 11, 10],
                ],
                p,
            ),
            renderFrame(
                [
                    [BD_TAIL_WAG, 5, 17],
                    [BD_BODY_STAND, 7, 19],
                    [BD_HEAD_IDLE, 11, 9],
                ],
                p,
            ),
        ],
        lie: [
            renderFrame(
                [
                    [BD_TAIL_BACK, 4, 25],
                    [BD_BODY_LIE, 6, 24],
                    [BD_HEAD_SLEEP, 12, 16],
                ],
                p,
            ),
            renderFrame(
                [
                    [BD_TAIL_WAG, 4, 24],
                    [BD_BODY_LIE, 6, 24],
                    [BD_HEAD_SLEEP, 12, 16],
                ],
                p,
            ),
            renderFrame(
                [
                    [BD_TAIL_BACK, 4, 25],
                    [BD_BODY_LIE, 6, 24],
                    [BD_HEAD_SLEEP, 12, 17],
                ],
                p,
            ),
            renderFrame(
                [
                    [BD_TAIL_WAG, 4, 24],
                    [BD_BODY_LIE, 6, 24],
                    [BD_HEAD_SLEEP, 12, 16],
                ],
                p,
            ),
        ],
        walk: [
            renderFrame(
                [
                    [BD_TAIL_UP, 5, 18],
                    [BD_BODY_WALK_A, 7, 20],
                    [BD_HEAD_IDLE, 11, 10],
                ],
                p,
            ),
            renderFrame(
                [
                    [BD_TAIL_WAG, 5, 17],
                    [BD_BODY_STAND, 7, 19],
                    [BD_HEAD_IDLE, 11, 9],
                ],
                p,
            ),
            renderFrame(
                [
                    [BD_TAIL_UP, 5, 18],
                    [BD_BODY_WALK_B, 7, 20],
                    [BD_HEAD_IDLE, 11, 10],
                ],
                p,
            ),
            renderFrame(
                [
                    [BD_TAIL_WAG, 5, 17],
                    [BD_BODY_STAND, 7, 19],
                    [BD_HEAD_IDLE, 11, 9],
                ],
                p,
            ),
        ],
        walk_fast: [
            renderFrame(
                [
                    [BD_TAIL_WAG, 5, 18],
                    [BD_BODY_WALK_A, 7, 20],
                    [BD_HEAD_PERK, 12, 9],
                ],
                p,
            ),
            renderFrame(
                [
                    [BD_TAIL_UP, 5, 17],
                    [BD_BODY_WALK_B, 7, 19],
                    [BD_HEAD_PERK, 12, 8],
                ],
                p,
            ),
            renderFrame(
                [
                    [BD_TAIL_WAG, 5, 18],
                    [BD_BODY_WALK_A, 7, 20],
                    [BD_HEAD_PERK, 12, 9],
                ],
                p,
            ),
            renderFrame(
                [
                    [BD_TAIL_UP, 5, 17],
                    [BD_BODY_WALK_B, 7, 19],
                    [BD_HEAD_PERK, 12, 8],
                ],
                p,
            ),
        ],
        run: [
            renderFrame(
                [
                    [BD_TAIL_BACK, 4, 19],
                    [BD_BODY_RUN_LEAP, 6, 20],
                    [BD_HEAD_HAPPY, 12, 9],
                ],
                p,
            ),
            renderFrame(
                [
                    [BD_TAIL_UP, 5, 18],
                    [BD_BODY_RUN_TUCK, 7, 19],
                    [BD_HEAD_HAPPY, 12, 8],
                ],
                p,
            ),
            renderFrame(
                [
                    [BD_TAIL_BACK, 4, 18],
                    [BD_BODY_RUN_LEAP, 6, 19],
                    [BD_HEAD_HAPPY, 12, 8],
                ],
                p,
            ),
            renderFrame(
                [
                    [BD_TAIL_UP, 5, 18],
                    [BD_BODY_RUN_TUCK, 7, 20],
                    [BD_HEAD_HAPPY, 12, 9],
                ],
                p,
            ),
        ],
        swipe: [
            renderFrame(
                [
                    [BD_TAIL_UP, 5, 17],
                    [BD_BODY_STAND, 7, 19],
                    [BD_HEAD_HAPPY, 11, 9],
                    [HEART_SMALL, 15, 2],
                ],
                p,
            ),
            renderFrame(
                [
                    [BD_TAIL_WAG, 5, 16],
                    [BD_BODY_STAND, 7, 18],
                    [BD_HEAD_HAPPY, 11, 8],
                    [HEART_SMALL, 15, 1],
                ],
                p,
            ),
            renderFrame(
                [
                    [BD_TAIL_UP, 5, 17],
                    [BD_BODY_STAND, 7, 19],
                    [BD_HEAD_HAPPY, 11, 9],
                    [HEART_SMALL, 16, 2],
                ],
                p,
            ),
            renderFrame(
                [
                    [BD_TAIL_WAG, 5, 17],
                    [BD_BODY_STAND, 7, 19],
                    [BD_HEAD_HAPPY, 11, 9],
                    [HEART_SMALL, 15, 3],
                ],
                p,
            ),
        ],
        with_ball: [
            renderFrame(
                [
                    [BD_TAIL_UP, 4, 17],
                    [BD_BODY_STAND, 6, 19],
                    [BD_HEAD_HAPPY, 10, 9],
                    [BALL_SPRITE, 22, 25],
                ],
                p,
            ),
            renderFrame(
                [
                    [BD_TAIL_WAG, 4, 17],
                    [BD_BODY_STAND, 6, 19],
                    [BD_HEAD_IDLE, 10, 10],
                    [BALL_SPRITE, 22, 24],
                ],
                p,
            ),
            renderFrame(
                [
                    [BD_TAIL_UP, 4, 17],
                    [BD_BODY_STAND, 6, 19],
                    [BD_HEAD_HAPPY, 10, 9],
                    [BALL_SPRITE, 22, 25],
                ],
                p,
            ),
            renderFrame(
                [
                    [BD_TAIL_WAG, 4, 17],
                    [BD_BODY_STAND, 6, 19],
                    [BD_HEAD_IDLE, 10, 9],
                    [BALL_SPRITE, 22, 24],
                ],
                p,
            ),
        ],
    };

    const icon = renderFrame(
        [
            [BD_TAIL_UP, 5, 17],
            [BD_BODY_STAND, 7, 19],
            [BD_HEAD_HAPPY, 11, 9],
        ],
        p,
    );

    return { paletteInfo: p, states, icon };
}

// ============================================================
// 2. Pudding Dog (布丁狗) - Creamy yellow chubby pup + dark brown beret + floppy ears
// ============================================================
const PUDDING_DOG_PALETTE = {
    '.': '#00000000', // transparent
    o: '#4A2E1Bff', // warm dark brown outline
    y: '#FFE680ff', // creamy pudding yellow
    l: '#FFF4C2ff', // bright cream highlight
    d: '#F2C54Bff', // warm golden shadow
    c: '#5C341Eff', // dark brown beret
    t: '#3B1F10ff', // beret stem / eyes
    p: '#FFB3B3ff', // soft pink cheeks
    h: '#FF5D8Fff', // heart
    b: '#E5484Dff', // red ball outline
    w: '#FFFFFFFF', // ball shine
};

const PD_HEAD_IDLE = [
    '.......oo.......',
    '......otto......',
    '....ooccccoo....',
    '...occcccccco...',
    '...ooccccccoo...',
    '..ooyyyyyyyyoo..',
    '.oyyylllllllyyo.',
    'ooyyyyyyyyyyyyoo',
    'oydyytlyyytlyydo',
    'oydypyyoooypyydo',
    'ooyyyyyyyyyyyyoo',
    '.ooyyyyyyyyyyoo.',
    '..oooooooooooo..',
];

const PD_HEAD_HAPPY = [
    '.......oo.......',
    '......otto......',
    '....ooccccoo....',
    '...occcccccco...',
    '...ooccccccoo...',
    '..ooyyyyyyyyoo..',
    '.oyyylllllllyyo.',
    'ooyyyyyyyyyyyyoo',
    'oydyooyyyyooyydo',
    'oydypyyoooypyydo',
    'ooyyyyyppyyyyyoo',
    '.ooyyyyyyyyyyoo.',
    '..oooooooooooo..',
];

const PD_HEAD_SLEEP = [
    '.......oo.......',
    '......otto......',
    '....ooccccoo....',
    '...occcccccco...',
    '...ooccccccoo...',
    '..ooyyyyyyyyoo..',
    '.oyyylllllllyyo.',
    'ooyyyyyyyyyyyyoo',
    'oydyooyyyyooyydo',
    'oydypyyoooypyydo',
    'ooyyyyyyyyyyyyoo',
    '.ooyyyyyyyyyyoo.',
    '..oooooooooooo..',
];

const PD_BODY_STAND = [
    '..oooooooooo..',
    '.oyyyllllyyyo.',
    'oyyyyyyyyyyyyo',
    'oyyyyyyyyyyyyo',
    'oyddddddddddyo',
    '.ooyyo..oyyoo.',
    '..oyyo..oyyo..',
    '..oooo..oooo..',
];

const PD_BODY_WALK_A = [
    '..oooooooooo..',
    '.oyyyllllyyyo.',
    'oyyyyyyyyyyyyo',
    'oyyyyyyyyyyyyo',
    'oyddddddddddyo',
    '.oyyo....oyyo.',
    '.oyyo....oyyo.',
    '.oooo....oooo.',
];

const PD_BODY_WALK_B = [
    '..oooooooooo..',
    '.oyyyllllyyyo.',
    'oyyyyyyyyyyyyo',
    'oyyyyyyyyyyyyo',
    'oyddddddddddyo',
    '..ooyyooyyoo..',
    '...oyyoooyyo..',
    '...oooooooo...',
];

const PD_BODY_RUN_LEAP = [
    '..oooooooooo..',
    '.oyyyllllyyyo.',
    'oyyyyyyyyyyyyo',
    'oyddddddddddyo',
    'oyyo......oyyo',
    'oooo......oooo',
];

const PD_BODY_RUN_TUCK = [
    '..oooooooooo..',
    '.oyyyllllyyyo.',
    'oyyyyyyyyyyyyo',
    'oyddddddddddyo',
    '..ooyyooyyoo..',
    '...oooooooo...',
];

const PD_BODY_LIE = [
    '..oooooooooo..',
    '.oyyyllllyyyo.',
    'oyyyyyyyyyyyyo',
    'oyddddddddddyo',
    '.oooooooooooo.',
];

const PD_TAIL_A = ['.oo', 'oyo', '.oo'];
const PD_TAIL_B = ['oo.', 'oyo', 'oo.'];

const RED_BALL_SPRITE = [
    '.bbb.',
    'bwwbb',
    'bWWwb',
    'bbbbb',
    '.bbb.',
];

function buildPuddingDogAnimations() {
    const p = parseHexPalette(PUDDING_DOG_PALETTE);
    const states = {
        idle: [
            renderFrame(
                [
                    [PD_TAIL_A, 6, 23],
                    [PD_BODY_STAND, 8, 22],
                    [PD_HEAD_IDLE, 8, 10],
                ],
                p,
            ),
            renderFrame(
                [
                    [PD_TAIL_B, 6, 23],
                    [PD_BODY_STAND, 8, 22],
                    [PD_HEAD_IDLE, 8, 10],
                ],
                p,
            ),
            renderFrame(
                [
                    [PD_TAIL_A, 6, 23],
                    [PD_BODY_STAND, 8, 22],
                    [PD_HEAD_HAPPY, 8, 11],
                ],
                p,
            ),
            renderFrame(
                [
                    [PD_TAIL_B, 6, 23],
                    [PD_BODY_STAND, 8, 22],
                    [PD_HEAD_IDLE, 8, 10],
                ],
                p,
            ),
        ],
        lie: [
            renderFrame(
                [
                    [PD_TAIL_A, 5, 26],
                    [PD_BODY_LIE, 8, 25],
                    [PD_HEAD_SLEEP, 9, 14],
                ],
                p,
            ),
            renderFrame(
                [
                    [PD_TAIL_B, 5, 26],
                    [PD_BODY_LIE, 8, 25],
                    [PD_HEAD_SLEEP, 9, 14],
                ],
                p,
            ),
            renderFrame(
                [
                    [PD_TAIL_A, 5, 26],
                    [PD_BODY_LIE, 8, 25],
                    [PD_HEAD_SLEEP, 9, 15],
                ],
                p,
            ),
            renderFrame(
                [
                    [PD_TAIL_B, 5, 26],
                    [PD_BODY_LIE, 8, 25],
                    [PD_HEAD_SLEEP, 9, 14],
                ],
                p,
            ),
        ],
        walk: [
            renderFrame(
                [
                    [PD_TAIL_A, 6, 23],
                    [PD_BODY_WALK_A, 8, 22],
                    [PD_HEAD_IDLE, 8, 11],
                ],
                p,
            ),
            renderFrame(
                [
                    [PD_TAIL_B, 6, 22],
                    [PD_BODY_STAND, 8, 22],
                    [PD_HEAD_IDLE, 8, 10],
                ],
                p,
            ),
            renderFrame(
                [
                    [PD_TAIL_A, 6, 23],
                    [PD_BODY_WALK_B, 8, 22],
                    [PD_HEAD_IDLE, 8, 11],
                ],
                p,
            ),
            renderFrame(
                [
                    [PD_TAIL_B, 6, 22],
                    [PD_BODY_STAND, 8, 22],
                    [PD_HEAD_IDLE, 8, 10],
                ],
                p,
            ),
        ],
        walk_fast: [
            renderFrame(
                [
                    [PD_TAIL_B, 5, 22],
                    [PD_BODY_WALK_A, 8, 22],
                    [PD_HEAD_HAPPY, 9, 10],
                ],
                p,
            ),
            renderFrame(
                [
                    [PD_TAIL_A, 6, 21],
                    [PD_BODY_WALK_B, 8, 21],
                    [PD_HEAD_HAPPY, 9, 9],
                ],
                p,
            ),
            renderFrame(
                [
                    [PD_TAIL_B, 5, 22],
                    [PD_BODY_WALK_A, 8, 22],
                    [PD_HEAD_HAPPY, 9, 10],
                ],
                p,
            ),
            renderFrame(
                [
                    [PD_TAIL_A, 6, 21],
                    [PD_BODY_WALK_B, 8, 21],
                    [PD_HEAD_HAPPY, 9, 9],
                ],
                p,
            ),
        ],
        run: [
            renderFrame(
                [
                    [PD_TAIL_B, 5, 23],
                    [PD_BODY_RUN_LEAP, 8, 23],
                    [PD_HEAD_HAPPY, 9, 10],
                ],
                p,
            ),
            renderFrame(
                [
                    [PD_TAIL_A, 6, 22],
                    [PD_BODY_RUN_TUCK, 8, 22],
                    [PD_HEAD_HAPPY, 9, 9],
                ],
                p,
            ),
            renderFrame(
                [
                    [PD_TAIL_B, 5, 22],
                    [PD_BODY_RUN_LEAP, 8, 22],
                    [PD_HEAD_HAPPY, 9, 9],
                ],
                p,
            ),
            renderFrame(
                [
                    [PD_TAIL_A, 6, 22],
                    [PD_BODY_RUN_TUCK, 8, 23],
                    [PD_HEAD_HAPPY, 9, 10],
                ],
                p,
            ),
        ],
        swipe: [
            renderFrame(
                [
                    [PD_TAIL_A, 6, 23],
                    [PD_BODY_STAND, 8, 22],
                    [PD_HEAD_HAPPY, 8, 10],
                    [HEART_SMALL, 13, 3],
                ],
                p,
            ),
            renderFrame(
                [
                    [PD_TAIL_B, 6, 22],
                    [PD_BODY_STAND, 8, 21],
                    [PD_HEAD_HAPPY, 8, 9],
                    [HEART_SMALL, 13, 2],
                ],
                p,
            ),
            renderFrame(
                [
                    [PD_TAIL_A, 6, 23],
                    [PD_BODY_STAND, 8, 22],
                    [PD_HEAD_HAPPY, 8, 10],
                    [HEART_SMALL, 14, 3],
                ],
                p,
            ),
            renderFrame(
                [
                    [PD_TAIL_B, 6, 23],
                    [PD_BODY_STAND, 8, 22],
                    [PD_HEAD_HAPPY, 8, 10],
                    [HEART_SMALL, 13, 4],
                ],
                p,
            ),
        ],
        with_ball: [
            renderFrame(
                [
                    [PD_TAIL_A, 4, 23],
                    [PD_BODY_STAND, 6, 22],
                    [PD_HEAD_HAPPY, 6, 10],
                    [RED_BALL_SPRITE, 22, 25],
                ],
                p,
            ),
            renderFrame(
                [
                    [PD_TAIL_B, 4, 23],
                    [PD_BODY_STAND, 6, 22],
                    [PD_HEAD_IDLE, 6, 11],
                    [RED_BALL_SPRITE, 22, 24],
                ],
                p,
            ),
            renderFrame(
                [
                    [PD_TAIL_A, 4, 23],
                    [PD_BODY_STAND, 6, 22],
                    [PD_HEAD_HAPPY, 6, 10],
                    [RED_BALL_SPRITE, 22, 25],
                ],
                p,
            ),
            renderFrame(
                [
                    [PD_TAIL_B, 4, 23],
                    [PD_BODY_STAND, 6, 22],
                    [PD_HEAD_IDLE, 6, 10],
                    [RED_BALL_SPRITE, 22, 24],
                ],
                p,
            ),
        ],
    };

    const icon = renderFrame(
        [
            [PD_TAIL_A, 6, 23],
            [PD_BODY_STAND, 8, 22],
            [PD_HEAD_HAPPY, 8, 10],
        ],
        p,
    );

    return { paletteInfo: p, states, icon };
}

function writePetAssets(petFolder, colorName, built) {
    const outDir = join(MEDIA_DIR, petFolder);
    mkdirSync(outDir, { recursive: true });

    let count = 0;
    for (const [stateName, frames] of Object.entries(built.states)) {
        const framesIndices = frames.map((canvas) =>
            canvasToScaledIndices(canvas, built.paletteInfo, GIF_SCALE),
        );
        const gif = encodeGif89a(
            CANVAS_SIZE * GIF_SCALE,
            CANVAS_SIZE * GIF_SCALE,
            built.paletteInfo.paletteRgb,
            framesIndices,
        );
        writeFileSync(join(outDir, `${colorName}_${stateName}_8fps.gif`), gif);
        count++;
    }

    const iconRgba = canvasToRgba32(built.icon, built.paletteInfo);
    const iconPng = encodePngRgba(CANVAS_SIZE, CANVAS_SIZE, iconRgba);
    writeFileSync(join(outDir, 'icon.png'), iconPng);
    writeFileSync(join(outDir, `icon_${colorName}.png`), iconPng);
    count += 2;
    return count;
}

function main() {
    const total =
        writePetAssets('black-dog', 'black', buildBlackDogAnimations()) +
        writePetAssets('pudding-dog', 'yellow', buildPuddingDogAnimations());
    console.log(`Generated ${total} exclusive Zane & Luna pet assets.`);
}

main();
