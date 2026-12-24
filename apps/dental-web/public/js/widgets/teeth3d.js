import { h, clear } from "../ui.js";
import { t, digits } from "../i18n.js";

/**
 * A 3D view of generic permanent teeth (BodyParts3D, CC BY 4.0, see anatomy/NOTICE.md) that mirrors the chart: pick a tooth, see which carry findings.
 * It is not this patient's anatomy and records nothing; the 2D chart is the record. Plain WebGL, no library. Without WebGL it says so and the chart carries on.
 */
const VS = "attribute vec3 p;attribute vec3 n;uniform mat3 r;uniform vec2 s;varying vec3 v;void main(){vec3 q=r*p;v=r*n;gl_Position=vec4(q.x*s.x,q.y*s.y,-q.z*0.4,1.0);}";
const FS = "precision mediump float;uniform vec3 c;uniform float flat_;varying vec3 v;void main(){float d=0.45+0.55*max(dot(normalize(v),normalize(vec3(0.3,0.4,1.0))),0.0);gl_FragColor=vec4(c*mix(d,1.0,flat_),1.0);}";
const COLOURS = { sound: [0.93, 0.89, 0.8], caries: [0.86, 0.34, 0.27], treated: [0.35, 0.55, 0.85], selected: [0.42, 0.34, 0.86] };
const VIEWS = { front: [0, 0, "both"], right: [Math.PI / 2, 0, "both"], left: [-Math.PI / 2, 0, "both"], upper: [0, -Math.PI / 2, "upper"], lower: [0, Math.PI / 2, "lower"] };

export const toothTone = (list) => !list?.length ? "sound" : list.some((f) => f.condition === "MISSING") ? "missing" : list.some((f) => /CARIES|FRACTURE/.test(f.condition)) ? "caries" : "treated";

let asset = null;
async function load() {
  asset ??= Promise.all([fetch("anatomy/teeth.json").then((r) => r.ok ? r.json() : Promise.reject(r.status)), fetch("anatomy/teeth.bin").then((r) => r.ok ? r.arrayBuffer() : Promise.reject(r.status))])
    .then(([m, buf]) => {
      const q = new Uint16Array(buf, 0, m.vertexCount * 3); const idx = new Uint16Array(buf, q.byteLength, m.indexCount);
      const pos = Float32Array.from(q, (x) => x / 32767.5 - 1);
      const mid = [0, 1, 2].map((a) => { let lo = Infinity, hi = -Infinity; for (let i = a; i < pos.length; i += 3) { lo = Math.min(lo, pos[i]); hi = Math.max(hi, pos[i]); } return [(lo + hi) / 2, (hi - lo) / 2]; });
      const k = 0.92 / Math.max(...mid.map((x) => x[1])); for (let i = 0; i < pos.length; i++) pos[i] = (pos[i] - mid[i % 3][0]) * k;
      const nor = new Float32Array(pos.length);
      for (let i = 0; i < idx.length; i += 3) {
        const [a, b, c] = [idx[i] * 3, idx[i + 1] * 3, idx[i + 2] * 3];
        const u = [pos[b] - pos[a], pos[b + 1] - pos[a + 1], pos[b + 2] - pos[a + 2]], w = [pos[c] - pos[a], pos[c + 1] - pos[a + 1], pos[c + 2] - pos[a + 2]];
        const n = [u[1] * w[2] - u[2] * w[1], u[2] * w[0] - u[0] * w[2], u[0] * w[1] - u[1] * w[0]];
        for (const v of [a, b, c]) { nor[v] += n[0]; nor[v + 1] += n[1]; nor[v + 2] += n[2]; }
      }
      return { ...m, pos, nor, idx };
    }).catch((e) => { asset = null; throw e; });
  return asset;
}

export function Teeth3D({ findings = {}, selected = null, onSelect }) {
  const el = h("div", { class: "t3d stack" }); const stage = h("div", { class: "t3d-stage" });
  const state = { findings, selected, yaw: 0, pitch: 0, zoom: 1, jaw: "both" };
  let draw = () => {};
  const toggle = h("button", { type: "button", class: "btn ghost sm", "aria-expanded": "false", onClick: open }, t("cc3.show3d"));
  el.append(h("div", {}, toggle), stage);
  const unavailable = () => { stage.replaceChildren(h("p", { class: "muted small", role: "status" }, t("chart.no3d"))); };

  async function open() {
    if (toggle.getAttribute("aria-expanded") === "true") { toggle.setAttribute("aria-expanded", "false"); toggle.textContent = t("cc3.show3d"); clear(stage); draw = () => {}; return; }
    toggle.setAttribute("aria-expanded", "true"); toggle.textContent = t("cc3.hide3d");
    const canvas = h("canvas", { class: "t3d-canvas", dir: "ltr", "data-clinical-orientation": "teeth3d", role: "img", width: "640", height: "420" });
    const gl = canvas.getContext("webgl", { antialias: true, preserveDrawingBuffer: true }); if (!gl) return unavailable();
    let m; try { m = await load(); } catch { return unavailable(); }
    if (toggle.getAttribute("aria-expanded") !== "true") return;
    const shader = (type, src) => { const s = gl.createShader(type); gl.shaderSource(s, src); gl.compileShader(s); return s; };
    const pr = gl.createProgram(); gl.attachShader(pr, shader(gl.VERTEX_SHADER, VS)); gl.attachShader(pr, shader(gl.FRAGMENT_SHADER, FS)); gl.linkProgram(pr);
    if (!gl.getProgramParameter(pr, gl.LINK_STATUS)) return unavailable();
    gl.useProgram(pr); gl.enable(gl.DEPTH_TEST);
    const attr = (name, data) => { const b = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, b); gl.bufferData(gl.ARRAY_BUFFER, data, gl.STATIC_DRAW); const at = gl.getAttribLocation(pr, name); gl.enableVertexAttribArray(at); gl.vertexAttribPointer(at, 3, gl.FLOAT, false, 0, 0); };
    attr("p", m.pos); attr("n", m.nor);
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, gl.createBuffer()); gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, m.idx, gl.STATIC_DRAW);
    const u = (n) => gl.getUniformLocation(pr, n); const [ur, us, uc, uf] = [u("r"), u("s"), u("c"), u("flat_")];
    const shown = (tooth) => toothTone(state.findings[String(tooth.fdi)]) !== "missing" && (state.jaw === "both" || (state.jaw === "upper") === (tooth.fdi < 30));
    function render(picking) {
      gl.viewport(0, 0, canvas.width, canvas.height); gl.clearColor(0, 0, 0, 0); gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
      const [cy, sy, cx, sx] = [Math.cos(state.yaw), Math.sin(state.yaw), Math.cos(state.pitch), Math.sin(state.pitch)];
      gl.uniformMatrix3fv(ur, false, [cy, sx * sy, -cx * sy, 0, cx, sx, sy, -sx * cy, cx * cy]); // pitch after yaw, column major
      const a = canvas.width / canvas.height; gl.uniform2f(us, state.zoom / Math.max(a, 1), (state.zoom * a) / Math.max(a, 1));
      gl.uniform1f(uf, picking ? 1 : 0);
      m.teeth.forEach((tooth, i) => {
        if (!shown(tooth)) return;
        const c = picking ? [(i + 1) / 255, 0, 0] : COLOURS[tooth.fdi === state.selected ? "selected" : toothTone(state.findings[String(tooth.fdi)])];
        gl.uniform3fv(uc, c); gl.drawElements(gl.TRIANGLES, tooth.ni, gl.UNSIGNED_SHORT, tooth.i0 * 2);
      });
    }
    draw = () => {
      render(false);
      canvas.setAttribute("aria-label", `${t("cc3.teeth3d")}. ${state.selected ? t("cc3.toothSelected", { n: digits(state.selected) }) : ""}`);
      const none = state.selected && !m.teeth.some((x) => x.fdi === state.selected);
      const gone = state.selected && toothTone(state.findings[String(state.selected)]) === "missing";
      note.textContent = none ? t("cc3.noModel", { n: digits(state.selected) }) : gone ? t("cc3.toothMissing", { n: digits(state.selected) }) : "";
    };
    let down = null;
    canvas.addEventListener("pointerdown", (e) => { down = { x: e.clientX, y: e.clientY, yaw: state.yaw, pitch: state.pitch, moved: false }; canvas.setPointerCapture?.(e.pointerId); });
    canvas.addEventListener("pointermove", (e) => { if (!down) return; const dx = e.clientX - down.x, dy = e.clientY - down.y; if (Math.hypot(dx, dy) > 6) down.moved = true; if (!down.moved) return; state.yaw = down.yaw + dx / 120; state.pitch = Math.max(-1.57, Math.min(1.57, down.pitch + dy / 120)); draw(); });
    canvas.addEventListener("pointerup", (e) => {
      if (!down) return; const click = !down.moved; down = null; if (!click) return;
      const box = canvas.getBoundingClientRect(); const px = new Uint8Array(4);
      render(true); gl.readPixels(Math.floor(((e.clientX - box.left) / box.width) * canvas.width), Math.floor((1 - (e.clientY - box.top) / box.height) * canvas.height), 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px); draw();
      const tooth = px[3] ? m.teeth[px[0] - 1] : null; if (tooth) onSelect?.(tooth.fdi);
    });
    canvas.addEventListener("pointercancel", () => (down = null));
    canvas.addEventListener("webglcontextlost", (e) => { e.preventDefault(); unavailable(); draw = () => {}; });
    const view = (k) => () => { [state.yaw, state.pitch, state.jaw] = VIEWS[k]; state.zoom = 1; draw(); };
    const step = (dy, dz) => () => { state.yaw += dy; state.zoom = Math.max(0.7, Math.min(2.5, state.zoom * dz)); draw(); };
    const btn = (label, onClick, text) => h("button", { type: "button", class: "btn ghost sm", "aria-label": text ? label : null, onClick }, text ?? label);
    const note = h("p", { class: "small t3d-note", role: "status" });
    stage.replaceChildren(
      h("div", { class: "row t3d-tools", role: "group", "aria-label": t("cc3.views") }, Object.keys(VIEWS).map((k) => btn(t(`cc3.view.${k}`), view(k))), btn(t("cc3.turnLeft"), step(-0.3, 1), "⟲"), btn(t("cc3.turnRight"), step(0.3, 1), "⟳"), btn(t("cc3.zoomIn"), step(0, 1.2), "+"), btn(t("cc3.zoomOut"), step(0, 1 / 1.2), "−")),
      canvas, note, h("p", { class: "muted small" }, t("cc3.generic")), h("p", { class: "muted small", lang: "en", dir: "ltr" }, "Anatomy: BodyParts3D, © The Database Center for Life Science licensed under CC Attribution 4.0 International"));
    draw();
  }
  return { el, set(next) { Object.assign(state, next); draw(); } };
}
