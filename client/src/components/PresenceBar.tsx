import React, { useState, useRef, useEffect } from 'react';
import { useNavigate } from 'react-router-dom';
import { Eye, EyeOff, Users, Compass, UserPlus, Globe, MousePointer2, Navigation, X } from 'lucide-react';
import { useCollaboration, type PresencePeer } from '../context/CollaborationContext';

interface PresenceBarProps {
  currentProjectId?: string | null;
  accessibleProjectIds?: string[];
}

export const PresenceBar: React.FC<PresenceBarProps> = ({
  currentProjectId = null,
  accessibleProjectIds = [],
}) => {
  const navigate = useNavigate();
  const {
    connected,
    currentUserId,
    peers,
    sameRoutePeers,
    otherRoutePeers,
    followingSocketId,
    showCursors,
    showGlobalCursors,
    setShowCursors,
    setShowGlobalCursors,
    startFollowing,
    stopFollowing,
    invitePeerToCurrentBoard,
  } = useCollaboration();

  const [isOpen, setIsOpen] = useState(false);
  const dropdownRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const handleOutside = (e: MouseEvent) => {
      if (dropdownRef.current && !dropdownRef.current.contains(e.target as Node)) {
        setIsOpen(false);
      }
    };
    document.addEventListener('mousedown', handleOutside);
    return () => document.removeEventListener('mousedown', handleOutside);
  }, []);

  const followingPeer = peers.find((p) => p.socketId === followingSocketId) || null;

  const canAccessPeerRoute = (peer: PresencePeer) => {
    if (peer.route === '/') return true;
    if (peer.userId === currentUserId) return true;
    if (peer.projectId && accessibleProjectIds.includes(peer.projectId)) return true;
    return false;
  };

  const getActivityLabel = (peer: PresencePeer) => {
    switch (peer.action) {
      case 'dragging':
        return peer.draggingListId ? 'Đang di chuyển khung' : 'Đang kéo thẻ';
      case 'typing':
        return 'Đang nhập thẻ';
      case 'moving':
        return 'Đang di chuyển';
      default:
        return 'Đang trực tuyến';
    }
  };

  const renderAvatar = (peer: PresencePeer, size = 28) => {
    const label = peer.fullName || peer.username || '?';
    if (peer.avatar) {
      return (
        <img
          src={peer.avatar}
          alt={label}
          style={{
            width: size,
            height: size,
            borderRadius: '50%',
            objectFit: 'cover',
            border: `2px solid ${peer.color}`,
            flexShrink: 0,
          }}
        />
      );
    }
    return (
      <div
        style={{
          width: size,
          height: size,
          borderRadius: '50%',
          backgroundColor: peer.color,
          color: '#0f172a',
          fontWeight: 700,
          fontSize: Math.round(size * 0.45),
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          border: '2px solid #0f172a',
          boxShadow: `0 0 0 1.5px ${peer.color}`,
          flexShrink: 0,
        }}
      >
        {label.trim().charAt(0).toUpperCase()}
      </div>
    );
  };

  const visibleAvatars = peers.slice(0, 4);
  const extraCount = Math.max(0, peers.length - visibleAvatars.length);

  return (
    <>
      <div className="presence-bar-wrapper" ref={dropdownRef} onClick={(e) => e.stopPropagation()}>
        <button
          type="button"
          className="presence-trigger-btn"
          onClick={() => setIsOpen((v) => !v)}
          title="Người đang trực tuyến & đồng bộ vị trí chuột"
        >
          <span
            className={`presence-status-dot ${connected ? 'online' : 'connecting'}`}
          />
          {peers.length > 0 ? (
            <div className="presence-avatar-stack">
              {visibleAvatars.map((peer) => (
                <div
                  key={peer.socketId}
                  className="presence-avatar-item"
                  title={`${peer.fullName || peer.username} (${peer.pageTitle})`}
                >
                  {renderAvatar(peer, 26)}
                </div>
              ))}
              {extraCount > 0 && (
                <div className="presence-avatar-more">+{extraCount}</div>
              )}
            </div>
          ) : (
            <Users size={15} />
          )}
          <span className="presence-count-label hide-on-mobile">
            {peers.length > 0 ? `${peers.length + 1} trực tuyến` : connected ? 'Trực tiếp' : 'Kết nối...'}
          </span>
        </button>

        {isOpen && (
          <div className="presence-dropdown">
            <div className="presence-dropdown-header">
              <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                <span className={`presence-status-dot ${connected ? 'online' : 'connecting'}`} />
                <span style={{ fontWeight: 700, fontSize: '13px' }}>
                  Đồng bộ trực tiếp ({peers.length + 1})
                </span>
              </div>
              <span style={{ fontSize: '11px', color: 'var(--text-muted)' }}>
                {connected ? 'Socket đang bật' : 'Đang kết nối lại...'}
              </span>
            </div>

            <div className="presence-dropdown-body">
              {peers.length === 0 ? (
                <div className="presence-empty">
                  Chưa có người khác trực tuyến. Mở thêm tab khác hoặc mời đồng đội để thấy vị trí & hướng di chuyển chuột theo thời gian thực!
                </div>
              ) : (
                <>
                  {sameRoutePeers.length > 0 && (
                    <div className="presence-section">
                      <div className="presence-section-title">
                        Đang ở trang này ({sameRoutePeers.length})
                      </div>
                      {sameRoutePeers.map((peer) => {
                        const isSameAcc = peer.userId === currentUserId;
                        const isFollowing = followingSocketId === peer.socketId;
                        return (
                          <div key={peer.socketId} className="presence-peer-row">
                            <div className="presence-peer-info">
                              {renderAvatar(peer, 30)}
                              <div className="presence-peer-meta">
                                <div className="presence-peer-name">
                                  <span>{peer.fullName || peer.username}</span>
                                  {isSameAcc && (
                                    <span className="presence-same-badge">Cùng TK #{peer.sessionIndex}</span>
                                  )}
                                </div>
                                <div className="presence-peer-sub">
                                  <span
                                    className="presence-color-chip"
                                    style={{ backgroundColor: peer.color }}
                                  />
                                  <span>{getActivityLabel(peer)}</span>
                                </div>
                              </div>
                            </div>
                            <button
                              type="button"
                              className={`presence-action-btn ${isFollowing ? 'active' : ''}`}
                              onClick={() => (isFollowing ? stopFollowing() : startFollowing(peer.socketId))}
                              title={isFollowing ? 'Dừng theo dõi' : 'Theo dõi hướng di chuyển & cuộn trang'}
                            >
                              <Compass size={13} />
                              <span>{isFollowing ? 'Đang theo dõi' : 'Theo dõi'}</span>
                            </button>
                          </div>
                        );
                      })}
                    </div>
                  )}

                  {otherRoutePeers.length > 0 && (
                    <div className="presence-section">
                      <div className="presence-section-title">
                        Đang ở trang khác ({otherRoutePeers.length})
                      </div>
                      {otherRoutePeers.map((peer) => {
                        const isSameAcc = peer.userId === currentUserId;
                        const isFollowing = followingSocketId === peer.socketId;
                        const accessible = canAccessPeerRoute(peer);
                        return (
                          <div key={peer.socketId} className="presence-peer-row">
                            <div className="presence-peer-info">
                              {renderAvatar(peer, 30)}
                              <div className="presence-peer-meta">
                                <div className="presence-peer-name">
                                  <span>{peer.fullName || peer.username}</span>
                                  {isSameAcc && (
                                    <span className="presence-same-badge">Cùng TK #{peer.sessionIndex}</span>
                                  )}
                                </div>
                                <div className="presence-peer-sub">
                                  <span
                                    className="presence-color-chip"
                                    style={{ backgroundColor: peer.color }}
                                  />
                                  <span>
                                    {accessible ? `Đang ở: ${peer.pageTitle}` : 'Đang ở không gian khác'}
                                  </span>
                                </div>
                              </div>
                            </div>
                            <div style={{ display: 'flex', gap: '4px', flexShrink: 0 }}>
                              {accessible ? (
                                <>
                                  <button
                                    type="button"
                                    className="presence-action-btn"
                                    onClick={() => {
                                      setIsOpen(false);
                                      navigate(peer.route);
                                    }}
                                    title="Đi tới trang người này đang xem"
                                  >
                                    <Navigation size={13} />
                                    <span>Đi tới</span>
                                  </button>
                                  <button
                                    type="button"
                                    className={`presence-action-btn ${isFollowing ? 'active' : ''}`}
                                    onClick={() => (isFollowing ? stopFollowing() : startFollowing(peer.socketId))}
                                    title="Theo dõi tự động khi họ chuyển trang"
                                  >
                                    <Compass size={13} />
                                  </button>
                                </>
                              ) : (
                                currentProjectId && !isSameAcc && (
                                  <button
                                    type="button"
                                    className="presence-action-btn primary"
                                    onClick={() =>
                                      invitePeerToCurrentBoard(
                                        peer.userId,
                                        currentProjectId,
                                        peer.fullName || peer.username
                                      )
                                    }
                                    title="Mời người này vào bảng hiện tại"
                                  >
                                    <UserPlus size={13} />
                                    <span>Mời</span>
                                  </button>
                                )
                              )}
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </>
              )}
            </div>

            <div className="presence-dropdown-footer">
              <button
                type="button"
                className={`presence-toggle-btn ${showCursors ? 'on' : ''}`}
                onClick={() => setShowCursors(!showCursors)}
              >
                {showCursors ? <Eye size={14} /> : <EyeOff size={14} />}
                <span>{showCursors ? 'Đang hiện chuột' : 'Đã ẩn chuột'}</span>
              </button>
              <button
                type="button"
                className={`presence-toggle-btn ${showGlobalCursors ? 'on' : ''}`}
                onClick={() => setShowGlobalCursors(!showGlobalCursors)}
                title="Hiển thị vị trí & hướng di chuyển chuột của người khác cả khi họ đang ở trang/bảng khác"
              >
                {showGlobalCursors ? <Globe size={14} /> : <MousePointer2 size={14} />}
                <span>{showGlobalCursors ? 'Toàn web' : 'Trang này'}</span>
              </button>
            </div>
          </div>
        )}
      </div>

      {/* Active Follow Mode Floating Pill */}
      {followingPeer && (
        <div
          className="follow-mode-banner"
          style={{ borderColor: followingPeer.color }}
        >
          <span
            className="presence-color-chip"
            style={{ backgroundColor: followingPeer.color, width: 10, height: 10 }}
          />
          <span>
            Đang theo dõi <strong>{followingPeer.fullName || followingPeer.username}</strong>
          </span>
          <button type="button" onClick={stopFollowing} className="follow-stop-btn">
            <X size={13} /> Dừng
          </button>
        </div>
      )}
    </>
  );
};

export default PresenceBar;
