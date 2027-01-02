import { observeResize } from "./lib/observeResize";

// Refraction only on a handful of floating controls, never on a list item.
// The displacement map contains surface normals, not pixels from the screen.
// In particular nothing is captured, persisted or sent to a provider.
const svg = "http://www.w3.org/2000/svg";
let serial = 0;
function edgeMap(width: number, height: number, radius: number) {
  // At most 32k samples; independent of DPR. The flat interior is neutral.
  const scale = Math.min(1, 512 / width, 128 / height, Math.sqrt(32768 / (width * height)));
  const canvas = document.createElement("canvas");
  const w = (canvas.width = Math.ceil(width * scale)),
    h = (canvas.height = Math.ceil(height * scale));
  const ctx = canvas.getContext("2d");
  if (!ctx) return;
  const pixels = ctx.createImageData(w, h);
  const rim = Math.max(2, Math.min(16, radius));
  for (let y = 0; y < h; y++) {
    const v = ((y + 0.5) / h - 0.5) * height;
    const dy = Math.abs(v) - height / 2 + radius;
    for (let x = 0; x < w; x++) {
      const u = ((x + 0.5) / w - 0.5) * width;
      const dx = Math.abs(u) - width / 2 + radius;
      const i = (y * w + x) * 4;
      const a = Math.max(0, dx),
        b = Math.max(0, dy);
      const d = Math.sqrt(a * a + b * b);
      const depth = radius - d - Math.min(0, Math.max(dx, dy));
      // Smooth falloff towards the centre and a narrow reversed lip.
      const t = Math.max(0, 1 - Math.max(0, depth) / rim);
      const slope = (1 - 1.6 * t * t) * t * t * 1.6;
      pixels.data[i] = 128 + (d ? (127 * Math.sign(u) * a * slope) / d : 0);
      pixels.data[i + 1] = 128 + (d ? (127 * Math.sign(v) * b * slope) / d : 0);
      pixels.data[i + 2] = 128;
      pixels.data[i + 3] = 255;
    }
  }
  ctx.putImageData(pixels, 0, 0);
  return canvas.toDataURL();
}

export function alephLens(element: HTMLElement | null) {
  if (
    import.meta.env.VITE_ALEPH_DISTRIBUTION !== "1" ||
    !element ||
    !CSS.supports("backdrop-filter", "url(#lens)")
  )
    return;
  const reduce = matchMedia(
    "(prefers-reduced-transparency: reduce), (forced-colors: active), (prefers-contrast: more)",
  );
  const root = document.createElementNS(svg, "svg");
  const filter = document.createElementNS(svg, "filter");
  const normal = document.createElementNS(svg, "feImage");
  const refract = document.createElementNS(svg, "feDisplacementMap");
  const id = "aleph-glass-" + ++serial;
  root.setAttribute("width", "0");
  root.setAttribute("height", "0");
  root.style.position = "absolute";
  root.style.pointerEvents = "none";
  root.setAttribute("aria-hidden", "true");
  filter.id = id;
  filter.setAttribute("x", "0%");
  filter.setAttribute("y", "0%");
  filter.setAttribute("width", "100%");
  filter.setAttribute("height", "100%");
  filter.setAttribute("color-interpolation-filters", "sRGB");
  normal.setAttribute("preserveAspectRatio", "none");
  normal.setAttribute("result", "surface");
  refract.setAttribute("in", "SourceGraphic");
  refract.setAttribute("in2", "surface");
  refract.setAttribute("xChannelSelector", "R");
  refract.setAttribute("yChannelSelector", "G");
  refract.setAttribute("scale", "5");
  filter.append(normal, refract);
  root.append(filter);
  let frame = 0;
  let previous = "";
  const dispose = () => {
    previous = "";
    element.style.removeProperty("--aleph-bend");
    root.remove();
  };
  const measure = () => {
    frame = 0;
    const width = element.offsetWidth,
      height = element.offsetHeight;
    if (reduce.matches || !element.isConnected || width < 28 || height < 16 || height > 280) {
      dispose();
      return;
    }
    const style = getComputedStyle(element);
    const radius = Math.min(
      width / 2,
      height / 2,
      Number.parseFloat(style.borderTopLeftRadius) || 14,
    );
    const size = [width, height, radius].join("/");
    if (previous === size) return;
    const map = edgeMap(width, height, radius);
    if (!map) return;
    previous = size;
    normal.setAttribute("href", map);
    if (!root.isConnected) document.body.append(root);
    element.style.setProperty("--aleph-bend", "url(#" + id + ")");
  };
  const schedule = () => {
    if (!frame) frame = requestAnimationFrame(measure);
  };
  const stop = observeResize(element, schedule);
  reduce.addEventListener("change", schedule);
  return () => {
    if (frame) cancelAnimationFrame(frame);
    stop();
    reduce.removeEventListener("change", schedule);
    dispose();
  };
}
