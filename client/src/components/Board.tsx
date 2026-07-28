import { useState, useEffect, useRef } from 'react';
import { DragDropContext, Droppable, Draggable } from '@hello-pangea/dnd';
import { LogOut, Plus, Trash2, UserCircle, Settings, Camera, LayoutGrid, ChevronDown, Check, UserPlus, Pencil, Bell, Shield, Copy, History } from 'lucide-react';
import { useNavigate, useParams } from 'react-router-dom';
import axios from 'axios';
import toast from 'react-hot-toast';
import SettingsModal from './SettingsModal';
import InviteModal from './InviteModal';
import WorkspaceModal from './WorkspaceModal';
import PromptModal from './PromptModal';
import ConfirmModal from './ConfirmModal';
import SocialDrawer from './SocialDrawer';
import AdminModal from './AdminModal';
import { format } from 'date-fns';

export default function Board() {
  const navigate = useNavigate();
  const { id: routeProjectId } = useParams();
  const [data, setData] = useState<any>(() => {
    // Initial load: we don't have routeProjectId yet in the useState initializer if we want to be safe, 
    // but actually we do from useParams().
    const cached = localStorage.getItem(`cachedBoardData_${routeProjectId || 'default'}`);
    if (cached) return JSON.parse(cached);
    // fallback to general cache if specific not found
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

  // Modal states
  const [showSettings, setShowSettings] = useState(false);
  const [showInviteModal, setShowInviteModal] = useState(false);
  const [showWorkspaceModal, setShowWorkspaceModal] = useState(false);
  const [showSocialDrawer, setShowSocialDrawer] = useState(false);
  const [showAdminModal, setShowAdminModal] = useState(false);
  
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

  useEffect(() => {
    const token = localStorage.getItem('token');
    if (!token) {
      navigate('/login');
    } else {
      const storedUser = localStorage.getItem('user');
      if (storedUser) setUser(JSON.parse(storedUser));
      fetchBoardData(routeProjectId);
    }
  }, [navigate, routeProjectId]);

  const fetchBoardData = async (projectId?: string) => {
    try {
      const token = localStorage.getItem('token');
      const url = projectId 
        ? (import.meta.env.VITE_API_URL || 'http://localhost:5000') + `/api/board?projectId=${projectId}`
        : (import.meta.env.VITE_API_URL || 'http://localhost:5000') + '/api/board';
      setIsSyncing(true);
      const res = await axios.get(url, {
        headers: { Authorization: `Bearer ${token}` }
      });
      setData(res.data);
      const cacheKey = projectId ? `cachedBoardData_${projectId}` : 'cachedBoardData_default';
      localStorage.setItem(cacheKey, JSON.stringify(res.data));
      // also update general cache as backup
      localStorage.setItem('cachedBoardData', JSON.stringify(res.data));
    } catch (err) {
      console.error(err);
      if (axios.isAxiosError(err) && err.response?.status === 401) {
        localStorage.removeItem('token');
        localStorage.removeItem('user');
        navigate('/login');
      }
    } finally {
      setIsSyncing(false);
    }
  };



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

  const onDragEnd = async (result: any) => {
    const { destination, source, draggableId } = result;
    if (!destination) return;
    if (destination.droppableId === source.droppableId && destination.index === source.index) return;

    const currentProject = data.currentProject;
    const sourceList = currentProject.lists.find((list: any) => list.id === source.droppableId);
    const destList = currentProject.lists.find((list: any) => list.id === destination.droppableId);

    if (!sourceList || !destList) return;

    if (source.droppableId === destination.droppableId) {
      const newTasks = Array.from(sourceList.tasks);
      const [removed] = newTasks.splice(source.index, 1);
      const movedTask = { ...(removed as any), updatedAt: new Date().toISOString() } as any;
      newTasks.splice(destination.index, 0, movedTask);

      const newLists = currentProject.lists.map((list: any) => {
        if (list.id === sourceList.id) return { ...list, tasks: newTasks };
        return list;
      });
      const updatedData = { ...data, currentProject: { ...currentProject, lists: newLists } };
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
      const updatedData = { ...data, currentProject: { ...currentProject, lists: newLists } };
      setData(updatedData);
      const cacheKey = currentProject.id ? `cachedBoardData_${currentProject.id}` : 'cachedBoardData_default';
      localStorage.setItem(cacheKey, JSON.stringify(updatedData));
      localStorage.setItem('cachedBoardData', JSON.stringify(updatedData));
    }

    try {
      const token = localStorage.getItem('token');
      await axios.put((import.meta.env.VITE_API_URL || 'http://localhost:5000') + '/api/board/task/move', {
        taskId: draggableId,
        sourceListId: source.droppableId,
        destListId: destination.droppableId,
        sourceIndex: source.index,
        destIndex: destination.index
      }, {
        headers: { Authorization: `Bearer ${token}` }
      });
    } catch (err) {
      toast.error('Lỗi khi di chuyển thẻ!');
      fetchBoardData(currentProject.id); // Revert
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
      // Optionally fetchBoardData(data.currentProject.id); but we are optimistic
    } catch (err) {
      toast.error('Lỗi thêm danh sách!');
      setData(data); // revert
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
          setData(data); // revert
        }
      }
    });
  };

  const handleAddTask = async (listId: string) => {
    const content = (newTaskContents[listId] || '').trim();
    if (!content) return;
    
    // Split by multiple newlines for bulk insert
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
      await Promise.all(newTasks.map(task => 
        axios.post((import.meta.env.VITE_API_URL || 'http://localhost:5000') + '/api/board/task', {
          id: task.id,
          listId,
          content: task.content
        }, {
          headers: { Authorization: `Bearer ${token}` }
        })
      ));
    } catch (err) {
      toast.error('Lỗi lưu thẻ!');
      setData(data); // revert
    }
  };

  const handleDeleteTask = (taskId: string) => {
    setConfirmState({
      isOpen: true,
      title: "Xóa thẻ công việc",
      message: "Thẻ này sẽ bị xóa vĩnh viễn khỏi danh sách. Tiếp tục?",
      onConfirm: async () => {
        setConfirmState({ isOpen: false });
        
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
          await axios.delete((import.meta.env.VITE_API_URL || 'http://localhost:5000') + `/api/board/task/${taskId}`, {
            headers: { Authorization: `Bearer ${token}` }
          });
        } catch (err) {
          toast.error('Lỗi xóa thẻ!');
          setData(data); // revert
        }
      }
    });
  };

  const handleAvatarUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    const toastId = toast.loading('Đang tải ảnh lên...');
    const formData = new FormData();
    formData.append('avatar', file);

    try {
      const token = localStorage.getItem('token');
      const res = await axios.post((import.meta.env.VITE_API_URL || 'http://localhost:5000') + '/api/user/avatar', formData, {
        headers: { 
          Authorization: `Bearer ${token}`,
          'Content-Type': 'multipart/form-data'
        }
      });
      
      const updatedUser = { ...user, avatar: res.data.avatar };
      setUser(updatedUser);
      localStorage.setItem('user', JSON.stringify(updatedUser));
      toast.success('Cập nhật ảnh đại diện thành công!', { id: toastId });
    } catch (err) {
      console.error('Upload failed', err);
      toast.error('Không thể tải ảnh lên. Hãy thử lại!', { id: toastId });
    }
  };

  return (
    <div className="board-container" onClick={() => { setIsProfileOpen(false); setIsWorkspaceOpen(false); }}>
      <nav className="board-nav">
        <div className="nav-left">
          <div className="logo-container" style={{ cursor: 'pointer' }} onClick={() => window.location.href = '/'}>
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
                <button className="dropdown-item" onClick={() => { localStorage.removeItem('token'); localStorage.removeItem('user'); window.location.href = '/login'; }}>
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
          <div style={{ display: 'flex', gap: '8px', marginLeft: '16px' }}>
            <button className="icon-btn" onClick={handleEditWorkspace} title="Đổi tên">
              <Pencil size={16} />
            </button>
            <button className="icon-btn" onClick={handleDeleteWorkspace} title="Xóa không gian" style={{ color: 'var(--error)' }}>
              <Trash2 size={16} />
            </button>
            <div style={{ width: '1px', background: 'var(--border-color)', margin: '0 8px' }}></div>
            <button className="nav-btn" style={{ display: 'flex', alignItems: 'center', gap: '8px' }} onClick={() => setShowInviteModal(true)}>
              <UserPlus size={16} /> Mời thành viên
            </button>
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

      <div className="board-canvas">
        <DragDropContext onDragEnd={onDragEnd}>
          <div className="lists-container">
            {data.currentProject?.lists?.map((list: any) => (
              <div 
                key={list.id} 
                className="list-wrapper"
                style={{ '--list-width': `${listWidths[list.id] || 340}px` } as React.CSSProperties}
              >
                <div className="list-content">
                  <div className="list-header">
                    <h2>{list.title}</h2>
                    <button className="icon-btn" onClick={() => handleDeleteList(list.id)} title="Xóa danh sách">
                      <Trash2 size={16} />
                    </button>
                  </div>
                  
                  <Droppable droppableId={list.id}>
                    {(provided) => (
                      <div 
                        className="tasks-container"
                        ref={provided.innerRef}
                        {...provided.droppableProps}
                      >
                        {list.tasks?.map((task: any, index: number) => (
                          <Draggable key={task.id} draggableId={task.id} index={index}>
                            {(provided) => (
                              <div
                                className="task-card"
                                ref={provided.innerRef}
                                {...provided.draggableProps}
                                {...provided.dragHandleProps}
                                style={{ ...provided.draggableProps.style }}
                              >
                                <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
                                  <span style={{ flex: 1, minWidth: 0, wordBreak: 'break-word', whiteSpace: 'pre-wrap' }}>{task.content}</span>
                                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginTop: '4px' }}>
                                    <span className="task-card-time" style={{ fontSize: '11px', color: 'var(--text-muted)' }}>
                                        {format(new Date(task.updatedAt || task.createdAt), 'HH:mm:ss dd/MM/yyyy')}
                                    </span>
                                    <div style={{ display: 'flex', gap: '8px', alignItems: 'center', flexShrink: 0 }}>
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
                                      <Copy 
                                        size={16} 
                                        color="var(--text-muted)" 
                                        style={{ cursor: 'pointer', opacity: 0.7 }} 
                                        onClick={(e) => { 
                                          e.stopPropagation(); 
                                          navigator.clipboard.writeText(task.content);
                                          toast.success('Đã sao chép!');
                                        }}
                                      />
                                      <Trash2 
                                        size={16} 
                                        color="var(--error)" 
                                        style={{ cursor: 'pointer', opacity: 0.5 }} 
                                        onClick={(e) => { e.stopPropagation(); handleDeleteTask(task.id); }}
                                      />
                                    </div>
                                  </div>
                                </div>
                              </div>
                            )}
                          </Draggable>
                        ))}
                        {provided.placeholder}
                      </div>
                    )}
                  </Droppable>

                  <div className="list-footer" style={{ padding: '8px', borderTop: '1px solid var(--border-color)', backgroundColor: 'var(--bg-card)' }}>
                    <textarea 
                      value={newTaskContents[list.id] || ''}
                      onChange={(e) => setNewTaskContents(prev => ({ ...prev, [list.id]: e.target.value }))}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter' && !e.shiftKey) {
                          e.preventDefault();
                          handleAddTask(list.id);
                        }
                      }}
                      placeholder="Nhập nội dung thẻ... (Shift+Enter để xuống dòng, dán nhiều thẻ cách nhau bằng dòng trống)"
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
                      <div style={{display: 'flex', gap: '8px', marginTop: '8px'}}>
                        <button 
                          onClick={() => handleAddTask(list.id)}
                          style={{background: 'var(--primary)', color: 'white', padding: '6px 12px', borderRadius: '4px', border: 'none', cursor: 'pointer', width: '100%', fontWeight: 'bold'}}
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
                    e.preventDefault();
                    setResizingState({ id: list.id, startX: e.clientX, startWidth: listWidths[list.id] || 340 });
                  }}
                />
              </div>
            ))}
            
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
                  <div style={{display: 'flex', gap: '8px', marginTop: '8px'}}>
                    <button 
                      onClick={handleAddList}
                      style={{background: 'var(--primary)', color: 'white', padding: '6px 12px', borderRadius: '4px', border: 'none', cursor: 'pointer'}}
                    >Thêm danh sách</button>
                    <button 
                      onClick={() => setIsAddingList(false)}
                      style={{background: 'transparent', color: 'var(--text-muted)', border: 'none', cursor: 'pointer'}}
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
        </DragDropContext>
      </div>
      
      {showSettings && <SettingsModal user={user} onClose={() => setShowSettings(false)} onUpdate={(u) => { setUser(u); localStorage.setItem('user', JSON.stringify(u)); }} />}
      {showInviteModal && data.currentProject && <InviteModal projectId={data.currentProject.id} onClose={() => setShowInviteModal(false)} />}
      {showWorkspaceModal && <WorkspaceModal onCreate={handleCreateWorkspace} onClose={() => setShowWorkspaceModal(false)} />}
      {confirmState.isOpen && <ConfirmModal title={confirmState.title} message={confirmState.message} onConfirm={confirmState.onConfirm} onClose={() => setConfirmState({ isOpen: false })} />}
      {promptState.isOpen && <PromptModal title={promptState.title} defaultValue={promptState.defaultValue} onConfirm={promptState.onConfirm} onClose={() => setPromptState({ isOpen: false })} />}
      {showSocialDrawer && <SocialDrawer onClose={() => setShowSocialDrawer(false)} />}
      {showAdminModal && <AdminModal onClose={() => setShowAdminModal(false)} />}
    </div>
  );
}
