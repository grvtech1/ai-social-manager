// What goes behind him: a word or a sheet on his wall (scene.behind), and the photo print (scene.print). Both make a
// picture the size of the video that then takes the camera's place, so zooms and the finish treat it like the camera's.
// Both need his picture (sources.him): without it nothing is drawn behind him. Without a picture of the empty wall (the
// live picture of the Edit screen) the camera's own stands for it.
import { HIM_SHADE, HIM_SHADER, HIM_UNIFORMS, lightOf } from '../blocks/him.js';
import { composePrint } from '../blocks/print.js';
import { paintWall } from '../blocks/wall.js';
import { canvas2d, drawable } from './paper.js';

const UNIT = Object.freeze({ him: 6, wall: 7, thing: 8 }); // the footage is on 0 and 1, the printed things on 2 to 5
const WIPE = 6; // frames a word takes to be painted on
const PRESS = 4; // frames a paper word takes to be pressed on
const SWING = Object.freeze({ frames: 20 }); // a sheet swings once, then hangs still

/** The bytes of a picture, whether it came as bytes or as something a canvas can draw. */
function bytesOf(source, width, height) {
  if (source.data) return source.data;
  const context = canvas2d(width, height);
  context.drawImage(source, 0, 0, width, height);
  return context.getImageData(0, 0, width, height).data;
}

/** The sheet's angle on frame j after it landed: out, back a little past, and still. */
export function swingAt(swing, j) {
  if (j < 0 || j >= SWING.frames) return 0;
  const t = j / SWING.frames;
  return swing * Math.sin(2 * Math.PI * t) * (1 - t);
}

/** How word i shows on frame k of a behind: [share painted on, size]. */
export function showOf({ ups, standing, feel, at }, i, k) {
  const j = k - Math.max(at, ups[i]);
  if (standing) return [1, 1];
  if (k < ups[i] || j < 0) return [0, 1];
  if (feel === 'paper') return [1, 1 + 0.09 * Math.max(0, 1 - (j + 1) / PRESS)];
  return [Math.min(1, (j + 1) / WIPE), 1];
}

const boxOf = (letters, word) => {
  const mine = letters.filter((l) => l.word === word);
  if (!mine.length) return [0, 0, 0, 0];
  const x = Math.min(...mine.map((l) => l.x)) - 30;
  const y = Math.min(...mine.map((l) => l.y)) - 30;
  return [x, y, Math.max(...mine.map((l) => l.x + l.w)) + 30 - x, Math.max(...mine.map((l) => l.y + l.h)) + 30 - y];
};

/** The textures of what goes behind him, and the picture it is all drawn into. */
function createStore(gl, { width, height }) {
  const textures = {};
  let target = null; // { frame, texture }
  const texture = (name, filter = gl.LINEAR) => {
    if (!textures[name]) {
      textures[name] = gl.createTexture();
      gl.bindTexture(gl.TEXTURE_2D, textures[name]);
      for (const [key, value] of [[gl.TEXTURE_MIN_FILTER, filter], [gl.TEXTURE_MAG_FILTER, gl.LINEAR], [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE]]) {
        gl.texParameteri(gl.TEXTURE_2D, key, value);
      }
    }
    return textures[name];
  };
  const rgba = (name, data, unit, filter) => {
    gl.activeTexture(gl.TEXTURE0 + unit);
    const made = texture(name, filter);
    gl.bindTexture(gl.TEXTURE_2D, made);
    if (data.length === undefined) gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, data);
    else gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, width, height, 0, gl.RGBA, gl.UNSIGNED_BYTE, data);
    return made;
  };
  return {
    rgba,
    of: (name) => textures[name],
    cutOut(data) {
      if (data.length !== width * height) throw new Error(`The picture of him has ${data.length} bytes, not ${width * height}.`);
      gl.activeTexture(gl.TEXTURE0 + UNIT.him);
      gl.bindTexture(gl.TEXTURE_2D, texture('him', gl.LINEAR_MIPMAP_LINEAR));
      gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.R8, width, height, 0, gl.RED, gl.UNSIGNED_BYTE, data);
      gl.pixelStorei(gl.UNPACK_ALIGNMENT, 4);
      gl.generateMipmap(gl.TEXTURE_2D);
    },
    wallIs(data) {
      rgba('wall', data, UNIT.wall, gl.LINEAR_MIPMAP_LINEAR);
      gl.generateMipmap(gl.TEXTURE_2D);
    },
    target() {
      if (target) return target;
      gl.activeTexture(gl.TEXTURE0 + UNIT.thing);
      const made = texture('made');
      gl.bindTexture(gl.TEXTURE_2D, made);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, width, height, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
      const frame = gl.createFramebuffer();
      gl.bindFramebuffer(gl.FRAMEBUFFER, frame);
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, made, 0);
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
      target = { frame, texture: made };
      return target;
    },
    close() {
      Object.values(textures).forEach((made) => gl.deleteTexture(made));
      if (target) gl.deleteFramebuffer(target.frame);
    },
  };
}

/** The word or the sheet of frame k over the camera's picture: the texture that takes its place. */
function laid(gl, { program, store, part, width, height }, behind, k, camera, sources) {
  const { at } = program;
  store.cutOut(sources.him.data);
  if (!part.wall) store.wallIs(sources.a.data ?? sources.a);
  const { frame, texture } = store.target();
  gl.bindFramebuffer(gl.FRAMEBUFFER, frame);
  gl.viewport(0, 0, width, height);
  gl.useProgram(program.program);
  [camera, store.of('him'), store.of('wall'), store.of('thing')].forEach((bound, i) => {
    const unit = [0, UNIT.him, UNIT.wall, UNIT.thing][i];
    gl.activeTexture(gl.TEXTURE0 + unit);
    gl.bindTexture(gl.TEXTURE_2D, bound);
    gl.uniform1i(at[['uA', 'uHim', 'uWall', 'uThing'][i]], unit);
  });
  gl.uniform2f(at.uSize, width, height);
  gl.uniform4f(at.uLit, part.light.level, ...part.light.fall, HIM_SHADE);
  const words = behind.kind === 'word';
  gl.uniform4fv(at.uBox, [0, 1].flatMap((i) => (words ? boxOf(behind.letters, i) : [0, 0, 0, 0])));
  gl.uniform2fv(at.uShow, [0, 1].flatMap((i) => (words ? showOf(behind, i, k) : [1, 1])));
  const angle = words ? 0 : swingAt(behind.swing, k - behind.at);
  gl.uniform3f(at.uSwing, words ? 0 : behind.sheet.x + behind.sheet.w / 2, words ? 0 : behind.sheet.y, angle);
  const paint = words && behind.feel === 'paint';
  gl.uniform1f(at.uDetail, paint ? 1 : 0);
  gl.uniform1f(at.uBlur, paint ? 5.5 : 7);
  gl.uniform1ui(at.uSeed, behind.seed);
  gl.drawArrays(gl.TRIANGLES, 0, 3);
  gl.bindFramebuffer(gl.FRAMEBUFFER, null);
  return texture;
}

/** The stopped picture as a print: put together on its first frame, then the same for every frame of the stop. */
function stopped({ store, part, width, height }, print, sources) {
  if (part.printed) return part.printed;
  const still = part.held ?? Uint8ClampedArray.from(bytesOf(sources.a, width, height));
  const picture = composePrint({ still, wall: part.wall ?? still, him: sources.him.data, width, height, edge: print.edge, light: print.light, seed: print.seed });
  part.printed = store.rgba('printed', new Uint8Array(picture.buffer), UNIT.thing);
  return part.printed;
}

export function createBehind(gl, { width, height, build }) {
  let program = null;
  let part = null; // what load() made of the scene
  const store = createStore(gl, { width, height });

  return {
    /** Paints what lies on the wall, once. `wall`: the empty wall behind him as RGBA; `source`: the page picture. */
    async load(scene, { source, wall, family }) {
      part = null;
      if (!scene.behind && !scene.print) return;
      const data = wall?.data ?? null;
      part = { wall: data, light: data ? lightOf({ data, width, height }) : { level: 0.55, fall: [18, 22] }, held: null, printed: null };
      if (!scene.behind) return;
      program ??= await build(HIM_SHADER, HIM_UNIFORMS);
      if (scene.behind.kind === 'sheet' && !source) throw new Error('No page picture for this part.');
      const painted = paintWall(scene.behind, { canvas: canvas2d, family, source: source && drawable(source), width, height });
      gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, true);
      store.rgba('thing', painted, UNIT.thing);
      gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
      if (data) store.wallIs(data);
    },

    /** The texture that takes the camera's place on part frame k, or null: the camera's own picture is shown. */
    draw(scene, k, camera, sources) {
      if (!part) return null;
      const at = { program, store, part, width, height };
      if (scene.print) {
        const { print } = scene;
        if (k === print.still) Object.assign(part, { held: Uint8ClampedArray.from(bytesOf(sources.a, width, height)), printed: null });
        // the picture of him and the print belong together: it is made on the frame the render gives him for
        return sources.him && k >= print.at && k < print.at + print.frames ? stopped(at, print, sources) : null;
      }
      const { behind } = scene;
      if (!behind || !sources.him || k < behind.at || k >= behind.at + behind.frames) return null;
      return laid(gl, at, behind, k, camera, sources);
    },

    close() {
      store.close();
      if (program) gl.deleteProgram(program.program);
    },
  };
}
