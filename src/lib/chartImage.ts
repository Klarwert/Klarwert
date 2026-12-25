/** Was das Aussehen bestimmt und als Attribut in der Datei stehen darf. */
const STYLES = ["fill", "opacity", "font-size", "font-weight", "font-variant-numeric"] as const;
const DRAWN = "path, rect, text, tspan";
const MARGIN = 32;
const TITLE_HEIGHT = 56;
/** Doppelte Auflösung, damit das Bild auch groß und gedruckt scharf bleibt */
const SCALE = 2;

export interface ChartImage {
  svg: string;
  width: number;
  height: number;
}

/**
 * Macht aus einem Diagramm auf dem Bildschirm eine eigenständige Grafik: mit Überschrift, Hintergrund und den Farben,
 * die gerade gelten. Die Farben stehen sonst nur in index.css.
 */
export function chartToSvg(chart: SVGSVGElement, title: string, detail: string): ChartImage {
  const theme = getComputedStyle(chart);
  const color = (name: string) => `rgb(${theme.getPropertyValue(name).trim().split(/\s+/).join(",")})`;
  const copy = chart.cloneNode(true) as SVGSVGElement;
  const shown = chart.querySelectorAll(DRAWN);
  copy.querySelectorAll(DRAWN).forEach((node, i) => {
    // Unsichtbare Klickflächen
    if (node.getAttribute("fill") === "transparent") return node.remove();
    const style = getComputedStyle(shown[i]);
    for (const name of STYLES) node.setAttribute(name, style.getPropertyValue(name));
  });
  copy.querySelectorAll("*").forEach((node) => {
    for (const name of ["class", "role", "tabindex", "aria-label"]) node.removeAttribute(name);
  });

  const width = chart.width.baseVal.value + 2 * MARGIN;
  const height = chart.height.baseVal.value + 2 * MARGIN + TITLE_HEIGHT;
  const element = (name: string, attributes: Record<string, string | number>, text = "") => {
    const node = document.createElementNS("http://www.w3.org/2000/svg", name);
    for (const [key, value] of Object.entries(attributes)) node.setAttribute(key, String(value));
    node.textContent = text;
    return node;
  };
  const root = element("svg", { width, height, viewBox: `0 0 ${width} ${height}`, "font-family": theme.fontFamily });
  const content = element("g", { transform: `translate(${MARGIN} ${MARGIN + TITLE_HEIGHT})` });
  content.append(...copy.childNodes);
  root.append(
    element("rect", { width, height, fill: color("--surface") }),
    element("text", { x: MARGIN, y: MARGIN + 16, fill: color("--ink"), "font-size": 20, "font-weight": 600 }, title),
    element("text", { x: MARGIN, y: MARGIN + 38, fill: color("--subtle"), "font-size": 14 }, detail),
    content,
  );
  return { svg: new XMLSerializer().serializeToString(root), width, height };
}

export async function svgToPng({ svg, width, height }: ChartImage): Promise<Uint8Array<ArrayBuffer>> {
  const image = new Image();
  image.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
  await image.decode();
  const canvas = document.createElement("canvas");
  canvas.width = width * SCALE;
  canvas.height = height * SCALE;
  canvas.getContext("2d")?.drawImage(image, 0, 0, canvas.width, canvas.height);
  const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/png"));
  if (!blob) throw new Error("PNG");
  return new Uint8Array(await blob.arrayBuffer());
}
