#!/usr/bin/env node
/**
 * Strip mannequin meshes/materials and non-fighting clips from UAL1_Standard.glb
 * to produce a lean animation-only GLB for public/assets/characters/anims/ual_core.glb.
 */
import fs from 'node:fs';
import path from 'node:path';

const IN_GLB =
  'src/assets/characters/pipeline/raw/ual/extracted/Universal Animation Library[Standard]/Unreal-Godot/UAL1_Standard.glb';
const STAGE_GLB = 'src/assets/characters/pipeline/raw/staged/ual_core_raw.glb';

const KEEP_CLIPS = new Set([
  'Idle_Loop',
  'Sword_Idle',
  'Walk_Loop',
  'Walk_Formal_Loop',
  'Jog_Fwd_Loop',
  'Sprint_Loop',
  'Crouch_Idle_Loop',
  'Crouch_Fwd_Loop',
  'Roll',
  'Jump_Start',
  'Jump_Loop',
  'Jump_Land',
  'Hit_Chest',
  'Hit_Head',
  'Death01',
  'Punch_Jab',
  'Punch_Cross',
  'Sword_Attack',
  'Push_Loop',
  'Spell_Simple_Enter',
  'Spell_Simple_Idle_Loop',
  'Spell_Simple_Shoot',
  'Spell_Simple_Exit',
  'Pistol_Idle_Loop',
  'Pistol_Shoot',
  'Interact',
  'Dance_Loop',
]);

const buf = fs.readFileSync(IN_GLB);
const jsonLen = buf.readUInt32LE(12);
const json = JSON.parse(buf.subarray(20, 20 + jsonLen).toString('utf8'));
const binOff = 20 + jsonLen;
const binLen = buf.readUInt32LE(binOff);
const binChunk = buf.subarray(binOff + 8, binOff + 8 + binLen);

// Remove mesh/skin/material references from nodes (keep armature & 65 bone nodes intact)
for (const node of json.nodes || []) {
  delete node.mesh;
  delete node.skin;
}
// Remove standalone mesh child nodes that aren't bones and have no children
const keepAnims = (json.animations || []).filter((a) => KEEP_CLIPS.has(a.name));
console.log(`Keeping ${keepAnims.length}/${(json.animations || []).length} UAL clips.`);
json.animations = keepAnims;
delete json.meshes;
delete json.skins;
delete json.materials;
delete json.textures;
delete json.images;
delete json.samplers;

// Repack only accessors referenced by kept animations so binary payload shrinks cleanly
const usedAccessors = new Map();
const newAccessors = [];
const newBufferViews = [];
const binParts = [];
let byteOffset = 0;

function copyAccessor(oldIdx) {
  if (usedAccessors.has(oldIdx)) return usedAccessors.get(oldIdx);
  const acc = structuredClone(json.accessors[oldIdx]);
  const oldBv = json.bufferViews[acc.bufferView];
  const compSize = acc.componentType === 5126 ? 4 : acc.componentType === 5123 ? 2 : 1;
  const numComps = { SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4, MAT4: 16 }[acc.type];
  const elemBytes = compSize * numComps;
  const stride = oldBv.byteStride || elemBytes;
  const srcStart = (oldBv.byteOffset || 0) + (acc.byteOffset || 0);
  const outBuf = Buffer.alloc(acc.count * elemBytes);
  for (let i = 0; i < acc.count; i++) {
    binChunk.copy(outBuf, i * elemBytes, srcStart + i * stride, srcStart + i * stride + elemBytes);
  }
  // 4-byte align
  const pad = (4 - (byteOffset % 4)) % 4;
  if (pad > 0) {
    binParts.push(Buffer.alloc(pad));
    byteOffset += pad;
  }
  const bvIdx = newBufferViews.length;
  newBufferViews.push({
    buffer: 0,
    byteOffset,
    byteLength: outBuf.length,
  });
  binParts.push(outBuf);
  byteOffset += outBuf.length;

  acc.bufferView = bvIdx;
  delete acc.byteOffset;
  const newIdx = newAccessors.length;
  newAccessors.push(acc);
  usedAccessors.set(oldIdx, newIdx);
  return newIdx;
}

for (const anim of json.animations) {
  for (const s of anim.samplers) {
    s.input = copyAccessor(s.input);
    s.output = copyAccessor(s.output);
  }
}

const finalBin = Buffer.concat(binParts);
const binPad = (4 - (finalBin.length % 4)) % 4;
const paddedBin = binPad ? Buffer.concat([finalBin, Buffer.alloc(binPad)]) : finalBin;

json.accessors = newAccessors;
json.bufferViews = newBufferViews;
json.buffers = [{ byteLength: paddedBin.length }];

let jsonBuf = Buffer.from(JSON.stringify(json), 'utf8');
const jsonPad = (4 - (jsonBuf.length % 4)) % 4;
if (jsonPad) jsonBuf = Buffer.concat([jsonBuf, Buffer.alloc(jsonPad, 0x20)]);

const totalLen = 12 + 8 + jsonBuf.length + 8 + paddedBin.length;
const header = Buffer.alloc(12);
header.writeUInt32LE(0x46546c67, 0);
header.writeUInt32LE(2, 4);
header.writeUInt32LE(totalLen, 8);

const jHdr = Buffer.alloc(8);
jHdr.writeUInt32LE(jsonBuf.length, 0);
jHdr.writeUInt32LE(0x4e4f534a, 4);

const bHdr = Buffer.alloc(8);
bHdr.writeUInt32LE(paddedBin.length, 0);
bHdr.writeUInt32LE(0x004e4942, 4);

fs.mkdirSync(path.dirname(STAGE_GLB), { recursive: true });
fs.writeFileSync(STAGE_GLB, Buffer.concat([header, jHdr, jsonBuf, bHdr, paddedBin]));
console.log(`Wrote ${STAGE_GLB} (${(totalLen / 1024 / 1024).toFixed(2)} MB)`);
