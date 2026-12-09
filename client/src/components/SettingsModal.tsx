import { useState, useRef } from 'react';
import axios from 'axios';
import toast from 'react-hot-toast';
import { Camera, Trash2, UserCircle } from 'lucide-react';
import { applyUiSettings } from '../App';
import { compressAvatarFile } from '../utils/image';

export default function SettingsModal({ user, onClose, onUpdate }: { user: any, onClose: () => void, onUpdate: (user: any) => void }) {
  const [activeTab, setActiveTab] = useState<'account' | 'appearance'>('account');
  const [fullName, setFullName] = useState(user?.fullName || '');
  const [username, setUsername] = useState(user?.username || '');
  const [avatar, setAvatar] = useState<string | null>(user?.avatar || null);
  const [avatarUrlInput, setAvatarUrlInput] = useState(
    user?.avatar && /^https?:\/\//.test(user.avatar) ? user.avatar : ''
  );
  const [isSaving, setIsSaving] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);

  const [uiSettings, setUiSettings] = useState(() => {
    return JSON.parse(localStorage.getItem('uiSettings') || '{}');
  });

  const handlePickAvatarFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const compressed = await compressAvatarFile(file, 240);
      setAvatar(compressed);
      setAvatarUrlInput('');
      toast.success('Đã chọn ảnh đại diện! Nhấn "Lưu thay đổi" để cập nhật.');
    } catch (err: any) {
      toast.error(err?.message || 'Không thể đọc tệp ảnh');
    } finally {
      e.target.value = '';
    }
  };

  const handleApplyUrl = () => {
    const trimmed = avatarUrlInput.trim();
    if (!trimmed) return;
    if (!/^https?:\/\/.+/.test(trimmed)) {
      toast.error('Link ảnh phải bắt đầu bằng http:// hoặc https://');
      return;
    }
    setAvatar(trimmed);
  };

  const handleSave = async () => {
    try {
      setIsSaving(true);
      const token = localStorage.getItem('token');
      const res = await axios.put((import.meta.env.VITE_API_URL || 'http://localhost:5000') + '/api/user/profile', { fullName, username, avatar }, {
        headers: { Authorization: `Bearer ${token}` }
      });
      toast.success('Đã cập nhật thông tin!');
      onUpdate(res.data.user);
      onClose();
    } catch (err: any) {
      toast.error(err?.response?.data?.error || 'Lỗi khi cập nhật!');
    } finally {
      setIsSaving(false);
    }
  };

  const updateUiSetting = (key: string, value: any) => {
    const newSettings = { ...uiSettings, [key]: value };
    setUiSettings(newSettings);
    localStorage.setItem('uiSettings', JSON.stringify(newSettings));
    applyUiSettings();
  };

  return (
    <div className="modal-overlay" onClick={onClose}>
      <div className="modal-content" onClick={e => e.stopPropagation()} style={{ width: '500px' }}>
        <div style={{ display: 'flex', gap: '16px', marginBottom: '24px', borderBottom: '1px solid var(--border-color)', paddingBottom: '12px' }}>
          <button
            style={{ background: 'none', border: 'none', fontSize: '16px', fontWeight: 'bold', color: activeTab === 'account' ? 'var(--primary)' : 'var(--text-muted)', cursor: 'pointer' }}
            onClick={() => setActiveTab('account')}
          >Tài khoản</button>
          <button
            style={{ background: 'none', border: 'none', fontSize: '16px', fontWeight: 'bold', color: activeTab === 'appearance' ? 'var(--primary)' : 'var(--text-muted)', cursor: 'pointer' }}
            onClick={() => setActiveTab('appearance')}
          >Giao diện</button>
        </div>

        {activeTab === 'account' ? (
          <div style={{ display: 'flex', flexDirection: 'column', gap: '14px' }}>
            <div className="avatar-settings-box">
              <div className="avatar-preview-wrap">
                {avatar ? (
                  <img src={avatar} alt="Avatar" className="avatar-preview-img" />
                ) : (
                  <UserCircle size={64} color="var(--text-muted)" />
                )}
              </div>
              <div style={{ display: 'flex', flexDirection: 'column', gap: '8px', flex: 1 }}>
                <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
                  <button
                    type="button"
                    className="nav-btn create-btn"
                    style={{ padding: '7px 12px', fontSize: '13px' }}
                    onClick={() => fileRef.current?.click()}
                  >
                    <Camera size={15} /> Chọn ảnh từ máy
                  </button>
                  {avatar && (
                    <button
                      type="button"
                      className="nav-btn"
                      style={{ padding: '7px 12px', fontSize: '13px', color: 'var(--error)', border: '1px solid var(--border-color)' }}
                      onClick={() => {
                        setAvatar(null);
                        setAvatarUrlInput('');
                      }}
                    >
                      <Trash2 size={15} /> Xóa ảnh
                    </button>
                  )}
                </div>
                <div style={{ display: 'flex', gap: '6px' }}>
                  <input
                    className="form-input"
                    style={{ flex: 1, padding: '7px 10px', fontSize: '12px' }}
                    placeholder="Hoặc dán link ảnh (https://...)"
                    value={avatarUrlInput}
                    onChange={e => setAvatarUrlInput(e.target.value)}
                    onKeyDown={e => e.key === 'Enter' && handleApplyUrl()}
                  />
                  <button
                    type="button"
                    className="nav-btn"
                    style={{ padding: '6px 10px', fontSize: '12px', border: '1px solid var(--border-color)' }}
                    onClick={handleApplyUrl}
                  >
                    Áp dụng
                  </button>
                </div>
                <input
                  type="file"
                  ref={fileRef}
                  onChange={handlePickAvatarFile}
                  accept="image/*"
                  style={{ display: 'none' }}
                />
              </div>
            </div>

            <div className="form-group">
              <label className="form-label">Họ và tên</label>
              <input className="form-input" value={fullName} onChange={e => setFullName(e.target.value)} />
            </div>
            <div className="form-group">
              <label className="form-label">Tên người dùng</label>
              <input className="form-input" value={username} onChange={e => setUsername(e.target.value)} />
            </div>
            <div style={{ display: 'flex', gap: '8px', marginTop: '8px' }}>
              <button className="form-button" onClick={handleSave} disabled={isSaving}>
                {isSaving ? 'Đang lưu...' : 'Lưu thay đổi'}
              </button>
              <button className="form-button" style={{ background: 'transparent', color: 'var(--text-main)', border: '1px solid var(--border-color)' }} onClick={onClose}>Hủy</button>
            </div>
          </div>
        ) : (
          <div style={{ display: 'flex', flexDirection: 'column', gap: '16px' }}>
            <div className="form-group">
              <label className="form-label">Kiểu chữ (Font)</label>
              <select className="form-input" value={uiSettings.fontFamily || "'Inter', sans-serif"} onChange={e => updateUiSetting('fontFamily', e.target.value)}>
                <option value="'Inter', sans-serif">Inter (Mặc định)</option>
                <option value="'Roboto', sans-serif">Roboto</option>
                <option value="'Arial', sans-serif">Arial</option>
                <option value="'Times New Roman', serif">Times New Roman</option>
                <option value="'Courier New', monospace">Courier New</option>
                <option value="'Comic Sans MS', cursive, sans-serif">Comic Sans (Vui nhộn)</option>
              </select>
            </div>
            <div className="form-group">
              <label className="form-label">Cỡ chữ thẻ: {uiSettings.fontSize || '14px'}</label>
              <input type="range" min="10" max="24" value={parseInt(uiSettings.fontSize || '14')} onChange={e => updateUiSetting('fontSize', `${e.target.value}px`)} style={{ width: '100%' }} />
            </div>
            <div className="form-group">
              <label className="form-label">Chiều cao thẻ tối thiểu: {uiSettings.cardMinHeight || 'Mặc định'}</label>
              <input type="range" min="20" max="200" step="10" value={parseInt(uiSettings.cardMinHeight || '20')} onChange={e => updateUiSetting('cardMinHeight', `${e.target.value}px`)} style={{ width: '100%' }} />
            </div>
            <div className="form-group">
              <label className="form-label">Độ bo góc thẻ</label>
              <select className="form-input" value={uiSettings.borderRadius || '8px'} onChange={e => updateUiSetting('borderRadius', e.target.value)}>
                <option value="0px">Vuông (0px)</option>
                <option value="4px">Bo nhẹ (4px)</option>
                <option value="8px">Bo vừa (8px)</option>
                <option value="12px">Bo tròn (12px)</option>
              </select>
            </div>
            <div className="form-group">
              <label className="form-label" style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                <input type="checkbox" checked={uiSettings.compactMode || false} onChange={e => updateUiSetting('compactMode', e.target.checked)} />
                Chế độ nén (Giảm khoảng trống)
              </label>
            </div>
            <div className="form-group">
              <label className="form-label">Màu chủ đạo</label>
              <div style={{ display: 'flex', gap: '8px' }}>
                {['#4F46E5', '#10b981', '#f59e0b', '#ef4444', '#8b5cf6', '#ec4899'].map(color => (
                  <div
                    key={color}
                    onClick={() => updateUiSetting('primaryColor', color)}
                    style={{
                      width: '30px', height: '30px', borderRadius: '50%', backgroundColor: color,
                      cursor: 'pointer', border: uiSettings.primaryColor === color ? '2px solid white' : 'none'
                    }}
                  />
                ))}
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
