import type { Round } from '../types';
import { venuesOf } from './venues';

// A4 at 150 dpi.
const WIDTH = 1240;
const HEIGHT = 1754;
const QR_SIZE = 860;
const FRAME = { y: 600, size: 940 };
const NAVY = '#0B132B';
const AMBER = '#F59E0B';
const DARK_AMBER = '#B45309';
const GREY = '#475569';
const FONT = '"Segoe UI", Roboto, Arial, sans-serif';

const longDate = (date: string) =>
  new Date(`${date}T00:00`).toLocaleDateString('en-IN', { day: 'numeric', month: 'long', year: 'numeric' });

const loadSvg = (svg: SVGSVGElement) =>
  new Promise<HTMLImageElement>((resolve, reject) => {
    const copy = svg.cloneNode(true) as SVGSVGElement;
    copy.setAttribute('width', String(QR_SIZE));
    copy.setAttribute('height', String(QR_SIZE));
    const image = new Image();
    image.onload = () => resolve(image);
    image.onerror = () => reject(new Error('Could not draw the QR code'));
    image.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(new XMLSerializer().serializeToString(copy))}`;
  });

/** One printable page for the whole round, with the drive and all its venues above the QR code. */
export async function drawQrPoster(svg: SVGSVGElement, round: Round): Promise<HTMLCanvasElement> {
  const qr = await loadSvg(svg);
  const canvas = document.createElement('canvas');
  canvas.width = WIDTH;
  canvas.height = HEIGHT;
  const ctx = canvas.getContext('2d')!;
  ctx.fillStyle = '#FFFFFF';
  ctx.fillRect(0, 0, WIDTH, HEIGHT);
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';

  /** Long names shrink to fit the page. */
  const text = (value: string, y: number, size: number, weight = 600, color = NAVY) => {
    ctx.fillStyle = color;
    ctx.font = `${weight} ${size}px ${FONT}`;
    const width = ctx.measureText(value).width;
    if (width > WIDTH - 120) ctx.font = `${weight} ${Math.floor((size * (WIDTH - 120)) / width)}px ${FONT}`;
    ctx.fillText(value, WIDTH / 2, y);
  };

  /** Fits every venue into `height`: one is large, many share smaller lines. A venue is never split over two lines. */
  const venueLines = (venues: string[], middle: number, height: number) => {
    const separator = '  •  ';
    let size = 72;
    let lines: string[];
    do {
      ctx.font = `800 ${size}px ${FONT}`;
      lines = [];
      for (const venue of venues) {
        const longer = lines.length > 0 ? `${lines[lines.length - 1]}${separator}${venue}` : venue;
        if (lines.length > 0 && ctx.measureText(longer).width <= WIDTH - 160) lines[lines.length - 1] = longer;
        else lines.push(venue);
      }
      size -= 2;
    } while (lines.length * size * 1.25 > height && size > 14);
    lines.forEach((line, i) => text(line, middle + (i - (lines.length - 1) / 2) * size * 1.25, size, 800));
  };

  ctx.fillStyle = NAVY;
  ctx.fillRect(0, 0, WIDTH, 28);
  ctx.fillRect(0, HEIGHT - 28, WIDTH, 28);
  ctx.fillStyle = AMBER;
  ctx.fillRect(0, 28, WIDTH, 8);

  text('UPES Career Services Office', 96, 38, 700);
  text('Placement drive attendance', 144, 26, 400, GREY);
  ctx.fillStyle = '#E2E8F0';
  ctx.fillRect(100, 184, WIDTH - 200, 2);

  text(round.companyName, 265, 100, 800);
  text(round.name.replaceAll('_', ' '), 360, 52, 700, DARK_AMBER);
  venueLines(venuesOf(round), 455, 110);
  text(`${longDate(round.date)}, ${round.startTime} to ${round.endTime}`, 535, 36, 400, GREY);

  ctx.strokeStyle = '#CBD5E1';
  ctx.lineWidth = 4;
  ctx.beginPath();
  ctx.roundRect((WIDTH - FRAME.size) / 2, FRAME.y, FRAME.size, FRAME.size, 32);
  ctx.stroke();
  ctx.drawImage(qr, (WIDTH - QR_SIZE) / 2, FRAME.y + (FRAME.size - QR_SIZE) / 2, QR_SIZE, QR_SIZE);

  text('Scan to mark your attendance', 1605, 46, 800);
  text('Open your own attendance link first, then point the camera at this code.', 1665, 31, 400, GREY);
  return canvas;
}

export async function downloadQrPoster(svg: SVGSVGElement, round: Round) {
  const canvas = await drawQrPoster(svg, round);
  const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/png'));
  if (!blob) throw new Error('Could not create the image');
  const link = document.createElement('a');
  link.href = URL.createObjectURL(blob);
  link.download = `QR ${round.companyName} ${round.name}.png`.replace(/[\\/:*?"<>|]/g, '-');
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 10000);
}
