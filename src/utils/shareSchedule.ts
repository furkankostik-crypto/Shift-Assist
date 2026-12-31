import { shortenShiftLabel } from '../services/nativeBridge';

export interface ShareMonthCell {
  dateStr: string;
  dayNumber: number;
  isCurrentMonth: boolean;
  isToday: boolean;
  label: string;
  color: string;
  isRest: boolean;
  isHoliday: boolean;
  isVacation: boolean;
}

export interface ShareMonthSummary {
  workDays: number;
  restDays: number;
  leaveDays: number;
  holidayDays: number;
}

const WEEKDAY_HEADERS = ['Pzt', 'Sal', 'Çar', 'Per', 'Cum', 'Cmt', 'Paz'];

function drawRoundedRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  width: number,
  height: number,
  radius: number
): void {
  const r = Math.min(radius, width / 2, height / 2);
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.lineTo(x + width - r, y);
  ctx.quadraticCurveTo(x + width, y, x + width, y + r);
  ctx.lineTo(x + width, y + height - r);
  ctx.quadraticCurveTo(x + width, y + height, x + width - r, y + height);
  ctx.lineTo(x + r, y + height);
  ctx.quadraticCurveTo(x, y + height, x, y + height - r);
  ctx.lineTo(x, y + r);
  ctx.quadraticCurveTo(x, y, x + r, y);
  ctx.closePath();
}

function slugifyTurkish(text: string): string {
  return text
    .replace(/İ/g, 'i')
    .replace(/I/g, 'i')
    .replace(/ı/g, 'i')
    .replace(/Ğ/g, 'g')
    .replace(/ğ/g, 'g')
    .replace(/Ü/g, 'u')
    .replace(/ü/g, 'u')
    .replace(/Ş/g, 's')
    .replace(/ş/g, 's')
    .replace(/Ö/g, 'o')
    .replace(/ö/g, 'o')
    .replace(/Ç/g, 'c')
    .replace(/ç/g, 'c')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
}

function hexToRgba(hex: string, alpha: number): string {
  const clean = hex.replace('#', '').trim();
  if (!/^[0-9a-fA-F]{6}$/.test(clean)) {
    return `rgba(100, 116, 139, ${alpha})`;
  }
  const r = parseInt(clean.slice(0, 2), 16);
  const g = parseInt(clean.slice(2, 4), 16);
  const b = parseInt(clean.slice(4, 6), 16);
  return `rgba(${r}, ${g}, ${b}, ${alpha})`;
}

export async function generateMonthlySchedulePng(opts: {
  monthTitle: string;
  teamName: string;
  isDark?: boolean;
  cells: ShareMonthCell[];
  summary: ShareMonthSummary;
}): Promise<{ base64: string; dataUrl: string; filename: string }> {
  const width = 1080;
  const height = 1350;
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;

  const ctx = canvas.getContext('2d');
  if (!ctx) {
    throw new Error('Görsel oluşturmak için Canvas 2D kullanılamıyor.');
  }

  const isDark = Boolean(opts.isDark);
  const palette = isDark
    ? {
        bgTop: '#0f172a',
        bgBottom: '#111827',
        cardBg: '#1e293b',
        cardBorder: '#334155',
        cellBg: '#0f172a',
        cellBorder: '#334155',
        cellMutedBg: 'rgba(15, 23, 42, 0.45)',
        textPrimary: '#f8fafc',
        textSecondary: '#94a3b8',
        textMuted: '#64748b',
        brandBg: 'rgba(59, 130, 246, 0.18)',
        brandText: '#60a5fa',
        badgeBg: 'rgba(148, 163, 184, 0.16)',
        badgeText: '#e2e8f0',
        holidayAccent: '#fb7185',
        todayRing: '#38bdf8',
      }
    : {
        bgTop: '#f1f5f9',
        bgBottom: '#e2e8f0',
        cardBg: '#ffffff',
        cardBorder: '#cbd5e1',
        cellBg: '#f8fafc',
        cellBorder: '#e2e8f0',
        cellMutedBg: '#f1f5f9',
        textPrimary: '#0f172a',
        textSecondary: '#475569',
        textMuted: '#94a3b8',
        brandBg: '#dbeafe',
        brandText: '#1d4ed8',
        badgeBg: '#0f172a',
        badgeText: '#ffffff',
        holidayAccent: '#e11d48',
        todayRing: '#0284c7',
      };

  const fontFamily =
    'system-ui, -apple-system, "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif';

  // Background gradient
  const grad = ctx.createLinearGradient(0, 0, 0, height);
  grad.addColorStop(0, palette.bgTop);
  grad.addColorStop(1, palette.bgBottom);
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, width, height);

  // Outer card
  const padX = 48;
  const padY = 48;
  drawRoundedRect(ctx, padX, padY, width - padX * 2, height - padY * 2, 36);
  ctx.fillStyle = palette.cardBg;
  ctx.fill();
  ctx.lineWidth = 2;
  ctx.strokeStyle = palette.cardBorder;
  ctx.stroke();

  // Header
  const innerX = padX + 40;
  const innerW = width - (padX + 40) * 2;
  const headerY = padY + 40;

  // Brand tag
  drawRoundedRect(ctx, innerX, headerY, 174, 38, 19);
  ctx.fillStyle = palette.brandBg;
  ctx.fill();
  ctx.fillStyle = palette.brandText;
  ctx.font = `700 18px ${fontFamily}`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText('SHIFT ASSIST', innerX + 87, headerY + 19);

  // Month/Year title
  ctx.fillStyle = palette.textPrimary;
  ctx.font = `800 50px ${fontFamily}`;
  ctx.textAlign = 'left';
  ctx.textBaseline = 'top';
  ctx.fillText(opts.monthTitle, innerX, headerY + 56);

  // Team badge (right-aligned)
  const teamLabel = opts.teamName || 'Vardiya';
  ctx.font = `700 22px ${fontFamily}`;
  const teamTextW = Math.min(ctx.measureText(teamLabel).width + 44, 320);
  const badgeX = innerX + innerW - teamTextW;
  const badgeY = headerY + 62;
  drawRoundedRect(ctx, badgeX, badgeY, teamTextW, 48, 24);
  ctx.fillStyle = palette.badgeBg;
  ctx.fill();
  ctx.fillStyle = palette.badgeText;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(teamLabel, badgeX + teamTextW / 2, badgeY + 24, teamTextW - 24);

  // Weekday headers
  const gridTop = headerY + 148;
  const colGap = 12;
  const rowGap = 12;
  const cellW = (innerW - colGap * 6) / 7;

  ctx.font = `700 20px ${fontFamily}`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  for (let c = 0; c < 7; c++) {
    const cx = innerX + c * (cellW + colGap) + cellW / 2;
    ctx.fillStyle = c >= 5 ? palette.holidayAccent : palette.textSecondary;
    ctx.fillText(WEEKDAY_HEADERS[c], cx, gridTop + 18);
  }

  // Calendar grid
  const cellsTop = gridTop + 48;
  const footerHeight = 196;
  const availableGridH = padY + (height - padY * 2) - footerHeight - cellsTop;
  const rows = Math.max(5, Math.min(6, Math.ceil(opts.cells.length / 7)));
  const cellH = (availableGridH - rowGap * (rows - 1)) / rows;

  const visibleCells = opts.cells.slice(0, rows * 7);
  for (let i = 0; i < visibleCells.length; i++) {
    const cell = visibleCells[i];
    const row = Math.floor(i / 7);
    const col = i % 7;
    const x = innerX + col * (cellW + colGap);
    const y = cellsTop + row * (cellH + rowGap);

    drawRoundedRect(ctx, x, y, cellW, cellH, 18);
    if (!cell.isCurrentMonth) {
      ctx.fillStyle = palette.cellMutedBg;
    } else if (cell.isVacation) {
      ctx.fillStyle = hexToRgba('#f59e0b', isDark ? 0.16 : 0.1);
    } else if (cell.isHoliday) {
      ctx.fillStyle = hexToRgba('#e11d48', isDark ? 0.16 : 0.08);
    } else {
      ctx.fillStyle = palette.cellBg;
    }
    ctx.fill();

    ctx.lineWidth = cell.isToday ? 3 : 1.5;
    ctx.strokeStyle = cell.isToday
      ? palette.todayRing
      : cell.isHoliday && cell.isCurrentMonth
        ? hexToRgba('#e11d48', 0.45)
        : palette.cellBorder;
    ctx.stroke();

    ctx.save();
    ctx.globalAlpha = cell.isCurrentMonth ? 1 : 0.4;

    // Day number
    ctx.fillStyle = cell.isHoliday
      ? palette.holidayAccent
      : cell.isToday
        ? palette.todayRing
        : palette.textPrimary;
    ctx.font = `800 24px ${fontFamily}`;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'top';
    ctx.fillText(String(cell.dayNumber), x + 12, y + 10);

    // Top-right indicator dots
    if (cell.isHoliday) {
      ctx.beginPath();
      ctx.arc(x + cellW - 14, y + 20, 5, 0, Math.PI * 2);
      ctx.fillStyle = palette.holidayAccent;
      ctx.fill();
    } else if (cell.isVacation) {
      ctx.beginPath();
      ctx.arc(x + cellW - 14, y + 20, 5, 0, Math.PI * 2);
      ctx.fillStyle = '#f59e0b';
      ctx.fill();
    }

    // Shift pill
    const pillMargin = 10;
    const pillW = cellW - pillMargin * 2;
    const pillH = Math.min(44, cellH * 0.4);
    const pillX = x + pillMargin;
    const pillY = y + cellH - pillH - 12;
    const accent = cell.color || (cell.isRest ? '#10b981' : '#3b82f6');

    drawRoundedRect(ctx, pillX, pillY, pillW, pillH, 11);
    ctx.fillStyle = cell.isRest ? hexToRgba(accent, isDark ? 0.24 : 0.16) : accent;
    ctx.fill();

    ctx.fillStyle = cell.isRest ? accent : '#ffffff';
    ctx.font = `700 18px ${fontFamily}`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(shortenShiftLabel(cell.label), pillX + pillW / 2, pillY + pillH / 2 + 1, pillW - 10);

    ctx.restore();
  }

  // Footer summary cards
  const summaryTop = padY + (height - padY * 2) - footerHeight + 28;
  const statGap = 16;
  const statW = (innerW - statGap * 3) / 4;
  const statH = 92;

  const stats = [
    { label: 'Çalışma', value: opts.summary.workDays, color: '#3b82f6' },
    { label: 'Off', value: opts.summary.restDays, color: '#10b981' },
    { label: 'İzin', value: opts.summary.leaveDays, color: '#f59e0b' },
    { label: 'Resmi Tatil', value: opts.summary.holidayDays, color: '#e11d48' },
  ];

  for (let i = 0; i < stats.length; i++) {
    const st = stats[i];
    const sx = innerX + i * (statW + statGap);
    drawRoundedRect(ctx, sx, summaryTop, statW, statH, 18);
    ctx.fillStyle = hexToRgba(st.color, isDark ? 0.14 : 0.08);
    ctx.fill();
    ctx.lineWidth = 1.5;
    ctx.strokeStyle = hexToRgba(st.color, 0.28);
    ctx.stroke();

    ctx.fillStyle = st.color;
    ctx.font = `800 30px ${fontFamily}`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'top';
    ctx.fillText(String(st.value), sx + statW / 2, summaryTop + 16);

    ctx.fillStyle = palette.textSecondary;
    ctx.font = `600 17px ${fontFamily}`;
    ctx.fillText(st.label, sx + statW / 2, summaryTop + 54);
  }

  // Watermark
  ctx.fillStyle = palette.textMuted;
  ctx.font = `600 16px ${fontFamily}`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'bottom';
  ctx.fillText('Shift Assist ile oluşturuldu', width / 2, padY + (height - padY * 2) - 24);

  const dataUrl = canvas.toDataURL('image/png');
  const commaIdx = dataUrl.indexOf(',');
  const base64 = commaIdx >= 0 ? dataUrl.slice(commaIdx + 1) : dataUrl;
  const slug = slugifyTurkish(opts.monthTitle) || 'takvim';

  return {
    base64,
    dataUrl,
    filename: `vardiya-${slug}.png`,
  };
}

function formatDateTr(dateStr: string): string {
  const match = dateStr.trim().match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!match) return dateStr;
  return `${match[3]}.${match[2]}.${match[1]}`;
}

export async function shareLeaveSummaryText(opts: {
  title?: string;
  startDateStr: string;
  endDateStr: string;
  daysSpent: number;
  totalVacationDays?: number;
  notes?: string;
}): Promise<'share' | 'clipboard'> {
  const header = opts.title ? `📅 İzin Planı: ${opts.title}` : '📅 İzin Planı';
  const startTr = formatDateTr(opts.startDateStr);
  const endTr = formatDateTr(opts.endDateStr);
  const dateLine =
    startTr === endTr ? `🗓️ Tarih: ${startTr}` : `🗓️ Tarih: ${startTr} - ${endTr}`;
  const daysLine =
    opts.totalVacationDays !== undefined
      ? `⏳ Kullanılan İzin: ${opts.daysSpent} gün (Toplam: ${opts.totalVacationDays} gün)`
      : `⏳ Kullanılan İzin: ${opts.daysSpent} gün`;

  const lines = [header, dateLine, daysLine];
  if (opts.notes && opts.notes.trim()) {
    lines.push(`📝 Not: ${opts.notes.trim()}`);
  }
  lines.push('');
  lines.push('Shift Assist ile paylaşıldı');
  const text = lines.join('\n');

  if (typeof navigator !== 'undefined' && typeof navigator.share === 'function') {
    try {
      await navigator.share({
        title: opts.title || 'İzin Planı',
        text,
      });
      return 'share';
    } catch (err) {
      if (err && typeof err === 'object' && 'name' in err && err.name === 'AbortError') {
        return 'share';
      }
    }
  }

  if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
    await navigator.clipboard.writeText(text);
  }
  return 'clipboard';
}
