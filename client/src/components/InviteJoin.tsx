import { useEffect, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import axios from 'axios';
import toast from 'react-hot-toast';

const API_URL = import.meta.env.VITE_API_URL || 'http://localhost:5000';

export default function InviteJoin() {
  const { projectId } = useParams();
  const navigate = useNavigate();
  const [statusText, setStatusText] = useState('Đang tham gia không gian làm việc...');

  useEffect(() => {
    if (!projectId) {
      navigate('/');
      return;
    }

    const token = localStorage.getItem('token');
    if (!token) {
      localStorage.setItem('pendingInviteProjectId', projectId);
      toast('Vui lòng đăng nhập để tham gia bảng được chia sẻ');
      navigate('/login');
      return;
    }

    const join = async () => {
      try {
        const res = await axios.post(
          `${API_URL}/api/board/project/${projectId}/join`,
          {},
          { headers: { Authorization: `Bearer ${token}` } }
        );
        const name = res.data?.project?.name || 'không gian làm việc';
        toast.success(`Đã tham gia ${name}!`);
        navigate(`/board/${projectId}`, { replace: true });
      } catch (err: any) {
        const msg = err.response?.data?.error || 'Không thể tham gia không gian làm việc này';
        setStatusText(msg);
        toast.error(msg);
        setTimeout(() => navigate('/'), 1800);
      }
    };

    join();
  }, [projectId, navigate]);

  return (
    <div className="auth-container">
      <div className="auth-card" style={{ textAlign: 'center', alignItems: 'center' }}>
        <img src="/logo.png" alt="NoteJob Logo" className="auth-logo" />
        <h2 style={{ fontSize: '18px' }}>{statusText}</h2>
      </div>
    </div>
  );
}
