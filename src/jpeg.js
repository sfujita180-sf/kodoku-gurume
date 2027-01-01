// JPEG から撮影位置などのメタデータ(Exif, XMP, IPTC, コメント)を取り除く。
// ブラウザ側でも縮小時に消えるが、API を直接呼ばれても残らないようにサーバーでも落とす。
const DROP = new Set([0xe1, 0xe3, 0xe4, 0xe5, 0xe6, 0xe7, 0xe8, 0xe9, 0xea, 0xeb, 0xec, 0xed, 0xef, 0xfe]);

// 壊れた形式は null
export function stripJpegMetadata(bytes) {
  if (bytes[0] !== 0xff || bytes[1] !== 0xd8) return null;
  const parts = [bytes.subarray(0, 2)];
  let i = 2;
  while (i + 1 < bytes.length) {
    if (bytes[i] !== 0xff) return null;
    const marker = bytes[i + 1];
    if (marker === 0xff) { i++; continue; } // 詰め物
    if (marker === 0xd9) { parts.push(bytes.subarray(i, i + 2)); return join(parts); } // 末尾より後ろのデータは捨てる
    if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) { parts.push(bytes.subarray(i, i + 2)); i += 2; continue; }
    if (i + 3 >= bytes.length) return null;
    const end = i + 2 + ((bytes[i + 2] << 8) | bytes[i + 3]);
    if (end > bytes.length || end < i + 4) return null;
    if (!DROP.has(marker)) parts.push(bytes.subarray(i, end));
    i = end;
    if (marker === 0xda) {
      // 画像データは次のマーカーまでそのまま(0xFF00 と再開マーカーはデータの一部)
      let j = i;
      while (j + 1 < bytes.length && !(bytes[j] === 0xff && bytes[j + 1] !== 0x00 && !(bytes[j + 1] >= 0xd0 && bytes[j + 1] <= 0xd7))) j++;
      if (j + 1 >= bytes.length) return null;
      parts.push(bytes.subarray(i, j));
      i = j;
    }
  }
  return null;
}

function join(parts) {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of parts) { out.set(p, at); at += p.length; }
  return out;
}
