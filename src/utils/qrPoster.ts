import type { Round } from '../types';

// A4 at 150 dpi.
const WIDTH = 1240;
const HEIGHT = 1754;
const BAND = 150;
const QR_SIZE = 820;
const NAVY = '#0B132B';
const AMBER = '#F59E0B';
const FONT = '"Segoe UI", Roboto, Arial, sans-serif';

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

/** A printable page with the QR code, marked so it cannot be put up upside down. */
export async function drawQrPoster(svg: SVGSVGElement, round: Round, venue: string): Promise<HTMLCanvasElement> {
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
  const arrow = (x: number, y: number, up: boolean, color: string) => {
    const tip = up ? -36 : 36;
    ctx.fillStyle = color;
    ctx.beginPath();
    ctx.moveTo(x, y + tip);
    ctx.lineTo(x - 42, y - tip);
    ctx.lineTo(x + 42, y - tip);
    ctx.fill();
  };
  const band = (y: number, label: string, up: boolean, background: string, color: string) => {
    ctx.fillStyle = background;
    ctx.fillRect(0, y, WIDTH, BAND);
    text(label, y + BAND / 2 + 4, 84, 800, color);
    for (const x of [130, WIDTH - 130]) arrow(x, y + BAND / 2, up, color);
  };

  band(0, 'TOP', true, NAVY, '#FFFFFF');
  text(round.companyName, 240, 88, 800);
  text(round.name, 335, 54);
  ctx.drawImage(qr, (WIDTH - QR_SIZE) / 2, 390, QR_SIZE, QR_SIZE);
  text('Scan to mark your attendance', 1265, 54, 800);
  text('Open your own attendance link first, then point the camera at this code.', 1330, 33, 400);
  text(venue, 1440, 64, 800);
  text(`${round.date}, ${round.startTime} to ${round.endTime}`, 1520, 40, 400);
  band(HEIGHT - BAND, 'BOTTOM', false, AMBER, NAVY);
  return canvas;
}

export async function downloadQrPoster(svg: SVGSVGElement, round: Round, venue: string) {
  const canvas = await drawQrPoster(svg, round, venue);
  const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/png'));
  if (!blob) throw new Error('Could not create the image');
  const link = document.createElement('a');
  link.href = URL.createObjectURL(blob);
  link.download = `QR ${round.companyName} ${round.name} ${venue}.png`.replace(/[\\/:*?"<>|]/g, '-');
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 10000);
}
