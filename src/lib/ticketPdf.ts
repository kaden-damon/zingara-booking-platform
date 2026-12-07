import QRCode from "qrcode";
import type {
  DemoBooking,
  DemoShow,
  DemoVenueSettings,
  GuestTicket,
} from "./zingaraDemo";
import { resolveGuestVisibleTable } from "./guestTicketDisplay";
import { getCustomerExperienceTimes } from "./experienceTimes";
import { ageRestrictionPolicy } from "./ageRestrictionPolicy";
import type { ResolvedSecretPassword } from "./secretPassword";
import {
  getDisplayZoneTitle,
  normalizeShowLocation,
} from "./zingaraDemo";

export const ticketPdfPage = {
  height: 601.5,
  width: 283.5,
};

const ticketCanvas = {
  height: 2291,
  width: 1080,
};

const capeTownCardUrl = "/brand/tickets/cape-town-card.png";
const joburgCardUrl = "/brand/tickets/joburg-card.png";
const zingaraStampUrl = "/brand/tickets/zingara-stamp.png";

export type TicketPdfLocation = "cape-town" | "johannesburg";

export type DownloadableTicketPdfInput = {
  canapesServed?: string;
  courtName?: string;
  guestName: string;
  groundsOpen: string;
  guestSeating: string;
  location: TicketPdfLocation;
  secretPassword?: ResolvedSecretPassword | null;
  showDate: string;
  showStarts: string;
  tableSeat: string;
  ticketCode: string;
  ticketIndex: number;
  ticketTotal: number;
  venueName?: string;
  zoneBackground: string;
  zoneBorder: string;
  zoneTitle: string;
};

export type DownloadableTicketPdfSource = {
  booking: DemoBooking;
  show: (DemoShow & { name?: string; venue?: string | null }) | null;
  secretPassword?: ResolvedSecretPassword | null;
  tableColour: {
    background: string;
    border: string;
    label: string;
  };
  ticket: GuestTicket;
  venueSettings: DemoVenueSettings;
};

export class TicketPdfDataError extends Error {
  missingFields: string[];

  constructor(missingFields: string[]) {
    super(`Ticket PDF is missing required data: ${missingFields.join(", ")}.`);
    this.name = "TicketPdfDataError";
    this.missingFields = missingFields;
  }
}

export function formatTicketDisplayDate(dateValue: string | undefined) {
  if (!dateValue) {
    return "";
  }

  const date = new Date(`${dateValue}T00:00:00`);

  if (Number.isNaN(date.getTime())) {
    return dateValue;
  }

  return new Intl.DateTimeFormat("en-ZA", {
    day: "numeric",
    month: "long",
    year: "numeric",
  }).format(date);
}

function dataUrlToBytes(dataUrl: string) {
  const base64 = dataUrl.split(",")[1] ?? "";
  const binary = globalThis.atob(base64);
  const bytes = new Uint8Array(binary.length);

  for (let index = 0; index < binary.length; index += 1) {
    bytes[index] = binary.charCodeAt(index);
  }

  return bytes;
}

function createImagePdfBytes({
  imageDataUrl,
  imageHeight,
  imageWidth,
  pageHeight,
  pageWidth,
}: {
  imageDataUrl: string;
  imageHeight: number;
  imageWidth: number;
  pageHeight: number;
  pageWidth: number;
}) {
  const encoder = new TextEncoder();
  const imageBytes = dataUrlToBytes(imageDataUrl);
  const chunks: Uint8Array[] = [];
  const offsets: number[] = [];
  let byteLength = 0;

  function addChunk(bytes: Uint8Array) {
    chunks.push(bytes);
    byteLength += bytes.length;
  }

  function addString(value: string) {
    addChunk(encoder.encode(value));
  }

  function addObject(id: number, body: () => void) {
    offsets[id] = byteLength;
    addString(`${id} 0 obj\n`);
    body();
    addString("\nendobj\n");
  }

  const content = `q\n${pageWidth} 0 0 ${pageHeight} 0 0 cm\n/Im0 Do\nQ`;

  addString("%PDF-1.4\n");
  addObject(1, () =>
    addString("<< /Type /Catalog /Pages 2 0 R >>"),
  );
  addObject(2, () =>
    addString("<< /Type /Pages /Kids [3 0 R] /Count 1 >>"),
  );
  addObject(3, () =>
    addString(
      `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${pageWidth} ${pageHeight}] /Resources << /XObject << /Im0 4 0 R >> >> /Contents 5 0 R >>`,
    ),
  );
  addObject(4, () => {
    addString(
      `<< /Type /XObject /Subtype /Image /Width ${imageWidth} /Height ${imageHeight} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${imageBytes.length} >>\nstream\n`,
    );
    addChunk(imageBytes);
    addString("\nendstream");
  });
  addObject(5, () =>
    addString(`<< /Length ${content.length} >>\nstream\n${content}\nendstream`),
  );

  const xrefOffset = byteLength;

  addString("xref\n0 6\n0000000000 65535 f \n");
  for (let id = 1; id <= 5; id += 1) {
    addString(`${String(offsets[id]).padStart(10, "0")} 00000 n \n`);
  }
  addString(
    `trailer\n<< /Size 6 /Root 1 0 R >>\nstartxref\n${xrefOffset}\n%%EOF`,
  );

  const pdf = new Uint8Array(byteLength);
  let offset = 0;

  for (const chunk of chunks) {
    pdf.set(chunk, offset);
    offset += chunk.byteLength;
  }

  return pdf;
}

export type TicketPdfRenderImage = CanvasImageSource & {
  height: number;
  width: number;
};

export type TicketPdfRenderCanvas = {
  getContext(contextId: "2d"): CanvasRenderingContext2D | null;
  height: number;
  toDataURL(type?: string, quality?: number): string;
  width: number;
};

export type TicketPdfRenderRuntime = {
  createCanvas(width: number, height: number): TicketPdfRenderCanvas;
  fontFamilies?: {
    sans: string;
    serif: string;
  };
  loadImage(src: string): Promise<TicketPdfRenderImage | null>;
};

function loadBrowserImage(src: string) {
  return new Promise<HTMLImageElement | null>((resolve) => {
    const image = new Image();

    image.crossOrigin = "anonymous";
    image.onload = () => resolve(image);
    image.onerror = () => resolve(null);
    image.src = src;
  });
}

function drawContainImage(
  context: CanvasRenderingContext2D,
  image: TicketPdfRenderImage,
  x: number,
  y: number,
  width: number,
  height: number,
) {
  const imageRatio = image.width / image.height;
  const targetRatio = width / height;
  const drawWidth = imageRatio > targetRatio ? width : height * imageRatio;
  const drawHeight = imageRatio > targetRatio ? width / imageRatio : height;
  const drawX = x + (width - drawWidth) / 2;
  const drawY = y + (height - drawHeight) / 2;

  context.drawImage(image, drawX, drawY, drawWidth, drawHeight);
}

function roundedRect(
  context: CanvasRenderingContext2D,
  x: number,
  y: number,
  width: number,
  height: number,
  radius: number,
) {
  const nextRadius = Math.min(radius, width / 2, height / 2);

  context.beginPath();
  context.moveTo(x + nextRadius, y);
  context.lineTo(x + width - nextRadius, y);
  context.quadraticCurveTo(x + width, y, x + width, y + nextRadius);
  context.lineTo(x + width, y + height - nextRadius);
  context.quadraticCurveTo(
    x + width,
    y + height,
    x + width - nextRadius,
    y + height,
  );
  context.lineTo(x + nextRadius, y + height);
  context.quadraticCurveTo(x, y + height, x, y + height - nextRadius);
  context.lineTo(x, y + nextRadius);
  context.quadraticCurveTo(x, y, x + nextRadius, y);
  context.closePath();
}

function fillRoundedRect(
  context: CanvasRenderingContext2D,
  x: number,
  y: number,
  width: number,
  height: number,
  radius: number,
  fillStyle: CanvasFillStrokeStyles["fillStyle"],
) {
  roundedRect(context, x, y, width, height, radius);
  context.fillStyle = fillStyle;
  context.fill();
}

function strokeRoundedRect(
  context: CanvasRenderingContext2D,
  x: number,
  y: number,
  width: number,
  height: number,
  radius: number,
  strokeStyle: CanvasFillStrokeStyles["strokeStyle"],
  lineWidth = 1,
) {
  roundedRect(context, x, y, width, height, radius);
  context.strokeStyle = strokeStyle;
  context.lineWidth = lineWidth;
  context.stroke();
}

function getUpperText(value: string) {
  return value.trim().replace(/\s+/g, " ").toUpperCase();
}

function normalizeTicketText(value: string | undefined | null) {
  return value?.trim().replace(/\s+/g, " ") ?? "";
}

function requireTicketText(fieldName: string, value: string) {
  const normalizedValue = getUpperText(value);

  if (!normalizedValue) {
    throw new TicketPdfDataError([fieldName]);
  }

  return normalizedValue;
}

function fitText(
  context: CanvasRenderingContext2D,
  text: string,
  x: number,
  y: number,
  maxWidth: number,
  {
    family,
    maxSize,
    minSize,
    weight,
  }: {
    family: string;
    maxSize: number;
    minSize: number;
    weight: string;
  },
) {
  let size = maxSize;

  while (size > minSize) {
    context.font = `${weight} ${size}px ${family}`;
    if (context.measureText(text).width <= maxWidth) {
      break;
    }
    size -= 2;
  }

  context.fillText(text, x, y, maxWidth);
}

function getVenueCopy(location: TicketPdfLocation) {
  return location === "johannesburg"
    ? {
        artworkUrl: joburgCardUrl,
        courtName: "THE SPRING COURT",
        venueName: "MELROSE ARCH",
      }
    : {
        artworkUrl: capeTownCardUrl,
        courtName: "THE NIGHT COURT",
        venueName: "CENTURY CITY",
      };
}

function resolveTicketLocation({
  show,
}: Pick<DownloadableTicketPdfSource, "show">) {
  const location = normalizeShowLocation(
    show?.location ?? show?.venue ?? show?.venueName,
  );

  return location === "johannesburg"
    ? {
        courtName: "THE SPRING COURT",
        key: "johannesburg" as const,
        venueName: "MELROSE ARCH",
      }
    : {
        courtName: "THE NIGHT COURT",
        key: "cape-town" as const,
        venueName: "CENTURY CITY",
    };
}

function isFallbackTableValue(value: string) {
  const normalizedValue = value.trim().toLowerCase();

  return (
    normalizedValue === "assigned" ||
    normalizedValue === "internal" ||
    normalizedValue === "table assigned"
  );
}

function collectMissingPdfFields(source: DownloadableTicketPdfSource) {
  const missingFields: string[] = [];
  const matchingTicket = source.booking.guestTickets?.find(
    (ticket) => ticket.ticketCode === source.ticket.ticketCode,
  );
  const guestName = normalizeTicketText(source.ticket.fullName);
  const tableNumber = normalizeTicketText(
    resolveGuestVisibleTable(source.booking, source.ticket),
  );
  const showDate = normalizeTicketText(source.show?.date);
  const ticketCode = normalizeTicketText(source.ticket.ticketCode);
  const zoneTitle = normalizeTicketText(
    getDisplayZoneTitle(source.booking.zoneId, source.booking.zoneTitle),
  );
  const location = normalizeShowLocation(
    source.show?.location ?? source.show?.venue ?? source.show?.venueName,
  );

  if (!matchingTicket) {
    missingFields.push("individual ticket record");
  }
  if (!guestName) {
    missingFields.push("guest name");
  }
  if (tableNumber && isFallbackTableValue(tableNumber)) {
    missingFields.push("table or seat");
  }
  if (!showDate) {
    missingFields.push("show date");
  }
  if (!ticketCode) {
    missingFields.push("ticket code");
  }
  if (!zoneTitle) {
    missingFields.push("seating zone");
  }
  if (!location) {
    missingFields.push("show location");
  }
  if (source.ticket.index < 1 || source.ticket.total < source.ticket.index) {
    missingFields.push("ticket numbering");
  }

  return missingFields;
}

export function resolveDownloadableTicketPdfInput(
  source: DownloadableTicketPdfSource,
): DownloadableTicketPdfInput {
  const missingFields = collectMissingPdfFields(source);

  if (missingFields.length > 0) {
    throw new TicketPdfDataError(missingFields);
  }

  const location = resolveTicketLocation(source);
  const experienceTimes = getCustomerExperienceTimes(
    source.venueSettings,
    location.key,
  );

  if (!experienceTimes) {
    throw new TicketPdfDataError(["customer experience times"]);
  }
  const tableNumber = normalizeTicketText(
    resolveGuestVisibleTable(source.booking, source.ticket),
  );

  return {
    courtName: location.courtName,
    guestName: normalizeTicketText(source.ticket.fullName),
    groundsOpen: experienceTimes.groundsOpen,
    guestSeating: experienceTimes.guestSeating,
    ...(experienceTimes.canapesServed ? { canapesServed: experienceTimes.canapesServed } : {}),
    location: location.key,
    secretPassword: source.secretPassword,
    showDate: formatTicketDisplayDate(source.show?.date),
    showStarts: experienceTimes.showStarts,
    tableSeat: tableNumber ? `Table ${tableNumber}` : "",
    ticketCode: normalizeTicketText(source.ticket.ticketCode),
    ticketIndex: source.ticket.index,
    ticketTotal: source.ticket.total,
    venueName: location.venueName,
    zoneBackground: source.tableColour.background,
    zoneBorder: source.tableColour.border,
    zoneTitle: normalizeTicketText(
      getDisplayZoneTitle(source.booking.zoneId, source.booking.zoneTitle),
    ),
  };
}

export async function createDownloadableTicketPdfBytes(
  input: DownloadableTicketPdfInput,
  runtime: TicketPdfRenderRuntime,
) {
  const canvas = runtime.createCanvas(ticketCanvas.width, ticketCanvas.height);
  const context = canvas.getContext("2d");

  if (!context) {
    throw new Error("Ticket renderer is unavailable.");
  }

  const venueCopy = getVenueCopy(input.location);
  const guestName = requireTicketText("guest name", input.guestName);
  const tableSeat = input.tableSeat.trim();
  const courtName = requireTicketText(
    "court name",
    input.courtName ?? venueCopy.courtName,
  );
  const venueName = requireTicketText(
    "venue name",
    input.venueName ?? venueCopy.venueName,
  );
  const showDate = requireTicketText("show date", input.showDate);
  const groundsOpen = requireTicketText("grounds open", input.groundsOpen);
  const guestSeating = requireTicketText("guest seating", input.guestSeating);
  const showStarts = requireTicketText("show starts", input.showStarts);
  const ticketCode = requireTicketText("ticket code", input.ticketCode);
  const zoneTitle = requireTicketText("seating zone", input.zoneTitle);

  if (input.ticketIndex < 1 || input.ticketTotal < input.ticketIndex) {
    throw new Error("Ticket PDF is missing valid ticket numbering.");
  }

  const artwork = await runtime.loadImage(venueCopy.artworkUrl);
  const stamp = await runtime.loadImage(zingaraStampUrl);
  const qrDataUrl = await QRCode.toDataURL(ticketCode, {
    color: { dark: "#000000", light: "#FFFFFF" },
    errorCorrectionLevel: "M",
    margin: 2,
    scale: 10,
    type: "image/png",
    width: 350,
  });
  const qrImage = await runtime.loadImage(qrDataUrl);
  const centre = ticketCanvas.width / 2;

  context.imageSmoothingEnabled = true;
  context.imageSmoothingQuality = "high";
  context.fillStyle = "#FFFFFF";
  context.fillRect(0, 0, ticketCanvas.width, ticketCanvas.height);

  const body = {
    height: 2110,
    radius: 92,
    width: 906,
    x: 87,
    y: 164,
  };

  fillRoundedRect(
    context,
    body.x,
    body.y,
    body.width,
    body.height,
    body.radius,
    "#000000",
  );
  strokeRoundedRect(
    context,
    body.x,
    body.y,
    body.width,
    body.height,
    body.radius,
    "rgba(216,195,106,0.92)",
    3,
  );

  if (stamp) {
    const stampSize = 255;

    context.drawImage(stamp, centre - stampSize / 2, 42, stampSize, stampSize);
  }

  if (artwork) {
    drawContainImage(context, artwork, 216, 350, 648, 432);
  }

  const zoneGradient = context.createLinearGradient(126, 875, 954, 1034);
  zoneGradient.addColorStop(0, "rgba(0,0,0,0.92)");
  zoneGradient.addColorStop(0.48, input.zoneBackground);
  zoneGradient.addColorStop(1, "rgba(0,0,0,0.92)");
  fillRoundedRect(context, 126, 868, 828, 162, 20, zoneGradient);
  strokeRoundedRect(
    context,
    126,
    868,
    828,
    162,
    20,
    input.zoneBorder,
    2.5,
  );

  context.textAlign = "center";
  context.textBaseline = "middle";
  const serifFont =
    runtime.fontFamilies?.serif ?? "Georgia, 'Times New Roman', serif";
  const sansFont =
    runtime.fontFamilies?.sans ?? "Arial, Helvetica, sans-serif";

  context.fillStyle = "#FFFFFF";
  fitText(context, zoneTitle, centre, 949, 760, {
    family: serifFont,
    maxSize: 58,
    minSize: 34,
    weight: "700",
  });

  context.fillStyle = "#FFFFFF";
  fitText(context, guestName, centre, 1136, 680, {
    family: sansFont,
    maxSize: 48,
    minSize: 28,
    weight: "400",
  });
  if (tableSeat) {
    context.fillStyle = "#D8C36A";
    fitText(context, tableSeat, centre, 1220, 680, {
      family: sansFont,
      maxSize: 45,
      minSize: 28,
      weight: "700",
    });
  }
  context.fillStyle = "#FFFFFF";
  fitText(context, courtName, centre, 1292, 720, {
    family: sansFont,
    maxSize: 44,
    minSize: 28,
    weight: "400",
  });
  fitText(context, venueName, centre, 1365, 720, {
    family: sansFont,
    maxSize: 42,
    minSize: 28,
    weight: "400",
  });
  fitText(context, showDate, centre, 1438, 720, {
    family: sansFont,
    maxSize: 43,
    minSize: 28,
    weight: "400",
  });

  const schedule = [
    ["GROUNDS OPEN", groundsOpen],
    ...(input.canapesServed ? [["CANAPÉS SERVED", input.canapesServed]] : []),
    ["GUEST SEATING", guestSeating],
    ["SHOW STARTS", showStarts],
  ] as const;
  schedule.forEach(([label, value], index) => {
    const x = 135 + (index + 0.5) * (810 / schedule.length);
    context.fillStyle = index === schedule.length - 1 ? "#D8C36A" : "#A1A1AA";
    fitText(context, label, x, 1505, 810 / schedule.length - 32, {
      family: sansFont,
      maxSize: 19,
      minSize: 14,
      weight: "700",
    });
    context.fillStyle = index === schedule.length - 1 ? "#F2D66C" : "#FFFFFF";
    fitText(context, value, x, 1545, 810 / schedule.length - 32, {
      family: sansFont,
      maxSize: 31,
      minSize: 23,
      weight: "700",
    });
  });

  if (input.secretPassword) {
    context.fillStyle = "#D8C36A";
    fitText(
      context,
      input.secretPassword.heading.toUpperCase(),
      centre,
      1582,
      720,
      { family: sansFont, maxSize: 17, minSize: 12, weight: "700" },
    );
    context.fillStyle = "#FFF4C4";
    fitText(context, input.secretPassword.phrase, centre, 1616, 720, {
      family: serifFont,
      maxSize: 27,
      minSize: 18,
      weight: "700",
    });
  }

  const qrTop = input.secretPassword ? 1644 : 1601;
  const qrHeight = input.secretPassword ? 451 : 494;
  fillRoundedRect(context, 317, qrTop, 446, qrHeight, 62, "#000000");
  strokeRoundedRect(
    context,
    317,
    qrTop,
    446,
    qrHeight,
    62,
    "rgba(255,255,255,0.82)",
    2.2,
  );

  if (qrImage) {
    const qrImageTop = input.secretPassword ? 1686 : 1668;
    const qrBoxSize = input.secretPassword ? 320 : 340;
    const qrImageSize = input.secretPassword ? 310 : 330;
    const qrLeft = centre - qrBoxSize / 2;
    context.fillStyle = "#FFFFFF";
    context.fillRect(qrLeft, qrImageTop, qrBoxSize, qrBoxSize);
    context.drawImage(
      qrImage,
      centre - qrImageSize / 2,
      qrImageTop + 5,
      qrImageSize,
      qrImageSize,
    );
  }

  context.fillStyle = "#FFFFFF";
  fitText(context, ticketCode, centre, 2043, 370, {
    family: sansFont,
    maxSize: 41,
    minSize: 25,
    weight: "400",
  });

  if (input.secretPassword) {
    context.fillStyle = "#A1A1AA";
    fitText(context, input.secretPassword.instruction, centre, 2082, 720, {
      family: sansFont,
      maxSize: 14,
      minSize: 10,
      weight: "400",
    });
  }

  context.fillStyle = "#FFFFFF";
  fitText(
    context,
    `TICKET ${input.ticketIndex} OF ${input.ticketTotal}`,
    centre,
    2128,
    620,
    {
      family: serifFont,
      maxSize: 42,
      minSize: 28,
      weight: "700",
    },
  );

  context.fillStyle = "#D8C36A";
  fitText(context, ageRestrictionPolicy.label.toUpperCase(), centre, 2195, 820, {
    family: sansFont,
    maxSize: 18,
    minSize: 14,
    weight: "700",
  });
  context.fillStyle = "#FFFFFF";
  fitText(context, ageRestrictionPolicy.policy, centre, 2234, 850, {
    family: sansFont,
    maxSize: 17,
    minSize: 11,
    weight: "400",
  });

  const jpegDataUrl = canvas.toDataURL("image/jpeg", 0.96);

  return createImagePdfBytes({
    imageDataUrl: jpegDataUrl,
    imageHeight: ticketCanvas.height,
    imageWidth: ticketCanvas.width,
    pageHeight: ticketPdfPage.height,
    pageWidth: ticketPdfPage.width,
  });
}

export async function createDownloadableTicketPdf(
  input: DownloadableTicketPdfInput,
) {
  const bytes = await createDownloadableTicketPdfBytes(input, {
    createCanvas(width, height) {
      const canvas = document.createElement("canvas");

      canvas.width = width;
      canvas.height = height;
      return canvas;
    },
    loadImage: loadBrowserImage,
  });

  return new Blob([bytes], { type: "application/pdf" });
}
