import { useEffect, useState, useCallback } from 'react';
import { useNavigate, useParams, useSearchParams } from 'react-router-dom';
import axios from 'axios';
import { UserCircle } from 'lucide-react';
import ExcelSheetView from './ExcelSheetView';
import PresenceBar from './PresenceBar';
import { useCollaboration, notifyAuthChanged } from '../context/CollaborationContext';

const API_URL = import.meta.env.VITE_API_URL || 'http://localhost:5000';

export default function SheetPage() {
  const { id: routeProjectId } = useParams();
  const [searchParams] = useSearchParams();
  const navigate = useNavigate();
  const initialSheetId = searchParams.get('sheetId');

  const { setPageContext, subscribeBoardUpdate, subscribeProfileUpdate, mySocketId } = useCollaboration();

  const [user, setUser] = useState<any>(() => {
    try {
      const raw = localStorage.getItem('user');
      return raw ? JSON.parse(raw) : null;
    } catch {
      return null;
    }
  });

  const [data, setData] = useState<any>(() => {
    try {
      const cached = localStorage.getItem(`cachedBoardData_${routeProjectId || 'default'}`);
      return cached ? JSON.parse(cached) : { currentProject: null, allProjects: [] };
    } catch {
      return { currentProject: null, allProjects: [] };
    }
  });

  const fetchBoardData = useCallback(async () => {
    try {
      const token = localStorage.getItem('token');
      if (!token) {
        navigate('/login');
        return;
      }
      const url = routeProjectId
        ? `${API_URL}/api/board?projectId=${routeProjectId}`
        : `${API_URL}/api/board`;
      const res = await axios.get(url, {
        headers: { Authorization: `Bearer ${token}` },
      });
      setData(res.data);
      const cacheKey = routeProjectId ? `cachedBoardData_${routeProjectId}` : 'cachedBoardData_default';
      localStorage.setItem(cacheKey, JSON.stringify(res.data));
    } catch (err) {
      if (axios.isAxiosError(err) && err.response?.status === 401) {
        localStorage.removeItem('token');
        localStorage.removeItem('user');
        notifyAuthChanged();
        navigate('/login');
      }
    }
  }, [routeProjectId, navigate]);

  useEffect(() => {
    fetchBoardData();
  }, [fetchBoardData]);

  useEffect(() => {
    const projId = data.currentProject?.id || routeProjectId || null;
    const projName = data.currentProject?.name || 'Không gian làm việc';
    setPageContext(projId, `Bảng tính: ${projName}`);
  }, [data.currentProject?.id, data.currentProject?.name, routeProjectId, setPageContext]);

  // Live-refresh board lists when cards move on Kanban tab so Excel sheet auto-syncs!
  useEffect(() => {
    const activeProjectId = data.currentProject?.id || routeProjectId;
    return subscribeBoardUpdate((event) => {
      if (event.actorSocketId && event.actorSocketId === mySocketId) return;
      if (activeProjectId && event.projectId !== activeProjectId) return;
      if (event.type.startsWith('sheet:')) return;
      fetchBoardData();
    });
  }, [subscribeBoardUpdate, mySocketId, data.currentProject?.id, routeProjectId, fetchBoardData]);

  useEffect(() => {
    return subscribeProfileUpdate((profile) => {
      setUser((prev: any) => (prev ? { ...prev, ...profile } : prev));
    });
  }, [subscribeProfileUpdate]);

  const projectId = data.currentProject?.id || routeProjectId || '';
  const projectName = data.currentProject?.name || 'Không gian làm việc';
  const lists = data.currentProject?.lists || [];

  return (
    <div className="sheet-page-container">
      <nav className="board-nav" style={{ padding: '8px 18px' }}>
        <div className="nav-left">
          <div className="logo-container" style={{ cursor: 'pointer' }} onClick={() => navigate('/')}>
            <img src="/logo.png" alt="NoteJob Logo" style={{ width: '34px', height: '34px', borderRadius: '8px' }} />
            <span style={{ fontSize: '16px' }}>NoteJob</span>
          </div>
          <span style={{ color: 'var(--border-color)' }}>/</span>
          <span style={{ fontWeight: 600, fontSize: '14px', color: 'var(--text-main)' }}>{projectName}</span>
        </div>

        <div className="nav-right">
          <PresenceBar
            currentProjectId={projectId || null}
            accessibleProjectIds={(data.allProjects || []).map((p: any) => p.id)}
          />
          <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
            {user?.avatar ? (
              <img src={user.avatar} alt="Avatar" style={{ width: '28px', height: '28px', borderRadius: '50%', objectFit: 'cover' }} />
            ) : (
              <UserCircle size={26} />
            )}
            <span className="hide-on-mobile" style={{ fontSize: '13px', fontWeight: 600 }}>
              {user?.username || user?.fullName}
            </span>
          </div>
        </div>
      </nav>

      <div className="sheet-page-body">
        {projectId ? (
          <ExcelSheetView
            projectId={projectId}
            projectName={projectName}
            lists={lists}
            mode="page"
            initialSheetId={initialSheetId}
            onBackToBoard={() => navigate(`/board/${projectId}`)}
          />
        ) : (
          <div style={{ padding: '40px', textAlign: 'center', color: 'var(--text-muted)' }}>
            Đang tải dữ liệu bảng tính...
          </div>
        )}
      </div>
    </div>
  );
}
