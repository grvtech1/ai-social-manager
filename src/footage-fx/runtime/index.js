// The compositor: WebGL2, no library. The same file runs in the render's private browser and in the Edit page.
//
// createCompositor(canvas, { width, height }) -> {      the size every frame is drawn at; throws without WebGL2
//   info,                                  { renderer, software }  software: the chip is emulated, keep moments low
//   load(part, { page, font }) -> Promise, a part of planFootage. page: the picture named by part.inputs.page, needed
//                                          only when the part has one (a source like the others). font: the bytes of
//                                          Inter_800ExtraBold.ttf, needed only when part.scene.stamps or .tags is there
//   draw(k, sources, { moments }),         part frame k (0 .. frames-1) on the canvas -> { moments } it was drawn at
//   read(into),                            the pixels just drawn, RGBA, top row first (into: width*height*4 bytes)
//   isLost(),                              the graphics chip went away
//   close() }
//
// sources = { a, b? } for the roles in part.inputs. A source is { data, width, height } (raw RGBA, top row first) or a
// video element or an ImageBitmap (live preview). The source frame for part frame k is sourceFrame(part, role, k) in
// core/frames.js: held frames are the caller's job, it hands in the same picture again. The role 'page' is not a video:
// its picture goes to load(), and a frame it covers is drawn without reading the other sources.
import { ROWS, tearProfile } from '../blocks/tear.js';
import { covers } from '../core/frames.js';
import { createPaper } from './paper.js';
import { createBehind } from './behind.js';
import { VERTEX, fragment, kindOf } from './shader.js';
import { frameState } from './state.js';

const CONTEXT = { alpha: false, antialias: false, depth: false, stencil: false, preserveDrawingBuffer: true, powerPreference: 'high-performance' };
const UNIFORMS = ['uA', 'uB', 'uSize', 'uN', 'uSharp', 'uFringed', 'uJitter', 'uView', 'uFringe', 'uAxis', 'uFinish', 'uTear', 'uLine', 'uCard'];
const LINE_UNIT = 5; // the torn line; 0 and 1 are the footage, 2 to 4 the printed things
const EMULATED = /swiftshader|llvmpipe|basic render|software/i;
let faces = 0;

/** Starts a program. made() asks whether it built (a question the page waits on until it has) and returns it. */
function start(gl, vertex, fragment, uniforms) {
  const program = gl.createProgram();
  const shaders = [[gl.VERTEX_SHADER, vertex], [gl.FRAGMENT_SHADER, fragment]].map(([type, source]) => {
    const shader = gl.createShader(type);
    gl.shaderSource(shader, source);
    gl.compileShader(shader);
    gl.attachShader(program, shader);
    return shader;
  });
  gl.linkProgram(program);
  const made = () => {
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
      throw new Error(`The effects shader did not build: ${[...shaders.map((s) => gl.getShaderInfoLog(s)), gl.getProgramInfoLog(program)].join(' ')}`);
    }
    return { program, at: Object.fromEntries(uniforms.map((name) => [name, gl.getUniformLocation(program, name)])) };
  };
  return { program, made };
}

const build = (...args) => start(...args).made();

function emptyTexture(gl) {
  const texture = gl.createTexture();
  gl.bindTexture(gl.TEXTURE_2D, texture);
  for (const [name, value] of [[gl.TEXTURE_MIN_FILTER, gl.LINEAR], [gl.TEXTURE_MAG_FILTER, gl.LINEAR], [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE]]) {
    gl.texParameteri(gl.TEXTURE_2D, name, value);
  }
  return texture;
}

function upload(gl, texture, source) {
  gl.bindTexture(gl.TEXTURE_2D, texture);
  if (!source.data) {
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, source);
    return;
  }
  const { data, width, height } = source;
  if (data.length !== width * height * 4) throw new Error(`A picture has ${data.length} bytes, not ${width * height * 4}.`);
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, width, height, 0, gl.RGBA, gl.UNSIGNED_BYTE, data);
}

export function createCompositor(canvas, { width, height }) {
  const gl = canvas.getContext('webgl2', CONTEXT);
  if (!gl) throw new Error('This computer has no usable graphics for the effects.');
  Object.assign(canvas, { width, height });
  gl.pixelStorei(gl.UNPACK_COLORSPACE_CONVERSION_WEBGL, gl.NONE); // the bytes as they are
  const built = new Map(); // one program for each kind of picture a part has needed
  const started = new Map();
  const startOf = (kind) => {
    if (!started.has(kind)) started.set(kind, start(gl, VERTEX, fragment(kind), UNIFORMS));
    return started.get(kind);
  };
  const programOf = (kind) => {
    if (!built.has(kind)) built.set(kind, startOf(kind).made());
    return built.get(kind);
  };
  // The shader takes seconds to build on a small chip: where the browser can, it is built aside and asked about until ready.
  const aside = gl.getExtension('KHR_parallel_shader_compile');
  const finished = async (program) => {
    while (aside && !gl.isContextLost() && !gl.getProgramParameter(program, aside.COMPLETION_STATUS_KHR)) await new Promise((done) => setTimeout(done, 30));
    alive();
  };
  const ready = async (kind) => {
    if (!built.has(kind)) await finished(startOf(kind).program);
  };
  const behind = createBehind(gl, {
    width,
    height,
    build: async (source, uniforms) => {
      const begun = start(gl, VERTEX, source, uniforms);
      await finished(begun.program);
      return begun.made();
    },
  });
  const paper = createPaper(gl, { width, height, program: (...args) => build(gl, ...args) });
  const textures = { a: emptyTexture(gl), b: emptyTexture(gl), line: emptyTexture(gl) };
  const debug = gl.getExtension('WEBGL_debug_renderer_info');
  const renderer = String(gl.getParameter(debug ? debug.UNMASKED_RENDERER_WEBGL : gl.RENDERER));
  let part = null;

  const alive = () => { if (gl.isContextLost()) throw new Error('The graphics chip was lost.'); };
  let face = null; // the stamp's lettering, handed to the page once
  const lettering = async (bytes) => {
    if (!bytes) throw new Error('No font for the stamp, the number tag or the word on your wall.');
    if (!face) {
      faces += 1;
      const made = new FontFace(`fxStamp${faces}`, bytes, { weight: '800' }); // as asked for, never a faked bold
      await made.load();
      (globalThis.document ?? globalThis).fonts.add(made);
      face = made;
    }
    return face.family;
  };

  return {
    info: Object.freeze({ renderer, software: EMULATED.test(renderer) }),

    async load(next, { page, font, wall } = {}) {
      alive();
      if (next?.scene?.v !== 1) throw new Error('This part was planned by another version of the effects.');
      part = null;
      const family = next.scene.stamps || next.scene.tags || next.scene.behind?.letters ? await lettering(font) : null;
      paper.load(next.scene, { source: page, family });
      await behind.load(next.scene, { source: page, wall, family });
      await ready(kindOf(next.scene));
      programOf(kindOf(next.scene)); // built here, not on the first frame
      if (next.scene.join?.kind === 'tear') {
        gl.activeTexture(gl.TEXTURE0 + LINE_UNIT);
        upload(gl, textures.line, { data: tearProfile(next.scene.join.line), width: ROWS, height: 1 });
      }
      part = next;
    },

    draw(k, sources, { moments = part.moments } = {}) {
      alive();
      if (covers(part.scene, k)) {
        paper.drawPage(part.scene, k);
        return { moments: 1 };
      }
      // the page is painted at load, and his cut-out is read by what puts him back (behind.js)
      const roles = Object.keys(part.inputs).filter((role) => role !== 'page' && role !== 'him');
      const missing = roles.filter((role) => !sources[role]);
      if (missing.length) throw new Error(`No picture for ${missing.join(' and ')}.`);
      roles.forEach((role, unit) => {
        gl.activeTexture(gl.TEXTURE0 + unit);
        upload(gl, textures[role], sources[role]);
      });
      const made = behind.draw(part.scene, k, textures.a, sources);
      if (made) { // what lies on his wall, or the print, takes the camera's place
        gl.activeTexture(gl.TEXTURE0);
        gl.bindTexture(gl.TEXTURE_2D, made);
      }
      const state = frameState(part.scene, k, { width, height, max: moments });
      gl.viewport(0, 0, width, height);
      const { program, at } = programOf(kindOf(part.scene));
      gl.useProgram(program);
      gl.uniform1i(at.uA, 0);
      gl.uniform1i(at.uB, roles.length > 1 ? 1 : 0);
      gl.uniform2f(at.uSize, width, height);
      gl.uniform1i(at.uN, state.n);
      gl.uniform1i(at.uSharp, state.sharp);
      gl.uniform1i(at.uFringed, state.fringe.some((v) => v !== 0));
      gl.uniform1i(at.uJitter, state.jitter);
      gl.uniform4fv(at.uView, state.views);
      gl.uniform4fv(at.uFringe, state.fringe);
      const { axis = [0, 0], line } = part.scene.join ?? {};
      // the card that is down, or coming, on this frame
      const card = part.scene.cards?.findLast((c) => k >= c.at - 1) ?? part.scene.cards?.[0];
      gl.uniform2fv(at.uAxis, axis);
      if (card) gl.uniform2f(at.uCard, card.lean, card.seed);
      if (line) {
        gl.uniform4f(at.uTear, line.top, line.bottom, line.seed, 0);
        gl.uniform1i(at.uLine, LINE_UNIT);
      }
      gl.uniform3f(at.uFinish, state.grain, state.dither ? 1 : 0, state.seed);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
      paper.drawMarks(part.scene, k);
      paper.drawStamps(part.scene, k);
      paper.drawTags(part.scene, k);
      return { moments: state.n };
    },

    read(into = new Uint8Array(width * height * 4)) {
      alive();
      if (into.length !== width * height * 4) throw new Error(`read() needs ${width * height * 4} bytes, not ${into.length}.`);
      gl.readPixels(0, 0, width, height, gl.RGBA, gl.UNSIGNED_BYTE, into); // bottom row first: turned over in place
      const row = width * 4;
      const spare = new Uint8Array(row);
      for (let top = 0, low = (height - 1) * row; top < low; top += row, low -= row) {
        spare.set(into.subarray(top, top + row));
        into.copyWithin(top, low, low + row);
        into.set(spare, low);
      }
      return into;
    },

    isLost: () => gl.isContextLost(),

    close() {
      Object.values(textures).forEach((texture) => gl.deleteTexture(texture));
      built.forEach(({ program }) => gl.deleteProgram(program));
      paper.close();
      behind.close();
      if (face) (globalThis.document ?? globalThis).fonts.delete(face);
    },
  };
}
