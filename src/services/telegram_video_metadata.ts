import { Api } from 'telegram/tl';
import { CustomFile } from 'telegram/client/uploads';

export interface TelegramVideoMetadata { width: number; height: number; durationSeconds: number }
interface Box { type: string; start: number; end: number }
const invalid = () => new Error('[TELEGRAM_VIDEO_METADATA_INVALID] MP4 video geometry or duration is missing or invalid');

function boxes(bytes: Buffer, start: number, end: number): Box[] {
    const result: Box[] = [];
    for (let cursor = start; cursor < end;) {
        if (cursor + 8 > end || result.length >= 4096) throw invalid();
        let size = bytes.readUInt32BE(cursor); let header = 8;
        if (size === 1) {
            if (cursor + 16 > end) throw invalid();
            const large = bytes.readBigUInt64BE(cursor + 8);
            if (large > BigInt(Number.MAX_SAFE_INTEGER)) throw invalid();
            size = Number(large); header = 16;
        } else if (size === 0) size = end - cursor;
        if (size < header || cursor + size > end) throw invalid();
        result.push({ type: bytes.toString('ascii', cursor + 4, cursor + 8), start: cursor + header, end: cursor + size });
        cursor += size;
    }
    return result;
}
function children(bytes: Buffer, parent: Box): Box[] { return boxes(bytes, parent.start, parent.end); }
function trackGeometry(bytes: Buffer, box: Box): { width: number; height: number } {
    const version = bytes[box.start];
    if (version !== 0 && version !== 1) throw invalid();
    const offset = box.start + (version === 1 ? 88 : 76);
    if (offset + 8 > box.end) throw invalid();
    let width = bytes.readUInt32BE(offset) / 65536, height = bytes.readUInt32BE(offset + 4) / 65536;
    const matrix = offset - 36;
    const a = bytes.readInt32BE(matrix), b = bytes.readInt32BE(matrix + 4);
    const c = bytes.readInt32BE(matrix + 12), d = bytes.readInt32BE(matrix + 16);
    const quarterTurn = a === 0 && d === 0 && Math.abs(b) === 65536 && Math.abs(c) === 65536;
    const straight = Math.abs(a) === 65536 && Math.abs(d) === 65536 && b === 0 && c === 0;
    if (!quarterTurn && !straight) throw invalid();
    if (quarterTurn) [width, height] = [height, width];
    if (width < 1 || height < 1 || width > 16384 || height > 16384) throw invalid();
    return { width: Math.round(width), height: Math.round(height) };
}
function trackDuration(bytes: Buffer, box: Box): number {
    const version = bytes[box.start];
    if (version !== 0 && version !== 1) throw invalid();
    const scaleOffset = box.start + (version === 1 ? 20 : 12);
    if (scaleOffset + (version === 1 ? 12 : 8) > box.end) throw invalid();
    const scale = bytes.readUInt32BE(scaleOffset);
    const ticks = version === 1 ? bytes.readBigUInt64BE(scaleOffset + 4) : BigInt(bytes.readUInt32BE(scaleOffset + 4));
    if (!scale || ticks > BigInt(Number.MAX_SAFE_INTEGER)) throw invalid();
    const duration = Number(ticks) / scale;
    if (!Number.isFinite(duration) || duration <= 0 || duration > 7 * 86400) throw invalid();
    return duration;
}
/** Read display dimensions and video-track duration from bounded ISO-BMFF bytes, never a cover or filename default. */
export function readTelegramVideoMetadata(bytes: Buffer): TelegramVideoMetadata {
    if (bytes.length > 50 * 1024 * 1024) throw invalid();
    const top = boxes(bytes, 0, bytes.length), movie = top.find(b => b.type === 'moov');
    if (!top.some(b => b.type === 'ftyp') || !movie) throw invalid();
    for (const track of children(bytes, movie).filter(b => b.type === 'trak')) {
        const parts = children(bytes, track), header = parts.find(b => b.type === 'tkhd'), media = parts.find(b => b.type === 'mdia');
        if (!header || !media) continue;
        const fields = children(bytes, media), handler = fields.find(b => b.type === 'hdlr'), duration = fields.find(b => b.type === 'mdhd');
        if (!handler || handler.start + 12 > handler.end || bytes.toString('ascii', handler.start + 8, handler.start + 12) !== 'vide') continue;
        if (!duration) throw invalid();
        return { ...trackGeometry(bytes, header), durationSeconds: trackDuration(bytes, duration) };
    }
    throw invalid();
}
/** Explicit attributes override GramJS's placeholder 1x1 video metadata. Images keep their existing path. */
export function telegramUploadedVideoOptions(file: unknown): { attributes?: Api.TypeDocumentAttribute[]; supportStreaming?: boolean } {
    if (!(file instanceof CustomFile) || !file.name.toLowerCase().endsWith('.mp4')) return {};
    if (!file.buffer) throw invalid();
    const metadata = readTelegramVideoMetadata(file.buffer);
    return { supportStreaming: true, attributes: [new Api.DocumentAttributeVideo({
        w: metadata.width, h: metadata.height, duration: metadata.durationSeconds, supportsStreaming: true
    })] };
}
