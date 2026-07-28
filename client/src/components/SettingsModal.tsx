import { useState } from 'react';
import axios from 'axios';
import toast from 'react-hot-toast';

export default function SettingsModal({ user, onClose, onUpdate }: { user: any, onClose: () => void, onUpdate: (user: any) => void }) {
  const [activeTab, setActiveTab] = useState<'account' | 'appearance'>('account');
  const [fullName, setFullName] = useState(user.fullName || '');
  const [username, setUsername] = useState(user.username || '');

  const [uiSettings, setUiSettings] = useState(() => {
    return JSON.parse(localStorage.getItem('uiSettings') || '{}');
  });

  const handleSave = async () => {
    try {
      const token = localStorage.getItem('token');
      const res = await axios.put((import.meta.env.VITE_API_URL || 'http://localhost:5000') + '/api/user/profile', { fullName, username }, {
        headers: { Authorization: `Bearer ${token}` }
      });
      toast.success('Đã cập nhật thông tin!');
      onUpdate(res.data.user);
      onClose();
    } catch (err) {
      toast.error('Lỗi khi cập nhật!');
    }
  };

  const updateUiSetting = (key: string, value: any) => {
    const newSettings = { ...uiSettings, [key]: value };
    setUiSettings(newSettings);
    localStorage.setItem('uiSettings', JSON.stringify(newSettings));
    // Apply immediately using the global helper if available, or just reload/dispatch
    window.location.reload(); // Simple approach to apply settings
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
          <>
            <div className="form-group">
              <label className="form-label">Họ và tên</label>
              <input className="form-input" value={fullName} onChange={e => setFullName(e.target.value)} />
            </div>
            <div className="form-group">
              <label className="form-label">Tên người dùng</label>
              <input className="form-input" value={username} onChange={e => setUsername(e.target.value)} />
            </div>
            <div style={{ display: 'flex', gap: '8px', marginTop: '16px' }}>
              <button className="form-button" onClick={handleSave}>Lưu thay đổi</button>
              <button className="form-button" style={{ background: 'transparent', color: 'var(--text-main)', border: '1px solid var(--border-color)' }} onClick={onClose}>Hủy</button>
            </div>
          </>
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
            <p style={{ fontSize: '12px', color: 'var(--text-muted)' }}>Thay đổi giao diện sẽ tự động tải lại trang.</p>
          </div>
        )}
      </div>
    </div>
  );
}
