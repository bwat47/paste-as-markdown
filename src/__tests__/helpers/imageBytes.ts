const PNG_SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
const PNG_CHUNK_HEADER_BYTES = 8;
const PNG_IHDR_BYTES = 13;
const PNG_CRC_BYTES = 4;
const APNG_ACTL_BYTES = 8;

/** Build a PNG chunk (length, type, data, placeholder CRC). */
function pngChunk(type: string, dataLength = 0): Buffer {
    const chunk = Buffer.alloc(PNG_CHUNK_HEADER_BYTES + dataLength + PNG_CRC_BYTES);
    chunk.writeUInt32BE(dataLength, 0);
    chunk.write(type, 4, 'ascii');
    return chunk;
}

/** Build a minimal PNG; `file-type` reads past the signature to distinguish PNG from APNG. */
export function png(extraChunks: Buffer[] = []): Uint8Array {
    return Uint8Array.from(
        Buffer.concat([
            Buffer.from(PNG_SIGNATURE),
            pngChunk('IHDR', PNG_IHDR_BYTES),
            ...extraChunks,
            pngChunk('IDAT', 4),
            pngChunk('IEND'),
        ])
    );
}

/** Build a minimal APNG: a PNG with an animation control (`acTL`) chunk before the image data. */
export function apng(): Uint8Array {
    return png([pngChunk('acTL', APNG_ACTL_BYTES)]);
}

/** Build a valid PNG larger than `byteCount`, padded with an ancillary (`tEXt`) chunk. */
export function pngExceeding(byteCount: number): Uint8Array {
    return png([pngChunk('tEXt', byteCount)]);
}

/** Build a minimal JPEG detection header, not a complete image. */
export function jpeg(): Uint8Array {
    return Uint8Array.from([0xff, 0xd8, 0xff, 0xe0]);
}

/** Build a minimal little-endian TIFF detection header, not a complete image. */
export function tiff(): Uint8Array {
    return Uint8Array.from([0x49, 0x49, 0x2a, 0x00, 8, 0, 0, 0]);
}

// 1x1 transparent PNG
export const PNG_DATA_URL =
    'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR4nGMAAQAABQABDQottAAAAABJRU5ErkJggg==';

export function toDataUrl(mime: string, bytes: Uint8Array): string {
    return `data:${mime};base64,${Buffer.from(bytes).toString('base64')}`;
}
