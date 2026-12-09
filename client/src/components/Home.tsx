import { useState, useEffect, useCallback, useRef } from 'react';
import { useNavigate } from 'react-router-dom';
import axios from 'axios';
import { LayoutGrid, Plus, LogOut, Users, UserCircle } from 'lucide-react';
import WorkspaceModal from './WorkspaceModal';
import PresenceBar from './PresenceBar';
import { useCollaboration, notifyAuthChanged } from '../context/CollaborationContext';
import { compressAvatarFile } from '../utils/image';
import toast from 'react-hot-toast';

export default function Home() {
  const navigate = useNavigate();
  const { setPageContext, subscribeProjectsUpdate, subscribeProfileUpdate, notifyProfileUpdated, mySocketId } = useCollaboration();
  const avatarInputRef = useRef<HTMLInputElement>(null);

  const [projects, setProjects] = useState<any[]>(() => {
    const cached = localStorage.getItem('cachedProjects');
    return cached ? JSON.parse(cached) : [];
  });
  const [showWorkspaceModal, setShowWorkspaceModal] = useState(false);
  const [user, setUser] = useState<any>(null);
  const [isSyncing, setIsSyncing] = useState(false);

  const fetchProjects = useCallback(async () => {
    try {
      setIsSyncing(true);
      const token = localStorage.getItem('token');
      if (!token) return;
      const API_URL = import.meta.env.VITE_API_URL || 'http://localhost:5000';
      const res = await axios.get(`${API_URL}/api/board`, {
        headers: { Authorization: `Bearer ${token}` }
      });
      const fetchedProjects = res.data.allProjects || [];
      setProjects(fetchedProjects);
      localStorage.setItem('cachedProjects', JSON.stringify(fetchedProjects));
    } catch (err: any) {
      if (err.response?.status === 401) {
        localStorage.removeItem('token');
        localStorage.removeItem('user');
        notifyAuthChanged();
        navigate('/login');
      } else {
        console.error('Lỗi tải danh sách dự án', err);
      }
    } finally {
      setIsSyncing(false);
    }
  }, [navigate]);

  useEffect(() => {
    const token = localStorage.getItem('token');
    if (!token) {
      navigate('/login');
      return;
    }
    const storedUser = localStorage.getItem('user');
    if (storedUser) setUser(JSON.parse(storedUser));
    setPageContext(null, 'Trang chủ');
    fetchProjects();
  }, [navigate, fetchProjects, setPageContext]);

  useEffect(() => {
    return subscribeProjectsUpdate((event) => {
      if (event.actorSocketId && event.actorSocketId === mySocketId) return;
      fetchProjects();
    });
  }, [subscribeProjectsUpdate, mySocketId, fetchProjects]);

  useEffect(() => {
    return subscribeProfileUpdate((profile) => {
      setUser((prev: any) => (prev ? { ...prev, ...profile } : prev));
    });
  }, [subscribeProfileUpdate]);

  const handleCreateProject = async (name: string) => {
    const tempId = `temp-${Date.now()}`;
    const newProject = { id: tempId, name, userId: user?.id, createdAt: new Date().toISOString() };
    const newProjects = [...projects, newProject];
    setProjects(newProjects);
    localStorage.setItem('cachedProjects', JSON.stringify(newProjects));
    setShowWorkspaceModal(false);

    toast.success('Đang tạo không gian...');
    try {
      const token = localStorage.getItem('token');
      const API_URL = import.meta.env.VITE_API_URL || 'http://localhost:5000';
      const res = await axios.post(`${API_URL}/api/board/project`, { name }, {
        headers: { Authorization: `Bearer ${token}` }
      });
      navigate(`/board/${res.data.id}`);
    } catch (err) {
      toast.error('Lỗi tạo không gian!');
      setProjects(projects);
      localStorage.setItem('cachedProjects', JSON.stringify(projects));
    }
  };

  const handleAvatarChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const toastId = toast.loading('Đang cập nhật ảnh đại diện...');
    try {
      const compressed = await compressAvatarFile(file, 240);
      const token = localStorage.getItem('token');
      const API_URL = import.meta.env.VITE_API_URL || 'http://localhost:5000';
      const res = await axios.post(
        `${API_URL}/api/user/avatar`,
        { avatar: compressed },
        { headers: { Authorization: `Bearer ${token}` } }
      );
      const updatedUser = { ...user, avatar: res.data.avatar };
      setUser(updatedUser);
      localStorage.setItem('user', JSON.stringify(updatedUser));
      notifyProfileUpdated({ avatar: res.data.avatar });
      toast.success('Cập nhật ảnh đại diện thành công!', { id: toastId });
    } catch (err: any) {
      toast.error(err?.response?.data?.error || err?.message || 'Lỗi khi đổi ảnh đại diện!', { id: toastId });
    } finally {
      e.target.value = '';
    }
  };

  const handleLogout = () => {
    localStorage.removeItem('token');
    localStorage.removeItem('user');
    notifyAuthChanged();
    navigate('/login');
  };

  return (
    <div className="board-container">
      <nav className="board-nav">
        <div className="logo-container" style={{ cursor: 'pointer' }}>
          <img src="/logo.png" alt="NoteJob Logo" style={{ width: '40px', height: '40px', borderRadius: '8px' }} />
          <span>NoteJob</span>
        </div>
        <div style={{ display: 'flex', gap: '14px', alignItems: 'center' }}>
          <PresenceBar accessibleProjectIds={projects.map((p) => p.id)} />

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
          <div
            style={{ display: 'flex', alignItems: 'center', gap: '8px', cursor: 'pointer' }}
            onClick={() => avatarInputRef.current?.click()}
            title="Nhấn để đổi ảnh đại diện"
          >
            {user?.avatar ? (
              <img src={user.avatar} alt="Avatar" style={{ width: '30px', height: '30px', borderRadius: '50%', objectFit: 'cover' }} />
            ) : (
              <UserCircle size={28} />
            )}
            <span style={{ fontWeight: 'bold' }} className="hide-on-mobile">{user?.fullName}</span>
            <input
              type="file"
              ref={avatarInputRef}
              onChange={handleAvatarChange}
              accept="image/*"
              style={{ display: 'none' }}
            />
          </div>
          <button className="nav-btn" onClick={handleLogout} style={{ color: 'var(--error)' }}>
            <LogOut size={16} /> <span className="hide-on-mobile">Đăng xuất</span>
          </button>
        </div>
      </nav>

      <div style={{ padding: '40px', maxWidth: '1200px', margin: '0 auto', width: '100%', overflowY: 'auto' }}>
        <h1 style={{ marginBottom: '30px' }}>Các không gian làm việc của bạn</h1>

        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(250px, 1fr))', gap: '20px' }}>
          {projects.map(proj => {
            const isShared = user?.id && proj.userId && proj.userId !== user.id;
            return (
              <div
                key={proj.id}
                data-project-id={proj.id}
                style={{
                  backgroundColor: 'var(--bg-card)',
                  padding: '20px',
                  borderRadius: '12px',
                  border: '1px solid var(--border-color)',
                  cursor: 'pointer',
                  transition: 'all 0.2s',
                  display: 'flex',
                  flexDirection: 'column',
                  gap: '10px',
                  fontWeight: 'bold',
                  fontSize: '16px'
                }}
                onClick={() => navigate(`/board/${proj.id}`)}
                onMouseEnter={(e) => {
                  e.currentTarget.style.transform = 'translateY(-4px)';
                  e.currentTarget.style.borderColor = 'var(--primary)';
                }}
                onMouseLeave={(e) => {
                  e.currentTarget.style.transform = 'translateY(0)';
                  e.currentTarget.style.borderColor = 'var(--border-color)';
                }}
              >
                <div style={{ display: 'flex', alignItems: 'center', gap: '12px' }}>
                  <LayoutGrid size={24} color="var(--primary)" />
                  <span style={{ flex: 1, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{proj.name}</span>
                </div>
                {isShared && (
                  <div className="shared-workspace-badge">
                    <Users size={12} />
                    <span>Được chia sẻ bởi {proj.user?.fullName || proj.user?.username || 'thành viên'}</span>
                  </div>
                )}
              </div>
            );
          })}

          <div
            style={{
              backgroundColor: 'rgba(255,255,255,0.02)',
              padding: '20px',
              borderRadius: '12px',
              border: '1px dashed var(--text-muted)',
              cursor: 'pointer',
              transition: 'all 0.2s',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              gap: '8px',
              fontWeight: 'bold',
              fontSize: '16px',
              color: 'var(--text-muted)'
            }}
            onClick={() => setShowWorkspaceModal(true)}
            onMouseEnter={(e) => {
              e.currentTarget.style.backgroundColor = 'rgba(255,255,255,0.05)';
              e.currentTarget.style.color = 'var(--text-main)';
            }}
            onMouseLeave={(e) => {
              e.currentTarget.style.backgroundColor = 'rgba(255,255,255,0.02)';
              e.currentTarget.style.color = 'var(--text-muted)';
            }}
          >
            <Plus size={24} /> Tạo mới
          </div>
        </div>
      </div>

      {showWorkspaceModal && <WorkspaceModal onClose={() => setShowWorkspaceModal(false)} onCreate={handleCreateProject} />}
    </div>
  );
}
