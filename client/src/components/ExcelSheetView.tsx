import React, { useState, useEffect, useMemo, useCallback, useRef } from 'react';
import axios from 'axios';
import toast from 'react-hot-toast';
import { format } from 'date-fns';
import {
  FileSpreadsheet,
  Plus,
  Trash2,
  RefreshCw,
  Download,
  Copy,
  ExternalLink,
  X,
  PanelBottom,
  Maximize2,
  ClipboardPaste,
  Search,
  Filter,
  Calculator,
  Users,
  Calendar,
  ArrowUpDown,
  BarChart3,
  ArrowRight,
} from 'lucide-react';
import { useCollaboration } from '../context/CollaborationContext';

const API_URL = import.meta.env.VITE_API_URL || 'http://localhost:5000';

export interface SheetConfig {
  pricePerImage: number;
  defaultImagesPerTask: number;
  deductionPercent: number;
  includedListIds: string[];
  excludedListIds?: string[];
  hasConfiguredLists?: boolean;
  numericOnly: boolean;
  autoSyncBoard: boolean;
  customDates?: string[];
}

export interface SheetRow {
  id: string;
  taskCode: string;
  worker: string;
  sourceListId?: string | null;
  sourceListTitle?: string;
  sourceTaskId?: string | null;
  date: string;
  images: number;
  pricePerImage?: number | null;
  note: string;
  paid?: boolean;
}

export interface ProjectSheet {
  id: string;
  projectId: string;
  name: string;
  config: SheetConfig;
  rows: SheetRow[];
  createdAt?: string;
  updatedAt?: string;
}

interface BoardTaskItem {
  id: string;
  content: string;
  createdAt?: string;
  updatedAt?: string;
  activities?: Array<{
    id: string;
    content: string;
    createdAt: string;
  }>;
}

interface BoardList {
  id: string;
  title: string;
  tasks?: BoardTaskItem[];
}

interface ExcelSheetViewProps {
  projectId: string;
  projectName: string;
  lists: BoardList[];
  mode: 'overlay' | 'dock' | 'page';
  initialDay?: string | null;
  onChangeMode?: (nextMode: 'overlay' | 'dock') => void;
  onClose?: () => void;
  onBackToBoard?: () => void;
}

const DEFAULT_CONFIG: SheetConfig = {
  pricePerImage: 1000,
  defaultImagesPerTask: 10,
  deductionPercent: 10,
  includedListIds: [],
  excludedListIds: [],
  hasConfiguredLists: false,
  numericOnly: true,
  autoSyncBoard: true,
  customDates: [],
};

const VI_WEEKDAYS = ['Chủ Nhật', 'Thứ Hai', 'Thứ Ba', 'Thứ Tư', 'Thứ Năm', 'Thứ Sáu', 'Thứ Bảy'];

function formatVnd(amount: number): string {
  return Math.round(amount).toLocaleString('vi-VN') + ' đ';
}

function formatNumber(n: number): string {
  return Math.round(n).toLocaleString('vi-VN');
}

function extractWorkerName(listTitle: string): string {
  return listTitle
    .replace(
      /(?:^|[\s\-–—:|()])(?:đã\s*xong|đang\s*làm|hoàn\s*thành|cần\s*làm|chờ\s*duyệt|kiểm\s*tra|xong|done|doing|todo|to\s*do|in\s*progress|completed|review)(?=$|[\s\-–—:|()])/gi,
      ' '
    )
    .replace(/[-–—:|()]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function isDoneListTitle(title: string): boolean {
  return /xong|done|hoàn\s*thành|complete/i.test(title);
}

function isNumericTask(content: string): boolean {
  return /^#?\d+$/.test(content.trim());
}

function inferImageCount(content: string, defaultImages: number): number {
  const trimmed = content.trim();
  if (isNumericTask(trimmed)) return defaultImages;
  const match = trimmed.match(/(?:ảnh|anh|img|pic)\s*[:=]?\s*(\d+)/i);
  if (match) return Math.max(0, parseInt(match[1], 10) || 0);
  return 0;
}

function getDefaultIncludedListIds(lists: BoardList[]): string[] {
  const doneLists = lists.filter((l) => isDoneListTitle(l.title));
  if (doneLists.length > 0) return doneLists.map((l) => l.id);
  return lists.map((l) => l.id);
}

function safeFormatDate(dateStr?: string): string {
  if (!dateStr) return format(new Date(), 'dd/MM/yyyy');
  const d = new Date(dateStr);
  if (Number.isNaN(d.getTime())) return format(new Date(), 'dd/MM/yyyy');
  return format(d, 'dd/MM/yyyy');
}

function getTaskRealDate(task: BoardTaskItem, listTitle: string): string {
  const activities = task.activities || [];
  if (activities.length > 0) {
    const moveToThisList = activities.find(
      (a) => a.content && a.content.includes(`Đã di chuyển thẻ sang: ${listTitle}`)
    );
    if (moveToThisList?.createdAt) {
      return safeFormatDate(moveToThisList.createdAt);
    }
    if (activities[0]?.createdAt) {
      return safeFormatDate(activities[0].createdAt);
    }
  }
  return safeFormatDate(task.updatedAt || task.createdAt);
}

function normalizeDateLabel(dateStr?: string): string {
  const trimmed = (dateStr || '').trim();
  return trimmed || 'Chưa ghi ngày';
}

function parseDateToObj(dateStr?: string): Date | null {
  const trimmed = (dateStr || '').trim();
  if (!trimmed) return null;
  const dmy = trimmed.match(/^(\d{1,2})[\/\-](\d{1,2})[\/\-](\d{4})$/);
  if (dmy) {
    const day = parseInt(dmy[1], 10);
    const month = parseInt(dmy[2], 10) - 1;
    const year = parseInt(dmy[3], 10);
    const d = new Date(year, month, day);
    if (!Number.isNaN(d.getTime()) && d.getFullYear() === year && d.getMonth() === month && d.getDate() === day) {
      return d;
    }
  }
  const ymd = trimmed.match(/^(\d{4})[\/\-](\d{1,2})[\/\-](\d{1,2})$/);
  if (ymd) {
    const year = parseInt(ymd[1], 10);
    const month = parseInt(ymd[2], 10) - 1;
    const day = parseInt(ymd[3], 10);
    const d = new Date(year, month, day);
    if (!Number.isNaN(d.getTime())) return d;
  }
  return null;
}

function parseDateToSortKey(dateStr?: string): number {
  const d = parseDateToObj(dateStr);
  if (!d) return 0;
  return d.getFullYear() * 10000 + (d.getMonth() + 1) * 100 + d.getDate();
}

function getWeekdayLabel(dateLabel: string): string {
  const d = parseDateToObj(dateLabel);
  if (!d) return '';
  return VI_WEEKDAYS[d.getDay()];
}

function formatDateHeading(dateLabel: string): string {
  const wd = getWeekdayLabel(dateLabel);
  return wd ? `${wd}, ${dateLabel}` : dateLabel;
}

function isoToDdmmyyyy(iso: string): string {
  const m = iso.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!m) return format(new Date(), 'dd/MM/yyyy');
  return `${m[3]}/${m[2]}/${m[1]}`;
}

function ddmmyyyyToIso(dateLabel: string): string {
  const d = parseDateToObj(dateLabel);
  if (!d) return format(new Date(), 'yyyy-MM-dd');
  return format(d, 'yyyy-MM-dd');
}

function normalizeConfig(raw: any, lists: BoardList[]): SheetConfig {
  const excludedSet = new Set<string>(Array.isArray(raw?.excludedListIds) ? raw.excludedListIds : []);
  const hasConfigured = Boolean(raw?.hasConfiguredLists);
  let included: string[];

  if (Array.isArray(raw?.includedListIds) && (raw.includedListIds.length > 0 || hasConfigured)) {
    included = [...raw.includedListIds];
    // Automatically include any newly created "đã xong" lists unless user explicitly unchecked them
    for (const l of lists) {
      if (isDoneListTitle(l.title) && !included.includes(l.id) && !excludedSet.has(l.id)) {
        included.push(l.id);
      }
    }
  } else {
    included = getDefaultIncludedListIds(lists);
  }

  return {
    pricePerImage: typeof raw?.pricePerImage === 'number' && raw.pricePerImage >= 0 ? raw.pricePerImage : 1000,
    defaultImagesPerTask:
      typeof raw?.defaultImagesPerTask === 'number' && raw.defaultImagesPerTask >= 0 ? raw.defaultImagesPerTask : 10,
    deductionPercent:
      typeof raw?.deductionPercent === 'number' && raw.deductionPercent >= 0 && raw.deductionPercent <= 100
        ? raw.deductionPercent
        : 10,
    includedListIds: included,
    excludedListIds: Array.from(excludedSet),
    hasConfiguredLists: hasConfigured || included.length > 0,
    numericOnly: raw?.numericOnly !== undefined ? Boolean(raw.numericOnly) : true,
    autoSyncBoard: raw?.autoSyncBoard !== undefined ? Boolean(raw.autoSyncBoard) : true,
    customDates: Array.isArray(raw?.customDates)
      ? Array.from(new Set(raw.customDates.filter((d: unknown): d is string => typeof d === 'string' && d.trim().length > 0)))
      : [],
  };
}

function syncRowsWithBoard(
  existingRows: SheetRow[],
  lists: BoardList[],
  config: SheetConfig
): SheetRow[] {
  const includedSet = new Set(config.includedListIds);
  const existingByTaskId = new Map<string, SheetRow>();
  const manualRows: SheetRow[] = [];

  for (const row of existingRows) {
    if (row.sourceTaskId) {
      existingByTaskId.set(row.sourceTaskId, row);
    } else {
      manualRows.push(row);
    }
  }

  const syncedRows: SheetRow[] = [];
  for (const list of lists) {
    if (!includedSet.has(list.id)) continue;
    const workerFromList = extractWorkerName(list.title);

    for (const task of list.tasks || []) {
      const content = (task.content || '').trim();
      if (!content) continue;
      if (config.numericOnly && !isNumericTask(content)) continue;

      const prev = existingByTaskId.get(task.id);
      if (prev) {
        const prevListWorker = prev.sourceListTitle ? extractWorkerName(prev.sourceListTitle) : '';
        const shouldUpdateWorker = !prev.worker || prev.worker === prevListWorker;
        syncedRows.push({
          ...prev,
          taskCode: content,
          sourceListId: list.id,
          sourceListTitle: list.title,
          worker: shouldUpdateWorker ? workerFromList : prev.worker,
        });
      } else {
        syncedRows.push({
          id: `row-task-${task.id}`,
          taskCode: content,
          worker: workerFromList,
          sourceListId: list.id,
          sourceListTitle: list.title,
          sourceTaskId: task.id,
          date: getTaskRealDate(task, list.title),
          images: inferImageCount(content, config.defaultImagesPerTask),
          pricePerImage: null,
          note: '',
          paid: false,
        });
      }
    }
  }

  return [...syncedRows, ...manualRows];
}

interface DateCellInputProps {
  value: string;
  cellKey: string;
  onCommit: (nextDate: string) => void;
  onKeyDown: (e: React.KeyboardEvent<HTMLInputElement>) => void;
}

const DateCellInput: React.FC<DateCellInputProps> = ({ value, cellKey, onCommit, onKeyDown }) => {
  const [draft, setDraft] = useState(value);

  useEffect(() => {
    setDraft(value);
  }, [value]);

  const commitIfChanged = () => {
    const trimmed = draft.trim();
    if (!trimmed) {
      setDraft(value);
      return;
    }
    // Accept yyyy-MM-dd or dd/MM/yyyy and normalize cleanly
    const normalized = /^\d{4}-\d{2}-\d{2}$/.test(trimmed) ? isoToDdmmyyyy(trimmed) : trimmed;
    if (normalized !== value) {
      onCommit(normalized);
    } else {
      setDraft(value);
    }
  };

  return (
    <div style={{ display: 'flex', alignItems: 'center', position: 'relative' }}>
      <input
        data-sheet-cell={cellKey}
        className="excel-input excel-input-center"
        style={{ paddingRight: '24px' }}
        value={draft}
        placeholder="dd/MM/yyyy"
        onChange={(e) => setDraft(e.target.value)}
        onBlur={commitIfChanged}
        onKeyDown={(e) => {
          if (e.key === 'Enter') {
            commitIfChanged();
          }
          onKeyDown(e);
        }}
      />
      <input
        type="date"
        value={ddmmyyyyToIso(value)}
        onChange={(e) => {
          if (e.target.value) {
            const next = isoToDdmmyyyy(e.target.value);
            setDraft(next);
            onCommit(next);
          }
        }}
        title="Chọn ngày từ lịch"
        style={{
          position: 'absolute',
          right: '4px',
          width: '18px',
          height: '18px',
          opacity: 0.65,
          cursor: 'pointer',
          border: 'none',
          background: 'transparent',
          colorScheme: 'dark',
        }}
      />
    </div>
  );
};

export const ExcelSheetView: React.FC<ExcelSheetViewProps> = ({
  projectId,
  projectName,
  lists,
  mode,
  initialDay = null,
  onChangeMode,
  onClose,
  onBackToBoard,
}) => {
  const { subscribeBoardUpdate, mySocketId } = useCollaboration();

  const [workbook, setWorkbook] = useState<ProjectSheet | null>(() => {
    try {
      const cached = localStorage.getItem(`cachedWorkbook_${projectId}`);
      if (cached) return JSON.parse(cached);
      const legacy = localStorage.getItem(`cachedSheets_${projectId}`);
      if (legacy) {
        const parsed = JSON.parse(legacy);
        if (Array.isArray(parsed) && parsed.length > 0) return parsed[0];
      }
    } catch {
      // ignore
    }
    return null;
  });

  // 'SUMMARY' = master overview tab across all days; otherwise a specific date string like '09/12/2026'
  const [activeTab, setActiveTab] = useState<string>(initialDay || '');
  const [summaryMode, setSummaryMode] = useState<'byDay' | 'allRows'>('byDay');
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [loadedVersion, setLoadedVersion] = useState(0);

  // Filters & popovers
  const [searchQuery, setSearchQuery] = useState('');
  const [workerFilter, setWorkerFilter] = useState<string>('ALL');
  const [dateSortOrder, setDateSortOrder] = useState<'desc' | 'asc'>('desc');
  const [showListPicker, setShowListPicker] = useState(false);
  const [showPasteBox, setShowPasteBox] = useState(false);
  const [pasteText, setPasteText] = useState('');
  const [pasteWorker, setPasteWorker] = useState('');
  const [pasteDateIso, setPasteDateIso] = useState(() => format(new Date(), 'yyyy-MM-dd'));
  const [showAddDayPicker, setShowAddDayPicker] = useState(false);
  const [newDayIso, setNewDayIso] = useState(() => format(new Date(), 'yyyy-MM-dd'));

  const saveTimerRef = useRef<number | null>(null);
  const listsRef = useRef<BoardList[]>(lists);
  listsRef.current = lists;

  const listsSignature = useMemo(
    () =>
      lists
        .map((l) => `${l.id}:${l.title}:${(l.tasks || []).map((t) => `${t.id}=${t.content}@${t.updatedAt || ''}`).join(',')}`)
        .join('|'),
    [lists]
  );

  const cacheWorkbook = useCallback(
    (sheet: ProjectSheet) => {
      try {
        localStorage.setItem(`cachedWorkbook_${projectId}`, JSON.stringify(sheet));
      } catch {
        // ignore quota errors
      }
    },
    [projectId]
  );

  const persistWorkbookNow = useCallback(
    async (sheet: ProjectSheet) => {
      if (!sheet.id || sheet.id.startsWith('local-')) return;
      try {
        setSaving(true);
        const token = localStorage.getItem('token');
        await axios.put(
          `${API_URL}/api/board/project/${projectId}/sheets/${sheet.id}`,
          {
            name: sheet.name,
            config: sheet.config,
            rows: sheet.rows,
          },
          { headers: { Authorization: `Bearer ${token}` } }
        );
      } catch (err) {
        console.error('Lỗi lưu bảng tính:', err);
      } finally {
        setSaving(false);
      }
    },
    [projectId]
  );

  const scheduleSave = useCallback(
    (sheet: ProjectSheet) => {
      if (saveTimerRef.current !== null) {
        window.clearTimeout(saveTimerRef.current);
      }
      saveTimerRef.current = window.setTimeout(() => {
        persistWorkbookNow(sheet);
      }, 400);
    },
    [persistWorkbookNow]
  );

  // Load workbook from DB (and immediately sync with current Kanban board lists!)
  const loadWorkbook = useCallback(async () => {
    if (!projectId) return;
    try {
      setLoading(true);
      const token = localStorage.getItem('token');
      const currentLists = listsRef.current;
      const res = await axios.get(`${API_URL}/api/board/project/${projectId}/sheets`, {
        headers: { Authorization: `Bearer ${token}` },
      });

      const fetchedList: any[] = Array.isArray(res.data) ? res.data : [];

      if (fetchedList.length === 0) {
        const config = normalizeConfig(DEFAULT_CONFIG, currentLists);
        const rows = syncRowsWithBoard([], currentLists, config);
        const createRes = await axios.post(
          `${API_URL}/api/board/project/${projectId}/sheets`,
          { name: 'Bảng lương ảnh', config, rows },
          { headers: { Authorization: `Bearer ${token}` } }
        );
        const created: ProjectSheet = {
          ...createRes.data,
          config: normalizeConfig(createRes.data.config, currentLists),
          rows: Array.isArray(createRes.data.rows) ? createRes.data.rows : [],
        };
        setWorkbook(created);
        cacheWorkbook(created);
      } else {
        // Merge primary workbook (if user previously created multiple sheets, preserve primary cleanly)
        const primary = fetchedList[0];
        const config = normalizeConfig(primary.config, currentLists);
        let rows: SheetRow[] = Array.isArray(primary.rows) ? primary.rows : [];
        let changed = false;

        if (config.autoSyncBoard && currentLists.length > 0) {
          const synced = syncRowsWithBoard(rows, currentLists, config);
          if (JSON.stringify(synced) !== JSON.stringify(rows)) {
            rows = synced;
            changed = true;
          }
        }

        const merged: ProjectSheet = {
          ...primary,
          config,
          rows,
        };
        setWorkbook(merged);
        cacheWorkbook(merged);
        if (changed) {
          scheduleSave(merged);
        }
      }
      setLoadedVersion((v) => v + 1);
    } catch (err) {
      console.error('Failed to load workbook:', err);
      const currentLists = listsRef.current;
      const config = normalizeConfig(DEFAULT_CONFIG, currentLists);
      const rows = syncRowsWithBoard([], currentLists, config);
      const fallback: ProjectSheet = {
        id: `local-${projectId}`,
        projectId,
        name: 'Bảng lương ảnh',
        config,
        rows,
      };
      setWorkbook((prev) => prev || fallback);
      setLoadedVersion((v) => v + 1);
    } finally {
      setLoading(false);
    }
  }, [projectId, cacheWorkbook, scheduleSave]);

  useEffect(() => {
    loadWorkbook();
  }, [loadWorkbook]);

  // Listen for realtime sheet updates from other tabs or other users
  useEffect(() => {
    return subscribeBoardUpdate((event) => {
      if (event.projectId !== projectId) return;
      if (event.actorSocketId && event.actorSocketId === mySocketId) return;

      if ((event.type === 'sheet:updated' || event.type === 'sheet:created') && event.payload) {
        const incoming: ProjectSheet = {
          ...event.payload,
          config: normalizeConfig(event.payload.config, listsRef.current),
          rows: Array.isArray(event.payload.rows) ? event.payload.rows : [],
        };
        setWorkbook((prev) => {
          if (prev && prev.id !== incoming.id && !prev.id.startsWith('local-')) {
            return prev;
          }
          cacheWorkbook(incoming);
          return incoming;
        });
      }
    });
  }, [subscribeBoardUpdate, projectId, mySocketId, cacheWorkbook]);

  const updateWorkbook = useCallback(
    (updater: (sheet: ProjectSheet) => ProjectSheet, persist = true) => {
      setWorkbook((prev) => {
        if (!prev) return prev;
        const updated = updater(prev);
        cacheWorkbook(updated);
        if (persist) {
          scheduleSave(updated);
        }
        return updated;
      });
    },
    [cacheWorkbook, scheduleSave]
  );

  // Automatic LIVE synchronization whenever Kanban Board changes OR workbook finishes loading!
  useEffect(() => {
    if (loadedVersion === 0 || lists.length === 0) return;
    setWorkbook((prev) => {
      if (!prev || !prev.config.autoSyncBoard) return prev;
      const nextConfig = normalizeConfig(prev.config, lists);
      const nextRows = syncRowsWithBoard(prev.rows, lists, nextConfig);
      const sameConfig = JSON.stringify(nextConfig) === JSON.stringify(prev.config);
      const sameRows = JSON.stringify(nextRows) === JSON.stringify(prev.rows);
      if (sameConfig && sameRows) return prev;

      const updated: ProjectSheet = { ...prev, config: nextConfig, rows: nextRows };
      cacheWorkbook(updated);
      scheduleSave(updated);
      return updated;
    });
  }, [listsSignature, loadedVersion, lists, cacheWorkbook, scheduleSave]);

  const config = workbook?.config || DEFAULT_CONFIG;
  const allRows = workbook?.rows || [];

  // Build per-day sheet tabs list (every day with tasks + custom created day tabs)
  const daySheets = useMemo(() => {
    const map = new Map<
      string,
      {
        dateLabel: string;
        sortKey: number;
        rows: SheetRow[];
        tasks: number;
        images: number;
        gross: number;
        deduction: number;
        net: number;
        paidNet: number;
        allPaid: boolean;
        workerBreakdown: Array<{ worker: string; tasks: number; images: number; gross: number; net: number }>;
      }
    >();

    const ensureDay = (dateLabel: string) => {
      let item = map.get(dateLabel);
      if (!item) {
        item = {
          dateLabel,
          sortKey: parseDateToSortKey(dateLabel),
          rows: [],
          tasks: 0,
          images: 0,
          gross: 0,
          deduction: 0,
          net: 0,
          paidNet: 0,
          allPaid: false,
          workerBreakdown: [],
        };
        map.set(dateLabel, item);
      }
      return item;
    };

    for (const d of config.customDates || []) {
      ensureDay(normalizeDateLabel(d));
    }

    for (const row of allRows) {
      const label = normalizeDateLabel(row.date);
      ensureDay(label).rows.push(row);
    }

    // Ensure at least today exists as a tab if workbook is completely empty
    if (map.size === 0) {
      ensureDay(format(new Date(), 'dd/MM/yyyy'));
    }

    return Array.from(map.values())
      .map((day) => {
        const perWorker = new Map<string, { worker: string; tasks: number; images: number; gross: number }>();
        let images = 0;
        let gross = 0;
        let paidNet = 0;
        let allPaid = day.rows.length > 0;

        for (const r of day.rows) {
          const imgs = Math.max(0, Number(r.images) || 0);
          const unitPrice = r.pricePerImage ?? config.pricePerImage;
          const rowGross = imgs * unitPrice;
          const rowDed = Math.round(rowGross * (config.deductionPercent / 100));
          const rowNet = rowGross - rowDed;

          images += imgs;
          gross += rowGross;
          if (r.paid) paidNet += rowNet;
          else allPaid = false;

          const wName = r.worker.trim() || 'Chưa gán';
          const wCur = perWorker.get(wName) || { worker: wName, tasks: 0, images: 0, gross: 0 };
          wCur.tasks += 1;
          wCur.images += imgs;
          wCur.gross += rowGross;
          perWorker.set(wName, wCur);
        }

        const deduction = Math.round(gross * (config.deductionPercent / 100));
        const net = gross - deduction;
        const workerBreakdown = Array.from(perWorker.values()).map((w) => {
          const wDed = Math.round(w.gross * (config.deductionPercent / 100));
          return { ...w, net: w.gross - wDed };
        });

        return {
          ...day,
          tasks: day.rows.length,
          images,
          gross,
          deduction,
          net,
          paidNet,
          allPaid,
          workerBreakdown,
        };
      })
      .sort((a, b) => (dateSortOrder === 'desc' ? b.sortKey - a.sortKey : a.sortKey - b.sortKey));
  }, [allRows, config.customDates, config.pricePerImage, config.deductionPercent, dateSortOrder]);

  // Keep activeTab valid (default to most recent day sheet on open!)
  useEffect(() => {
    if (activeTab === 'SUMMARY') return;
    if (activeTab && daySheets.some((d) => d.dateLabel === activeTab)) return;
    if (daySheets.length > 0) {
      setActiveTab(daySheets[0].dateLabel);
    }
  }, [activeTab, daySheets]);

  // Keep bulk paste date synced with currently open day sheet
  useEffect(() => {
    if (activeTab && activeTab !== 'SUMMARY' && activeTab !== 'Chưa ghi ngày') {
      setPasteDateIso(ddmmyyyyToIso(activeTab));
    }
  }, [activeTab]);

  const isSummaryTab = activeTab === 'SUMMARY';
  const currentDaySheet = useMemo(
    () => (!isSummaryTab ? daySheets.find((d) => d.dateLabel === activeTab) || daySheets[0] || null : null),
    [isSummaryTab, daySheets, activeTab]
  );

  // Rows scoped to active tab (either single day's sheet OR all days in SUMMARY)
  const tabBaseRows = useMemo(() => {
    if (isSummaryTab) {
      return [...allRows].sort((a, b) => {
        const ka = parseDateToSortKey(a.date);
        const kb = parseDateToSortKey(b.date);
        return dateSortOrder === 'desc' ? kb - ka : ka - kb;
      });
    }
    return currentDaySheet?.rows || [];
  }, [isSummaryTab, allRows, currentDaySheet, dateSortOrder]);

  // Worker breakdown for the active sheet tab
  const workerSummaries = useMemo(() => {
    const map = new Map<
      string,
      { worker: string; key: string; tasks: number; images: number; gross: number; deduction: number; net: number }
    >();
    for (const row of tabBaseRows) {
      const label = row.worker.trim() || 'Chưa gán';
      const key = row.worker.trim() || 'UNASSIGNED';
      const unitPrice = row.pricePerImage ?? config.pricePerImage;
      const imgs = Math.max(0, Number(row.images) || 0);
      const gross = imgs * unitPrice;

      const cur = map.get(key) || { worker: label, key, tasks: 0, images: 0, gross: 0, deduction: 0, net: 0 };
      cur.tasks += 1;
      cur.images += imgs;
      cur.gross += gross;
      map.set(key, cur);
    }
    return Array.from(map.values()).map((item) => {
      const deduction = Math.round(item.gross * (config.deductionPercent / 100));
      return { ...item, deduction, net: item.gross - deduction };
    });
  }, [tabBaseRows, config.pricePerImage, config.deductionPercent]);

  // Filtered rows inside active tab
  const filteredRows = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return tabBaseRows.filter((row) => {
      if (workerFilter === 'UNASSIGNED' && row.worker.trim() !== '') return false;
      if (workerFilter !== 'ALL' && workerFilter !== 'UNASSIGNED' && row.worker.trim() !== workerFilter) return false;
      if (!q) return true;
      return (
        row.taskCode.toLowerCase().includes(q) ||
        row.worker.toLowerCase().includes(q) ||
        (row.sourceListTitle || '').toLowerCase().includes(q) ||
        row.note.toLowerCase().includes(q) ||
        row.date.toLowerCase().includes(q)
      );
    });
  }, [tabBaseRows, workerFilter, searchQuery]);

  // Filtered day summaries for SUMMARY tab (respecting workerFilter & searchQuery)
  const filteredDaySummaries = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return daySheets
      .map((day) => {
        const rows = day.rows.filter((row) => {
          if (workerFilter === 'UNASSIGNED' && row.worker.trim() !== '') return false;
          if (workerFilter !== 'ALL' && workerFilter !== 'UNASSIGNED' && row.worker.trim() !== workerFilter) return false;
          if (!q) return true;
          return (
            day.dateLabel.toLowerCase().includes(q) ||
            row.taskCode.toLowerCase().includes(q) ||
            row.worker.toLowerCase().includes(q) ||
            row.note.toLowerCase().includes(q)
          );
        });
        let images = 0;
        let gross = 0;
        let paidNet = 0;
        let allPaid = rows.length > 0;
        const perWorker = new Map<string, { worker: string; tasks: number; gross: number }>();

        for (const r of rows) {
          const imgs = Math.max(0, Number(r.images) || 0);
          const unitPrice = r.pricePerImage ?? config.pricePerImage;
          const rg = imgs * unitPrice;
          const rd = Math.round(rg * (config.deductionPercent / 100));
          images += imgs;
          gross += rg;
          if (r.paid) paidNet += rg - rd;
          else allPaid = false;

          const wn = r.worker.trim() || 'Chưa gán';
          const wc = perWorker.get(wn) || { worker: wn, tasks: 0, gross: 0 };
          wc.tasks += 1;
          wc.gross += rg;
          perWorker.set(wn, wc);
        }
        const deduction = Math.round(gross * (config.deductionPercent / 100));
        const net = gross - deduction;
        const workerBreakdown = Array.from(perWorker.values()).map((w) => ({
          worker: w.worker,
          tasks: w.tasks,
          net: w.gross - Math.round(w.gross * (config.deductionPercent / 100)),
        }));

        return {
          ...day,
          rows,
          tasks: rows.length,
          images,
          gross,
          deduction,
          net,
          paidNet,
          allPaid,
          workerBreakdown,
        };
      })
      .filter((d) => d.tasks > 0 || (workerFilter === 'ALL' && !q));
  }, [daySheets, workerFilter, searchQuery, config.pricePerImage, config.deductionPercent]);

  // Totals for active tab KPI cards
  const totals = useMemo(() => {
    let tasks = 0;
    let images = 0;
    let gross = 0;
    let paidNet = 0;
    for (const row of filteredRows) {
      const imgs = Math.max(0, Number(row.images) || 0);
      const unitPrice = row.pricePerImage ?? config.pricePerImage;
      const rowGross = imgs * unitPrice;
      const rowDeduction = Math.round(rowGross * (config.deductionPercent / 100));
      const rowNet = rowGross - rowDeduction;
      tasks += 1;
      images += imgs;
      gross += rowGross;
      if (row.paid) paidNet += rowNet;
    }
    const deduction = Math.round(gross * (config.deductionPercent / 100));
    const net = gross - deduction;
    return { tasks, images, gross, deduction, net, paidNet, unpaidNet: net - paidNet };
  }, [filteredRows, config.pricePerImage, config.deductionPercent]);

  // Actions
  const handleManualSyncBoard = () => {
    if (!workbook) return;
    const nextConfig = normalizeConfig(workbook.config, lists);
    const nextRows = syncRowsWithBoard(workbook.rows, lists, nextConfig);
    updateWorkbook((s) => ({ ...s, config: nextConfig, rows: nextRows }), true);
    toast.success(`Đã đồng bộ ${nextRows.length} task từ Board vào các bảng ngày!`);
  };

  const handleToggleIncludedList = (listId: string) => {
    if (!workbook) return;
    const current = workbook.config.includedListIds || [];
    const excluded = new Set(workbook.config.excludedListIds || []);
    let nextIds: string[];
    if (current.includes(listId)) {
      nextIds = current.filter((id) => id !== listId);
      excluded.add(listId);
    } else {
      nextIds = [...current, listId];
      excluded.delete(listId);
    }
    const nextConfig: SheetConfig = {
      ...workbook.config,
      includedListIds: nextIds,
      excludedListIds: Array.from(excluded),
      hasConfiguredLists: true,
    };
    const nextRows = syncRowsWithBoard(workbook.rows, lists, nextConfig);
    updateWorkbook((s) => ({ ...s, config: nextConfig, rows: nextRows }), true);
  };

  const handleUpdateConfig = (patch: Partial<SheetConfig>, resync = false) => {
    if (!workbook) return;
    const nextConfig: SheetConfig = { ...workbook.config, ...patch };
    const nextRows = resync ? syncRowsWithBoard(workbook.rows, lists, nextConfig) : workbook.rows;
    updateWorkbook((s) => ({ ...s, config: nextConfig, rows: nextRows }), true);
  };

  const handleUpdateCell = (rowId: string, patch: Partial<SheetRow>) => {
    const targetRow = workbook?.rows.find((r) => r.id === rowId);
    updateWorkbook(
      (s) => ({
        ...s,
        rows: s.rows.map((r) => (r.id === rowId ? { ...r, ...patch } : r)),
      }),
      true
    );

    // If user manually changed the date of a synced task, also update the task's date on the Board!
    if (patch.date && targetRow?.sourceTaskId) {
      const token = localStorage.getItem('token');
      axios
        .put(
          `${API_URL}/api/board/task/${targetRow.sourceTaskId}/date`,
          { date: patch.date },
          { headers: { Authorization: `Bearer ${token}` } }
        )
        .catch((err) => console.error('Sync task date failed:', err));
    }
  };

  const handleAddEmptyRow = (customDate?: string) => {
    if (!workbook) return;
    const targetDate =
      customDate ||
      (!isSummaryTab && activeTab && activeTab !== 'Chưa ghi ngày'
        ? activeTab
        : format(new Date(), 'dd/MM/yyyy'));
    const newRow: SheetRow = {
      id: `row-manual-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      taskCode: '',
      worker: workerFilter !== 'ALL' && workerFilter !== 'UNASSIGNED' ? workerFilter : '',
      sourceListId: null,
      sourceListTitle: 'Nhập tay',
      sourceTaskId: null,
      date: targetDate,
      images: workbook.config.defaultImagesPerTask,
      pricePerImage: null,
      note: '',
      paid: false,
    };
    updateWorkbook((s) => ({ ...s, rows: [...s.rows, newRow] }), true);
    setActiveTab(targetDate);
  };

  const handleCreateDayTab = (isoDate: string) => {
    if (!workbook) return;
    const label = isoToDdmmyyyy(isoDate);
    const existingDates = workbook.config.customDates || [];
    if (!existingDates.includes(label)) {
      updateWorkbook(
        (s) => ({
          ...s,
          config: {
            ...s.config,
            customDates: [...existingDates, label],
          },
        }),
        true
      );
    }
    setActiveTab(label);
    setShowAddDayPicker(false);
    toast.success(`Đã mở bảng ngày ${label}`);
  };

  const handleDeleteDayTab = (dateLabel: string) => {
    if (!workbook) return;
    const targetDay = daySheets.find((d) => d.dateLabel === dateLabel);
    const manualCount = (targetDay?.rows || []).filter((r) => !r.sourceTaskId).length;
    const syncedCount = (targetDay?.rows || []).filter((r) => Boolean(r.sourceTaskId)).length;

    if (syncedCount > 0) {
      toast.error(`Ngày ${dateLabel} đang có ${syncedCount} task đồng bộ từ Board nên không thể xóa bảng ngày này.`);
      return;
    }

    if (manualCount > 0 && !window.confirm(`Xóa bảng ngày ${dateLabel} cùng ${manualCount} dòng nhập tay?`)) {
      return;
    }

    updateWorkbook(
      (s) => ({
        ...s,
        config: {
          ...s.config,
          customDates: (s.config.customDates || []).filter((d) => normalizeDateLabel(d) !== dateLabel),
        },
        rows: s.rows.filter((r) => normalizeDateLabel(r.date) !== dateLabel),
      }),
      true
    );
    if (activeTab === dateLabel) {
      setActiveTab('SUMMARY');
    }
    toast.success(`Đã xóa bảng ngày ${dateLabel}`);
  };

  const handleToggleDayPaid = (rowIds: string[], nextPaid: boolean) => {
    const idSet = new Set(rowIds);
    updateWorkbook(
      (s) => ({
        ...s,
        rows: s.rows.map((r) => (idSet.has(r.id) ? { ...r, paid: nextPaid } : r)),
      }),
      true
    );
  };

  const handleBulkPaste = () => {
    if (!workbook) return;
    const tokens = pasteText
      .split(/[\n,;\t\s]+/)
      .map((s) => s.trim())
      .filter(Boolean);
    if (tokens.length === 0) {
      toast.error('Chưa có mã task nào để dán!');
      return;
    }

    const pasteDate = isoToDdmmyyyy(pasteDateIso);
    const newRows: SheetRow[] = tokens.map((code, idx) => ({
      id: `row-paste-${Date.now()}-${idx}`,
      taskCode: code,
      worker: pasteWorker.trim(),
      sourceListId: null,
      sourceListTitle: 'Dán nhanh',
      sourceTaskId: null,
      date: pasteDate,
      images: workbook.config.defaultImagesPerTask,
      pricePerImage: null,
      note: '',
      paid: false,
    }));

    updateWorkbook((s) => ({ ...s, rows: [...s.rows, ...newRows] }), true);
    setPasteText('');
    setShowPasteBox(false);
    setActiveTab(pasteDate);
    toast.success(`Đã thêm ${newRows.length} task vào bảng ngày ${pasteDate}!`);
  };

  const handleDeleteRow = (rowId: string) => {
    updateWorkbook((s) => ({ ...s, rows: s.rows.filter((r) => r.id !== rowId) }), true);
  };

  const handleExportCsv = () => {
    const escapeCsv = (val: string | number) => `"${String(val).replace(/"/g, '""')}"`;

    if (isSummaryTab && summaryMode === 'byDay') {
      const headers = [
        'STT',
        'Ngày',
        'Thứ',
        'Số Task',
        'Số Ảnh',
        'Thành tiền (VNĐ)',
        `Khấu trừ ${config.deductionPercent}% (VNĐ)`,
        'Thực nhận (VNĐ)',
        'Trạng thái',
      ];
      const lines = [headers.map(escapeCsv).join(',')];
      filteredDaySummaries.forEach((d, idx) => {
        lines.push(
          [
            idx + 1,
            d.dateLabel,
            getWeekdayLabel(d.dateLabel),
            d.tasks,
            d.images,
            d.gross,
            -d.deduction,
            d.net,
            d.allPaid ? 'Đã trả hết' : 'Chưa trả hết',
          ]
            .map(escapeCsv)
            .join(',')
        );
      });
      lines.push(
        ['TỔNG CỘNG', `${filteredDaySummaries.length} ngày`, '', totals.tasks, totals.images, totals.gross, -totals.deduction, totals.net, '']
          .map(escapeCsv)
          .join(',')
      );

      const blob = new Blob(['\uFEFF' + lines.join('\r\n')], { type: 'text/csv;charset=utf-8;' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `${projectName || 'NoteJob'}_TongHop_${format(new Date(), 'yyyyMMdd')}.csv`;
      a.click();
      URL.revokeObjectURL(url);
      toast.success('Đã xuất file Excel Tổng hợp (.csv)!');
      return;
    }

    const headers = [
      'STT',
      'Mã Task',
      'Người làm',
      'Nguồn (Khung)',
      'Ngày',
      'Số ảnh',
      'Đơn giá (VNĐ)',
      'Thành tiền (VNĐ)',
      `Khấu trừ ${config.deductionPercent}% (VNĐ)`,
      'Thực nhận (VNĐ)',
      'Đã trả',
      'Ghi chú',
    ];
    const lines = [headers.map(escapeCsv).join(',')];
    filteredRows.forEach((row, idx) => {
      const imgs = Math.max(0, Number(row.images) || 0);
      const unitPrice = row.pricePerImage ?? config.pricePerImage;
      const rowGross = imgs * unitPrice;
      const rowDeduction = Math.round(rowGross * (config.deductionPercent / 100));
      const rowNet = rowGross - rowDeduction;
      lines.push(
        [
          idx + 1,
          row.taskCode,
          row.worker,
          row.sourceListTitle || '',
          row.date,
          imgs,
          unitPrice,
          rowGross,
          -rowDeduction,
          rowNet,
          row.paid ? 'Đã trả' : 'Chưa trả',
          row.note,
        ]
          .map(escapeCsv)
          .join(',')
      );
    });
    lines.push(
      [
        'TỔNG',
        `${totals.tasks} task`,
        '',
        '',
        isSummaryTab ? 'Tất cả ngày' : activeTab,
        totals.images,
        '',
        totals.gross,
        -totals.deduction,
        totals.net,
        '',
        '',
      ]
        .map(escapeCsv)
        .join(',')
    );

    const safeTag = isSummaryTab ? 'TatCa' : activeTab.replace(/[^\d]/g, '-');
    const blob = new Blob(['\uFEFF' + lines.join('\r\n')], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${projectName || 'NoteJob'}_Ngay_${safeTag}.csv`;
    a.click();
    URL.revokeObjectURL(url);
    toast.success(`Đã xuất Excel ${isSummaryTab ? 'tất cả' : `ngày ${activeTab}`} (.csv)!`);
  };

  const handleCopyTsv = async () => {
    let text = '';
    if (isSummaryTab && summaryMode === 'byDay') {
      const header = ['STT', 'Ngày', 'Thứ', 'Số Task', 'Số Ảnh', 'Thành tiền', `Trừ ${config.deductionPercent}%`, 'Thực nhận'].join('\t');
      const body = filteredDaySummaries.map((d, idx) =>
        [idx + 1, d.dateLabel, getWeekdayLabel(d.dateLabel), d.tasks, d.images, d.gross, -d.deduction, d.net].join('\t')
      );
      const footer = ['TỔNG', `${filteredDaySummaries.length} ngày`, '', totals.tasks, totals.images, totals.gross, -totals.deduction, totals.net].join('\t');
      text = [header, ...body, footer].join('\n');
    } else {
      const header = ['STT', 'Mã Task', 'Người làm', 'Nguồn', 'Ngày', 'Số ảnh', 'Đơn giá', 'Thành tiền', `Trừ ${config.deductionPercent}%`, 'Thực nhận', 'Ghi chú'].join('\t');
      const body = filteredRows.map((row, idx) => {
        const imgs = Math.max(0, Number(row.images) || 0);
        const unitPrice = row.pricePerImage ?? config.pricePerImage;
        const rowGross = imgs * unitPrice;
        const rowDeduction = Math.round(rowGross * (config.deductionPercent / 100));
        const rowNet = rowGross - rowDeduction;
        return [idx + 1, row.taskCode, row.worker, row.sourceListTitle || '', row.date, imgs, unitPrice, rowGross, -rowDeduction, rowNet, row.note].join('\t');
      });
      const footer = ['TỔNG', `${totals.tasks} task`, '', '', isSummaryTab ? 'Tất cả' : activeTab, totals.images, '', totals.gross, -totals.deduction, totals.net, ''].join('\t');
      text = [header, ...body, footer].join('\n');
    }

    try {
      await navigator.clipboard.writeText(text);
      toast.success('Đã sao chép bảng! Dán (Ctrl+V) thẳng vào Excel hoặc Google Sheets.');
    } catch {
      toast.error('Không thể sao chép vào clipboard');
    }
  };

  const handleOpenInNewTab = () => {
    const query = activeTab ? `?day=${encodeURIComponent(activeTab)}` : '';
    window.open(`/board/${projectId}/sheet${query}`, '_blank', 'noopener,noreferrer');
  };

  const handleCellKeyDown = (e: React.KeyboardEvent<HTMLInputElement>, rowIndex: number, colIndex: number) => {
    if (e.key === 'Enter' || e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      const delta = e.key === 'ArrowUp' ? -1 : 1;
      const next = document.querySelector<HTMLInputElement>(`[data-sheet-cell="${rowIndex + delta}-${colIndex}"]`);
      if (next) {
        e.preventDefault();
        next.focus();
        next.select();
      }
    }
  };

  const containerClass =
    mode === 'page'
      ? 'excel-shell excel-shell-page'
      : mode === 'dock'
      ? 'excel-shell excel-shell-dock'
      : 'excel-shell excel-shell-overlay';

  const currentTabTitle = isSummaryTab
    ? `Tổng hợp tất cả các ngày (${daySheets.length} bảng ngày)`
    : `Bảng ngày ${formatDateHeading(activeTab)}`;

  return (
    <div className={containerClass} onClick={(e) => e.stopPropagation()}>
      {/* Top Toolbar */}
      <div className="excel-topbar">
        <div className="excel-topbar-left">
          <div className="excel-brand">
            <FileSpreadsheet size={20} color="#10b981" />
            <div>
              <div className="excel-title">{currentTabTitle}</div>
              <div className="excel-subtitle">
                {projectName} • {saving ? 'Đang lưu...' : loading ? 'Đang tải...' : config.autoSyncBoard ? 'Tự động cập nhật theo Board' : 'Chế độ thủ công'}
              </div>
            </div>
          </div>

          <div className="excel-formula-pill">
            <Calculator size={14} />
            <span>
              1 ảnh = <strong>{formatVnd(config.pricePerImage)}</strong> • 1 task ={' '}
              <strong>{config.defaultImagesPerTask} ảnh</strong> • Trừ <strong>{config.deductionPercent}%</strong>
            </span>
          </div>
        </div>

        <div className="excel-topbar-right">
          {mode !== 'page' && onChangeMode && (
            <button
              type="button"
              className="excel-btn"
              onClick={() => onChangeMode(mode === 'overlay' ? 'dock' : 'overlay')}
              title={mode === 'overlay' ? 'Thu xuống nửa màn hình để xem cùng Kanban' : 'Phóng to trên màn hình'}
            >
              {mode === 'overlay' ? <PanelBottom size={15} /> : <Maximize2 size={15} />}
              <span className="hide-on-mobile">{mode === 'overlay' ? 'Chia đôi màn hình' : 'Phóng to'}</span>
            </button>
          )}

          {mode !== 'page' && (
            <button
              type="button"
              className="excel-btn excel-btn-accent"
              onClick={handleOpenInNewTab}
              title="Mở bảng tính Excel này trong tab trình duyệt mới"
            >
              <ExternalLink size={15} />
              <span>Mở tab mới</span>
            </button>
          )}

          {mode === 'page' && onBackToBoard && (
            <button type="button" className="excel-btn" onClick={onBackToBoard}>
              ← Quay lại Kanban
            </button>
          )}

          <button type="button" className="excel-btn" onClick={handleCopyTsv} title="Copy để dán vào Excel / Google Sheets">
            <Copy size={15} />
            <span className="hide-on-mobile">Copy</span>
          </button>

          <button type="button" className="excel-btn excel-btn-green" onClick={handleExportCsv} title="Tải về file Excel (.csv)">
            <Download size={15} />
            <span>Xuất Excel</span>
          </button>

          {mode !== 'page' && onClose && (
            <button type="button" className="excel-icon-close" onClick={onClose} title="Đóng bảng tính">
              <X size={18} />
            </button>
          )}
        </div>
      </div>

      {/* Prominent Per-Day Excel Sheet Tabs Bar */}
      <div className="excel-day-tabs-strip">
        <button
          type="button"
          className={`excel-day-sheet-tab summary ${isSummaryTab ? 'active' : ''}`}
          onClick={() => setActiveTab('SUMMARY')}
          title="Xem bảng tổng hợp tất cả các ngày"
        >
          <BarChart3 size={14} />
          <span>Tổng hợp</span>
          <span className="excel-day-tab-count">{daySheets.length} ngày</span>
        </button>

        <div className="excel-day-tabs-divider" />

        <div className="excel-day-tabs-scroll">
          {daySheets.map((day) => {
            const isActive = !isSummaryTab && activeTab === day.dateLabel;
            const hasSynced = day.rows.some((r) => Boolean(r.sourceTaskId));
            return (
              <div
                key={day.dateLabel}
                className={`excel-day-sheet-tab ${isActive ? 'active' : ''}`}
                onClick={() => setActiveTab(day.dateLabel)}
                title={`${formatDateHeading(day.dateLabel)} • ${day.tasks} task • ${day.images} ảnh • Thực nhận: ${formatVnd(day.net)}`}
              >
                <Calendar size={13} color={isActive ? '#34d399' : '#38bdf8'} />
                <span>{day.dateLabel}</span>
                <span className="excel-day-tab-count">{day.tasks}</span>
                <span className="excel-day-tab-money">{formatVnd(day.net)}</span>
                {isActive && !hasSynced && daySheets.length > 1 && (
                  <button
                    type="button"
                    className="excel-tab-mini-btn danger"
                    onClick={(e) => {
                      e.stopPropagation();
                      handleDeleteDayTab(day.dateLabel);
                    }}
                    title={`Xóa bảng ngày ${day.dateLabel}`}
                  >
                    <X size={12} />
                  </button>
                )}
              </div>
            );
          })}
        </div>

        <div style={{ position: 'relative', flexShrink: 0 }}>
          <button
            type="button"
            className="excel-add-tab-btn"
            onClick={() => setShowAddDayPicker((v) => !v)}
            title="Tạo 1 bảng Excel riêng cho ngày mới"
          >
            <Plus size={14} /> Thêm bảng ngày
          </button>
          {showAddDayPicker && (
            <div className="excel-list-picker-popover" style={{ width: '240px', right: 0, left: 'auto' }}>
              <div className="excel-popover-title">Tạo bảng tính cho ngày</div>
              <input
                type="date"
                className="excel-paste-worker-input"
                style={{ width: '100%', colorScheme: 'dark' }}
                value={newDayIso}
                onChange={(e) => setNewDayIso(e.target.value)}
              />
              <button
                type="button"
                className="excel-btn excel-btn-green"
                style={{ justifyContent: 'center', marginTop: '4px' }}
                onClick={() => handleCreateDayTab(newDayIso)}
              >
                <Plus size={14} /> Tạo bảng ngày {isoToDdmmyyyy(newDayIso)}
              </button>
            </div>
          )}
        </div>

        <button
          type="button"
          className="excel-btn"
          style={{ padding: '5px 8px', flexShrink: 0 }}
          onClick={() => setDateSortOrder((prev) => (prev === 'desc' ? 'asc' : 'desc'))}
          title="Đổi thứ tự sắp xếp bảng ngày"
        >
          <ArrowUpDown size={13} />
          <span className="hide-on-mobile">{dateSortOrder === 'desc' ? 'Mới → Cũ' : 'Cũ → Mới'}</span>
        </button>
      </div>

      {/* KPI Summary Cards for the Active Sheet Tab */}
      <div className="excel-kpi-strip">
        <div className="excel-kpi-card">
          <div className="excel-kpi-label">{isSummaryTab ? 'Tổng Task (Tất cả ngày)' : `Task ngày ${activeTab}`}</div>
          <div className="excel-kpi-value">{formatNumber(totals.tasks)}</div>
          <div className="excel-kpi-sub">
            {isSummaryTab ? `${filteredDaySummaries.length} bảng ngày` : formatDateHeading(activeTab)}
            {workerFilter !== 'ALL' ? ` • ${workerFilter === 'UNASSIGNED' ? 'Chưa gán' : workerFilter}` : ''}
          </div>
        </div>
        <div className="excel-kpi-card">
          <div className="excel-kpi-label">Tổng số Ảnh</div>
          <div className="excel-kpi-value" style={{ color: '#38bdf8' }}>
            {formatNumber(totals.images)} ảnh
          </div>
          <div className="excel-kpi-sub">× {formatVnd(config.pricePerImage)} / ảnh</div>
        </div>
        <div className="excel-kpi-card">
          <div className="excel-kpi-label">Tổng gộp (Chưa trừ)</div>
          <div className="excel-kpi-value">{formatVnd(totals.gross)}</div>
          <div className="excel-kpi-sub" style={{ color: '#f87171' }}>
            Khấu trừ {config.deductionPercent}%: -{formatVnd(totals.deduction)}
          </div>
        </div>
        <div className="excel-kpi-card excel-kpi-highlight">
          <div className="excel-kpi-label">Thực nhận (Sau trừ {config.deductionPercent}%)</div>
          <div className="excel-kpi-value" style={{ color: '#34d399' }}>
            {formatVnd(totals.net)}
          </div>
          <div className="excel-kpi-sub">
            {totals.paidNet > 0
              ? `Đã trả: ${formatVnd(totals.paidNet)} • Còn lại: ${formatVnd(totals.unpaidNet)}`
              : `= ${formatVnd(totals.gross)} × ${100 - config.deductionPercent}%`}
          </div>
        </div>
      </div>

      {/* Worker Breakdown Bar for Active Sheet */}
      {workerSummaries.length > 0 && (
        <div className="excel-worker-bar">
          <div className="excel-worker-bar-label">
            <Users size={14} /> {isSummaryTab ? 'Theo người (Tất cả):' : `Theo người (${activeTab}):`}
          </div>
          <button
            type="button"
            className={`excel-worker-chip ${workerFilter === 'ALL' ? 'active' : ''}`}
            onClick={() => setWorkerFilter('ALL')}
          >
            Tất cả ({tabBaseRows.length})
          </button>
          {workerSummaries.map((w) => (
            <button
              key={w.key}
              type="button"
              className={`excel-worker-chip ${workerFilter === w.key ? 'active' : ''}`}
              onClick={() => setWorkerFilter(workerFilter === w.key ? 'ALL' : w.key)}
              title={`Gộp: ${formatVnd(w.gross)} | Trừ ${config.deductionPercent}%: -${formatVnd(w.deduction)} | Thực nhận: ${formatVnd(w.net)}`}
            >
              <strong>{w.worker}</strong>
              <span className="excel-worker-chip-meta">
                {w.tasks} task • {w.images} ảnh
              </span>
              <span className="excel-worker-chip-net">{formatVnd(w.net)}</span>
            </button>
          ))}
        </div>
      )}

      {/* Formula Controls + Board Sync Controls */}
      <div className="excel-controls-bar">
        <div className="excel-controls-group">
          <label className="excel-inline-field">
            <span>Giá / ảnh (đ):</span>
            <input
              type="number"
              min={0}
              step={100}
              value={config.pricePerImage}
              onChange={(e) => handleUpdateConfig({ pricePerImage: Math.max(0, Number(e.target.value) || 0) })}
            />
          </label>
          <label className="excel-inline-field">
            <span>Ảnh / task:</span>
            <input
              type="number"
              min={0}
              step={1}
              value={config.defaultImagesPerTask}
              onChange={(e) => handleUpdateConfig({ defaultImagesPerTask: Math.max(0, Number(e.target.value) || 0) })}
            />
          </label>
          <label className="excel-inline-field">
            <span>Trừ (%):</span>
            <input
              type="number"
              min={0}
              max={100}
              step={1}
              value={config.deductionPercent}
              onChange={(e) =>
                handleUpdateConfig({
                  deductionPercent: Math.min(100, Math.max(0, Number(e.target.value) || 0)),
                })
              }
            />
          </label>
        </div>

        <div className="excel-controls-group">
          {isSummaryTab && (
            <div style={{ display: 'inline-flex', borderRadius: '7px', overflow: 'hidden', border: '1px solid var(--border-color)' }}>
              <button
                type="button"
                className={`excel-btn ${summaryMode === 'byDay' ? 'excel-btn-accent' : ''}`}
                style={{ border: 'none', borderRadius: 0 }}
                onClick={() => setSummaryMode('byDay')}
              >
                Tóm tắt từng ngày
              </button>
              <button
                type="button"
                className={`excel-btn ${summaryMode === 'allRows' ? 'excel-btn-accent' : ''}`}
                style={{ border: 'none', borderLeft: '1px solid var(--border-color)', borderRadius: 0 }}
                onClick={() => setSummaryMode('allRows')}
              >
                Tất cả dòng
              </button>
            </div>
          )}

          <div style={{ position: 'relative' }}>
            <button
              type="button"
              className={`excel-btn ${showListPicker ? 'excel-btn-accent' : ''}`}
              onClick={() => setShowListPicker((v) => !v)}
            >
              <Filter size={14} />
              <span>Khung nguồn ({config.includedListIds.length}/{lists.length})</span>
            </button>

            {showListPicker && (
              <div className="excel-list-picker-popover">
                <div className="excel-popover-title">Chọn các khung Board tự động tính lương</div>
                {lists.map((list) => {
                  const checked = config.includedListIds.includes(list.id);
                  const numericCount = (list.tasks || []).filter((t) => isNumericTask(t.content)).length;
                  return (
                    <label key={list.id} className="excel-popover-item">
                      <input
                        type="checkbox"
                        checked={checked}
                        onChange={() => handleToggleIncludedList(list.id)}
                      />
                      <span style={{ flex: 1 }}>{list.title}</span>
                      <span className="excel-popover-count">
                        {config.numericOnly ? `${numericCount} số` : `${list.tasks?.length || 0} thẻ`}
                      </span>
                    </label>
                  );
                })}
                <div className="excel-popover-divider" />
                <label className="excel-popover-item">
                  <input
                    type="checkbox"
                    checked={config.numericOnly}
                    onChange={(e) => handleUpdateConfig({ numericOnly: e.target.checked }, true)}
                  />
                  <span>Chỉ lấy thẻ mã số (bỏ ghi chú chữ)</span>
                </label>
                <label className="excel-popover-item">
                  <input
                    type="checkbox"
                    checked={config.autoSyncBoard}
                    onChange={(e) => handleUpdateConfig({ autoSyncBoard: e.target.checked }, true)}
                  />
                  <span>Tự cập nhật khi kéo/sửa thẻ trên Board</span>
                </label>
              </div>
            )}
          </div>

          <button type="button" className="excel-btn" onClick={handleManualSyncBoard} title="Đồng bộ lại toàn bộ task từ Board">
            <RefreshCw size={14} />
            <span>Đồng bộ Board</span>
          </button>

          <button
            type="button"
            className="excel-btn"
            onClick={() => setShowPasteBox((v) => !v)}
            title="Dán nhanh danh sách nhiều mã task cùng lúc"
          >
            <ClipboardPaste size={14} />
            <span>Dán nhanh</span>
          </button>

          <button type="button" className="excel-btn excel-btn-primary" onClick={() => handleAddEmptyRow()}>
            <Plus size={14} />
            <span>{isSummaryTab ? 'Thêm dòng hôm nay' : `Thêm dòng (${activeTab})`}</span>
          </button>

          <div className="excel-search-box">
            <Search size={13} color="var(--text-muted)" />
            <input
              type="text"
              placeholder="Tìm mã task, người..."
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
            />
          </div>
        </div>
      </div>

      {/* Quick Bulk Paste Drawer */}
      {showPasteBox && (
        <div className="excel-paste-panel">
          <div style={{ display: 'flex', gap: '8px', alignItems: 'center', flexWrap: 'wrap', marginBottom: '8px' }}>
            <strong style={{ fontSize: '13px' }}>Dán danh sách mã task (mỗi số 1 dòng hoặc cách nhau dấu cách/phẩy):</strong>
            <input
              type="text"
              className="excel-paste-worker-input"
              placeholder="Tên người làm (vd: An, Lý)..."
              value={pasteWorker}
              onChange={(e) => setPasteWorker(e.target.value)}
            />
            <label style={{ display: 'inline-flex', alignItems: 'center', gap: '6px', fontSize: '12px', color: 'var(--text-muted)' }}>
              <span>Vào bảng ngày:</span>
              <input
                type="date"
                className="excel-paste-worker-input"
                style={{ colorScheme: 'dark' }}
                value={pasteDateIso}
                onChange={(e) => setPasteDateIso(e.target.value)}
              />
            </label>
          </div>
          <textarea
            className="excel-paste-textarea"
            rows={3}
            placeholder="Ví dụ:&#10;2416&#10;1611&#10;2393&#10;2191"
            value={pasteText}
            onChange={(e) => setPasteText(e.target.value)}
          />
          <div style={{ display: 'flex', gap: '8px', marginTop: '8px' }}>
            <button type="button" className="excel-btn excel-btn-green" onClick={handleBulkPaste}>
              <Plus size={14} /> Thêm vào ngày {isoToDdmmyyyy(pasteDateIso)} ({config.defaultImagesPerTask} ảnh/task)
            </button>
            <button type="button" className="excel-btn" onClick={() => setShowPasteBox(false)}>
              Hủy
            </button>
          </div>
        </div>
      )}

      {/* Main Excel Grid Area */}
      <div className="excel-grid-scroll">
        {isSummaryTab && summaryMode === 'byDay' ? (
          <table className="excel-table">
            <thead>
              <tr className="excel-col-letters">
                <th className="excel-row-num-head">#</th>
                <th>A</th>
                <th>B</th>
                <th>C</th>
                <th>D</th>
                <th>E</th>
                <th>F = E×Giá</th>
                <th>G = -{config.deductionPercent}%</th>
                <th>H = F-G</th>
                <th>I</th>
                <th></th>
              </tr>
              <tr className="excel-col-titles">
                <th className="excel-row-num-head">STT</th>
                <th style={{ minWidth: '150px' }}>Bảng ngày</th>
                <th style={{ minWidth: '220px' }}>Chi tiết theo người</th>
                <th style={{ minWidth: '90px', textAlign: 'right' }}>Số Task</th>
                <th style={{ minWidth: '95px', textAlign: 'right' }}>Số Ảnh</th>
                <th style={{ minWidth: '125px', textAlign: 'right' }}>Thành tiền</th>
                <th style={{ minWidth: '115px', textAlign: 'right' }}>Trừ {config.deductionPercent}%</th>
                <th style={{ minWidth: '130px', textAlign: 'right' }}>Thực nhận</th>
                <th style={{ minWidth: '80px', textAlign: 'center' }}>Trả hết</th>
                <th style={{ minWidth: '110px', textAlign: 'center' }}>Mở bảng</th>
                <th style={{ width: '36px' }}></th>
              </tr>
            </thead>
            <tbody>
              {filteredDaySummaries.length === 0 ? (
                <tr>
                  <td colSpan={11} className="excel-empty-cell">
                    Chưa có bảng ngày nào. Kéo thẻ vào khung đã xong trên Board hoặc bấm <strong>"+ Thêm bảng ngày"</strong>.
                  </td>
                </tr>
              ) : (
                filteredDaySummaries.map((day, idx) => {
                  const dayRowIds = day.rows.map((r) => r.id);
                  const hasSynced = day.rows.some((r) => Boolean(r.sourceTaskId));
                  return (
                    <tr
                      key={day.dateLabel}
                      className={`excel-summary-day-row ${day.allPaid ? 'excel-row-paid' : ''}`}
                      onClick={() => setActiveTab(day.dateLabel)}
                    >
                      <td className="excel-row-num">{idx + 1}</td>
                      <td className="excel-cell excel-cell-readonly" style={{ fontWeight: 700, color: '#e0f2fe' }}>
                        <div style={{ display: 'flex', alignItems: 'center', gap: '7px' }}>
                          <Calendar size={14} color="#38bdf8" />
                          <span>{formatDateHeading(day.dateLabel)}</span>
                        </div>
                      </td>
                      <td className="excel-cell excel-cell-readonly">
                        <div className="excel-date-workers">
                          {day.workerBreakdown.length > 0 ? (
                            day.workerBreakdown.map((wb) => (
                              <span key={wb.worker} className="excel-date-worker-pill">
                                <strong>{wb.worker}</strong>: {wb.tasks} task ({formatVnd(wb.net)})
                              </span>
                            ))
                          ) : (
                            <span style={{ color: 'var(--text-muted)', fontSize: '12px' }}>Chưa có task</span>
                          )}
                        </div>
                      </td>
                      <td className="excel-cell excel-cell-formula">{formatNumber(day.tasks)}</td>
                      <td className="excel-cell excel-cell-formula" style={{ color: '#7dd3fc' }}>
                        {formatNumber(day.images)} ảnh
                      </td>
                      <td className="excel-cell excel-cell-formula">{formatVnd(day.gross)}</td>
                      <td className="excel-cell excel-cell-deduct">-{formatVnd(day.deduction)}</td>
                      <td className="excel-cell excel-cell-net">{formatVnd(day.net)}</td>
                      <td className="excel-cell excel-cell-check" onClick={(e) => e.stopPropagation()}>
                        <input
                          type="checkbox"
                          checked={day.allPaid}
                          disabled={dayRowIds.length === 0}
                          onChange={(e) => handleToggleDayPaid(dayRowIds, e.target.checked)}
                          title={`Đánh dấu cả ngày ${day.dateLabel} đã thanh toán`}
                        />
                      </td>
                      <td className="excel-cell excel-cell-action" onClick={(e) => e.stopPropagation()}>
                        <button
                          type="button"
                          className="excel-date-add-btn"
                          onClick={() => setActiveTab(day.dateLabel)}
                        >
                          Mở bảng <ArrowRight size={12} />
                        </button>
                      </td>
                      <td className="excel-cell excel-cell-action" onClick={(e) => e.stopPropagation()}>
                        {!hasSynced && daySheets.length > 1 && (
                          <button
                            type="button"
                            className="excel-del-row-btn"
                            onClick={() => handleDeleteDayTab(day.dateLabel)}
                            title={`Xóa bảng ngày ${day.dateLabel}`}
                          >
                            <Trash2 size={14} />
                          </button>
                        )}
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
            <tfoot>
              <tr className="excel-total-row">
                <td className="excel-row-num">∑</td>
                <td colSpan={2} style={{ padding: '10px 12px', fontWeight: 700 }}>
                  TỔNG CỘNG ({filteredDaySummaries.length} bảng ngày)
                </td>
                <td className="excel-total-num">{formatNumber(totals.tasks)} task</td>
                <td className="excel-total-num" style={{ color: '#7dd3fc' }}>{formatNumber(totals.images)} ảnh</td>
                <td className="excel-total-num">{formatVnd(totals.gross)}</td>
                <td className="excel-total-num" style={{ color: '#f87171' }}>-{formatVnd(totals.deduction)}</td>
                <td className="excel-total-num excel-total-net">{formatVnd(totals.net)}</td>
                <td colSpan={3} style={{ padding: '8px 12px', fontSize: '12px', color: 'var(--text-muted)' }}>
                  {totals.paidNet > 0 ? `Còn chưa trả: ${formatVnd(totals.unpaidNet)}` : 'Bấm vào từng ngày để mở bảng chi tiết'}
                </td>
              </tr>
            </tfoot>
          </table>
        ) : (
          <table className="excel-table">
            <thead>
              <tr className="excel-col-letters">
                <th className="excel-row-num-head">#</th>
                <th>A</th>
                <th>B</th>
                <th>C</th>
                <th>D</th>
                <th>E</th>
                <th>F</th>
                <th>G = E×F</th>
                <th>H = -{config.deductionPercent}%</th>
                <th>I = G-H</th>
                <th>J</th>
                <th>K</th>
                <th></th>
              </tr>
              <tr className="excel-col-titles">
                <th className="excel-row-num-head">STT</th>
                <th style={{ minWidth: '110px' }}>Mã Task</th>
                <th style={{ minWidth: '105px' }}>Người làm</th>
                <th style={{ minWidth: '125px' }}>Nguồn (Khung)</th>
                <th style={{ minWidth: '105px' }}>Ngày</th>
                <th style={{ minWidth: '82px' }}>Số ảnh</th>
                <th style={{ minWidth: '95px' }}>Đơn giá (đ)</th>
                <th style={{ minWidth: '115px' }}>Thành tiền</th>
                <th style={{ minWidth: '105px' }}>Trừ {config.deductionPercent}%</th>
                <th style={{ minWidth: '120px' }}>Thực nhận</th>
                <th style={{ minWidth: '70px' }}>Đã trả</th>
                <th style={{ minWidth: '150px' }}>Ghi chú</th>
                <th style={{ width: '38px' }}></th>
              </tr>
            </thead>
            <tbody>
              {filteredRows.length === 0 ? (
                <tr>
                  <td colSpan={13} className="excel-empty-cell">
                    Bảng ngày <strong>{activeTab}</strong> chưa có task nào. Kéo thẻ vào khung đã xong trên Board để tự động cập nhật, hoặc bấm{' '}
                    <strong>"Thêm dòng" / "Dán nhanh"</strong>.
                  </td>
                </tr>
              ) : (
                filteredRows.map((row, rowIndex) => {
                  const imgs = Math.max(0, Number(row.images) || 0);
                  const unitPrice = row.pricePerImage ?? config.pricePerImage;
                  const gross = imgs * unitPrice;
                  const deduction = Math.round(gross * (config.deductionPercent / 100));
                  const net = gross - deduction;

                  return (
                    <tr key={row.id} className={row.paid ? 'excel-row-paid' : ''}>
                      <td className="excel-row-num">{rowIndex + 1}</td>
                      <td className="excel-cell">
                        <input
                          data-sheet-cell={`${rowIndex}-0`}
                          className="excel-input excel-input-bold"
                          value={row.taskCode}
                          placeholder="Mã task..."
                          onChange={(e) => handleUpdateCell(row.id, { taskCode: e.target.value })}
                          onKeyDown={(e) => handleCellKeyDown(e, rowIndex, 0)}
                        />
                      </td>
                      <td className="excel-cell">
                        <input
                          data-sheet-cell={`${rowIndex}-1`}
                          className="excel-input"
                          value={row.worker}
                          placeholder="Người làm..."
                          onChange={(e) => handleUpdateCell(row.id, { worker: e.target.value })}
                          onKeyDown={(e) => handleCellKeyDown(e, rowIndex, 1)}
                        />
                      </td>
                      <td className="excel-cell excel-cell-readonly">
                        <span className={`excel-source-tag ${row.sourceTaskId ? 'synced' : 'manual'}`}>
                          {row.sourceListTitle || 'Nhập tay'}
                        </span>
                      </td>
                      <td className="excel-cell">
                        <DateCellInput
                          cellKey={`${rowIndex}-2`}
                          value={row.date}
                          onCommit={(nextDate) => {
                            handleUpdateCell(row.id, { date: nextDate });
                            toast.success(`Đã chuyển task ${row.taskCode || ''} sang ngày ${nextDate}`);
                          }}
                          onKeyDown={(e) => handleCellKeyDown(e, rowIndex, 2)}
                        />
                      </td>
                      <td className="excel-cell">
                        <input
                          data-sheet-cell={`${rowIndex}-3`}
                          type="number"
                          min={0}
                          className="excel-input excel-input-num"
                          value={row.images}
                          onChange={(e) =>
                            handleUpdateCell(row.id, { images: Math.max(0, Number(e.target.value) || 0) })
                          }
                          onKeyDown={(e) => handleCellKeyDown(e, rowIndex, 3)}
                        />
                      </td>
                      <td className="excel-cell">
                        <input
                          data-sheet-cell={`${rowIndex}-4`}
                          type="number"
                          min={0}
                          step={100}
                          className="excel-input excel-input-num"
                          value={row.pricePerImage ?? ''}
                          placeholder={String(config.pricePerImage)}
                          onChange={(e) => {
                            const v = e.target.value.trim();
                            handleUpdateCell(row.id, {
                              pricePerImage: v === '' ? null : Math.max(0, Number(v) || 0),
                            });
                          }}
                          onKeyDown={(e) => handleCellKeyDown(e, rowIndex, 4)}
                        />
                      </td>
                      <td className="excel-cell excel-cell-formula">{formatVnd(gross)}</td>
                      <td className="excel-cell excel-cell-deduct">-{formatVnd(deduction)}</td>
                      <td className="excel-cell excel-cell-net">{formatVnd(net)}</td>
                      <td className="excel-cell excel-cell-check">
                        <input
                          type="checkbox"
                          checked={Boolean(row.paid)}
                          onChange={(e) => handleUpdateCell(row.id, { paid: e.target.checked })}
                          title="Đánh dấu đã thanh toán"
                        />
                      </td>
                      <td className="excel-cell">
                        <input
                          data-sheet-cell={`${rowIndex}-5`}
                          className="excel-input"
                          value={row.note}
                          placeholder="Ghi chú..."
                          onChange={(e) => handleUpdateCell(row.id, { note: e.target.value })}
                          onKeyDown={(e) => handleCellKeyDown(e, rowIndex, 5)}
                        />
                      </td>
                      <td className="excel-cell excel-cell-action">
                        <button
                          type="button"
                          className="excel-del-row-btn"
                          onClick={() => handleDeleteRow(row.id)}
                          title="Xóa dòng này"
                        >
                          <Trash2 size={14} />
                        </button>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
            <tfoot>
              <tr className="excel-total-row">
                <td className="excel-row-num">∑</td>
                <td colSpan={4} style={{ padding: '10px 12px', fontWeight: 700 }}>
                  {isSummaryTab
                    ? `TỔNG CỘNG (${totals.tasks} task)`
                    : `TỔNG NGÀY ${activeTab} (${totals.tasks} task)`}
                </td>
                <td className="excel-total-num">{formatNumber(totals.images)} ảnh</td>
                <td className="excel-total-num" style={{ color: 'var(--text-muted)' }}>
                  {formatVnd(config.pricePerImage)}
                </td>
                <td className="excel-total-num">{formatVnd(totals.gross)}</td>
                <td className="excel-total-num" style={{ color: '#f87171' }}>
                  -{formatVnd(totals.deduction)}
                </td>
                <td className="excel-total-num excel-total-net">{formatVnd(totals.net)}</td>
                <td className="excel-cell excel-cell-check">
                  {filteredRows.length > 0 && (
                    <input
                      type="checkbox"
                      checked={filteredRows.every((r) => Boolean(r.paid))}
                      onChange={(e) =>
                        handleToggleDayPaid(
                          filteredRows.map((r) => r.id),
                          e.target.checked
                        )
                      }
                      title="Đánh dấu tất cả dòng đang xem đã thanh toán"
                    />
                  )}
                </td>
                <td colSpan={2} style={{ padding: '8px 12px', fontSize: '12px', color: 'var(--text-muted)' }}>
                  {totals.paidNet > 0 ? `Còn chưa trả: ${formatVnd(totals.unpaidNet)}` : 'Tick để trả hết bảng này'}
                </td>
              </tr>
            </tfoot>
          </table>
        )}
      </div>

      {/* Bottom Status Footer */}
      <div className="excel-tabs-bar">
        <div style={{ display: 'flex', alignItems: 'center', gap: '10px', fontSize: '12px', color: 'var(--text-muted)' }}>
          <span>
            Mỗi ngày là 1 bảng riêng • Mọi thay đổi trên Board tự động cập nhật vào đúng bảng ngày &amp; bảng Tổng hợp
          </span>
        </div>
        <div className="excel-tabs-hint hide-on-mobile">
          Enter / ↑↓ để chuyển ô như Excel
        </div>
      </div>
    </div>
  );
};

export default ExcelSheetView;
