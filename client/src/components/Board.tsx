import { useState, useEffect, useRef, useCallback } from 'react';
import { DragDropContext, Droppable, Draggable } from '@hello-pangea/dnd';
import { LogOut, Plus, Trash2, UserCircle, Settings, Camera, LayoutGrid, ChevronDown, Check, UserPlus, Users, Pencil, Bell, Shield, History, GripVertical, FileSpreadsheet, ExternalLink, Eye, EyeOff, Link2, Lock } from 'lucide-react';
import { useNavigate, useParams } from 'react-router-dom';
import axios from 'axios';
import toast from 'react-hot-toast';
import SettingsModal from './SettingsModal';
import InviteModal from './InviteModal';
import MembersModal from './MembersModal';
import WorkspaceModal from './WorkspaceModal';
import PromptModal from './PromptModal';
import ConfirmModal from './ConfirmModal';
import SocialDrawer from './SocialDrawer';
import AdminModal from './AdminModal';
import PresenceBar from './PresenceBar';
import ExcelSheetView from './ExcelSheetView';
import { useCollaboration, notifyAuthChanged } from '../context/CollaborationContext';
import { compressAvatarFile } from '../utils/image';
import { format } from 'date-fns';

export default function Board() {
  const navigate = useNavigate();
  const { id: routeProjectId } = useParams();
  const {
    mySocketId,
    sameRoutePeers,
    setPageContext,
    emitDragState,
    emitDragListState,
    emitTypingState,
    emitScrollSync,
    notifyProfileUpdated,
    subscribeBoardUpdate,
    subscribeProjectsUpdate,
    subscribeProfileUpdate,
    emitHiddenListsSync,
    requestHiddenListsSync,
    subscribeHiddenListsSync,
  } = useCollaboration();

  const [data, setData] = useState<any>(() => {
    const cached = localStorage.getItem(`cachedBoardData_${routeProjectId || 'default'}`);
    if (cached) return JSON.parse(cached);
    const generalCached = localStorage.getItem('cachedBoardData');
    return generalCached ? JSON.parse(generalCached) : { currentProject: null, allProjects: [] };
  });
  const [user, setUser] = useState<any>(null);
  const [isSyncing, setIsSyncing] = useState(false);

  const [newTaskContents, setNewTaskContents] = useState<Record<string, string>>({});

  const [newListTitle, setNewListTitle] = useState('');
  const [isAddingList, setIsAddingList] = useState(false);

  // Dropdown states
  const [isProfileOpen, setIsProfileOpen] = useState(false);
  const [isWorkspaceOpen, setIsWorkspaceOpen] = useState(false);
  const [isHiddenMenuOpen, setIsHiddenMenuOpen] = useState(false);

  // Per-project hidden lists (local by default; optional realtime sync via header toggle)
  const activeProjectKey = data.currentProject?.id || routeProjectId || 'default';
  const [hiddenListIds, setHiddenListIds] = useState<string[]>(() => {
    try {
      const saved = localStorage.getItem(`hiddenLists_${routeProjectId || 'default'}`);
      return saved ? JSON.parse(saved) : [];
    } catch {
      return [];
    }
  });
  const [syncHiddenLists, setSyncHiddenLists] = useState<boolean>(() => {
    try {
      return localStorage.getItem(`syncHiddenLists_${routeProjectId || 'default'}`) === 'true';
    } catch {
      return false;
    }
  });
  const [explicitPrivateHidden, setExplicitPrivateHidden] = useState<boolean>(false);
  const hiddenListIdsRef = useRef<string[]>(hiddenListIds);
  const explicitPrivateHiddenRef = useRef<boolean>(explicitPrivateHidden);
  hiddenListIdsRef.current = hiddenListIds;
  explicitPrivateHiddenRef.current = explicitPrivateHidden;

  // Load saved hidden lists & sync preference when switching project
  useEffect(() => {
    try {
      const savedHidden = localStorage.getItem(`hiddenLists_${activeProjectKey}`);
      setHiddenListIds(savedHidden ? JSON.parse(savedHidden) : []);
      const savedSync = localStorage.getItem(`syncHiddenLists_${activeProjectKey}`) === 'true';
      setSyncHiddenLists(savedSync);
      setExplicitPrivateHidden(false);
    } catch {
      setHiddenListIds([]);
      setSyncHiddenLists(false);
    }
  }, [activeProjectKey]);

  const applyLocalHiddenLists = useCallback(
    (nextIds: string[]) => {
      setHiddenListIds(nextIds);
      try {
        localStorage.setItem(`hiddenLists_${activeProjectKey}`, JSON.stringify(nextIds));
      } catch {
        // ignore storage errors
      }
    },
    [activeProjectKey]
  );

  const handleToggleHideList = useCallback(
    (listId: string) => {
      const current = hiddenListIdsRef.current;
      const nextIds = current.includes(listId)
        ? current.filter((id) => id !== listId)
        : [...current, listId];
      applyLocalHiddenLists(nextIds);
      if (syncHiddenLists && data.currentProject?.id) {
        emitHiddenListsSync(data.currentProject.id, nextIds);
      }
    },
    [applyLocalHiddenLists, syncHiddenLists, data.currentProject?.id, emitHiddenListsSync]
  );

  const handleShowAllLists = useCallback(() => {
    applyLocalHiddenLists([]);
    if (syncHiddenLists && data.currentProject?.id) {
      emitHiddenListsSync(data.currentProject.id, []);
    }
    setIsHiddenMenuOpen(false);
  }, [applyLocalHiddenLists, syncHiddenLists, data.currentProject?.id, emitHiddenListsSync]);

  const handleToggleSyncHiddenLists = useCallback(() => {
    const nextSync = !syncHiddenLists;
    setSyncHiddenLists(nextSync);
    try {
      localStorage.setItem(`syncHiddenLists_${activeProjectKey}`, String(nextSync));
    } catch {
      // ignore
    }

    if (nextSync) {
      setExplicitPrivateHidden(false);
      if (data.currentProject?.id) {
        if (hiddenListIdsRef.current.length > 0) {
          emitHiddenListsSync(data.currentProject.id, hiddenListIdsRef.current);
        } else {
          requestHiddenListsSync(data.currentProject.id);
        }
      }
      toast.success('Đã bật đồng bộ ẩn khung với tài khoản khác trên bảng này');
    } else {
      setExplicitPrivateHidden(true);
      toast('Đã tắt đồng bộ ẩn khung — chỉ ẩn riêng trên màn hình của bạn', { icon: '🔒' });
    }
  }, [syncHiddenLists, activeProjectKey, data.currentProject?.id, emitHiddenListsSync, requestHiddenListsSync]);

  // Listen for incoming hidden-list sync broadcasts
  useEffect(() => {
    const projectId = data.currentProject?.id || routeProjectId;
    return subscribeHiddenListsSync((event) => {
      if (!projectId || event.projectId !== projectId) return;
      if (event.actorSocketId && event.actorSocketId === mySocketId) return;
      if (explicitPrivateHiddenRef.current) return;

      const prevLocal = hiddenListIdsRef.current;
      applyLocalHiddenLists(event.hiddenListIds);
      setSyncHiddenLists(true);
      try {
        localStorage.setItem(`syncHiddenLists_${activeProjectKey}`, 'true');
      } catch {
        // ignore
      }

      if (event.actorName) {
        toast(
          (t) => (
            <div style={{ display: 'flex', alignItems: 'center', gap: '10px', fontSize: '13px' }}>
              <span>
                <strong>{event.actorName}</strong> đã đồng bộ ẩn khung ({event.hiddenListIds.length} khung ẩn)
              </span>
              <button
                type="button"
                onClick={() => {
                  toast.dismiss(t.id);
                  setSyncHiddenLists(false);
                  setExplicitPrivateHidden(true);
                  applyLocalHiddenLists(prevLocal);
                  try {
                    localStorage.setItem(`syncHiddenLists_${activeProjectKey}`, 'false');
                  } catch {
                    // ignore
                  }
                }}
                style={{
                  background: '#334155',
                  color: '#f8fafc',
                  border: 'none',
                  borderRadius: '6px',
                  padding: '4px 8px',
                  fontSize: '11px',
                  fontWeight: 600,
                  cursor: 'pointer',
                  whiteSpace: 'nowrap',
                }}
              >
                Không đồng bộ
              </button>
            </div>
          ),
          { id: 'hidden-list-sync-toast', duration: 4500 }
        );
      }
    });
  }, [subscribeHiddenListsSync, data.currentProject?.id, routeProjectId, mySocketId, applyLocalHiddenLists, activeProjectKey]);

  // Modal states
  const [showSettings, setShowSettings] = useState(false);
  const [showInviteModal, setShowInviteModal] = useState(false);
  const [showMembersModal, setShowMembersModal] = useState(false);
  const [showWorkspaceModal, setShowWorkspaceModal] = useState(false);
  const [showSocialDrawer, setShowSocialDrawer] = useState(false);
  const [showAdminModal, setShowAdminModal] = useState(false);
  const [sheetViewMode, setSheetViewMode] = useState<'closed' | 'overlay' | 'dock'>('closed');

  const [confirmState, setConfirmState] = useState<any>({ isOpen: false });
  const [promptState, setPromptState] = useState<any>({ isOpen: false });
  const [historyTask, setHistoryTask] = useState<any>(null);

  const [listWidths, setListWidths] = useState<Record<string, number>>(() => {
    const saved = localStorage.getItem('listWidths');
    return saved ? JSON.parse(saved) : {};
  });
  const [resizingState, setResizingState] = useState<{ id: string, startX: number, startWidth: number } | null>(null);

  useEffect(() => {
    if (!resizingState) return;
    const handleMouseMove = (e: MouseEvent) => {
      const deltaX = e.clientX - resizingState.startX;
      const newWidth = Math.max(250, resizingState.startWidth + deltaX);
      setListWidths(prev => {
        const updated = { ...prev, [resizingState.id]: newWidth };
        localStorage.setItem('listWidths', JSON.stringify(updated));
        return updated;
      });
    };
    const handleMouseUp = () => setResizingState(null);
    window.addEventListener('mousemove', handleMouseMove);
    window.addEventListener('mouseup', handleMouseUp);
    return () => {
      window.removeEventListener('mousemove', handleMouseMove);
      window.removeEventListener('mouseup', handleMouseUp);
    };
  }, [resizingState]);

  const fileInputRef = useRef<HTMLInputElement>(null);

  const fetchBoardData = useCallback(async (projectId?: string, silent = false) => {
    try {
      const token = localStorage.getItem('token');
      if (!token) return;
      const url = projectId
        ? (import.meta.env.VITE_API_URL || 'http://localhost:5000') + `/api/board?projectId=${projectId}`
        : (import.meta.env.VITE_API_URL || 'http://localhost:5000') + '/api/board';
      if (!silent) setIsSyncing(true);
      const res = await axios.get(url, {
        headers: { Authorization: `Bearer ${token}` }
      });
      setData(res.data);
      const cacheKey = projectId ? `cachedBoardData_${projectId}` : 'cachedBoardData_default';
      localStorage.setItem(cacheKey, JSON.stringify(res.data));
      localStorage.setItem('cachedBoardData', JSON.stringify(res.data));
    } catch (err) {
      console.error(err);
      if (axios.isAxiosError(err) && err.response?.status === 401) {
        localStorage.removeItem('token');
        localStorage.removeItem('user');
        notifyAuthChanged();
        navigate('/login');
      }
    } finally {
      if (!silent) setIsSyncing(false);
    }
  }, [navigate]);

  useEffect(() => {
    const token = localStorage.getItem('token');
    if (!token) {
      navigate('/login');
    } else {
      const storedUser = localStorage.getItem('user');
      if (storedUser) setUser(JSON.parse(storedUser));
      fetchBoardData(routeProjectId);
    }
  }, [navigate, routeProjectId, fetchBoardData]);

  // Keep presence page context updated with actual project id & name
  useEffect(() => {
    if (data.currentProject?.id) {
      setPageContext(data.currentProject.id, data.currentProject.name || 'Không gian làm việc');
    }
  }, [data.currentProject?.id, data.currentProject?.name, setPageContext]);

  // Real-time board sync from other tabs or other accounts on the same board
  useEffect(() => {
    const activeProjectId = data.currentProject?.id || routeProjectId;
    return subscribeBoardUpdate((event) => {
      if (event.actorSocketId && event.actorSocketId === mySocketId) return;
      if (activeProjectId && event.projectId !== activeProjectId) return;

      if (event.type === 'project:deleted') {
        toast('Không gian làm việc này đã bị xóa', { icon: '🗑️' });
        navigate('/');
        return;
      }

      if (event.type.startsWith('sheet:')) return;

      fetchBoardData(activeProjectId, true);
    });
  }, [subscribeBoardUpdate, mySocketId, data.currentProject?.id, routeProjectId, fetchBoardData, navigate]);

  // Keep workspace dropdown synced when projects are created/renamed/shared
  useEffect(() => {
    const activeProjectId = data.currentProject?.id || routeProjectId;
    return subscribeProjectsUpdate((event) => {
      if (event.actorSocketId && event.actorSocketId === mySocketId) return;
      fetchBoardData(activeProjectId, true);
    });
  }, [subscribeProjectsUpdate, mySocketId, data.currentProject?.id, routeProjectId, fetchBoardData]);

  // Keep user avatar & profile synced across tabs of the same account
  useEffect(() => {
    return subscribeProfileUpdate((profile) => {
      setUser((prev: any) => (prev ? { ...prev, ...profile } : prev));
    });
  }, [subscribeProfileUpdate]);

  const handleCreateWorkspace = async (name: string) => {
    try {
      const token = localStorage.getItem('token');
      const res = await axios.post((import.meta.env.VITE_API_URL || 'http://localhost:5000') + '/api/board/project', { name }, {
        headers: { Authorization: `Bearer ${token}` }
      });
      toast.success('Đã tạo không gian làm việc!');
      setShowWorkspaceModal(false);
      navigate(`/board/${res.data.id}`);
    } catch (err) {
      toast.error('Lỗi tạo không gian làm việc');
    }
  };

  const handleEditWorkspace = () => {
    const currentName = data.currentProject?.name;
    setPromptState({
      isOpen: true,
      title: "Nhập tên mới cho không gian làm việc:",
      defaultValue: currentName,
      onConfirm: async (newName: string) => {
        setPromptState({ isOpen: false });
        if (!newName || newName === currentName) return;
        try {
          const token = localStorage.getItem('token');
          await axios.put((import.meta.env.VITE_API_URL || 'http://localhost:5000') + `/api/board/project/${data.currentProject.id}`, { name: newName }, {
            headers: { Authorization: `Bearer ${token}` }
          });
          toast.success('Đã đổi tên không gian!');
          fetchBoardData(data.currentProject.id);
        } catch (err) {
          toast.error('Lỗi đổi tên không gian!');
        }
      }
    });
  };

  const handleDeleteWorkspace = () => {
    setConfirmState({
      isOpen: true,
      title: "Xóa không gian làm việc",
      message: "BẠN CÓ CHẮC CHẮN MUỐN XÓA TOÀN BỘ KHÔNG GIAN NÀY VÀ CÁC THẺ BÊN TRONG? Hành động này không thể hoàn tác.",
      onConfirm: async () => {
        setConfirmState({ isOpen: false });
        try {
          const token = localStorage.getItem('token');
          await axios.delete((import.meta.env.VITE_API_URL || 'http://localhost:5000') + `/api/board/project/${data.currentProject.id}`, {
            headers: { Authorization: `Bearer ${token}` }
          });
          toast.success('Đã xóa không gian!');
          navigate('/');
        } catch (err) {
          toast.error('Lỗi xóa không gian!');
        }
      }
    });
  };

  const onDragStart = (start: any) => {
    if (start.type === 'LIST') {
      const foundList = data.currentProject?.lists?.find((l: any) => l.id === start.draggableId);
      emitDragListState(start.draggableId, foundList?.title || null);
      return;
    }

    const draggedId = start.draggableId;
    let taskContent: string | null = null;
    for (const list of data.currentProject?.lists || []) {
      const found = list.tasks?.find((t: any) => t.id === draggedId);
      if (found) {
        taskContent = found.content;
        break;
      }
    }
    emitDragState(draggedId, taskContent);
  };

  const onDragEnd = async (result: any) => {
    emitDragState(null);
    emitDragListState(null);
    const { destination, source, draggableId, type } = result;
    if (!destination) return;

    // Handle moving/reordering list frames horizontally (accounting for any hidden frames)
    if (type === 'LIST') {
      if (destination.index === source.index) return;
      const currentProject = data.currentProject;
      if (!currentProject?.lists) return;

      const hiddenSet = new Set(hiddenListIdsRef.current);
      const visibleOnly = currentProject.lists.filter((l: any) => !hiddenSet.has(l.id));
      const [movedList] = visibleOnly.splice(source.index, 1);
      if (!movedList) return;
      visibleOnly.splice(destination.index, 0, movedList);

      let visibleCursor = 0;
      const reorderedLists = currentProject.lists.map((l: any) =>
        hiddenSet.has(l.id) ? l : visibleOnly[visibleCursor++]
      );
      const listsWithOrder = reorderedLists.map((list: any, idx: number) => ({
        ...list,
        order: idx,
      }));

      const updatedData = {
        ...data,
        currentProject: {
          ...currentProject,
          lists: listsWithOrder,
        },
      };
      setData(updatedData);
      const cacheKey = currentProject.id ? `cachedBoardData_${currentProject.id}` : 'cachedBoardData_default';
      localStorage.setItem(cacheKey, JSON.stringify(updatedData));
      localStorage.setItem('cachedBoardData', JSON.stringify(updatedData));

      try {
        const token = localStorage.getItem('token');
        await axios.put(
          (import.meta.env.VITE_API_URL || 'http://localhost:5000') + '/api/board/list/reorder',
          {
            projectId: currentProject.id,
            listIds: listsWithOrder.map((l: any) => l.id),
          },
          { headers: { Authorization: `Bearer ${token}` } }
        );
      } catch (err) {
        toast.error('Lỗi khi di chuyển khung danh sách!');
        fetchBoardData(currentProject.id);
      }
      return;
    }

    if (destination.droppableId === source.droppableId && destination.index === source.index) return;

    const currentProject = data.currentProject;
    const sourceList = currentProject.lists.find((list: any) => list.id === source.droppableId);
    const destList = currentProject.lists.find((list: any) => list.id === destination.droppableId);

    if (!sourceList || !destList) return;

    let updatedData;

    if (source.droppableId === destination.droppableId) {
      const newTasks = Array.from(sourceList.tasks);
      const [removed] = newTasks.splice(source.index, 1);
      // Preserve original date when simply reordering inside the same list
      newTasks.splice(destination.index, 0, removed);

      const newLists = currentProject.lists.map((list: any) => {
        if (list.id === sourceList.id) return { ...list, tasks: newTasks };
        return list;
      });
      updatedData = { ...data, currentProject: { ...currentProject, lists: newLists } };
      setData(updatedData);
      const cacheKey = currentProject.id ? `cachedBoardData_${currentProject.id}` : 'cachedBoardData_default';
      localStorage.setItem(cacheKey, JSON.stringify(updatedData));
      localStorage.setItem('cachedBoardData', JSON.stringify(updatedData));
    } else {
      const sourceTasks = Array.from(sourceList.tasks);
      const destTasks = Array.from(destList.tasks);
      const [removed] = sourceTasks.splice(source.index, 1);
      const movedTask = {
        ...(removed as any),
        updatedAt: new Date().toISOString(),
        activities: [{ id: Date.now().toString(), content: `Đã di chuyển thẻ sang: ${destList.title}`, createdAt: new Date().toISOString() }, ...((removed as any).activities || [])]
      } as any;
      destTasks.splice(destination.index, 0, movedTask);

      const newLists = currentProject.lists.map((list: any) => {
        if (list.id === sourceList.id) return { ...list, tasks: sourceTasks };
        if (list.id === destList.id) return { ...list, tasks: destTasks };
        return list;
      });
      updatedData = { ...data, currentProject: { ...currentProject, lists: newLists } };
      setData(updatedData);
      const cacheKey = currentProject.id ? `cachedBoardData_${currentProject.id}` : 'cachedBoardData_default';
      localStorage.setItem(cacheKey, JSON.stringify(updatedData));
      localStorage.setItem('cachedBoardData', JSON.stringify(updatedData));
    }

    try {
      const token = localStorage.getItem('token');
      const sList = updatedData.currentProject.lists.find((l: any) => l.id === source.droppableId);
      const dList = updatedData.currentProject.lists.find((l: any) => l.id === destination.droppableId);

      await axios.put((import.meta.env.VITE_API_URL || 'http://localhost:5000') + '/api/board/task/move', {
        taskId: draggableId,
        sourceListId: source.droppableId,
        destListId: destination.droppableId,
        sourceTaskIds: sList?.tasks.map((t: any) => t.id) || [],
        destTaskIds: dList?.tasks.map((t: any) => t.id) || []
      }, {
        headers: { Authorization: `Bearer ${token}` }
      });
    } catch (err) {
      toast.error('Lỗi khi di chuyển thẻ!');
      fetchBoardData(currentProject.id);
    }
  };

  const handleAddList = async () => {
    if (!newListTitle.trim()) {
      setIsAddingList(false);
      return;
    }

    const tempId = `temp-list-${Date.now()}`;
    const newList = { id: tempId, title: newListTitle, projectId: data.currentProject.id, tasks: [], order: data.currentProject.lists.length };

    const updatedData = { ...data, currentProject: { ...data.currentProject, lists: [...data.currentProject.lists, newList] } };
    setData(updatedData);
    const cacheKey = data.currentProject.id ? `cachedBoardData_${data.currentProject.id}` : 'cachedBoardData_default';
    localStorage.setItem(cacheKey, JSON.stringify(updatedData));
    localStorage.setItem('cachedBoardData', JSON.stringify(updatedData));

    const titleToSave = newListTitle;
    setNewListTitle('');
    setIsAddingList(false);

    try {
      const token = localStorage.getItem('token');
      await axios.post((import.meta.env.VITE_API_URL || 'http://localhost:5000') + '/api/board/list', {
        id: tempId,
        projectId: data.currentProject.id,
        title: titleToSave
      }, {
        headers: { Authorization: `Bearer ${token}` }
      });
    } catch (err) {
      toast.error('Lỗi thêm danh sách!');
      setData(data);
    }
  };

  const handleDeleteList = (listId: string) => {
    setConfirmState({
      isOpen: true,
      title: "Xóa danh sách",
      message: "Bạn có chắc chắn muốn xóa danh sách này cùng toàn bộ thẻ bên trong?",
      onConfirm: async () => {
        setConfirmState({ isOpen: false });

        const newLists = data.currentProject.lists.filter((l: any) => l.id !== listId);
        const updatedData = { ...data, currentProject: { ...data.currentProject, lists: newLists } };
        setData(updatedData);
        const cacheKey = data.currentProject.id ? `cachedBoardData_${data.currentProject.id}` : 'cachedBoardData_default';
        localStorage.setItem(cacheKey, JSON.stringify(updatedData));
        localStorage.setItem('cachedBoardData', JSON.stringify(updatedData));

        try {
          const token = localStorage.getItem('token');
          await axios.delete((import.meta.env.VITE_API_URL || 'http://localhost:5000') + `/api/board/list/${listId}`, {
            headers: { Authorization: `Bearer ${token}` }
          });
        } catch (err) {
          toast.error('Lỗi xóa danh sách!');
          setData(data);
        }
      }
    });
  };

  const handleAddTask = async (listId: string) => {
    const content = (newTaskContents[listId] || '').trim();
    if (!content) return;

    const parts = content.split(/\n\s*\n/).filter(p => p.trim());

    const newTasks = parts.map((part, index) => {
      const tempId = `temp-task-${Date.now()}-${index}`;
      return {
        id: tempId,
        content: part.trim(),
        listId,
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
        activities: [{ id: Date.now().toString() + index, content: 'Đã tạo thẻ', createdAt: new Date().toISOString() }]
      };
    });

    const newLists = data.currentProject.lists.map((list: any) => {
      if (list.id === listId) {
        return { ...list, tasks: [...(list.tasks || []), ...newTasks] };
      }
      return list;
    });

    const updatedData = { ...data, currentProject: { ...data.currentProject, lists: newLists } };
    setData(updatedData);
    const cacheKey = data.currentProject.id ? `cachedBoardData_${data.currentProject.id}` : 'cachedBoardData_default';
    localStorage.setItem(cacheKey, JSON.stringify(updatedData));
    localStorage.setItem('cachedBoardData', JSON.stringify(updatedData));
    setNewTaskContents(prev => ({ ...prev, [listId]: '' }));

    try {
      const token = localStorage.getItem('token');
      for (const task of newTasks) {
        await axios.post((import.meta.env.VITE_API_URL || 'http://localhost:5000') + '/api/board/task', {
          id: task.id,
          listId,
          content: task.content
        }, {
          headers: { Authorization: `Bearer ${token}` }
        });
      }
    } catch (err) {
      toast.error('Lỗi lưu thẻ!');
      setData(data);
    }
  };

  const handleDeleteTask = (taskId: string) => {
    const newLists = data.currentProject.lists.map((list: any) => {
      return { ...list, tasks: list.tasks.filter((t: any) => t.id !== taskId) };
    });
    const updatedData = { ...data, currentProject: { ...data.currentProject, lists: newLists } };
    setData(updatedData);
    const cacheKey = data.currentProject.id ? `cachedBoardData_${data.currentProject.id}` : 'cachedBoardData_default';
    localStorage.setItem(cacheKey, JSON.stringify(updatedData));
    localStorage.setItem('cachedBoardData', JSON.stringify(updatedData));

    try {
      const token = localStorage.getItem('token');
      axios.delete((import.meta.env.VITE_API_URL || 'http://localhost:5000') + `/api/board/task/${taskId}`, {
        headers: { Authorization: `Bearer ${token}` }
      });
    } catch (err) {
      toast.error('Lỗi xóa thẻ!');
      setData(data);
    }
  };

  const handleAvatarUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    const toastId = toast.loading('Đang xử lý & lưu ảnh đại diện...');
    try {
      const compressedAvatar = await compressAvatarFile(file, 240);
      const token = localStorage.getItem('token');
      const res = await axios.post(
        (import.meta.env.VITE_API_URL || 'http://localhost:5000') + '/api/user/avatar',
        { avatar: compressedAvatar },
        { headers: { Authorization: `Bearer ${token}` } }
      );

      const updatedUser = { ...user, avatar: res.data.avatar };
      setUser(updatedUser);
      localStorage.setItem('user', JSON.stringify(updatedUser));
      notifyProfileUpdated({ avatar: res.data.avatar });
      toast.success('Cập nhật ảnh đại diện thành công!', { id: toastId });
    } catch (err: any) {
      console.error('Upload failed', err);
      toast.error(err?.response?.data?.error || err?.message || 'Không thể lưu ảnh đại diện. Hãy thử lại!', { id: toastId });
    } finally {
      e.target.value = '';
    }
  };

  const handleCanvasScroll = (e: React.UIEvent<HTMLDivElement>) => {
    const el = e.currentTarget;
    const maxX = Math.max(1, el.scrollWidth - el.clientWidth);
    const maxY = Math.max(1, el.scrollHeight - el.clientHeight);
    emitScrollSync(el.scrollLeft, el.scrollTop, el.scrollLeft / maxX, el.scrollTop / maxY);
  };

  const allProjectLists = data.currentProject?.lists || [];
  const hiddenListSet = new Set(hiddenListIds);
  const visibleLists = allProjectLists.filter((l: any) => !hiddenListSet.has(l.id));
  const hiddenLists = allProjectLists.filter((l: any) => hiddenListSet.has(l.id));

  return (
    <div className="board-container" onClick={() => { setIsProfileOpen(false); setIsWorkspaceOpen(false); setIsHiddenMenuOpen(false); }}>
      <nav className="board-nav">
        <div className="nav-left">
          <div className="logo-container" style={{ cursor: 'pointer' }} onClick={() => navigate('/')}>
            <img src="/logo.png" alt="NoteJob Logo" style={{ width: '40px', height: '40px', borderRadius: '8px' }} />
          </div>

          <div className="dropdown-container" onClick={(e) => e.stopPropagation()}>
            <button className="nav-btn" onClick={() => { setIsWorkspaceOpen(!isWorkspaceOpen); setIsProfileOpen(false); }}>
              <span className="hide-on-mobile">Các không gian làm việc</span> <LayoutGrid className="mobile-only-icon" size={16} /> <ChevronDown size={14} />
            </button>
            {isWorkspaceOpen && (
              <div className="dropdown-menu dropdown-menu-left">
                <div style={{ padding: '8px 16px', fontSize: '12px', fontWeight: 'bold', color: 'var(--text-muted)' }}>
                  KHÔNG GIAN CỦA BẠN
                </div>
                {data.allProjects?.map((proj: any) => (
                  <button key={proj.id} className="dropdown-item" onClick={() => { setIsWorkspaceOpen(false); navigate(`/board/${proj.id}`); }}>
                    <LayoutGrid size={16} />
                    <span style={{ flex: 1 }}>{proj.name}</span>
                    {proj.id === data.currentProject?.id && <Check size={16} />}
                  </button>
                ))}
                <div className="dropdown-divider"></div>
                <button className="dropdown-item" onClick={() => { setIsWorkspaceOpen(false); setShowWorkspaceModal(true); }}>
                  <Plus size={16} /> Tạo không gian mới
                </button>
              </div>
            )}
          </div>
          <button className="nav-btn create-btn" onClick={() => setShowWorkspaceModal(true)}>
            <Plus size={16} /> <span className="hide-on-mobile">Tạo mới</span>
          </button>
        </div>

        <div className="nav-right">
          <PresenceBar
            currentProjectId={data.currentProject?.id || routeProjectId || null}
            accessibleProjectIds={(data.allProjects || []).map((p: any) => p.id)}
          />

          {isSyncing ? (
            <div style={{ display: 'flex', alignItems: 'center', gap: '6px', fontSize: '12px', color: 'var(--text-muted)' }}>
              <div className="pulse-dot bg-yellow-500" style={{ width: '8px', height: '8px', borderRadius: '50%', backgroundColor: '#eab308' }}></div>
              <span className="hide-on-mobile">Đang đồng bộ...</span>
            </div>
          ) : (
            <div style={{ display: 'flex', alignItems: 'center', gap: '6px', fontSize: '12px', color: '#10b981' }}>
              <div style={{ width: '8px', height: '8px', borderRadius: '50%', backgroundColor: '#10b981' }}></div>
              <span className="hide-on-mobile">Đã đồng bộ</span>
            </div>
          )}
          <button className="icon-btn" onClick={() => setShowSettings(true)} title="Cài đặt giao diện & hệ thống">
            <Settings size={20} />
          </button>
          <button className="icon-btn" onClick={() => setShowSocialDrawer(true)}>
            <Bell size={20} />
          </button>

          <div className="dropdown-container" onClick={(e) => e.stopPropagation()}>
            <div className="nav-user-btn" onClick={() => { setIsProfileOpen(!isProfileOpen); setIsWorkspaceOpen(false); }}>
              {user?.avatar ? (
                <img src={user.avatar} alt="Avatar" style={{ width: '32px', height: '32px', borderRadius: '50%', objectFit: 'cover' }} />
              ) : (
                <UserCircle size={32} />
              )}
              <span className="hide-on-mobile" style={{ fontSize: '14px', fontWeight: 500 }}>{user?.username}</span>
            </div>

            {isProfileOpen && (
              <div className="dropdown-menu">
                <div style={{ padding: '12px 16px', display: 'flex', alignItems: 'center', gap: '12px', borderBottom: '1px solid var(--border-color)' }}>
                  {user?.avatar ? (
                    <img src={user.avatar} alt="Avatar" style={{ width: '40px', height: '40px', borderRadius: '50%', objectFit: 'cover' }} />
                  ) : (
                    <UserCircle size={40} />
                  )}
                  <div style={{ display: 'flex', flexDirection: 'column' }}>
                    <span style={{ fontWeight: 'bold', fontSize: '14px' }}>{user?.fullName}</span>
                    <span style={{ fontSize: '12px', color: 'var(--text-muted)' }}>{user?.email}</span>
                  </div>
                </div>
                <button className="dropdown-item" onClick={() => fileInputRef.current?.click()}>
                  <Camera size={16} /> Đổi ảnh đại diện
                </button>
                {user?.role === 'ADMIN' && (
                  <button className="dropdown-item" onClick={() => { setIsProfileOpen(false); setShowAdminModal(true); }}>
                    <Shield size={16} /> Quản trị viên
                  </button>
                )}
                <button className="dropdown-item" onClick={() => { setIsProfileOpen(false); setShowSettings(true); }}>
                  <Settings size={16} /> Cài đặt
                </button>
                <div className="dropdown-divider"></div>
                <button
                  className="dropdown-item"
                  onClick={() => {
                    localStorage.removeItem('token');
                    localStorage.removeItem('user');
                    notifyAuthChanged();
                    navigate('/login');
                  }}
                >
                  <LogOut size={16} /> Đăng xuất
                </button>
              </div>
            )}
          </div>
          <input
            type="file"
            ref={fileInputRef}
            onChange={handleAvatarUpload}
            style={{ display: 'none' }}
            accept="image/*"
          />
        </div>
      </nav>

      <div className="board-header">
        <h1>{data.currentProject?.name}</h1>
        {data.currentProject && (
          <div style={{ display: 'flex', gap: '8px', marginLeft: '16px', alignItems: 'center' }}>
            <button className="icon-btn" onClick={handleEditWorkspace} title="Đổi tên">
              <Pencil size={16} />
            </button>
            <button className="icon-btn" onClick={handleDeleteWorkspace} title="Xóa không gian" style={{ color: 'var(--error)' }}>
              <Trash2 size={16} />
            </button>
            <div style={{ width: '1px', height: '20px', background: 'var(--border-color)', margin: '0 4px' }}></div>
            <button className="nav-btn" style={{ display: 'flex', alignItems: 'center', gap: '8px' }} onClick={() => setShowMembersModal(true)}>
              <Users size={16} /> <span className="hide-on-mobile">Thành viên</span>
            </button>
            <button className="nav-btn" style={{ display: 'flex', alignItems: 'center', gap: '8px' }} onClick={() => setShowInviteModal(true)}>
              <UserPlus size={16} /> <span className="hide-on-mobile">Mời thành viên</span>
            </button>
            <div style={{ width: '1px', height: '20px', background: 'var(--border-color)', margin: '0 4px' }}></div>
            <div className="excel-header-btn-group">
              <button
                className={`excel-header-main-btn ${sheetViewMode !== 'closed' ? 'active' : ''}`}
                onClick={() => setSheetViewMode((prev) => (prev === 'closed' ? 'overlay' : 'closed'))}
                title="Mở bảng tính kiểu Excel ngay trên màn hình này"
              >
                <FileSpreadsheet size={16} />
                <span>Bảng tính Excel</span>
              </button>
              <button
                className="excel-header-tab-btn"
                onClick={() => window.open(`/board/${data.currentProject.id}/sheet`, '_blank', 'noopener,noreferrer')}
                title="Mở bảng tính Excel trong tab mới"
              >
                <ExternalLink size={15} />
              </button>
            </div>

            <div style={{ width: '1px', height: '20px', background: 'var(--border-color)', margin: '0 4px' }}></div>

            {/* Hide Frame Sync Mode Toggle + Hidden Frames Popover */}
            <div className="hide-sync-header-group" onClick={(e) => e.stopPropagation()}>
              <button
                type="button"
                className={`hide-sync-toggle-btn ${syncHiddenLists ? 'synced' : 'local'}`}
                onClick={handleToggleSyncHiddenLists}
                title={
                  syncHiddenLists
                    ? 'Đang bật đồng bộ ẩn khung — khi bạn ẩn/hiện khung, tài khoản khác trên bảng này cũng thấy theo. Bấm để chuyển sang không đồng bộ.'
                    : 'Đang tắt đồng bộ ẩn khung — ẩn khung chỉ áp dụng trên màn hình của bạn, tài khoản khác không bị ảnh hưởng. Bấm để bật đồng bộ.'
                }
              >
                {syncHiddenLists ? <Link2 size={15} /> : <Lock size={14} />}
                <span>{syncHiddenLists ? 'Đồng bộ ẩn khung' : 'Không đồng bộ ẩn khung'}</span>
              </button>

              <div className="dropdown-container">
                <button
                  type="button"
                  className={`hide-list-menu-btn ${hiddenLists.length > 0 ? 'has-hidden' : ''}`}
                  onClick={() => {
                    setIsHiddenMenuOpen((v) => !v);
                    setIsProfileOpen(false);
                    setIsWorkspaceOpen(false);
                  }}
                  title="Quản lý ẩn / hiện các khung danh sách"
                >
                  {hiddenLists.length > 0 ? <EyeOff size={15} /> : <Eye size={15} />}
                  <span>{hiddenLists.length > 0 ? `Đã ẩn (${hiddenLists.length})` : 'Ẩn khung'}</span>
                </button>

                {isHiddenMenuOpen && (
                  <div className="dropdown-menu hide-list-popover">
                    <div className="hide-list-popover-header">
                      <span>Ẩn / Hiện khung ({visibleLists.length}/{allProjectLists.length})</span>
                      <span className={`hide-mode-pill ${syncHiddenLists ? 'synced' : 'local'}`}>
                        {syncHiddenLists ? 'Đang đồng bộ' : 'Chỉ máy bạn'}
                      </span>
                    </div>
                    <div className="hide-list-popover-body">
                      {allProjectLists.map((list: any) => {
                        const isHidden = hiddenListSet.has(list.id);
                        return (
                          <button
                            key={list.id}
                            type="button"
                            className={`hide-list-row ${isHidden ? 'is-hidden' : ''}`}
                            onClick={() => handleToggleHideList(list.id)}
                          >
                            <span className="hide-list-row-title">
                              {list.title} <small>({list.tasks?.length || 0})</small>
                            </span>
                            <span className="hide-list-row-badge">
                              {isHidden ? (
                                <>
                                  <Eye size={13} /> Hiện lại
                                </>
                              ) : (
                                <>
                                  <EyeOff size={13} /> Ẩn
                                </>
                              )}
                            </span>
                          </button>
                        );
                      })}
                    </div>
                    {hiddenLists.length > 0 && (
                      <div className="hide-list-popover-footer">
                        <button type="button" className="hide-show-all-btn" onClick={handleShowAllLists}>
                          <Eye size={14} /> Hiện lại tất cả ({hiddenLists.length})
                        </button>
                      </div>
                    )}
                  </div>
                )}
              </div>
            </div>
          </div>
        )}
      </div>

      {historyTask && (
        <div className="modal-overlay" onClick={() => setHistoryTask(null)}>
          <div className="modal-content" onClick={e => e.stopPropagation()} style={{ width: '500px', maxHeight: '80vh', display: 'flex', flexDirection: 'column' }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '16px' }}>
              <h2 style={{ margin: 0 }}>Lịch sử: {historyTask.content}</h2>
              <button className="icon-btn" onClick={() => setHistoryTask(null)}>&times;</button>
            </div>
            <div style={{ overflowY: 'auto', flex: 1, paddingRight: '8px' }}>
              {historyTask.activities?.length > 0 ? (
                <div style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
                  {historyTask.activities.map((act: any) => (
                    <div key={act.id} style={{ padding: '12px', background: 'var(--bg-dark)', borderRadius: '8px', border: '1px solid var(--border-color)' }}>
                      <div style={{ fontSize: '14px', marginBottom: '4px' }}>{act.content}</div>
                      <div style={{ fontSize: '11px', color: 'var(--text-muted)' }}>{format(new Date(act.createdAt), 'HH:mm:ss dd/MM/yyyy')}</div>
                    </div>
                  ))}
                </div>
              ) : (
                <div style={{ textAlign: 'center', padding: '20px', color: 'var(--text-muted)' }}>Chưa có lịch sử nào.</div>
              )}
            </div>
          </div>
        </div>
      )}

      <div className="board-canvas" onScroll={handleCanvasScroll}>
        <DragDropContext onDragStart={onDragStart} onDragEnd={onDragEnd}>
          <Droppable droppableId="board-lists" direction="horizontal" type="LIST">
            {(boardProvided) => (
              <div
                className="lists-container"
                ref={boardProvided.innerRef}
                {...boardProvided.droppableProps}
              >
                {visibleLists.length === 0 && hiddenLists.length > 0 && (
                  <div className="all-lists-hidden-card">
                    <EyeOff size={22} color="#94a3b8" />
                    <div style={{ fontWeight: 700, fontSize: '14px' }}>
                      Tất cả {hiddenLists.length} khung đang được ẩn
                    </div>
                    <button type="button" className="nav-btn create-btn" onClick={handleShowAllLists}>
                      <Eye size={15} /> Hiện lại tất cả khung
                    </button>
                  </div>
                )}
                {visibleLists.map((list: any, listIndex: number) => {
                  const typingPeers = sameRoutePeers.filter((p) => p.focusedListId === list.id);
                  const draggingListPeer = sameRoutePeers.find((p) => p.draggingListId === list.id);

                  return (
                    <Draggable key={list.id} draggableId={list.id} index={listIndex}>
                      {(listProvided, listSnapshot) => (
                        <div
                          data-list-id={list.id}
                          ref={listProvided.innerRef}
                          {...listProvided.draggableProps}
                          className={`list-wrapper ${listSnapshot.isDragging ? 'list-dragging' : ''}`}
                          style={{
                            ...listProvided.draggableProps.style,
                            '--list-width': `${listWidths[list.id] || 340}px`,
                          } as React.CSSProperties & Record<string, string>}
                        >
                          <div
                            className={`list-content ${draggingListPeer ? 'list-remote-dragging' : ''}`}
                            style={
                              draggingListPeer
                                ? {
                                    borderColor: draggingListPeer.color,
                                    boxShadow: `0 0 0 2px ${draggingListPeer.color}55`,
                                  }
                                : undefined
                            }
                          >
                            {draggingListPeer && (
                              <div
                                className="remote-list-dragging-pill"
                                style={{ backgroundColor: draggingListPeer.color }}
                              >
                                {draggingListPeer.fullName || draggingListPeer.username} đang di chuyển khung này...
                              </div>
                            )}
                            <div
                              className="list-header list-header-draggable"
                              {...listProvided.dragHandleProps}
                              title="Kéo để di chuyển khung danh sách"
                            >
                              <div style={{ display: 'flex', alignItems: 'center', gap: '8px', minWidth: 0, flex: 1 }}>
                                <GripVertical size={16} className="list-grip" />
                                <h2 style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{list.title}</h2>
                              </div>
                              <div style={{ display: 'flex', alignItems: 'center', gap: '2px', flexShrink: 0 }}>
                                <button
                                  className="icon-btn"
                                  onMouseDown={(e) => e.stopPropagation()}
                                  onClick={() => handleToggleHideList(list.id)}
                                  title={syncHiddenLists ? 'Ẩn khung này (đồng bộ với người khác)' : 'Ẩn khung này (chỉ ẩn trên màn hình của bạn)'}
                                >
                                  <EyeOff size={15} />
                                </button>
                                <button
                                  className="icon-btn"
                                  onMouseDown={(e) => e.stopPropagation()}
                                  onClick={() => handleDeleteList(list.id)}
                                  title="Xóa danh sách"
                                >
                                  <Trash2 size={16} />
                                </button>
                              </div>
                            </div>

                            <Droppable droppableId={list.id} type="TASK">
                              {(provided) => (
                                <div
                                  className="tasks-container"
                                  ref={provided.innerRef}
                                  {...provided.droppableProps}
                                >
                                  {list.tasks?.map((task: any, index: number) => {
                                    const draggingPeer = sameRoutePeers.find((p) => p.draggingTaskId === task.id);

                                    return (
                                      <Draggable key={task.id} draggableId={task.id} index={index}>
                                        {(provided) => (
                                          <div
                                            data-task-id={task.id}
                                            ref={provided.innerRef}
                                            {...provided.draggableProps}
                                            {...provided.dragHandleProps}
                                            style={{ ...provided.draggableProps.style }}
                                          >
                                            <div
                                              className={`task-card ${draggingPeer ? 'task-card-remote-dragging' : ''}`}
                                              style={
                                                draggingPeer
                                                  ? {
                                                      borderColor: draggingPeer.color,
                                                      boxShadow: `0 0 0 2px ${draggingPeer.color}55`,
                                                    }
                                                  : undefined
                                              }
                                              onClick={() => {
                                                navigator.clipboard.writeText(task.content);
                                                toast.success('Đã sao chép nội dung!');
                                              }}
                                              title="Nhấn để sao chép"
                                            >
                                              {draggingPeer && (
                                                <div
                                                  className="remote-dragging-pill"
                                                  style={{ backgroundColor: draggingPeer.color }}
                                                >
                                                  {draggingPeer.fullName || draggingPeer.username} đang kéo thẻ này...
                                                </div>
                                              )}
                                              <span style={{ minWidth: 0, wordBreak: 'break-word', whiteSpace: 'pre-wrap' }}>{task.content}</span>
                                            </div>
                                            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginTop: '6px', padding: '0 4px' }}>
                                              <span className="task-card-time" style={{ fontSize: '11px', color: 'var(--text-muted)' }}>
                                                {format(new Date(task.activities?.[0]?.createdAt || task.updatedAt || task.createdAt), 'HH:mm:ss dd/MM/yyyy')}
                                              </span>
                                              <div style={{ display: 'flex', gap: '10px', alignItems: 'center', flexShrink: 0 }}>
                                                <span title="Xem lịch sử" style={{ display: 'flex', alignItems: 'center' }}>
                                                  <History
                                                    size={16}
                                                    color="var(--text-muted)"
                                                    style={{ cursor: 'pointer', opacity: 0.7 }}
                                                    onClick={(e) => {
                                                      e.stopPropagation();
                                                      setHistoryTask(task);
                                                    }}
                                                  />
                                                </span>
                                                <Trash2
                                                  size={16}
                                                  color="var(--text-muted)"
                                                  style={{ cursor: 'pointer', opacity: 0.7 }}
                                                  onClick={(e) => { e.stopPropagation(); handleDeleteTask(task.id); }}
                                                />
                                              </div>
                                            </div>
                                          </div>
                                        )}
                                      </Draggable>
                                    );
                                  })}
                                  {provided.placeholder}
                                </div>
                              )}
                            </Droppable>

                            <div className="list-footer" style={{ padding: '8px', borderTop: '1px solid var(--border-color)', backgroundColor: 'var(--bg-card)' }}>
                              {typingPeers.length > 0 && (
                                <div className="remote-typing-indicator">
                                  <span
                                    className="presence-color-chip"
                                    style={{ backgroundColor: typingPeers[0].color }}
                                  />
                                  <span>
                                    {typingPeers.map((p) => p.fullName || p.username).join(', ')} đang nhập thẻ...
                                  </span>
                                </div>
                              )}
                              <textarea
                                value={newTaskContents[list.id] || ''}
                                onFocus={() => emitTypingState(list.id)}
                                onBlur={() => emitTypingState(null)}
                                onChange={(e) => setNewTaskContents(prev => ({ ...prev, [list.id]: e.target.value }))}
                                onKeyDown={(e) => {
                                  if (e.key === 'Enter' && !e.shiftKey) {
                                    e.preventDefault();
                                    handleAddTask(list.id);
                                  }
                                }}
                                style={{
                                  width: '100%',
                                  minHeight: '60px',
                                  padding: '8px',
                                  borderRadius: '4px',
                                  border: '1px solid var(--border-color)',
                                  background: 'var(--bg-dark)',
                                  color: 'var(--text-main)',
                                  resize: 'vertical',
                                  outline: 'none',
                                  fontFamily: 'inherit',
                                  fontSize: '13px'
                                }}
                              />
                              {(newTaskContents[list.id] || '').trim().length > 0 && (
                                <div style={{ display: 'flex', gap: '8px', marginTop: '8px' }}>
                                  <button
                                    onClick={() => handleAddTask(list.id)}
                                    style={{ background: 'var(--primary)', color: 'white', padding: '6px 12px', borderRadius: '4px', border: 'none', cursor: 'pointer', width: '100%', fontWeight: 'bold' }}
                                  >Thêm thẻ</button>
                                </div>
                              )}
                            </div>
                          </div>
                          <div
                            style={{
                              position: 'absolute',
                              right: -10,
                              top: 0,
                              bottom: 0,
                              width: '20px',
                              cursor: 'col-resize',
                              zIndex: 10
                            }}
                            onMouseDown={(e) => {
                              e.stopPropagation();
                              e.preventDefault();
                              setResizingState({ id: list.id, startX: e.clientX, startWidth: listWidths[list.id] || 340 });
                            }}
                          />
                        </div>
                      )}
                    </Draggable>
                  );
                })}
                {boardProvided.placeholder}

                <div className="list-wrapper">
                  {isAddingList ? (
                    <div className="list-content" style={{ padding: '12px', gap: '8px' }}>
                      <input
                        type="text"
                        autoFocus
                        value={newListTitle}
                        onChange={(e) => setNewListTitle(e.target.value)}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter') handleAddList();
                          if (e.key === 'Escape') setIsAddingList(false);
                        }}
                        placeholder="Nhập tiêu đề danh sách..."
                        style={{
                          padding: '8px',
                          borderRadius: '4px',
                          border: '1px solid var(--primary)',
                          background: 'var(--bg-dark)',
                          color: 'var(--text-main)'
                        }}
                      />
                      <div style={{ display: 'flex', gap: '8px', marginTop: '8px' }}>
                        <button
                          onClick={handleAddList}
                          style={{ background: 'var(--primary)', color: 'white', padding: '6px 12px', borderRadius: '4px', border: 'none', cursor: 'pointer' }}
                        >Thêm danh sách</button>
                        <button
                          onClick={() => setIsAddingList(false)}
                          style={{ background: 'transparent', color: 'var(--text-muted)', border: 'none', cursor: 'pointer' }}
                        >Hủy</button>
                      </div>
                    </div>
                  ) : (
                    <button className="add-list-btn" onClick={() => {
                      setIsAddingList(true);
                      setNewListTitle('');
                    }}>
                      <Plus size={16} /> <span>Thêm danh sách</span>
                    </button>
                  )}
                </div>
              </div>
            )}
          </Droppable>
        </DragDropContext>
      </div>

      {showSettings && (
        <SettingsModal
          user={user}
          onClose={() => setShowSettings(false)}
          onUpdate={(u) => {
            setUser(u);
            localStorage.setItem('user', JSON.stringify(u));
            notifyProfileUpdated({ fullName: u.fullName, username: u.username, avatar: u.avatar });
          }}
        />
      )}
      {showInviteModal && data.currentProject && <InviteModal projectId={data.currentProject.id} onClose={() => setShowInviteModal(false)} />}
      {showMembersModal && data.currentProject && <MembersModal projectId={data.currentProject.id} onClose={() => setShowMembersModal(false)} />}
      {showWorkspaceModal && <WorkspaceModal onCreate={handleCreateWorkspace} onClose={() => setShowWorkspaceModal(false)} />}
      {confirmState.isOpen && <ConfirmModal title={confirmState.title} message={confirmState.message} onConfirm={confirmState.onConfirm} onClose={() => setConfirmState({ isOpen: false })} />}
      {promptState.isOpen && <PromptModal title={promptState.title} defaultValue={promptState.defaultValue} onConfirm={promptState.onConfirm} onClose={() => setPromptState({ isOpen: false })} />}
      {showSocialDrawer && <SocialDrawer onClose={() => setShowSocialDrawer(false)} />}
      {showAdminModal && <AdminModal onClose={() => setShowAdminModal(false)} />}

      {sheetViewMode === 'overlay' && data.currentProject && (
        <div className="excel-modal-backdrop" onClick={() => setSheetViewMode('closed')}>
          <ExcelSheetView
            projectId={data.currentProject.id}
            projectName={data.currentProject.name}
            lists={data.currentProject.lists || []}
            mode="overlay"
            onChangeMode={(m) => setSheetViewMode(m)}
            onClose={() => setSheetViewMode('closed')}
          />
        </div>
      )}

      {sheetViewMode === 'dock' && data.currentProject && (
        <div className="excel-dock-wrapper">
          <ExcelSheetView
            projectId={data.currentProject.id}
            projectName={data.currentProject.name}
            lists={data.currentProject.lists || []}
            mode="dock"
            onChangeMode={(m) => setSheetViewMode(m)}
            onClose={() => setSheetViewMode('closed')}
          />
        </div>
      )}
    </div>
  );
}
