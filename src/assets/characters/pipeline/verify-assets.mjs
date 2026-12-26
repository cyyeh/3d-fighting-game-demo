#!/usr/bin/env node
/**
 * 離線資產品質驗證腳本：一次檢查 manifest、files、budget、skeleton/sockets、licenses 五大項。
 * 不連網、僅讀取本地工作樹檔案。
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import * as THREE from 'three';

import { CHARACTER_ASSETS, CHARACTER_MANIFEST } from '../manifest.ts';
import { TEXTURE_SETS } from '../materials/palettes.ts';
import { measureFighterProps } from '../props/index.ts';
import { UAL_CLIP_NAMES, UBC_BONE_MAP } from '../rigBones.ts';
import { SEMANTIC_BONES } from '../types.ts';
import { ROSTER } from '../../../data/roster.ts';
import {
  CHARACTER_PERF_BUDGET,
  CHARACTER_SCALE,
  CHARACTER_VARIANTS,
  SOCKET_NAMES,
} from '../../../types/assets.ts';
import { ACTION_STATES, FIGHTER_IDS, LOOPING_ACTION_STATES } from '../../../types/combat.ts';

function parseGlb(filePath) {
  const buf = fs.readFileSync(filePath);
  assert.equal(buf.readUInt32LE(0), 0x46546c67, `${filePath}: invalid GLB magic`);
  const jsonLen = buf.readUInt32LE(12);
  const json = JSON.parse(buf.subarray(20, 20 + jsonLen).toString('utf8'));
  const binOff = 20 + jsonLen;
  const binLen = buf.readUInt32LE(binOff);
  const bin = buf.subarray(binOff + 8, binOff + 8 + binLen);
  return { buf, json, bin };
}

function imageDims(buf) {
  // PNG
  if (buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47) {
    return { w: buf.readUInt32BE(16), h: buf.readUInt32BE(20) };
  }
  // JPEG
  if (buf[0] === 0xff && buf[1] === 0xd8) {
    let i = 2;
    while (i < buf.length) {
      if (buf[i] !== 0xff) {
        i++;
        continue;
      }
      const marker = buf[i + 1];
      if (marker === 0xc0 || marker === 0xc1 || marker === 0xc2) {
        return { h: buf.readUInt16BE(i + 5), w: buf.readUInt16BE(i + 7) };
      }
      const len = buf.readUInt16BE(i + 2);
      i += 2 + len;
    }
  }
  throw new Error('Unknown image header');
}

function walkFiles(dir, skipDirs = new Set()) {
  const out = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (entry.isDirectory()) {
      if (skipDirs.has(entry.name)) continue;
      out.push(...walkFiles(path.join(dir, entry.name), skipDirs));
    } else {
      out.push(path.join(dir, entry.name));
    }
  }
  return out;
}

// 1. Manifest checks
for (const fid of FIGHTER_IDS) {
  const entry = CHARACTER_MANIFEST[fid];
  const c = CHARACTER_ASSETS[fid];
  const spec = ROSTER[fid];
  assert.equal(c.fighterId, fid);
  assert.equal(c.heightMeters, spec.visual.heightMeters);
  assert.ok(
    Math.abs(c.heightMeters - CHARACTER_SCALE.standingHeight) <= CHARACTER_SCALE.heightTolerance,
    `${fid}: height out of tolerance`,
  );
  assert.equal(c.collisionRadius, CHARACTER_SCALE.collisionRadius);
  for (const sock of SOCKET_NAMES) assert.ok(c.sockets[sock]?.boneName, `${fid}: missing socket ${sock}`);
  for (const act of ACTION_STATES) {
    const clip = c.clips[act];
    assert.ok(clip?.clip, `${fid}: missing clip for ${act}`);
    assert.equal(clip.rootMotion, 'in_place');
    assert.equal(
      clip.loop,
      LOOPING_ACTION_STATES.includes(act),
      `${fid}: loop mismatch for ${act}`,
    );
    if (clip.impactMarkers) {
      for (let i = 0; i < clip.impactMarkers.length; i++) {
        const t = clip.impactMarkers[i];
        assert.ok(t >= 0 && t <= 1, `${fid}/${act}: marker out of [0,1]`);
        if (i > 0) assert.ok(t > clip.impactMarkers[i - 1], `${fid}/${act}: markers not increasing`);
      }
    }
  }
  assert.equal(c.props.length, spec.visual.props.length);
  for (const rp of spec.visual.props) {
    const mp = c.props.find((p) => p.propId === rp.id);
    assert.ok(mp, `${fid}: missing prop ${rp.id}`);
    assert.equal(mp.socket, rp.socket);
    assert.equal(mp.stowedSocket, rp.stowedSocket);
    assert.deepEqual(mp.activeIn, rp.activeIn);
    assert.ok(entry.placements.some((pl) => pl.propId === rp.id), `${fid}: missing placement ${rp.id}`);
  }
  for (const v of CHARACTER_VARIANTS) assert.ok(c.variants[v]?.label);
}
console.log('[OK] 1. Manifest integrity passed for all 4 fighters.');

// 2. Files & zero external hotlink checks
const checkedGlbs = new Set();
for (const fid of FIGHTER_IDS) {
  const c = CHARACTER_ASSETS[fid];
  const urls = [c.modelUrl, ...(c.animationUrls ?? [])];
  for (const u of urls) {
    assert.ok(!u.startsWith('/'), `Absolute URL forbidden: ${u}`);
    assert.ok(!/^(https?:|\/\/)/i.test(u), `External URL forbidden: ${u}`);
    const full = path.join('public', u);
    assert.ok(fs.existsSync(full), `Missing asset file: ${full}`);
    checkedGlbs.add(full);
  }
}
for (const ts of Object.values(TEXTURE_SETS)) {
  for (const u of [ts.baseColorUrl, ts.normalUrl, ts.ormUrl]) {
    assert.ok(!u.startsWith('/'), `Absolute URL forbidden: ${u}`);
    const full = path.join('public', u);
    assert.ok(fs.existsSync(full), `Missing texture file: ${full}`);
    const { w, h } = imageDims(fs.readFileSync(full));
    assert.ok(w <= CHARACTER_PERF_BUDGET.maxTextureSize && h <= CHARACTER_PERF_BUDGET.maxTextureSize);
  }
}
for (const srcFile of walkFiles('src/assets/characters', new Set(['raw']))) {
  const txt = fs.readFileSync(srcFile, 'utf8');
  assert.ok(!/https?:\/\//i.test(txt), `External URL found in ${srcFile}`);
}
console.log('[OK] 2. Offline file existence & zero external URL checks passed.');

// 3. GLB structure, bones, bind-pose handedness, UAL clips & performance budgets
for (const glbPath of checkedGlbs) {
  const { json, bin } = parseGlb(glbPath);
  for (const im of json.images ?? []) {
    assert.ok(!im.uri || !/^(https?:|\/\/)/i.test(im.uri), `External image URI in ${glbPath}`);
    if (im.bufferView !== undefined) {
      const bv = json.bufferViews[im.bufferView];
      const imgBuf = bin.subarray(bv.byteOffset || 0, (bv.byteOffset || 0) + bv.byteLength);
      const { w, h } = imageDims(imgBuf);
      assert.ok(
        w <= CHARACTER_PERF_BUDGET.maxTextureSize && h <= CHARACTER_PERF_BUDGET.maxTextureSize,
        `${glbPath}: embedded image ${w}x${h} exceeds budget`,
      );
    }
  }
  for (const b of json.buffers ?? []) {
    assert.ok(!b.uri || !/^(https?:|\/\/)/i.test(b.uri), `External buffer URI in ${glbPath}`);
  }
  const nodeNames = new Set((json.nodes ?? []).map((n) => n.name));
  for (const sb of SEMANTIC_BONES) {
    assert.ok(nodeNames.has(UBC_BONE_MAP[sb]), `${glbPath}: missing bone ${UBC_BONE_MAP[sb]}`);
  }

  if (glbPath.includes('/base/')) {
    for (const m of json.meshes ?? []) {
      for (const p of m.primitives) {
        assert.equal(p.attributes.JOINTS_1, undefined, `${glbPath}: JOINTS_1 must not exist`);
      }
    }
    const joints = json.skins?.[0]?.joints ?? [];
    assert.ok(joints.length <= CHARACTER_PERF_BUDGET.maxBones);
    // Verify bind pose hand_r.x < 0 and foot_r.x < 0
    const objs = json.nodes.map((n) => {
      const o = new THREE.Object3D();
      o.name = n.name || '';
      if (n.translation) o.position.fromArray(n.translation);
      if (n.rotation) o.quaternion.fromArray(n.rotation);
      if (n.scale) o.scale.fromArray(n.scale);
      return o;
    });
    json.nodes.forEach((n, i) => (n.children || []).forEach((c) => objs[i].add(objs[c])));
    const root = new THREE.Object3D();
    (json.scenes[json.scene ?? 0].nodes || []).forEach((i) => root.add(objs[i]));
    root.updateMatrixWorld(true);
    const wp = new THREE.Vector3();
    objs.find((o) => o.name === 'hand_r').getWorldPosition(wp);
    assert.ok(wp.x < 0, `${glbPath}: bind pose hand_r.x (${wp.x}) must be < 0`);
    objs.find((o) => o.name === 'foot_r').getWorldPosition(wp);
    assert.ok(wp.x < 0, `${glbPath}: bind pose foot_r.x (${wp.x}) must be < 0`);
  }

  if (glbPath.includes('/anims/')) {
    const animNames = new Set((json.animations ?? []).map((a) => a.name));
    for (const expected of UAL_CLIP_NAMES) {
      assert.ok(animNames.has(expected), `${glbPath}: missing UAL clip ${expected}`);
    }
  }
}

for (const fid of FIGHTER_IDS) {
  const m = CHARACTER_ASSETS[fid].measured;
  const props = measureFighterProps(fid);
  for (const [pid, tris] of Object.entries(props.perProp)) {
    assert.ok(tris <= 3000, `${fid}/${pid}: ${tris} tris > 3000`);
  }
  assert.ok(m.triangles <= CHARACTER_PERF_BUDGET.maxTriangles);
  assert.ok(m.drawCalls <= CHARACTER_PERF_BUDGET.maxDrawCalls);
  assert.ok(m.materials <= CHARACTER_PERF_BUDGET.maxMaterials);
  assert.ok(m.bones <= CHARACTER_PERF_BUDGET.maxBones);
  assert.ok(m.maxTextureSize <= CHARACTER_PERF_BUDGET.maxTextureSize);
  assert.ok(m.fileBytes <= CHARACTER_PERF_BUDGET.maxFileBytes);
}
console.log('[OK] 3. GLB skeleton, bind pose, UAL clips & budget checks passed.');

// 4. License audit
const licText = fs.readFileSync('licenses/characters.md', 'utf8');
const sections = licText.split(/^###\s+/m).slice(1);
const registeredIds = new Set();
const requiredFields = ['ID', '名稱', '作者', '來源網址', '授權', '使用檔案', '修改說明'];
for (const sec of sections) {
  for (const field of requiredFields) {
    assert.ok(sec.includes(`**${field}**:`), `License section missing field ${field}:\n${sec.slice(0, 120)}`);
  }
  const idMatch = sec.match(/\*\*ID\*\*:\s*`([^`]+)`/);
  assert.ok(idMatch, 'Could not parse ID in license section');
  registeredIds.add(idMatch[1]);
}
for (const fid of FIGHTER_IDS) {
  for (const ref of CHARACTER_ASSETS[fid].licenseRefs) {
    assert.ok(registeredIds.has(ref), `${fid}: licenseRef ${ref} not found in licenses/characters.md`);
  }
}
const allPublicFiles = walkFiles('public/assets/characters');
for (const f of allPublicFiles) {
  const norm = f.replace(/\\/g, '/');
  assert.ok(licText.includes(norm), `Public asset file not listed in licenses/characters.md: ${norm}`);
}
console.log(`[OK] 4. License audit passed (${registeredIds.size} entries, ${allPublicFiles.length} public files covered).`);
