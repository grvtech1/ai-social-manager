// The printed things: the page close-up (it covers the frame), marker strokes and stamped words on the picture (laid
// over it). Their programs and pictures are made only when a part asks for them.
import { finish } from '../blocks/finish.js';
import { circle, rgb, ringsAt } from '../blocks/circle.js';
import { desk } from '../blocks/desk.js';
import { inkBlock, paintStamp, slipMatrix, stampPose } from '../blocks/ink.js';
import { marker, strokesAt } from '../blocks/marker.js';
import { PIN_AT, paintTag, tagBlock, tagMatrix, tagPose } from '../blocks/tag.js';
import { noise } from '../blocks/noise.js';
import { pageAt, pageBlock, paintPage } from '../blocks/page.js';
import { VERTEX } from './shader.js';

const HEAD = `#version 300 es
precision highp float;
precision highp int;
uniform vec2 uSize;
out vec4 o;
${finish.glsl}
${noise.glsl}
${circle.glsl}
${marker.glsl}
// the point of a 1080 wide picture under this pixel, (0, 0) at the top left
vec2 point() { return vec2(gl_FragCoord.x, uSize.y - gl_FragCoord.y) * (1080. / uSize.x); }
`;
const PAGE = `${HEAD}
${desk.glsl}
${pageBlock.glsl}
void main() { o = vec4(finished(onDesk(point())), 1.); }`;
const STROKES = `${HEAD}
void main() { o = inkOver(point()); }`;

const STAMP = `${HEAD}
${inkBlock.glsl}
void main() { o = stampOver(point()); }`;

const TAGGED = `${HEAD}
${tagBlock.glsl}
void main() { o = tagOver(point()); }`;

const MARKS = ['uSize', 'uFinish', 'uStroke', 'uTone', 'uInkSeed', 'uRing', 'uRingPen', 'uRingTone'];
const UNIFORMS = [...MARKS, 'uSheet', 'uBack', 'uSheetSize', 'uBackSize', 'uSheetTex', 'uBackTex', 'uSlip', 'uSlipSize', 'uWord', 'uRed', 'uLift', 'uWordSeed'];
const SHEET_DETAIL = 1.35; // canvas px of the passage per screen px, so the slow push never shows its pixels

export function canvas2d(width, height) {
  return new OffscreenCanvas(width, height).getContext('2d', { willReadFrequently: width * height <= 4096 });
}

/** A page picture as something a 2D canvas can draw. */
export function drawable(source) {
  if (!source.data) return source;
  const { data, width, height } = source;
  if (data.length !== width * height * 4) throw new Error(`The page picture has ${data.length} bytes, not ${width * height * 4}.`);
  const context = canvas2d(width, height);
  context.putImageData(new ImageData(new Uint8ClampedArray(data.buffer, data.byteOffset, data.length), width, height), 0, 0);
  return context.canvas;
}

export function createPaper(gl, { width, height, program }) {
  const programs = {};
  const made = new Set();
  const get = (name, source) => {
    programs[name] ??= program(VERTEX, source, UNIFORMS);
    return programs[name];
  };
  const picture = (source) => {
    const texture = gl.createTexture();
    made.add(texture);
    gl.bindTexture(gl.TEXTURE_2D, texture);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, source);
    gl.generateMipmap(gl.TEXTURE_2D);
    for (const [name, value] of [[gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR], [gl.TEXTURE_MAG_FILTER, gl.LINEAR], [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE]]) {
      gl.texParameteri(gl.TEXTURE_2D, name, value);
    }
    return texture;
  };
  const drop = () => { made.forEach((texture) => gl.deleteTexture(texture)); made.clear(); };
  let page = null;
  let words = []; // each stamp of the part with the picture of its ink
  let hung = []; // each number tag of the part with its painted art
  const over = () => { gl.enable(gl.BLEND); gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA); gl.drawArrays(gl.TRIANGLES, 0, 3); gl.disable(gl.BLEND); };
  /** Only the pixels the slip and its shadow can reach are worked on. */
  const around = ({ box }, { scale, rise, lift }) => {
    const reach = (Math.hypot(box.w, box.h) / 2) * scale + lift * 3.2 + 12;
    const [x, y, f] = [box.x + box.w / 2, box.y + box.h / 2 - rise, width / 1080];
    gl.scissor(Math.floor((x - reach) * f), Math.floor(height - (y + reach) * f), Math.ceil(2 * reach * f), Math.ceil(2 * reach * f));
  };

  const lying = (scene, on) => (scene.marks ?? []).filter((mark) => mark.on === on);
  const inked = (at, marks, k) => {
    const { rects, tones } = strokesAt(marks, k);
    gl.uniform4fv(at.uStroke, rects);
    gl.uniform4fv(at.uTone, tones);
    const loops = ringsAt(marks, k);
    gl.uniform4fv(at.uRing, loops.rings);
    gl.uniform4fv(at.uRingPen, loops.pens);
    gl.uniform4fv(at.uRingTone, loops.tones);
    gl.uniform1ui(at.uInkSeed, marks[0]?.seed ?? 0);
  };
  const begin = ({ program: built, at }, seed) => {
    gl.viewport(0, 0, width, height);
    gl.useProgram(built);
    gl.uniform2f(at.uSize, width, height);
    gl.uniform3f(at.uFinish, 0, 1, seed);
  };

  return {
    /** The pictures of the close-up (scene.page, from source) and of the stamps (in the font family) are painted here, once. */
    load({ page: scenePage, stamps = [], tags = [] }, { source, family }) {
      drop();
      page = null;
      gl.activeTexture(gl.TEXTURE4);
      words = stamps.map((stamp) => ({ stamp, ink: picture(paintStamp(stamp, { canvas: canvas2d, family })) }));
      gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, true); // the tag's art is laid over by its own cover
      hung = tags.map((tag) => ({ tag, art: picture(paintTag(tag, { canvas: canvas2d, family })) }));
      gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
      if (!scenePage) return;
      if (!source) throw new Error('No page picture for this part.');
      const painted = paintPage(drawable(source), scenePage, { canvas: canvas2d, detail: (width / 1080) * SHEET_DETAIL });
      gl.activeTexture(gl.TEXTURE2);
      page = { sheet: picture(painted.sheet), back: picture(painted.back) };
    },

    covers: (scene, k) => Boolean(scene.page) && k >= scene.page.at && k < scene.page.at + scene.page.frames,

    /** Frame k of the close-up, with the marker strokes that lie on the page. */
    drawPage(scene, k) {
      const used = get('page', PAGE);
      const { at } = used;
      const lay = pageAt(scene.page, k);
      begin(used, scene.seed);
      gl.activeTexture(gl.TEXTURE2);
      gl.bindTexture(gl.TEXTURE_2D, page.sheet);
      gl.activeTexture(gl.TEXTURE3);
      gl.bindTexture(gl.TEXTURE_2D, page.back);
      gl.uniform1i(at.uSheetTex, 2);
      gl.uniform1i(at.uBackTex, 3);
      gl.uniformMatrix3fv(at.uSheet, false, lay.sheet);
      gl.uniformMatrix3fv(at.uBack, false, lay.back);
      gl.uniform2f(at.uSheetSize, scene.page.sheet.w, scene.page.sheet.h);
      gl.uniform2f(at.uBackSize, lay.backSize.w, lay.backSize.h);
      inked(at, lying(scene, 'page'), k);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
    },

    /** The strokes that lie on the picture itself, over what is already drawn. */
    drawMarks(scene, k) {
      const marks = lying(scene, 'screen');
      if (!marks.length) return;
      const used = get('strokes', STROKES);
      begin(used, scene.seed);
      inked(used.at, marks, k);
      over();
    },

    /** The stamped words, over everything else. */
    drawStamps(scene, k) {
      for (const { stamp, ink } of words) {
        const pose = stampPose(stamp, k);
        if (!pose) continue;
        const used = get('stamp', STAMP);
        const { at } = used;
        begin(used, scene.seed);
        gl.activeTexture(gl.TEXTURE4);
        gl.bindTexture(gl.TEXTURE_2D, ink);
        gl.uniform1i(at.uWord, 4);
        gl.uniformMatrix3fv(at.uSlip, false, slipMatrix(stamp, pose));
        gl.uniform2f(at.uSlipSize, stamp.box.w, stamp.box.h);
        gl.uniform3fv(at.uRed, rgb(stamp.colour));
        gl.uniform1f(at.uLift, pose.lift);
        gl.uniform1ui(at.uWordSeed, stamp.seed);
        gl.enable(gl.SCISSOR_TEST);
        around(stamp, pose);
        over();
        gl.disable(gl.SCISSOR_TEST);
      }
    },

    /** The number tags, pinned over the picture. */
    drawTags(scene, k) {
      for (const { tag, art } of hung) {
        const pose = tagPose(tag, k);
        if (!pose) continue;
        const used = get('tag', TAGGED);
        const { at } = used;
        begin(used, scene.seed);
        gl.activeTexture(gl.TEXTURE4);
        gl.bindTexture(gl.TEXTURE_2D, art);
        gl.uniform1i(at.uWord, 4);
        gl.uniformMatrix3fv(at.uSlip, false, tagMatrix(tag, pose));
        gl.uniform2f(at.uSlipSize, tag.box.w, tag.box.h);
        gl.uniform1f(at.uLift, pose.lift);
        gl.uniform1ui(at.uWordSeed, tag.seed);
        // only what the tag, swinging on its pin, and its shadow can reach
        const reach = Math.hypot(tag.box.w / 2, tag.box.h - PIN_AT) * pose.scale + pose.lift * 2 + 16;
        const [x, y, f] = [tag.box.x + tag.box.w / 2, tag.box.y + PIN_AT, width / 1080];
        gl.enable(gl.SCISSOR_TEST);
        gl.scissor(Math.floor((x - reach) * f), Math.floor(height - (y + reach) * f), Math.ceil(2 * reach * f), Math.ceil(2 * reach * f));
        over();
        gl.disable(gl.SCISSOR_TEST);
      }
    },

    close() {
      drop();
      Object.values(programs).forEach((p) => gl.deleteProgram(p.program));
    },
  };
}
