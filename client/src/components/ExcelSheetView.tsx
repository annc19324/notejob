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
}

export interface SheetRow {
  id: string;
  taskCode: string;
  worker: string;
  sourceListId?: string | null;
  sourceListTitle?: string;
  sourceTaskId?: string | null;
  date: string;
  sortTime?: number;
  manualDateEdited?: boolean;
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
};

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

function parseDateStringToMs(dateStr?: string): number {
  const trimmed = (dateStr || '').trim();
  if (!trimmed) return 0;
  const dmy = trimmed.match(/^(\d{1,2})[\/\-](\d{1,2})[\/\-](\d{4})$/);
  if (dmy) {
    const d = new Date(parseInt(dmy[3], 10), parseInt(dmy[2], 10) - 1, parseInt(dmy[1], 10), 12, 0, 0);
    return Number.isNaN(d.getTime()) ? 0 : d.getTime();
  }
  const parsed = new Date(trimmed);
  return Number.isNaN(parsed.getTime()) ? 0 : parsed.getTime();
}

function isoToDdmmyyyy(iso: string): string {
  const m = iso.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!m) return '';
  return `${m[3]}/${m[2]}/${m[1]}`;
}

function ddmmyyyyToIso(dateLabel: string): string {
  const trimmed = (dateLabel || '').trim();
  const dmy = trimmed.match(/^(\d{1,2})[\/\-](\d{1,2})[\/\-](\d{4})$/);
  if (dmy) {
    return `${dmy[3]}-${dmy[2].padStart(2, '0')}-${dmy[1].padStart(2, '0')}`;
  }
  return '';
}

/**
 * Extract the task's TRUE immutable timestamp from TaskActivity / createdAt.
 * NEVER falls back to Date.now() so syncing never stamps fake "current sync time" dates!
 */
function getTaskRealTimestampInfo(task: BoardTaskItem, listTitle: string): { date: string; sortTime: number } {
  const activities = task.activities || [];
  let rawIso: string | undefined;

  if (activities.length > 0) {
    const moveToThisList = activities.find(
      (a) => a.content && a.content.includes(`Đã di chuyển thẻ sang: ${listTitle}`)
    );
    if (moveToThisList?.createdAt) {
      rawIso = moveToThisList.createdAt;
    } else if (activities[0]?.createdAt) {
      rawIso = activities[0].createdAt;
    }
  }

  if (!rawIso) {
    // Prefer createdAt over updatedAt because legacy moveTask bug could overwrite updatedAt
    rawIso = task.createdAt || task.updatedAt;
  }

  if (!rawIso) {
    return { date: '', sortTime: 0 };
  }

  const d = new Date(rawIso);
  if (Number.isNaN(d.getTime())) {
    return { date: '', sortTime: 0 };
  }

  return {
    date: format(d, 'dd/MM/yyyy'),
    sortTime: d.getTime(),
  };
}

function normalizeConfig(raw: any, lists: BoardList[]): SheetConfig {
  const excludedSet = new Set<string>(Array.isArray(raw?.excludedListIds) ? raw.excludedListIds : []);
  const hasConfigured = Boolean(raw?.hasConfiguredLists);
  let included: string[];

  if (Array.isArray(raw?.includedListIds) && (raw.includedListIds.length > 0 || hasConfigured)) {
    included = [...raw.includedListIds];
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

      const realInfo = getTaskRealTimestampInfo(task, list.title);
      const prev = existingByTaskId.get(task.id);

      if (prev) {
        const prevListWorker = prev.sourceListTitle ? extractWorkerName(prev.sourceListTitle) : '';
        const shouldUpdateWorker = !prev.worker || prev.worker === prevListWorker;

        // Respect manual user date edits; otherwise use true immutable activity timestamp (never sync time!)
        const keepManualDate = Boolean(prev.manualDateEdited);
        const nextDate = keepManualDate ? prev.date : (realInfo.date || prev.date);
        const nextSortTime = keepManualDate
          ? (prev.sortTime || parseDateStringToMs(prev.date))
          : (realInfo.sortTime || prev.sortTime || parseDateStringToMs(prev.date));

        syncedRows.push({
          ...prev,
          taskCode: content,
          sourceListId: list.id,
          sourceListTitle: list.title,
          worker: shouldUpdateWorker ? workerFromList : prev.worker,
          date: nextDate,
          sortTime: nextSortTime,
        });
      } else {
        syncedRows.push({
          id: `row-task-${task.id}`,
          taskCode: content,
          worker: workerFromList,
          sourceListId: list.id,
          sourceListTitle: list.title,
          sourceTaskId: task.id,
          date: realInfo.date,
          sortTime: realInfo.sortTime,
          manualDateEdited: false,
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

  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [loadedVersion, setLoadedVersion] = useState(0);

  // Filters & popovers
  const [searchQuery, setSearchQuery] = useState('');
  const [workerFilter, setWorkerFilter] = useState<string>('ALL');
  const [showListPicker, setShowListPicker] = useState(false);
  const [showPasteBox, setShowPasteBox] = useState(false);
  const [pasteText, setPasteText] = useState('');
  const [pasteWorker, setPasteWorker] = useState('');
  const [pasteDateIso, setPasteDateIso] = useState(() => format(new Date(), 'yyyy-MM-dd'));

  const saveTimerRef = useRef<number | null>(null);
  const listsRef = useRef<BoardList[]>(lists);
  listsRef.current = lists;

  const listsSignature = useMemo(
    () =>
      lists
        .map(
          (l) =>
            `${l.id}:${l.title}:${(l.tasks || [])
              .map((t) => `${t.id}=${t.content}@${t.activities?.[0]?.createdAt || t.createdAt || ''}`)
              .join(',')}`
        )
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

  // Load workbook from DB and sync safely with Board without touching real task dates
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

  // Listen for realtime sheet updates from other tabs or users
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

  // Automatic LIVE synchronization whenever Kanban Board changes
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

  // Worker summaries across ALL rows in the single unified sheet
  const workerSummaries = useMemo(() => {
    const map = new Map<
      string,
      { worker: string; key: string; tasks: number; images: number; gross: number; deduction: number; net: number }
    >();
    for (const row of allRows) {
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
  }, [allRows, config.pricePerImage, config.deductionPercent]);

  // All tasks in ONE single table, strictly sorted NEWEST FIRST!
  const filteredRows = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return allRows
      .filter((row) => {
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
      })
      .sort((a, b) => {
        const ta = a.sortTime ?? parseDateStringToMs(a.date);
        const tb = b.sortTime ?? parseDateStringToMs(b.date);
        return tb - ta;
      });
  }, [allRows, workerFilter, searchQuery]);

  // Totals for KPI cards & footer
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
    toast.success(`Đã đồng bộ ${nextRows.length} task từ Board (giữ nguyên thời gian gốc)!`);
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
    const isDateEdit = Object.prototype.hasOwnProperty.call(patch, 'date');

    updateWorkbook(
      (s) => ({
        ...s,
        rows: s.rows.map((r) => {
          if (r.id !== rowId) return r;
          if (isDateEdit) {
            const nextDate = patch.date ?? '';
            return {
              ...r,
              ...patch,
              manualDateEdited: true,
              sortTime: parseDateStringToMs(nextDate) || r.sortTime || 0,
            };
          }
          return { ...r, ...patch };
        }),
      }),
      true
    );

    // Only update task date on the Board when the user manually edits the date cell
    if (isDateEdit && patch.date && targetRow?.sourceTaskId) {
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

  const handleAddEmptyRow = () => {
    if (!workbook) return;
    const now = Date.now();
    const newRow: SheetRow = {
      id: `row-manual-${now}-${Math.random().toString(36).slice(2, 6)}`,
      taskCode: '',
      worker: workerFilter !== 'ALL' && workerFilter !== 'UNASSIGNED' ? workerFilter : '',
      sourceListId: null,
      sourceListTitle: 'Nhập tay',
      sourceTaskId: null,
      date: format(new Date(now), 'dd/MM/yyyy'),
      sortTime: now,
      manualDateEdited: true,
      images: workbook.config.defaultImagesPerTask,
      pricePerImage: null,
      note: '',
      paid: false,
    };
    updateWorkbook((s) => ({ ...s, rows: [newRow, ...s.rows] }), true);
  };

  const handleToggleAllPaid = (rowIds: string[], nextPaid: boolean) => {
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

    const pasteDate = isoToDdmmyyyy(pasteDateIso) || format(new Date(), 'dd/MM/yyyy');
    const baseMs = parseDateStringToMs(pasteDate) || Date.now();
    const nowOffset = Date.now() % 86400000;
    const newRows: SheetRow[] = tokens.map((code, idx) => ({
      id: `row-paste-${Date.now()}-${idx}`,
      taskCode: code,
      worker: pasteWorker.trim(),
      sourceListId: null,
      sourceListTitle: 'Dán nhanh',
      sourceTaskId: null,
      date: pasteDate,
      sortTime: baseMs + nowOffset - idx,
      manualDateEdited: true,
      images: workbook.config.defaultImagesPerTask,
      pricePerImage: null,
      note: '',
      paid: false,
    }));

    updateWorkbook((s) => ({ ...s, rows: [...newRows, ...s.rows] }), true);
    setPasteText('');
    setShowPasteBox(false);
    toast.success(`Đã thêm ${newRows.length} task (${newRows.length * workbook.config.defaultImagesPerTask} ảnh)!`);
  };

  const handleDeleteRow = (rowId: string) => {
    updateWorkbook((s) => ({ ...s, rows: s.rows.filter((r) => r.id !== rowId) }), true);
  };

  const handleExportCsv = () => {
    const escapeCsv = (val: string | number) => `"${String(val).replace(/"/g, '""')}"`;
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
    a.download = `${projectName || 'NoteJob'}_BangTinh_${format(new Date(), 'yyyyMMdd')}.csv`;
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

    const body = filteredRows.map((row, idx) => {
      const imgs = Math.max(0, Number(row.images) || 0);
      const unitPrice = row.pricePerImage ?? config.pricePerImage;
      const rowGross = imgs * unitPrice;
      const rowDeduction = Math.round(rowGross * (config.deductionPercent / 100));
      const rowNet = rowGross - rowDeduction;
      return [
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
        row.note,
      ].join('\t');
    });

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
    window.open(`/board/${projectId}/sheet`, '_blank', 'noopener,noreferrer');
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

  return (
    <div className={containerClass} onClick={(e) => e.stopPropagation()}>
      {/* Top Toolbar */}
      <div className="excel-topbar">
        <div className="excel-topbar-left">
          <div className="excel-brand">
            <FileSpreadsheet size={20} color="#10b981" />
            <div>
              <div className="excel-title">Bảng tính lương ảnh (Toàn bộ • Mới nhất lên đầu)</div>
              <div className="excel-subtitle">
                {projectName} • {saving ? 'Đang lưu...' : loading ? 'Đang tải...' : config.autoSyncBoard ? 'Tự đồng bộ theo Board' : 'Chế độ thủ công'}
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

      {/* KPI Summary Cards */}
      <div className="excel-kpi-strip">
        <div className="excel-kpi-card">
          <div className="excel-kpi-label">Tổng số Task</div>
          <div className="excel-kpi-value">{formatNumber(totals.tasks)}</div>
          <div className="excel-kpi-sub">
            {workerFilter === 'ALL' ? 'Tất cả người làm' : `Lọc: ${workerFilter === 'UNASSIGNED' ? 'Chưa gán' : workerFilter}`}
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
            Tất cả ({allRows.length})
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

          <button type="button" className="excel-btn" onClick={handleManualSyncBoard} title="Đồng bộ task từ Board (giữ nguyên thời gian gốc)">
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

          <button type="button" className="excel-btn excel-btn-primary" onClick={handleAddEmptyRow}>
            <Plus size={14} />
            <span>Thêm dòng</span>
          </button>

          <div className="excel-search-box">
            <Search size={13} color="var(--text-muted)" />
            <input
              type="text"
              placeholder="Tìm mã task, người, ngày..."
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

      {/* Single Unified Excel Table — All Tasks, Newest First */}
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
              <th style={{ minWidth: '115px' }}>Ngày</th>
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
                  Chưa có task nào. Kéo thẻ vào khung đã xong trên Board để tự động đồng bộ, hoặc bấm{' '}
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
                          toast.success(`Đã đổi ngày task ${row.taskCode || ''} thành ${nextDate || '(trống)'}`);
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
              <td className="excel-cell excel-cell-check">
                {filteredRows.length > 0 && (
                  <input
                    type="checkbox"
                    checked={filteredRows.every((r) => Boolean(r.paid))}
                    onChange={(e) =>
                      handleToggleAllPaid(
                        filteredRows.map((r) => r.id),
                        e.target.checked
                      )
                    }
                    title="Đánh dấu tất cả task đang xem đã thanh toán"
                  />
                )}
              </td>
              <td colSpan={2} style={{ padding: '8px 12px', fontSize: '12px', color: 'var(--text-muted)' }}>
                {totals.paidNet > 0 ? `Còn chưa trả: ${formatVnd(totals.unpaidNet)}` : 'Tick để trả tất cả'}
              </td>
            </tr>
          </tfoot>
        </table>
      </div>

      {/* Bottom Status Footer */}
      <div className="excel-tabs-bar">
        <div style={{ display: 'flex', alignItems: 'center', gap: '10px', fontSize: '12px', color: 'var(--text-muted)' }}>
          <span>
            Tất cả task hiển thị trong 1 bảng • Task mới nhất tự động lên đầu • Đồng bộ giữ nguyên thời gian gốc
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
