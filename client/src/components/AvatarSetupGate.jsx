import { AppIcon } from './IconPicker.jsx';
import { useState } from 'react';
import { useAuth } from '../AuthContext.jsx';
import { api } from '../api.js';
import AvatarCreator from './AvatarCreator.jsx';
import { appConfirm } from './AppDialog.jsx';

// 新注册用户和历史无头像用户必须先设置头像；本地图片只允许一次，之后通过画板创作。
export default function AvatarSetupGate() {
  const { user, updateUser, logout, switching } = useAuth();
  const [busy, setBusy] = useState(false);
  const [showCreator, setShowCreator] = useState(false);
  if (switching || !user || user.avatar) return null;

  const upload = async (event) => {
    const file = event.target.files?.[0];
    if (!file) return;
    setBusy(true);
    try {
      const result = await api.uploadAvatar(file);
      updateUser({ ...user, avatar: result.url, avatar_upload_used: true });
    } catch (e) {
      alert(e.message || '头像设置失败');
    } finally {
      setBusy(false);
      event.target.value = '';
    }
  };

  return (
    <div style={{ position: 'fixed', inset: 0, zIndex: 10000, background: 'rgba(0,0,0,.72)', display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 20 }}>
      <div className="modal-box" style={{ maxWidth: 390, width: '100%' }}>
        <h3 style={{ textAlign: 'center' }}><AppIcon name="Image" size={18}/> 请先设置头像</h3>
        <p style={{ fontSize: 13, color: 'var(--text-light)', textAlign: 'center', lineHeight: 1.7 }}>
          为了让校园墙账号拥有清晰身份，请先完成头像设置。你可以首次选择一张本地图片，之后只能通过站内画板创作或修改头像。
        </p>
        {!user.avatar_upload_used ? (
          <label className="btn btn-primary btn-block" style={{ display: 'block', textAlign: 'center', marginTop: 16, cursor: 'pointer' }}>
            {busy ? '设置中…' : '首次选择本地头像'}
            <input type="file" accept="image/*" onChange={upload} disabled={busy} style={{ display: 'none' }} />
          </label>
        ) : (
          <button type="button" className="btn btn-primary btn-block" onClick={() => setShowCreator(true)}><AppIcon name="Palette" size={16}/> 打开头像创作画板</button>
        )}
        <button type="button" className="link-btn" style={{ display: 'block', margin: '14px auto 0' }} onClick={async () => { if (await appConfirm('确定退出登录吗？')) logout(); }}>退出登录</button>
      </div>
      {showCreator && <AvatarCreator onClose={() => setShowCreator(false)} onSaved={(url) => updateUser({ ...user, avatar: url, avatar_upload_used: true })} />}
    </div>
  );
}
