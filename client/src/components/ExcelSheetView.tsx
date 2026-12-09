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
  Pencil,
  Check,
  Search,
  Filter,
  Calculator,
  Users,
  Calendar,
  ChevronDown,
  ChevronRight,
  ArrowUpDown,
} from 'lucide-react';
import { useCollaboration } from '../context/CollaborationContext';

const API_URL = import.meta.env.VITE_API_URL || 'http://localhost:5000';

export interface SheetConfig {
  pricePerImage: number;
  defaultImagesPerTask: number;
  deductionPercent: number;
  includedListIds: string[];
  numericOnly: boolean;
  autoSyncBoard: boolean;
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

interface BoardList {
  id: string;
  title: string;
  tasks?: Array<{
    id: string;
    content: string;
    createdAt?: string;
    updatedAt?: string;
  }>;
}

interface ExcelSheetViewProps {
  projectId: string;
  projectName: string;
  lists: BoardList[];
  mode: 'overlay' | 'dock' | 'page';
  initialSheetId?: string | null;
  onChangeMode?: (nextMode: 'overlay' | 'dock') => void;
  onClose?: () => void;
  onBackToBoard?: () => void;
}

const DEFAULT_CONFIG: SheetConfig = {
  pricePerImage: 1000,
  defaultImagesPerTask: 10,
  deductionPercent: 10,
  includedListIds: [],
  numericOnly: true,
  autoSyncBoard: true,
};

function formatVnd(amount: number): string {
  return Math.round(amount).toLocaleString('vi-VN') + ' đ';
}

function formatNumber(n: number): string {
  return Math.round(n).toLocaleString('vi-VN');
}

function extractWorkerName(listTitle: string): string {
  const cleaned = listTitle
    .replace(
      /(?:^|[\s\-–—:|()])(?:đã\s*xong|đang\s*làm|hoàn\s*thành|cần\s*làm|chờ\s*duyệt|kiểm\s*tra|xong|done|doing|todo|to\s*do|in\s*progress|completed|review)(?=$|[\s\-–—:|()])/gi,
      ' '
    )
    .replace(/[-–—:|()]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  return cleaned;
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
  const doneLists = lists.filter((l) => /xong|done|hoàn\s*thành|complete/i.test(l.title));
  if (doneLists.length > 0) return doneLists.map((l) => l.id);
  return lists.map((l) => l.id);
}

function safeFormatDate(dateStr?: string): string {
  if (!dateStr) return format(new Date(), 'dd/MM/yyyy');
  const d = new Date(dateStr);
  if (Number.isNaN(d.getTime())) return format(new Date(), 'dd/MM/yyyy');
  return format(d, 'dd/MM/yyyy');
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

const VI_WEEKDAYS = ['Chủ Nhật', 'Thứ Hai', 'Thứ Ba', 'Thứ Tư', 'Thứ Năm', 'Thứ Sáu', 'Thứ Bảy'];

function formatDateHeading(dateLabel: string): string {
  const d = parseDateToObj(dateLabel);
  if (!d) return dateLabel;
  return `${VI_WEEKDAYS[d.getDay()]}, ${dateLabel}`;
}

function isoToDdmmyyyy(iso: string): string {
  const m = iso.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!m) return format(new Date(), 'dd/MM/yyyy');
  return `${m[3]}/${m[2]}/${m[1]}`;
}

function normalizeConfig(raw: any, lists: BoardList[]): SheetConfig {
  const included = Array.isArray(raw?.includedListIds)
    ? raw.includedListIds
    : getDefaultIncludedListIds(lists);
  return {
    pricePerImage: typeof raw?.pricePerImage === 'number' && raw.pricePerImage >= 0 ? raw.pricePerImage : 1000,
    defaultImagesPerTask: typeof raw?.defaultImagesPerTask === 'number' && raw.defaultImagesPerTask >= 0 ? raw.defaultImagesPerTask : 10,
    deductionPercent: typeof raw?.deductionPercent === 'number' && raw.deductionPercent >= 0 && raw.deductionPercent <= 100 ? raw.deductionPercent : 10,
    includedListIds: included,
    numericOnly: raw?.numericOnly !== undefined ? Boolean(raw.numericOnly) : true,
    autoSyncBoard: raw?.autoSyncBoard !== undefined ? Boolean(raw.autoSyncBoard) : true,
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
          date: safeFormatDate(task.updatedAt || task.createdAt),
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

export const ExcelSheetView: React.FC<ExcelSheetViewProps> = ({
  projectId,
  projectName,
  lists,
  mode,
  initialSheetId = null,
  onChangeMode,
  onClose,
  onBackToBoard,
}) => {
  const { subscribeBoardUpdate, mySocketId } = useCollaboration();

  const [sheets, setSheets] = useState<ProjectSheet[]>(() => {
    try {
      const cached = localStorage.getItem(`cachedSheets_${projectId}`);
      return cached ? JSON.parse(cached) : [];
    } catch {
      return [];
    }
  });
  const [activeSheetId, setActiveSheetId] = useState<string | null>(initialSheetId);
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);

  // UI filters & popovers
  const [searchQuery, setSearchQuery] = useState('');
  const [workerFilter, setWorkerFilter] = useState<string>('ALL');
  const [dateFilter, setDateFilter] = useState<string>('ALL');
  const [groupByDate, setGroupByDate] = useState<boolean>(true);
  const [dateSortOrder, setDateSortOrder] = useState<'desc' | 'asc'>('desc');
  const [collapsedDates, setCollapsedDates] = useState<Record<string, boolean>>({});
  const [showListPicker, setShowListPicker] = useState(false);
  const [showPasteBox, setShowPasteBox] = useState(false);
  const [pasteText, setPasteText] = useState('');
  const [pasteWorker, setPasteWorker] = useState('');
  const [pasteDateIso, setPasteDateIso] = useState(() => format(new Date(), 'yyyy-MM-dd'));
  const [newDayIso, setNewDayIso] = useState(() => format(new Date(), 'yyyy-MM-dd'));
  const [showAddDayPicker, setShowAddDayPicker] = useState(false);
  const [renamingSheetId, setRenamingSheetId] = useState<string | null>(null);
  const [renameValue, setRenameValue] = useState('');

  const saveTimerRef = useRef<number | null>(null);
  const initializedRef = useRef<boolean>(false);
  const listsSignature = useMemo(
    () =>
      lists
        .map((l) => `${l.id}:${l.title}:${(l.tasks || []).map((t) => `${t.id}=${t.content}`).join(',')}`)
        .join('|'),
    [lists]
  );

  const cacheSheets = useCallback(
    (nextSheets: ProjectSheet[]) => {
      try {
        localStorage.setItem(`cachedSheets_${projectId}`, JSON.stringify(nextSheets));
      } catch {
        // ignore quota issues
      }
    },
    [projectId]
  );

  const persistSheetNow = useCallback(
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
        persistSheetNow(sheet);
      }, 450);
    },
    [persistSheetNow]
  );

  const createDefaultSheetOnServer = useCallback(
    async (currentLists: BoardList[], customName?: string): Promise<ProjectSheet | null> => {
      const defaultIncluded = getDefaultIncludedListIds(currentLists);
      const config: SheetConfig = {
        ...DEFAULT_CONFIG,
        includedListIds: defaultIncluded,
      };
      const rows = syncRowsWithBoard([], currentLists, config);
      const name = customName || 'Bảng lương ảnh';

      try {
        const token = localStorage.getItem('token');
        const res = await axios.post(
          `${API_URL}/api/board/project/${projectId}/sheets`,
          { name, config, rows },
          { headers: { Authorization: `Bearer ${token}` } }
        );
        const created: ProjectSheet = {
          ...res.data,
          config: normalizeConfig(res.data.config, currentLists),
          rows: Array.isArray(res.data.rows) ? res.data.rows : [],
        };
        return created;
      } catch (err) {
        console.error('Create sheet failed, using local fallback:', err);
        return {
          id: `local-${Date.now()}`,
          projectId,
          name,
          config,
          rows,
        };
      }
    },
    [projectId]
  );

  const loadSheets = useCallback(async () => {
    if (!projectId) return;
    try {
      setLoading(true);
      const token = localStorage.getItem('token');
      const res = await axios.get(`${API_URL}/api/board/project/${projectId}/sheets`, {
        headers: { Authorization: `Bearer ${token}` },
      });
      const fetched: ProjectSheet[] = (res.data || []).map((s: any) => ({
        ...s,
        config: normalizeConfig(s.config, lists),
        rows: Array.isArray(s.rows) ? s.rows : [],
      }));

      if (fetched.length === 0) {
        const created = await createDefaultSheetOnServer(lists);
        if (created) {
          setSheets([created]);
          cacheSheets([created]);
          setActiveSheetId(created.id);
        }
      } else {
        setSheets(fetched);
        cacheSheets(fetched);
        setActiveSheetId((prev) => {
          if (initialSheetId && fetched.some((s) => s.id === initialSheetId)) return initialSheetId;
          if (prev && fetched.some((s) => s.id === prev)) return prev;
          return fetched[0].id;
        });
      }
      initializedRef.current = true;
    } catch (err) {
      console.error('Failed to load sheets:', err);
      if (sheets.length === 0) {
        const localSheet = await createDefaultSheetOnServer(lists);
        if (localSheet) {
          setSheets([localSheet]);
          cacheSheets([localSheet]);
          setActiveSheetId(localSheet.id);
        }
      }
    } finally {
      setLoading(false);
    }
  }, [projectId, lists, initialSheetId, createDefaultSheetOnServer, cacheSheets]);

  useEffect(() => {
    if (!initializedRef.current && projectId) {
      loadSheets();
    }
  }, [projectId, loadSheets]);

  // Listen for realtime sheet updates from other tabs or other users
  useEffect(() => {
    return subscribeBoardUpdate((event) => {
      if (event.projectId !== projectId) return;
      if (event.actorSocketId && event.actorSocketId === mySocketId) return;

      if (event.type === 'sheet:created' && event.payload) {
        const incoming: ProjectSheet = {
          ...event.payload,
          config: normalizeConfig(event.payload.config, lists),
          rows: Array.isArray(event.payload.rows) ? event.payload.rows : [],
        };
        setSheets((prev) => {
          if (prev.some((s) => s.id === incoming.id)) return prev;
          const next = [...prev, incoming];
          cacheSheets(next);
          return next;
        });
      } else if (event.type === 'sheet:updated' && event.payload) {
        const incoming: ProjectSheet = {
          ...event.payload,
          config: normalizeConfig(event.payload.config, lists),
          rows: Array.isArray(event.payload.rows) ? event.payload.rows : [],
        };
        setSheets((prev) => {
          const next = prev.map((s) => (s.id === incoming.id ? incoming : s));
          cacheSheets(next);
          return next;
        });
      } else if (event.type === 'sheet:deleted' && event.payload?.sheetId) {
        const deletedId = event.payload.sheetId;
        setSheets((prev) => {
          const next = prev.filter((s) => s.id !== deletedId);
          cacheSheets(next);
          return next;
        });
        setActiveSheetId((prev) => (prev === deletedId ? null : prev));
      }
    });
  }, [subscribeBoardUpdate, projectId, mySocketId, lists, cacheSheets]);

  // Ensure activeSheetId always points to a valid sheet
  const activeSheet = useMemo(() => {
    if (sheets.length === 0) return null;
    return sheets.find((s) => s.id === activeSheetId) || sheets[0];
  }, [sheets, activeSheetId]);

  const updateActiveSheet = useCallback(
    (updater: (sheet: ProjectSheet) => ProjectSheet, persist = true) => {
      if (!activeSheet) return;
      const updated = updater(activeSheet);
      setSheets((prev) => {
        const next = prev.map((s) => (s.id === updated.id ? updated : s));
        cacheSheets(next);
        return next;
      });
      if (persist) {
        scheduleSave(updated);
      }
    },
    [activeSheet, cacheSheets, scheduleSave]
  );

  // Auto-sync active sheet whenever board lists/tasks change (e.g. moving a card into "An đã xong")
  useEffect(() => {
    if (!initializedRef.current || !activeSheet || !activeSheet.config.autoSyncBoard || lists.length === 0) {
      return;
    }
    const nextRows = syncRowsWithBoard(activeSheet.rows, lists, activeSheet.config);
    const prevKey = JSON.stringify(activeSheet.rows);
    const nextKey = JSON.stringify(nextRows);
    if (prevKey !== nextKey) {
      updateActiveSheet((s) => ({ ...s, rows: nextRows }), true);
    }
  }, [listsSignature]);

  const handleManualSyncBoard = () => {
    if (!activeSheet) return;
    const nextRows = syncRowsWithBoard(activeSheet.rows, lists, activeSheet.config);
    updateActiveSheet((s) => ({ ...s, rows: nextRows }), true);
    toast.success(`Đã đồng bộ ${nextRows.length} dòng từ Board!`);
  };

  const handleToggleIncludedList = (listId: string) => {
    if (!activeSheet) return;
    const current = activeSheet.config.includedListIds || [];
    const nextIds = current.includes(listId)
      ? current.filter((id) => id !== listId)
      : [...current, listId];
    const nextConfig: SheetConfig = { ...activeSheet.config, includedListIds: nextIds };
    const nextRows = syncRowsWithBoard(activeSheet.rows, lists, nextConfig);
    updateActiveSheet((s) => ({ ...s, config: nextConfig, rows: nextRows }), true);
  };

  const handleUpdateConfig = (patch: Partial<SheetConfig>, resync = false) => {
    if (!activeSheet) return;
    const nextConfig: SheetConfig = { ...activeSheet.config, ...patch };
    const nextRows = resync ? syncRowsWithBoard(activeSheet.rows, lists, nextConfig) : activeSheet.rows;
    updateActiveSheet((s) => ({ ...s, config: nextConfig, rows: nextRows }), true);
  };

  const handleUpdateCell = (rowId: string, patch: Partial<SheetRow>) => {
    updateActiveSheet(
      (s) => ({
        ...s,
        rows: s.rows.map((r) => (r.id === rowId ? { ...r, ...patch } : r)),
      }),
      true
    );
  };

  const handleAddEmptyRow = (customDate?: string) => {
    if (!activeSheet) return;
    const targetDate =
      customDate ||
      (dateFilter !== 'ALL' && dateFilter !== 'Chưa ghi ngày' ? dateFilter : format(new Date(), 'dd/MM/yyyy'));
    const newRow: SheetRow = {
      id: `row-manual-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      taskCode: '',
      worker: workerFilter !== 'ALL' && workerFilter !== 'UNASSIGNED' ? workerFilter : '',
      sourceListId: null,
      sourceListTitle: 'Nhập tay',
      sourceTaskId: null,
      date: targetDate,
      images: activeSheet.config.defaultImagesPerTask,
      pricePerImage: null,
      note: '',
      paid: false,
    };
    updateActiveSheet((s) => ({ ...s, rows: [...s.rows, newRow] }), true);
    setCollapsedDates((prev) => ({ ...prev, [normalizeDateLabel(targetDate)]: false }));
  };

  const handleToggleDayPaid = (rowIds: string[], nextPaid: boolean) => {
    const idSet = new Set(rowIds);
    updateActiveSheet(
      (s) => ({
        ...s,
        rows: s.rows.map((r) => (idSet.has(r.id) ? { ...r, paid: nextPaid } : r)),
      }),
      true
    );
  };

  const handleBulkPaste = () => {
    if (!activeSheet) return;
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
      images: activeSheet.config.defaultImagesPerTask,
      pricePerImage: null,
      note: '',
      paid: false,
    }));

    updateActiveSheet((s) => ({ ...s, rows: [...s.rows, ...newRows] }), true);
    setPasteText('');
    setShowPasteBox(false);
    toast.success(`Đã thêm ${newRows.length} task vào ngày ${pasteDate} (${newRows.length * activeSheet.config.defaultImagesPerTask} ảnh)!`);
  };

  const handleDeleteRow = (rowId: string) => {
    updateActiveSheet((s) => ({ ...s, rows: s.rows.filter((r) => r.id !== rowId) }), true);
  };

  const handleCreateNewSheet = async () => {
    const sheetNumber = sheets.length + 1;
    const created = await createDefaultSheetOnServer(lists, `Bảng ${sheetNumber}`);
    if (created) {
      setSheets((prev) => {
        const next = [...prev, created];
        cacheSheets(next);
        return next;
      });
      setActiveSheetId(created.id);
      toast.success(`Đã tạo "${created.name}"`);
    }
  };

  const handleFinishRenameSheet = async () => {
    if (!renamingSheetId) return;
    const trimmed = renameValue.trim();
    const target = sheets.find((s) => s.id === renamingSheetId);
    setRenamingSheetId(null);
    if (!trimmed || !target || trimmed === target.name) return;

    const updated = { ...target, name: trimmed };
    setSheets((prev) => {
      const next = prev.map((s) => (s.id === updated.id ? updated : s));
      cacheSheets(next);
      return next;
    });
    await persistSheetNow(updated);
    toast.success('Đã đổi tên bảng!');
  };

  const handleDeleteSheet = async (sheetId: string) => {
    if (sheets.length <= 1) {
      toast.error('Cần giữ lại ít nhất 1 bảng tính!');
      return;
    }
    const target = sheets.find((s) => s.id === sheetId);
    if (!window.confirm(`Xóa bảng "${target?.name || ''}"?`)) return;

    const remaining = sheets.filter((s) => s.id !== sheetId);
    setSheets(remaining);
    cacheSheets(remaining);
    if (activeSheetId === sheetId) {
      setActiveSheetId(remaining[0]?.id || null);
    }

    if (!sheetId.startsWith('local-')) {
      try {
        const token = localStorage.getItem('token');
        await axios.delete(`${API_URL}/api/board/project/${projectId}/sheets/${sheetId}`, {
          headers: { Authorization: `Bearer ${token}` },
        });
      } catch {
        toast.error('Lỗi xóa bảng trên server');
      }
    }
  };

  // Calculations
  const config = activeSheet?.config || DEFAULT_CONFIG;
  const allRows = activeSheet?.rows || [];

  const workerSummaries = useMemo(() => {
    const map = new Map<
      string,
      { worker: string; key: string; tasks: number; images: number; gross: number; deduction: number; net: number }
    >();
    for (const row of allRows) {
      if (dateFilter !== 'ALL' && normalizeDateLabel(row.date) !== dateFilter) continue;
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
      return {
        ...item,
        deduction,
        net: item.gross - deduction,
      };
    });
  }, [allRows, dateFilter, config.pricePerImage, config.deductionPercent]);

  const dateSummaries = useMemo(() => {
    const map = new Map<
      string,
      { dateLabel: string; sortKey: number; tasks: number; images: number; gross: number; deduction: number; net: number }
    >();
    for (const row of allRows) {
      if (workerFilter === 'UNASSIGNED' && row.worker.trim() !== '') continue;
      if (workerFilter !== 'ALL' && workerFilter !== 'UNASSIGNED' && row.worker.trim() !== workerFilter) continue;
      const dateLabel = normalizeDateLabel(row.date);
      const unitPrice = row.pricePerImage ?? config.pricePerImage;
      const imgs = Math.max(0, Number(row.images) || 0);
      const gross = imgs * unitPrice;

      const cur = map.get(dateLabel) || {
        dateLabel,
        sortKey: parseDateToSortKey(dateLabel),
        tasks: 0,
        images: 0,
        gross: 0,
        deduction: 0,
        net: 0,
      };
      cur.tasks += 1;
      cur.images += imgs;
      cur.gross += gross;
      map.set(dateLabel, cur);
    }
    return Array.from(map.values())
      .map((item) => {
        const deduction = Math.round(item.gross * (config.deductionPercent / 100));
        return {
          ...item,
          deduction,
          net: item.gross - deduction,
        };
      })
      .sort((a, b) => (dateSortOrder === 'desc' ? b.sortKey - a.sortKey : a.sortKey - b.sortKey));
  }, [allRows, workerFilter, dateSortOrder, config.pricePerImage, config.deductionPercent]);

  const filteredRows = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return allRows
      .filter((row) => {
        if (workerFilter === 'UNASSIGNED' && row.worker.trim() !== '') return false;
        if (workerFilter !== 'ALL' && workerFilter !== 'UNASSIGNED' && row.worker.trim() !== workerFilter) return false;
        if (dateFilter !== 'ALL' && normalizeDateLabel(row.date) !== dateFilter) return false;
        if (!q) return true;
        return (
          row.taskCode.toLowerCase().includes(q) ||
          row.worker.toLowerCase().includes(q) ||
          (row.sourceListTitle || '').toLowerCase().includes(q) ||
          row.note.toLowerCase().includes(q) ||
          row.date.toLowerCase().includes(q)
        );
      })
      .sort((a, b) => {
        const ka = parseDateToSortKey(a.date);
        const kb = parseDateToSortKey(b.date);
        if (ka === kb) return 0;
        return dateSortOrder === 'desc' ? kb - ka : ka - kb;
      });
  }, [allRows, workerFilter, dateFilter, dateSortOrder, searchQuery]);

  const groupedByDate = useMemo(() => {
    const groups = new Map<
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
        allPaid: boolean;
        workerBreakdown: Array<{ worker: string; tasks: number; images: number; net: number }>;
      }
    >();

    for (const row of filteredRows) {
      const dateLabel = normalizeDateLabel(row.date);
      let grp = groups.get(dateLabel);
      if (!grp) {
        grp = {
          dateLabel,
          sortKey: parseDateToSortKey(dateLabel),
          rows: [],
          tasks: 0,
          images: 0,
          gross: 0,
          deduction: 0,
          net: 0,
          allPaid: true,
          workerBreakdown: [],
        };
        groups.set(dateLabel, grp);
      }
      grp.rows.push(row);
    }

    return Array.from(groups.values())
      .map((grp) => {
        const perWorker = new Map<string, { worker: string; tasks: number; images: number; gross: number }>();
        let images = 0;
        let gross = 0;
        let allPaid = grp.rows.length > 0;

        for (const r of grp.rows) {
          const imgs = Math.max(0, Number(r.images) || 0);
          const unitPrice = r.pricePerImage ?? config.pricePerImage;
          const rowGross = imgs * unitPrice;
          images += imgs;
          gross += rowGross;
          if (!r.paid) allPaid = false;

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
          return { worker: w.worker, tasks: w.tasks, images: w.images, net: w.gross - wDed };
        });

        return {
          ...grp,
          tasks: grp.rows.length,
          images,
          gross,
          deduction,
          net,
          allPaid,
          workerBreakdown,
        };
      })
      .sort((a, b) => (dateSortOrder === 'desc' ? b.sortKey - a.sortKey : a.sortKey - b.sortKey));
  }, [filteredRows, dateSortOrder, config.pricePerImage, config.deductionPercent]);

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

  const handleExportCsv = () => {
    if (!activeSheet) return;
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
    const escapeCsv = (val: string | number) => `"${String(val).replace(/"/g, '""')}"`;
    const lines = [headers.map(escapeCsv).join(',')];

    const pushRow = (row: SheetRow, idx: number) => {
      const imgs = Math.max(0, Number(row.images) || 0);
      const unitPrice = row.pricePerImage ?? config.pricePerImage;
      const rowGross = imgs * unitPrice;
      const rowDeduction = Math.round(rowGross * (config.deductionPercent / 100));
      const rowNet = rowGross - rowDeduction;
      lines.push(
        [
          idx,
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
    };

    if (groupByDate && groupedByDate.length > 0) {
      let runningIdx = 1;
      for (const group of groupedByDate) {
        for (const row of group.rows) {
          pushRow(row, runningIdx++);
        }
        lines.push(
          [
            '',
            `CỘNG NGÀY ${group.dateLabel}`,
            `${group.tasks} task`,
            '',
            group.dateLabel,
            group.images,
            '',
            group.gross,
            -group.deduction,
            group.net,
            group.allPaid ? 'Đã trả hết' : '',
            '',
          ]
            .map(escapeCsv)
            .join(',')
        );
      }
    } else {
      filteredRows.forEach((row, idx) => pushRow(row, idx + 1));
    }

    lines.push(
      [
        'TỔNG',
        `${totals.tasks} task`,
        '',
        '',
        '',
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

    const blob = new Blob(['\uFEFF' + lines.join('\r\n')], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${projectName || 'NoteJob'}_${activeSheet.name}_${format(new Date(), 'yyyyMMdd')}.csv`;
    a.click();
    URL.revokeObjectURL(url);
    toast.success('Đã xuất file Excel (.csv)!');
  };

  const handleCopyTsv = async () => {
    const header = [
      'STT',
      'Mã Task',
      'Người làm',
      'Nguồn',
      'Ngày',
      'Số ảnh',
      'Đơn giá',
      'Thành tiền',
      `Trừ ${config.deductionPercent}%`,
      'Thực nhận',
      'Ghi chú',
    ].join('\t');

    const body: string[] = [];
    const formatTsvRow = (row: SheetRow, idx: number) => {
      const imgs = Math.max(0, Number(row.images) || 0);
      const unitPrice = row.pricePerImage ?? config.pricePerImage;
      const rowGross = imgs * unitPrice;
      const rowDeduction = Math.round(rowGross * (config.deductionPercent / 100));
      const rowNet = rowGross - rowDeduction;
      return [
        idx,
        row.taskCode,
        row.worker,
        row.sourceListTitle || '',
        row.date,
        imgs,
        unitPrice,
        rowGross,
        -rowDeduction,
        rowNet,
        row.note,
      ].join('\t');
    };

    if (groupByDate && groupedByDate.length > 0) {
      let runningIdx = 1;
      for (const group of groupedByDate) {
        for (const row of group.rows) {
          body.push(formatTsvRow(row, runningIdx++));
        }
        body.push(
          [
            '',
            `CỘNG NGÀY ${group.dateLabel}`,
            `${group.tasks} task`,
            '',
            group.dateLabel,
            group.images,
            '',
            group.gross,
            -group.deduction,
            group.net,
            '',
          ].join('\t')
        );
      }
    } else {
      filteredRows.forEach((row, idx) => body.push(formatTsvRow(row, idx + 1)));
    }

    const footer = [
      'TỔNG',
      `${totals.tasks} task`,
      '',
      '',
      '',
      totals.images,
      '',
      totals.gross,
      -totals.deduction,
      totals.net,
      '',
    ].join('\t');

    try {
      await navigator.clipboard.writeText([header, ...body, footer].join('\n'));
      toast.success('Đã sao chép bảng! Dán (Ctrl+V) thẳng vào Excel hoặc Google Sheets.');
    } catch {
      toast.error('Không thể sao chép vào clipboard');
    }
  };

  const handleOpenInNewTab = () => {
    const query = activeSheet?.id ? `?sheetId=${encodeURIComponent(activeSheet.id)}` : '';
    window.open(`/board/${projectId}/sheet${query}`, '_blank', 'noopener,noreferrer');
  };

  const handleCellKeyDown = (e: React.KeyboardEvent<HTMLInputElement>, rowIndex: number, colIndex: number) => {
    if (e.key === 'Enter' || e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      const delta = e.key === 'ArrowUp' ? -1 : 1;
      const next = document.querySelector<HTMLInputElement>(
        `[data-sheet-cell="${rowIndex + delta}-${colIndex}"]`
      );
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

  return (
    <div className={containerClass} onClick={(e) => e.stopPropagation()}>
      {/* Top Toolbar */}
      <div className="excel-topbar">
        <div className="excel-topbar-left">
          <div className="excel-brand">
            <FileSpreadsheet size={20} color="#10b981" />
            <div>
              <div className="excel-title">
                {activeSheet?.name || 'Bảng tính lương ảnh'}
              </div>
              <div className="excel-subtitle">
                {projectName} • {saving ? 'Đang lưu...' : loading ? 'Đang tải...' : 'Đã đồng bộ'}
              </div>
            </div>
          </div>

          <div className="excel-formula-pill">
            <Calculator size={14} />
            <span>
              1 ảnh = <strong>{formatVnd(config.pricePerImage)}</strong> • 1 task ={' '}
              <strong>{config.defaultImagesPerTask} ảnh</strong> ({formatVnd(config.defaultImagesPerTask * config.pricePerImage)}) • Trừ{' '}
              <strong>{config.deductionPercent}%</strong>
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

      {/* KPI Summary Cards */}
      <div className="excel-kpi-strip">
        <div className="excel-kpi-card">
          <div className="excel-kpi-label">Tổng số Task</div>
          <div className="excel-kpi-value">{formatNumber(totals.tasks)}</div>
          <div className="excel-kpi-sub">
            {dateFilter === 'ALL' ? `${groupedByDate.length} ngày` : `Ngày ${dateFilter}`}
            {' • '}
            {workerFilter === 'ALL' ? 'Tất cả' : workerFilter === 'UNASSIGNED' ? 'Chưa gán' : workerFilter}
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
          <div className="excel-kpi-label">Lương thực nhận (Sau trừ {config.deductionPercent}%)</div>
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

      {/* Date Breakdown & Filter Bar */}
      {dateSummaries.length > 0 && (
        <div className="excel-worker-bar excel-date-bar">
          <div className="excel-worker-bar-label">
            <Calendar size={14} color="#38bdf8" /> Theo ngày:
          </div>
          <button
            type="button"
            className={`excel-worker-chip ${dateFilter === 'ALL' ? 'active' : ''}`}
            onClick={() => setDateFilter('ALL')}
          >
            Tất cả ({dateSummaries.length} ngày)
          </button>
          {dateSummaries.map((d) => (
            <button
              key={d.dateLabel}
              type="button"
              className={`excel-worker-chip excel-date-chip ${dateFilter === d.dateLabel ? 'active' : ''}`}
              onClick={() => setDateFilter(dateFilter === d.dateLabel ? 'ALL' : d.dateLabel)}
              title={`${formatDateHeading(d.dateLabel)} | Gộp: ${formatVnd(d.gross)} | Trừ ${config.deductionPercent}%: -${formatVnd(d.deduction)} | Thực nhận: ${formatVnd(d.net)}`}
            >
              <strong>{d.dateLabel}</strong>
              <span className="excel-worker-chip-meta">
                {d.tasks} task • {d.images} ảnh
              </span>
              <span className="excel-worker-chip-net">{formatVnd(d.net)}</span>
            </button>
          ))}
        </div>
      )}

      {/* Worker Breakdown Bar */}
      {workerSummaries.length > 0 && (
        <div className="excel-worker-bar">
          <div className="excel-worker-bar-label">
            <Users size={14} /> Theo người:
          </div>
          <button
            type="button"
            className={`excel-worker-chip ${workerFilter === 'ALL' ? 'active' : ''}`}
            onClick={() => setWorkerFilter('ALL')}
          >
            Tất cả ({workerSummaries.reduce((acc, w) => acc + w.tasks, 0)})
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
                <div className="excel-popover-title">Chọn các khung Board cần tính lương</div>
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
                    onChange={(e) => handleUpdateConfig({ autoSyncBoard: e.target.checked }, false)}
                  />
                  <span>Tự đồng bộ khi kéo thẻ trên Board</span>
                </label>
              </div>
            )}
          </div>

          <button
            type="button"
            className={`excel-btn ${groupByDate ? 'excel-btn-accent' : ''}`}
            onClick={() => setGroupByDate((v) => !v)}
            title="Chia bảng thành từng nhóm ngày kèm dòng tổng từng ngày"
          >
            <Calendar size={14} />
            <span>Chia theo ngày</span>
          </button>

          <button
            type="button"
            className="excel-btn"
            onClick={() => setDateSortOrder((prev) => (prev === 'desc' ? 'asc' : 'desc'))}
            title="Đổi thứ tự sắp xếp ngày mới nhất / cũ nhất"
          >
            <ArrowUpDown size={14} />
            <span className="hide-on-mobile">{dateSortOrder === 'desc' ? 'Mới nhất' : 'Cũ nhất'}</span>
          </button>

          <div style={{ position: 'relative' }}>
            <button
              type="button"
              className="excel-btn"
              onClick={() => setShowAddDayPicker((v) => !v)}
              title="Tạo dòng mới cho một ngày cụ thể"
            >
              <Calendar size={14} />
              <span>+ Thêm ngày</span>
            </button>
            {showAddDayPicker && (
              <div className="excel-list-picker-popover" style={{ width: '240px', right: 0, left: 'auto' }}>
                <div className="excel-popover-title">Chọn ngày muốn thêm</div>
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
                  onClick={() => {
                    const label = isoToDdmmyyyy(newDayIso);
                    handleAddEmptyRow(label);
                    setDateFilter('ALL');
                    setShowAddDayPicker(false);
                    toast.success(`Đã thêm dòng mới vào ngày ${label}`);
                  }}
                >
                  <Plus size={14} /> Thêm vào ngày {isoToDdmmyyyy(newDayIso)}
                </button>
              </div>
            )}
          </div>

          <button type="button" className="excel-btn" onClick={handleManualSyncBoard} title="Kéo các task mới từ khung đã chọn vào bảng">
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
            <span>Thêm dòng</span>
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
              <span>Ngày:</span>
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
              <Plus size={14} /> Thêm tất cả vào bảng ({config.defaultImagesPerTask} ảnh/task)
            </button>
            <button type="button" className="excel-btn" onClick={() => setShowPasteBox(false)}>
              Hủy
            </button>
          </div>
        </div>
      )}

      {/* Excel-Style Spreadsheet Table */}
      <div className="excel-grid-scroll">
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
              <th style={{ minWidth: '100px' }}>Ngày</th>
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
                  Chưa có dòng dữ liệu nào. Bấm <strong>"Đồng bộ Board"</strong> để tự lấy các task từ khung đã xong, hoặc bấm{' '}
                  <strong>"Thêm dòng" / "Dán nhanh"</strong>.
                </td>
              </tr>
            ) : (() => {
              let globalRowIndex = 0;

              const renderDataRow = (row: SheetRow, displayStt: number) => {
                const navRowIndex = globalRowIndex++;
                const imgs = Math.max(0, Number(row.images) || 0);
                const unitPrice = row.pricePerImage ?? config.pricePerImage;
                const gross = imgs * unitPrice;
                const deduction = Math.round(gross * (config.deductionPercent / 100));
                const net = gross - deduction;

                return (
                  <tr key={row.id} className={row.paid ? 'excel-row-paid' : ''}>
                    <td className="excel-row-num">{displayStt}</td>
                    <td className="excel-cell">
                      <input
                        data-sheet-cell={`${navRowIndex}-0`}
                        className="excel-input excel-input-bold"
                        value={row.taskCode}
                        placeholder="Mã task..."
                        onChange={(e) => handleUpdateCell(row.id, { taskCode: e.target.value })}
                        onKeyDown={(e) => handleCellKeyDown(e, navRowIndex, 0)}
                      />
                    </td>
                    <td className="excel-cell">
                      <input
                        data-sheet-cell={`${navRowIndex}-1`}
                        className="excel-input"
                        value={row.worker}
                        placeholder="Người làm..."
                        onChange={(e) => handleUpdateCell(row.id, { worker: e.target.value })}
                        onKeyDown={(e) => handleCellKeyDown(e, navRowIndex, 1)}
                      />
                    </td>
                    <td className="excel-cell excel-cell-readonly">
                      <span className={`excel-source-tag ${row.sourceTaskId ? 'synced' : 'manual'}`}>
                        {row.sourceListTitle || 'Nhập tay'}
                      </span>
                    </td>
                    <td className="excel-cell">
                      <input
                        data-sheet-cell={`${navRowIndex}-2`}
                        className="excel-input excel-input-center"
                        value={row.date}
                        placeholder="dd/MM/yyyy"
                        onChange={(e) => handleUpdateCell(row.id, { date: e.target.value })}
                        onKeyDown={(e) => handleCellKeyDown(e, navRowIndex, 2)}
                      />
                    </td>
                    <td className="excel-cell">
                      <input
                        data-sheet-cell={`${navRowIndex}-3`}
                        type="number"
                        min={0}
                        className="excel-input excel-input-num"
                        value={row.images}
                        onChange={(e) =>
                          handleUpdateCell(row.id, { images: Math.max(0, Number(e.target.value) || 0) })
                        }
                        onKeyDown={(e) => handleCellKeyDown(e, navRowIndex, 3)}
                      />
                    </td>
                    <td className="excel-cell">
                      <input
                        data-sheet-cell={`${navRowIndex}-4`}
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
                        onKeyDown={(e) => handleCellKeyDown(e, navRowIndex, 4)}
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
                        data-sheet-cell={`${navRowIndex}-5`}
                        className="excel-input"
                        value={row.note}
                        placeholder="Ghi chú..."
                        onChange={(e) => handleUpdateCell(row.id, { note: e.target.value })}
                        onKeyDown={(e) => handleCellKeyDown(e, navRowIndex, 5)}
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
              };

              if (!groupByDate) {
                return filteredRows.map((row, idx) => renderDataRow(row, idx + 1));
              }

              return groupedByDate.map((group) => {
                const isCollapsed = Boolean(collapsedDates[group.dateLabel]);
                const groupRowIds = group.rows.map((r) => r.id);

                return (
                  <React.Fragment key={group.dateLabel}>
                    <tr className="excel-date-group-row">
                      <td colSpan={13}>
                        <div className="excel-date-group-inner">
                          <div className="excel-date-group-left">
                            <button
                              type="button"
                              className="excel-date-collapse-btn"
                              onClick={() =>
                                setCollapsedDates((prev) => ({
                                  ...prev,
                                  [group.dateLabel]: !prev[group.dateLabel],
                                }))
                              }
                            >
                              {isCollapsed ? <ChevronRight size={15} /> : <ChevronDown size={15} />}
                              <Calendar size={14} color="#38bdf8" />
                              <span className="excel-date-heading">{formatDateHeading(group.dateLabel)}</span>
                            </button>

                            <div className="excel-date-workers">
                              {group.workerBreakdown.map((wb) => (
                                <span key={wb.worker} className="excel-date-worker-pill">
                                  <strong>{wb.worker}</strong>: {wb.tasks} task ({formatVnd(wb.net)})
                                </span>
                              ))}
                            </div>

                            <button
                              type="button"
                              className="excel-date-add-btn"
                              onClick={() =>
                                handleAddEmptyRow(
                                  group.dateLabel === 'Chưa ghi ngày'
                                    ? format(new Date(), 'dd/MM/yyyy')
                                    : group.dateLabel
                                )
                              }
                              title={`Thêm dòng mới vào ngày ${group.dateLabel}`}
                            >
                              <Plus size={12} /> Thêm dòng
                            </button>
                          </div>

                          <div className="excel-date-group-right">
                            <span>{group.tasks} task</span>
                            <span>•</span>
                            <span style={{ color: '#7dd3fc' }}>{formatNumber(group.images)} ảnh</span>
                            <span>•</span>
                            <span>Gộp: {formatVnd(group.gross)}</span>
                            <span>•</span>
                            <span className="excel-date-group-net">Thực nhận: {formatVnd(group.net)}</span>
                          </div>
                        </div>
                      </td>
                    </tr>

                    {!isCollapsed && group.rows.map((row, idx) => renderDataRow(row, idx + 1))}

                    {!isCollapsed && (
                      <tr className="excel-date-subtotal-row">
                        <td className="excel-row-num">∑</td>
                        <td colSpan={4} style={{ padding: '7px 10px', fontWeight: 700, fontSize: '12px' }}>
                          Cộng ngày {group.dateLabel} ({group.tasks} task)
                        </td>
                        <td className="excel-subtotal-num">{formatNumber(group.images)} ảnh</td>
                        <td className="excel-subtotal-num" style={{ color: 'var(--text-muted)' }}>—</td>
                        <td className="excel-subtotal-num">{formatVnd(group.gross)}</td>
                        <td className="excel-subtotal-num" style={{ color: '#fca5a5' }}>-{formatVnd(group.deduction)}</td>
                        <td className="excel-subtotal-num excel-subtotal-net">{formatVnd(group.net)}</td>
                        <td className="excel-cell excel-cell-check">
                          <input
                            type="checkbox"
                            checked={group.allPaid}
                            onChange={(e) => handleToggleDayPaid(groupRowIds, e.target.checked)}
                            title={`Đánh dấu tất cả task ngày ${group.dateLabel} đã thanh toán`}
                          />
                        </td>
                        <td colSpan={2} style={{ padding: '6px 10px', fontSize: '11px', color: 'var(--text-muted)' }}>
                          {group.allPaid ? 'Đã trả hết ngày này' : 'Tick để trả cả ngày'}
                        </td>
                      </tr>
                    )}
                  </React.Fragment>
                );
              });
            })()}
          </tbody>
          <tfoot>
            <tr className="excel-total-row">
              <td className="excel-row-num">∑</td>
              <td colSpan={4} style={{ padding: '10px 12px', fontWeight: 700 }}>
                TỔNG CỘNG ({totals.tasks} task)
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
              <td colSpan={3} style={{ padding: '8px 12px', fontSize: '12px', color: 'var(--text-muted)' }}>
                {totals.paidNet > 0 ? `Còn chưa trả: ${formatVnd(totals.unpaidNet)}` : ''}
              </td>
            </tr>
          </tfoot>
        </table>
      </div>

      {/* Excel Bottom Sheet Tabs */}
      <div className="excel-tabs-bar">
        <div className="excel-tabs-list">
          {sheets.map((sheet) => {
            const isActive = sheet.id === activeSheet?.id;
            const isRenaming = renamingSheetId === sheet.id;
            return (
              <div
                key={sheet.id}
                className={`excel-sheet-tab ${isActive ? 'active' : ''}`}
                onClick={() => setActiveSheetId(sheet.id)}
                onDoubleClick={() => {
                  setRenamingSheetId(sheet.id);
                  setRenameValue(sheet.name);
                }}
              >
                {isRenaming ? (
                  <div style={{ display: 'flex', alignItems: 'center', gap: '4px' }} onClick={(e) => e.stopPropagation()}>
                    <input
                      autoFocus
                      className="excel-tab-rename-input"
                      value={renameValue}
                      onChange={(e) => setRenameValue(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') handleFinishRenameSheet();
                        if (e.key === 'Escape') setRenamingSheetId(null);
                      }}
                      onBlur={handleFinishRenameSheet}
                    />
                    <button type="button" className="excel-tab-mini-btn" onClick={handleFinishRenameSheet}>
                      <Check size={12} />
                    </button>
                  </div>
                ) : (
                  <>
                    <FileSpreadsheet size={13} color={isActive ? '#10b981' : 'currentColor'} />
                    <span>{sheet.name}</span>
                    {isActive && (
                      <>
                        <button
                          type="button"
                          className="excel-tab-mini-btn"
                          onClick={(e) => {
                            e.stopPropagation();
                            setRenamingSheetId(sheet.id);
                            setRenameValue(sheet.name);
                          }}
                          title="Đổi tên bảng"
                        >
                          <Pencil size={11} />
                        </button>
                        {sheets.length > 1 && (
                          <button
                            type="button"
                            className="excel-tab-mini-btn danger"
                            onClick={(e) => {
                              e.stopPropagation();
                              handleDeleteSheet(sheet.id);
                            }}
                            title="Xóa bảng này"
                          >
                            <X size={12} />
                          </button>
                        )}
                      </>
                    )}
                  </>
                )}
              </div>
            );
          })}

          <button
            type="button"
            className="excel-add-tab-btn"
            onClick={handleCreateNewSheet}
            title="Tạo thêm 1 bảng tính mới (Sheet mới)"
          >
            <Plus size={14} /> Thêm bảng
          </button>
        </div>

        <div className="excel-tabs-hint hide-on-mobile">
          Nhấn đúp tên bảng để đổi tên • Enter / ↑↓ để chuyển ô như Excel
        </div>
      </div>
    </div>
  );
};

export default ExcelSheetView;
