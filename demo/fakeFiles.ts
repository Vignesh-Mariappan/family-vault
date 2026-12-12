/**
 * Demo mode's file bytes: the test fake only knows each object's size and
 * type, so the viewer would have nothing to show. PDFs are generated with
 * pdf-lib (standard fonts, so pdf.js's font loading is exercised too) and
 * images are drawn on a canvas. Made once per URL.
 */
import { PDFDocument, StandardFonts, rgb } from "pdf-lib";
import { fakeStorageFetch } from "../src/test/fakeFirebase";

const made = new Map<string, Promise<Blob>>();

const fileName = (url: string) => decodeURIComponent(url).split("/").pop() ?? "file";
const titleOf = (name: string) => name.replace(/\.[^.]+$/, "").replace(/[-_]+/g, " ");

const makePdf = async (name: string) => {
  const pdf = await PDFDocument.create();
  const [regular, bold] = await Promise.all([pdf.embedFont(StandardFonts.Helvetica), pdf.embedFont(StandardFonts.HelveticaBold)]);
  for (let n = 1; n <= 3; n++) {
    const page = pdf.addPage([595, 842]); // A4
    page.drawRectangle({ x: 40, y: 760, width: 515, height: 44, color: rgb(0.93, 0.95, 0.88) });
    page.drawText("FAMILYVAULT DEMO", { x: 52, y: 776, size: 11, font: bold, color: rgb(0.25, 0.3, 0.15) });
    page.drawText(titleOf(name), { x: 40, y: 700, size: 26, font: bold });
    page.drawText(`Page ${n} of 3 · a generated sample, not a real document`, { x: 40, y: 672, size: 11, font: regular, color: rgb(0.4, 0.4, 0.4) });
    for (let line = 0; line < 26; line++)
      page.drawText(`Line ${line + 1}. Fine print you can zoom into: 0123456789 ABCDEFGHIJKLMNOPQRSTUVWXYZ.`, {
        x: 40, y: 630 - line * 20, size: 9, font: regular, color: rgb(0.2, 0.2, 0.2),
      });
  }
  return new Blob([await pdf.save()], { type: "application/pdf" });
};

const makeImage = (name: string) => {
  const canvas = document.createElement("canvas");
  canvas.width = 1600;
  canvas.height = 1000;
  const ctx = canvas.getContext("2d")!;
  const hue = [...name].reduce((h, c) => (h * 31 + c.charCodeAt(0)) % 360, 0);
  const gradient = ctx.createLinearGradient(0, 0, 1600, 1000);
  gradient.addColorStop(0, `hsl(${hue} 45% 88%)`);
  gradient.addColorStop(1, `hsl(${(hue + 40) % 360} 45% 72%)`);
  ctx.fillStyle = gradient;
  ctx.fillRect(0, 0, 1600, 1000);
  ctx.fillStyle = "rgba(255,255,255,.65)";
  ctx.fillRect(90, 220, 380, 480);
  ctx.fillStyle = "#1d2330";
  ctx.font = "bold 72px sans-serif";
  ctx.fillText(titleOf(name), 540, 330);
  ctx.font = "36px sans-serif";
  for (let i = 0; i < 6; i++) ctx.fillText(`Field ${i + 1}: sample value ${1000 + i * 137}`, 540, 430 + i * 56);
  ctx.font = "20px sans-serif";
  ctx.fillText("Demo image, not a real document", 540, 860);
  return new Promise<Blob>((resolve) => canvas.toBlob((b) => resolve(b!), "image/jpeg", 0.9));
};

/** A download URL's response in demo mode, or null for any other URL. */
export const demoFileFetch = async (url: string): Promise<Response | null> => {
  const stored = fakeStorageFetch(url);
  if (!stored || !stored.ok) return stored;
  const type = stored.headers.get("content-type") ?? "";
  const name = fileName(url);
  if (!made.has(url)) {
    if (type === "application/pdf") made.set(url, makePdf(name));
    else if (type.startsWith("image/")) made.set(url, makeImage(name));
    else return stored;
  }
  const blob = await made.get(url)!;
  return new Response(blob, { status: 200, headers: { "content-type": blob.type } });
};
