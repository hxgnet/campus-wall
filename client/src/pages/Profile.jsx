import { useState, useEffect, useRef } from 'react';
import { QRCodeCanvas } from 'qrcode.react';
import { drawQrWithCornerLogo, downloadPngBase64 } from '../utils/qrImage.js';
import { useParams, useNavigate } from 'react-router-dom';
import { api } from '../api.js';
import { useAuth } from '../AuthContext.jsx';
import { AppIcon } from '../components/IconPicker.jsx';
import PostCard from '../components/PostCard.jsx';
import MediaView from '../components/MediaView.jsx';
import ForwardModal from '../components/ForwardModal.jsx';
import { makeQueryKey, useCachedQuery } from '../queryCache.js';
import Portal from '../components/Portal.jsx';
import AvatarCreator from '../components/AvatarCreator.jsx';
import AvatarLibrary from '../components/AvatarLibrary.jsx';
import AgreementModal from '../components/AgreementModal.jsx';
import { appAlert, appConfirm } from '../components/AppDialog.jsx';
import { copyToClipboard } from '../clipboard.js';

const PRIVATE_FIELDS = [
  { key: 'real_name', label: '真实姓名' },
  { key: 'class_name', label: '班级' },
  { key: 'email', label: '邮箱' },
  { key: 'wechat', label: '微信' },
  { key: 'qq', label: 'QQ' },
  { key: 'phone', label: '手机号' },
  { key: 'kuaishou_id', label: '快手 ID' },
  { key: 'douyin_id', label: '抖音号' },
  { key: 'bilibili_id', label: '哔哩哔哩 UID' },
  { key: 'xiaohongshu_id', label: '小红书号' },
  { key: 'weibo_id', label: '微博 ID' },
];

const STATUS_TEXT = { approved: '已通过', pending: '审核中', rejected: '已驳回' };
const CAMERA_GALLERY_DB = 'campus-camera-gallery-v1';
const readLocalCameraAlbum = async () => {
  const db = await new Promise((resolve,reject) => { const r=indexedDB.open(CAMERA_GALLERY_DB,1); r.onupgradeneeded=()=>{if(!r.result.objectStoreNames.contains('photos'))r.result.createObjectStore('photos',{keyPath:'id'});}; r.onsuccess=()=>resolve(r.result); r.onerror=()=>reject(r.error); });
  const rows = await new Promise((resolve,reject) => { const r=db.transaction('photos','readonly').objectStore('photos').getAll(); r.onsuccess=()=>resolve(r.result||[]); r.onerror=()=>reject(r.error); });
  db.close(); return rows.sort((a,b)=>b.createdAt-a.createdAt);
};
const deleteLocalCameraPhoto = async (id) => {
  const db = await new Promise((resolve,reject) => { const r=indexedDB.open(CAMERA_GALLERY_DB,1); r.onupgradeneeded=()=>{if(!r.result.objectStoreNames.contains('photos'))r.result.createObjectStore('photos',{keyPath:'id'});}; r.onsuccess=()=>resolve(r.result); r.onerror=()=>reject(r.error); });
  await new Promise((resolve,reject) => { const tx=db.transaction('photos','readwrite'); tx.objectStore('photos').delete(id); tx.oncomplete=resolve; tx.onerror=()=>reject(tx.error); });
  db.close();
};
const updateLocalCameraPhoto = async (photo) => {
  const db = await new Promise((resolve,reject) => { const r=indexedDB.open(CAMERA_GALLERY_DB,1); r.onupgradeneeded=()=>{if(!r.result.objectStoreNames.contains('photos'))r.result.createObjectStore('photos',{keyPath:'id'});}; r.onsuccess=()=>resolve(r.result); r.onerror=()=>reject(r.error); });
  await new Promise((resolve,reject) => { const tx=db.transaction('photos','readwrite'); tx.objectStore('photos').put(photo); tx.oncomplete=resolve; tx.onerror=()=>reject(tx.error); });
  db.close();
};


export default function Profile() {
  const { id } = useParams();
  const navigate = useNavigate();
  const { user, updateUser } = useAuth();
  const [ownPosts, setOwnPosts] = useState([]);
  const isMe = !!user && String(user.uid).trim().toLowerCase() === String(id).trim().toLowerCase();
  const [editing, setEditing] = useState(false);
  const [showAvatarCreator, setShowAvatarCreator] = useState(false);
  const [showAvatarLibrary, setShowAvatarLibrary] = useState(false);
  const [nickname, setNickname] = useState('');
  const [bio, setBio] = useState('');
  const [profileGender, setProfileGender] = useState('');
  const [friendStatus, setFriendStatus] = useState('none');
  const [blocked, setBlocked] = useState(false);
  const [extra, setExtra] = useState({
    real_name: '', class_name: '', email: '', wechat: '', qq: '', phone: '',
    kuaishou_id: '', douyin_id: '', bilibili_id: '', xiaohongshu_id: '', weibo_id: '',
  });
  const [showFields, setShowFields] = useState({
    show_real_name: false, show_class_name: false, show_address: false,
    show_email: false, show_wechat: false, show_qq: false, show_phone: false, show_uid: false,
    show_kuaishou_id: false, show_douyin_id: false, show_bilibili_id: false, show_xiaohongshu_id: false, show_weibo_id: false,
    show_liked_posts: false, show_favorited_posts: false, show_commented_posts: false,
  });
  const [grade, setGrade] = useState('');
  const [department, setDepartment] = useState('');
  const [gradeSetByAdmin, setGradeSetByAdmin] = useState(false);
  const [coins, setCoins] = useState(null);
  const [boundEmail, setBoundEmail] = useState('');
  const [emailShared, setEmailShared] = useState(false);
  const [showTransfer, setShowTransfer] = useState(false);
  const [showAgreement, setShowAgreement] = useState(false);
  const [transferTo, setTransferTo] = useState('');
  const [transferAmount, setTransferAmount] = useState('');
  const [transferNote, setTransferNote] = useState('');
  const [transferPwd, setTransferPwd] = useState('');
  const [forwarding, setForwarding] = useState(false);
  const [followed, setFollowed] = useState(false);
  const [followModal, setFollowModal] = useState(null);
  const [myBond, setMyBond] = useState(null);
  const [quickCounts, setQuickCounts] = useState({ notifications: 0, friends: 0 });
  const [profileTab, setProfileTab] = useState('posts');
  const [cameraPhotos, setCameraPhotos] = useState([]);
  const [cameraPhotosLoading, setCameraPhotosLoading] = useState(false);
  const [cameraPhotoUploading, setCameraPhotoUploading] = useState(() => new Set());
  const [cameraPhotoUrls, setCameraPhotoUrls] = useState({});
  const [cameraPhotoPreview, setCameraPhotoPreview] = useState(null);
  const [publicCameraPhotos, setPublicCameraPhotos] = useState([]);
  const [interactions, setInteractions] = useState({ liked: [], favorited: [], commented: [] });
  const [interactionsLoading, setInteractionsLoading] = useState(false);
  const [showProfileShare, setShowProfileShare] = useState(false);
  const [profileQrImage, setProfileQrImage] = useState('');
  const [profileAvatarQrSrc, setProfileAvatarQrSrc] = useState('');
  const profileQrRef = useRef(null);
  const profileUrl = `${window.location.origin}/profile/${encodeURIComponent(id || '')}`;

  useEffect(() => {
    let active = true;
    api.getCameraGallery(id).then(rows => { if (active) setPublicCameraPhotos(Array.isArray(rows) ? rows : []); })
      .catch(err => { console.warn('读取公开相册失败', err); if (active) setPublicCameraPhotos([]); });
    if (!isMe) { setCameraPhotos([]); return () => { active = false; }; }
    setCameraPhotosLoading(true);
    readLocalCameraAlbum().then(rows => { if (active) setCameraPhotos(rows); }).catch(err => console.warn('读取本机拍摄相册失败', err)).finally(() => { if (active) setCameraPhotosLoading(false); });
    return () => { active = false; };
  }, [isMe, id]);

  useEffect(() => {
    const urls = {};
    cameraPhotos.forEach(photo => { if (photo.blob) urls[photo.id] = URL.createObjectURL(photo.blob); });
    setCameraPhotoUrls(urls);
    return () => Object.values(urls).forEach(url => URL.revokeObjectURL(url));
  }, [cameraPhotos]);

  const toggleCameraPhotoOnProfile = async photo => {
    if (cameraPhotoUploading.has(photo.id)) return;
    const nextVisible = !photo.showOnProfile;
    setCameraPhotoUploading(current => new Set(current).add(photo.id));
    try {
      let serverPhoto = photo.serverId ? { id: photo.serverId, url: photo.publicUrl } : null;
      if (nextVisible && !serverPhoto) {
        if (!photo.blob) throw new Error('本机原图不存在，请先恢复照片');
        serverPhoto = await api.uploadCameraGallery(photo.blob, photo.name || '校园照片.jpg');
      } else if (serverPhoto) {
        await api.setCameraGalleryVisibility(serverPhoto.id, nextVisible);
      }
      const updated = { ...photo, showOnProfile: nextVisible,
        ...(serverPhoto ? { serverId: serverPhoto.id, publicUrl: serverPhoto.url } : {}) };
      await updateLocalCameraPhoto(updated);
      setCameraPhotos(rows => rows.map(row => row.id === photo.id ? updated : row));
      const refreshed = await api.getCameraGallery(id);
      setPublicCameraPhotos(Array.isArray(refreshed) ? refreshed : []);
    } catch (err) {
      console.warn('更新公开主页相册失败', err);
      appAlert(err.message || '保存失败，请稍后重试。');
    } finally {
      setCameraPhotoUploading(current => { const next = new Set(current); next.delete(photo.id); return next; });
    }
  };

  const removeCameraPhoto = async photo => {
    if (!window.confirm('确定删除这张本机照片吗？删除后无法恢复。')) return;
    try {
      await deleteLocalCameraPhoto(photo.id);
      setCameraPhotos(rows => rows.filter(row => row.id !== photo.id));
    } catch (err) { console.warn('删除本机照片失败', err); appAlert('删除失败，请稍后重试。'); }
  };

  const copyCameraDownloadLink = async url => {
    try { await navigator.clipboard.writeText(url); appAlert('照片链接已复制。'); }
    catch { window.prompt('请复制下载链接：', url); }
  };

  useEffect(() => {
    if (!isMe || !user) { setQuickCounts({ notifications: 0, friends: 0 }); return; }
    let active = true;
    const refresh = async () => {
      const [notifications, friendRequests, intimacyRequests] = await Promise.allSettled([
        api.getUnreadCount(), api.getFriendRequests(), api.getIntimacyRequests(),
      ]);
      if (!active) return;
      const notificationCount = notifications.status === 'fulfilled'
        ? Number(notifications.value?.count) || 0 : 0;
      const friendCount = (friendRequests.status === 'fulfilled' && Array.isArray(friendRequests.value)
        ? friendRequests.value.length : 0) +
        (intimacyRequests.status === 'fulfilled' && Array.isArray(intimacyRequests.value)
          ? intimacyRequests.value.length : 0);
      setQuickCounts({ notifications: notificationCount, friends: friendCount });
    };
    refresh();
    const timer = window.setInterval(refresh, 15000);
    const onVisible = () => { if (document.visibilityState === 'visible') refresh(); };
    window.addEventListener('notifications-read', refresh);
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      active = false;
      window.clearInterval(timer);
      window.removeEventListener('notifications-read', refresh);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [isMe, user]);

  const profileQuery = useCachedQuery(
    `profile:${id}`,
    () => api.getUser(id),
    { persist: true }
  );
  const followsQuery = useCachedQuery(`profile-follows:${id}`, () => api.getUserFollows(id));
  const publicPostParams = { userId: id, pageSize: 50 };
  const publicPostsQuery = useCachedQuery(
    makeQueryKey('posts', publicPostParams),
    () => api.getPosts(publicPostParams),
    { enabled: !isMe }
  );
  const profile = profileQuery.data;

  // 必须在 profile 初始化后读取头像，避免组件首次渲染触发 TDZ 白屏。
  useEffect(() => {
    let alive = true;
    setProfileAvatarQrSrc('');
    if (!profile?.avatar) return undefined;
    fetch(profile.avatar, { mode: 'cors', credentials: 'same-origin' })
      .then((response) => { if (!response.ok) throw new Error('头像读取失败'); return response.blob(); })
      .then((blob) => new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(reader.result);
        reader.onerror = reject;
        reader.readAsDataURL(blob);
      }))
      .then((dataUrl) => { if (alive) setProfileAvatarQrSrc(String(dataUrl)); })
      .catch(() => { if (alive) setProfileAvatarQrSrc(''); });
    return () => { alive = false; };
  }, [profile?.avatar]);

  const setProfile = profileQuery.updateData;
  const followStats = followsQuery.data || { followers: [], following: [] };
  const posts = isMe ? ownPosts : (publicPostsQuery.data?.posts || []);

  useEffect(() => {
    const u = profile;
    if (!u) return;
    setNickname(u.nickname || '');
    setBio(u.bio || '');
    setProfileGender(u.profile_gender || '');
    setBlocked(!!u.blocked_by_me);
    setFollowed(!!u.is_following);
  }, [profile, id]);

  useEffect(() => {
    let active = true;
    setInteractionsLoading(true);
    api.getProfileInteractions(id).then((data) => {
      if (active) setInteractions({ liked: data.liked || [], favorited: data.favorited || [], commented: data.commented || [] });
    }).catch(() => {
      if (active) setInteractions({ liked: [], favorited: [], commented: [] });
    }).finally(() => { if (active) setInteractionsLoading(false); });
    return () => { active = false; };
  }, [id, isMe]);

  useEffect(() => {
    if (!isMe) { setOwnPosts([]); return undefined; }
    let active = true;
    api.getMyPosts().then((list) => { if (active) setOwnPosts(list); }).catch(() => {});
    return () => { active = false; };
  }, [id, isMe]);

  useEffect(() => {
    if (!isMe) return;
    api.me().then((me) => {
      setExtra({
        real_name: me.real_name || '',
        class_name: me.class_name || '',
        email: me.email || '',
        wechat: me.wechat || '',
        qq: me.qq || '',
        phone: me.phone || '',
        kuaishou_id: me.kuaishou_id || '', douyin_id: me.douyin_id || '',
        bilibili_id: me.bilibili_id || '', xiaohongshu_id: me.xiaohongshu_id || '', weibo_id: me.weibo_id || '',
      });
      setShowFields({
        show_real_name: !!me.show_real_name,
        show_class_name: !!me.show_class_name,
        show_address: !!me.show_address,
        show_email: !!me.show_email,
        show_wechat: !!me.show_wechat,
        show_qq: !!me.show_qq,
        show_phone: !!me.show_phone,
        show_uid: !!me.show_uid,
        show_kuaishou_id: !!me.show_kuaishou_id, show_douyin_id: !!me.show_douyin_id,
        show_bilibili_id: !!me.show_bilibili_id, show_xiaohongshu_id: !!me.show_xiaohongshu_id, show_weibo_id: !!me.show_weibo_id,
        show_liked_posts: !!me.show_liked_posts, show_favorited_posts: !!me.show_favorited_posts, show_commented_posts: !!me.show_commented_posts,
      });
      setProfileGender(me.profile_gender || '');
      setGrade(me.grade != null ? String(me.grade) : '');
      setDepartment(me.department || '');
      setGradeSetByAdmin(!!me.grade_set_by_admin);
      setCoins(me.coins);
      setEmailShared(!!me.email);
      setBoundEmail(me.bound_email || me.email || '');
    }).catch(() => {});
  }, [id, isMe]);

  useEffect(() => {
    if (!user || isMe) return;
    api.getFriends()
      .then((list) => setFriendStatus(list.some((f) => f.uid === id) ? 'friend' : 'none'))
      .catch(() => {});
  }, [user?.uid, id, isMe]);

  useEffect(() => {
    if (!user) return;
    api.getIntimacy().then((list) => setMyBond((Array.isArray(list) ? list : list ? [list] : []).find((b) => b.peer_uid === id) || null)).catch(() => {});
  }, [user?.uid, id]);

  const refreshBond = async () => {
    const list = await api.getIntimacy().catch(() => []);
    setMyBond((Array.isArray(list) ? list : list ? [list] : []).find((b) => b.peer_uid === id) || null);
    profileQuery.reload();
  };

  const acceptIntimacy = async () => {
    try {
      await api.acceptIntimacy(id);
      await refreshBond();
      await appAlert(`绑定成功，你们现在是「${myBond?.relation_type || '亲密关系'}」啦`);
    } catch (e) { appAlert(e.message); }
  };

  const unbindIntimacy = async () => {
    const isPending = myBond?.status === 'pending' && myBond.is_requester;
    const ok = await appConfirm(
      isPending ? '确定撤回这条绑定申请吗？' : '解除后双方主页徽章都会消失，确定解除吗？',
      { okText: isPending ? '撤回申请' : '解除绑定', danger: !isPending }
    );
    if (!ok) return;
    try {
      await api.removeIntimacy(myBond?.id);
      await refreshBond();
      await appAlert(isPending ? '已撤回申请' : '已解除亲密关系');
    } catch (e) { appAlert(e.message); }
  };

  const saveProfile = async () => {
    try {
      const payload = { nickname, bio, profile_gender: profileGender, ...extra, ...showFields };
      delete payload.address;
      payload.show_address = false;
      payload.department = department || null;
      if (grade.trim() !== '') payload.grade = Number(grade);
      else payload.grade = null;
      await api.updateProfile(payload);
      if (isMe) updateUser({ ...user, nickname, bio });
      setProfile({ ...profile, nickname, bio, profile_gender: profileGender, ...extra, ...showFields, address: undefined, show_address: false, department: department || null, grade: grade.trim() !== '' ? Number(grade) : null, show_uid: showFields.show_uid });
      if (department !== (profile.department || '')) {
        setGradeSetByAdmin(false);
        setProfile((p) => ({ ...p, tag: null, department: department || null, grade_set_by_admin: false }));
      }
      setEditing(false);
    } catch (e) { alert(e.message); }
  };

  const copyId = async (text) => {
    const copied = await copyToClipboard(text);
    alert(copied ? `已复制用户 ID：${text}` : '复制失败，请重试。');
  };

  const saveProfileQr = async () => {
    try { const qrCanvas=profileQrRef.current?.querySelector?.('canvas'); if(!qrCanvas){alert('二维码还未准备好，请稍后重试');return;} setProfileQrImage(await drawQrWithCornerLogo(qrCanvas)); }
    catch(error){alert(error.message||'主页二维码生成失败');}
  };
  const downloadProfileQr = () => {
    if(!profileQrImage){alert('请先生成二维码图片');return;}
    try{downloadPngBase64(profileQrImage,`pengshan-profile-${id}.png`);}catch(error){alert('保存主页二维码失败：'+(error.message||'请重试'));}
  };

  const copyProfileUrl = async () => {
    const copied = await copyToClipboard(profileUrl);
    alert(copied ? '主页网址已复制，可以分享给好友' : '复制失败，请检查应用的剪贴板权限后重试。');
  };

  const addFriend = async () => {
    try {
      const r = await api.requestFriend(id);
      setFriendStatus(r.status === 'accepted' ? 'friend' : 'requested');
    } catch (e) { alert(e.message); }
  };

  const toggleFollow = async () => {
    if (!user) { navigate('/login'); return; }
    try {
      const r = await api.followUser(id);
      setFollowed(r.followed);
      const stats = await api.getUserFollows(id);
      followsQuery.updateData(stats);
      setProfile((p) => ({ ...p, follower_count: stats.followers.length, following_count: stats.following.length }));
    } catch (e) { alert(e.message); }
  };

  const toggleBlock = async () => {
    try {
      const r = await api.blockUser(id);
      setBlocked(r.blocked);
      alert(r.blocked ? '已拉黑该用户，双方将无法发送私信' : '已取消拉黑');
    } catch (e) { alert(e.message); }
  };

  const onAvatarChange = async (e) => {
    const file = e.target.files[0];
    if (!file) return;
    try {
      const res = await api.uploadAvatar(file);
      setProfile({ ...profile, avatar: res.url });
      if (isMe) updateUser({ ...user, avatar: res.url, avatar_upload_used: true });
    } catch (e) { alert(e.message); }
  };

  const transfer = async (e) => {
    e.preventDefault();
    const amount = Number(transferAmount);
    if (!transferTo.trim()) { alert('请输入收款用户 ID'); return; }
    if (!Number.isInteger(amount) || amount <= 0) { alert('请输入正确的鹏币数量'); return; }
    if (!/^\d{6}$/.test(transferPwd)) { alert('请输入 6 位数字支付密码（可在「我的 → 钱包」设置）'); return; }
    try {
      const r = await api.transferCoins(transferTo.trim(), amount, transferNote, transferPwd);
      setCoins(r.coins);
      setShowTransfer(false);
      setTransferAmount('');
      setTransferNote('');
      setTransferPwd('');
      alert('转账成功');
    } catch (err) { alert(err.message); }
  };

  if (!profile) return (
    <div className="page"><div className="container">
      <div className={profileQuery.error ? 'empty' : 'loading'} style={{ padding: 28, textAlign: 'center' }}>
        {profileQuery.error ? (
          <>
            <div>资料加载失败：{profileQuery.error.message || '网络异常'}</div>
            <button type="button" className="btn btn-primary" style={{ marginTop: 14 }} onClick={profileQuery.reload}>重新加载</button>
          </>
        ) : '正在加载个人资料...'}
      </div>
    </div></div>
  );

  return (
    <div className="page profile-page">
      <div className="container profile-container">
        <div className="profile-header profile-hero">
          <div className="profile-avatar-control">
            <div className="avatar">
              {profile.avatar ? <img src={profile.avatar} alt="" /> : profile.nickname[0]}
            </div>
            {isMe && ((user?.avatar_upload_used || !!user?.avatar) ? (
              <button type="button" className="btn btn-secondary" onClick={() => setShowAvatarCreator(true)}><AppIcon name="Palette" size={17}/> 创作头像</button>
            ) : (
              <label className="btn btn-primary" style={{ cursor: 'pointer' }}>首次上传头像<input type="file" accept="image/*" onChange={onAvatarChange} style={{ display: 'none' }} /></label>
            ))}
            {showAvatarCreator && <AvatarCreator onClose={() => setShowAvatarCreator(false)} onSaved={(url) => { setProfile((p) => ({ ...p, avatar: url })); updateUser({ ...user, avatar: url, avatar_upload_used: true }); }} />}
            {isMe && <button type="button" className="btn btn-secondary" onClick={() => setShowAvatarLibrary(true)}><AppIcon name="FolderKanban" size={17}/> 头像库</button>}
            {showAvatarLibrary && <AvatarLibrary currency="鹏币" currentAvatar={profile.avatar} onClose={() => setShowAvatarLibrary(false)} onChanged={(url) => { setProfile((p) => ({ ...p, avatar: url })); updateUser({ ...user, avatar: url, avatar_upload_used: true }); }} />}
          </div>
          {editing ? (
            <Portal>
              <div className="profile-editor-v2-backdrop" onClick={() => setEditing(false)}>
                <section className="profile-editor-v2" role="dialog" aria-modal="true" aria-label="编辑个人资料" onClick={(e) => e.stopPropagation()}>
                  <header className="profile-editor-v2-head">
                    <div className="profile-editor-v2-heading">
                      <span className="profile-editor-v2-mark">✦</span>
                      <div><strong>编辑个人资料</strong><small>完善资料 · 管理个人主页展示</small></div>
                    </div>
                    <button type="button" className="profile-editor-v2-close" aria-label="关闭" onClick={() => setEditing(false)}>×</button>
                  </header>
                  <div className="profile-editor-v2-scroll">
                    <section className="profile-editor-v2-section">
                      <div className="profile-editor-v2-section-title"><span>01</span><div><strong>基础资料</strong><small>展示在个人主页的基本信息</small></div></div>
                      <div className="profile-editor-v2-field">
                        <label htmlFor="profile-edit-nickname">昵称</label>
                        <input id="profile-edit-nickname" className="form-input" value={nickname} onChange={(e) => setNickname(e.target.value)} placeholder="请输入昵称" />
                      </div>
                      <div className="profile-editor-v2-field">
                        <label htmlFor="profile-edit-bio">个性签名</label>
                        <textarea id="profile-edit-bio" className="form-textarea" rows="2" placeholder="写一句介绍自己的话…" value={bio} onChange={(e) => setBio(e.target.value)} />
                      </div>
                      <div className="profile-editor-v2-grid">
                        <div className="profile-editor-v2-field"><label htmlFor="profile-edit-gender">性别</label>
                          <select id="profile-edit-gender" className="form-select" value={profileGender} onChange={(e) => setProfileGender(e.target.value)}>
                            <option value="">请选择</option><option value="男">男</option><option value="女">女</option><option value="保密">保密</option>
                          </select>
                        </div>
                        <div className="profile-editor-v2-field"><label htmlFor="profile-edit-department">所属学部</label>
                          <select id="profile-edit-department" className="form-select" value={department} onChange={(e) => setDepartment(e.target.value)}>
                            <option value="">请选择</option><option value="primary">小学部</option><option value="middle">初中部</option>
                          </select>
                        </div>
                        <div className="profile-editor-v2-field"><label htmlFor="profile-edit-grade">入学年份</label>
                          <input id="profile-edit-grade" className="form-input" type="number" inputMode="numeric" placeholder="例如 2023" value={grade} onChange={(e) => setGrade(e.target.value)} />
                        </div>
                      </div>
                      <label className="profile-editor-v2-switch">
                        <input type="checkbox" checked={showFields.show_uid} onChange={(e) => setShowFields({ ...showFields, show_uid: e.target.checked })} />
                        <span className="profile-editor-v2-switch-ui"></span><span><b>公开显示用户 ID</b><small>允许其他人在主页看到你的 ID</small></span>
                      </label>
                    </section>
                    <section className="profile-editor-v2-section">
                      <div className="profile-editor-v2-section-title"><span>02</span><div><strong>联系方式与其他资料</strong><small>每项资料都可以单独设置是否公开</small></div></div>
                      <div className="profile-editor-v2-private-grid">
                        {PRIVATE_FIELDS.map((f) => (
                          <div className="profile-editor-v2-private" key={f.key}>
                            <label htmlFor={`profile-edit-${f.key}`}>{f.label}</label>
                            <input id={`profile-edit-${f.key}`} className="form-input" placeholder="选填" value={extra[f.key]} onChange={(e) => setExtra({ ...extra, [f.key]: e.target.value })} />
                            <label className="profile-editor-v2-switch compact">
                              <input type="checkbox" checked={!!showFields[`show_${f.key}`]} onChange={(e) => setShowFields({ ...showFields, [`show_${f.key}`]: e.target.checked })} />
                              <span className="profile-editor-v2-switch-ui"></span><span><b>公开此项</b></span>
                            </label>
                          </div>
                        ))}
                      </div>
                    </section>
                    <section className="profile-editor-v2-section">
                      <div className="profile-editor-v2-section-title"><span>03</span><div><strong>主页动态权限</strong><small>控制访客能否查看你的互动记录</small></div></div>
                      <label className="profile-editor-v2-switch">
                        <input type="checkbox" checked={!!showFields.show_liked_posts} onChange={(e) => setShowFields({ ...showFields, show_liked_posts: e.target.checked })} />
                        <span className="profile-editor-v2-switch-ui"></span><span><b>展示我点赞过的帖子</b><small>允许访客在主页查看你的点赞动态</small></span>
                      </label>
                      <label className="profile-editor-v2-switch">
                        <input type="checkbox" checked={!!showFields.show_commented_posts} onChange={(e) => setShowFields({ ...showFields, show_commented_posts: e.target.checked })} />
                        <span className="profile-editor-v2-switch-ui"></span><span><b>展示我评论过的帖子</b><small>允许访客在主页查看你的评论动态</small></span>
                      </label>
                      <label className="profile-editor-v2-switch">
                        <input type="checkbox" checked={!!showFields.show_favorited_posts} onChange={(e) => setShowFields({ ...showFields, show_favorited_posts: e.target.checked })} />
                        <span className="profile-editor-v2-switch-ui"></span><span><b>展示我收藏过的帖子</b><small>允许访客在主页查看你的收藏动态</small></span>
                      </label>
                    </section>
                  </div>
                  <footer className="profile-editor-v2-footer">
                    <button type="button" className="profile-editor-v2-cancel" onClick={() => setEditing(false)}>取消</button>
                    <button type="button" className="profile-editor-v2-save" onClick={saveProfile}>保存修改 <span>→</span></button>
                  </footer>
                </section>
              </div>
            </Portal>
          ) : (
            <div>
              <h2 style={{ margin: '8px 0 4px' }}>
                {profile.nickname}
                {profile.custom_tag && (
                  <span className="user-custom-tag" style={{ marginLeft: 8, color: profile.tag_color || 'var(--primary)' }}>
                    {profile.custom_tag}
                  </span>
                )}
              </h2>
              {profile.bio && <p style={{ color: 'var(--text-light)', fontSize: 14 }}>{profile.bio}</p>}
              {profile.profile_gender && <div className="profile-tags"><span className="profile-tag tag-grade">{profile.profile_gender === '男' ? <><AppIcon name="Mars" size={13}/> 男</> : profile.profile_gender === '女' ? <><AppIcon name="Venus" size={13}/> 女</> : <><AppIcon name="UserRound" size={13}/> 保密</>}</span></div>}
              {((profile.grade != null) || profile.tag || profile.department || profile.role === 'admin' || profile.role === 'super') && (
                <div className="profile-tags">
                  {profile.role === 'super' && <span className="profile-tag tag-super"><AppIcon name="ShieldCheck" size={14}/> 超级管理员</span>}
                  {profile.role === 'admin' && <span className="profile-tag tag-admin"><AppIcon name="Shield" size={14}/> 管理员</span>}
                  {profile.department === 'primary' && <span className="profile-tag tag-grade"><AppIcon name="School" size={14}/> 小学部</span>}
                  {profile.department === 'middle' && <span className="profile-tag tag-grade"><AppIcon name="School" size={14}/> 初中部</span>}
                  {profile.grade != null && <span className="profile-tag tag-grade"><AppIcon name="CalendarDays" size={14}/> {profile.grade}级</span>}
                  {profile.tag === 'graduate' && <span className="profile-tag tag-graduate"><AppIcon name="GraduationCap" size={14}/> 毕业生</span>}
                  {profile.tag === 'student' && <span className="profile-tag tag-student"><AppIcon name="BookOpen" size={14}/> 在校生</span>}
                  {profile.tag && profile.tag !== 'graduate' && profile.tag !== 'student' && (
                    <span className="profile-tag tag-student"><AppIcon name="Tag" size={14}/> {profile.tag}</span>
                  )}
                  {(profile.intimacies || (profile.intimacy ? [profile.intimacy] : [])).map((bond) => (
                    <span key={bond.id || bond.peer_uid} className="profile-tag"
                      style={{ background: 'var(--primary)', color: '#fff', border: 'none', cursor: 'pointer' }}
                      onClick={() => navigate(`/profile/${bond.peer_uid}`)}>
                      <AppIcon name="HeartHandshake" size={14}/> {bond.relation_type} · {bond.peer_nickname}
                    </span>
                  ))}
                </div>
              )}
              {profile.uid && (
                <p onClick={() => copyId(profile.uid)} title="点击复制 ID"
                  style={{ fontSize: 12, color: 'var(--text-light)', marginTop: 4, fontFamily: 'monospace', cursor: 'pointer', userSelect: 'none' }}>
                  ID：{profile.uid} <span style={{ fontSize: 11, color: 'var(--primary)' }}><AppIcon name="Copy" size={12}/> 点击复制</span>
                </p>
              )}
              <p className="profile-stats" style={{ fontSize: 12, color: 'var(--text-light)', marginTop: 8 }}>
                帖子 {posts.length}
                <button type="button" className="stat-link" onClick={() => setFollowModal('following')}>关注 {followStats.following.length}</button>
                <button type="button" className="stat-link" onClick={() => setFollowModal('followers')}>粉丝 {followStats.followers.length}</button>
                {profile.reputation !== undefined && <> · 信誉分 {profile.reputation}</>}
                {isMe && coins != null && <> · <AppIcon name="Coins" size={13}/> {coins} 鹏币</>}
                {' '}· 加入于 {profile.created_at?.slice(0, 10)}
              </p>
              {isMe && <button className="btn btn-secondary" style={{ marginTop: 12 }} onClick={() => setEditing(true)}>编辑资料</button>}
              {!isMe && user && (
                <div style={{ display: 'flex', gap: 8, justifyContent: 'center', marginTop: 12, flexWrap: 'wrap' }}>
                  <button className={followed ? 'btn btn-secondary' : 'btn btn-primary'} onClick={toggleFollow}>
                    {followed ? '已关注（点击取消）' : '关注'}
                  </button>
                  {friendStatus === 'friend' ? (
                    <button className="btn btn-secondary" disabled>已是好友</button>
                  ) : friendStatus === 'requested' ? (
                    <button className="btn btn-secondary" disabled>已发送请求</button>
                  ) : (
                    <button className="btn btn-primary" onClick={addFriend}>加好友</button>
                  )}
                  {friendStatus === 'friend' && (
                    myBond && myBond.peer_uid === id ? (
                      myBond.status === 'accepted' ? (
                        <button className="btn btn-secondary" onClick={unbindIntimacy}><AppIcon name="HeartHandshake" size={16}/> 解除「{myBond.relation_type}」</button>
                      ) : myBond.is_requester ? (
                        <button className="btn btn-secondary" onClick={unbindIntimacy}>撤回绑定申请</button>
                      ) : (
                        <button className="btn btn-primary" onClick={acceptIntimacy}>同意「{myBond.relation_type}」绑定</button>
                      )
                    ) : (
                      <button className="btn btn-primary" onClick={() => navigate('/friends', { state: { bindTarget: id } })}><AppIcon name="HeartHandshake" size={16}/> 绑亲密关系</button>
                    )
                  )}
                  <button className="btn btn-secondary" onClick={() => navigate(`/messages/${id}`)} disabled={blocked || profile.blocked_me}>
                    {profile.blocked_me && !blocked ? '对方已拉黑你' : '发私信'}
                  </button>
                  <button className="btn btn-secondary" style={{ color: blocked ? 'var(--text-light)' : 'var(--danger)' }} onClick={toggleBlock}>
                    {blocked ? '已拉黑（点击取消）' : '拉黑'}
                  </button>
                </div>
              )}
              <div style={{ marginTop: 10, display: 'flex', gap: 8, justifyContent: 'center', flexWrap: 'wrap' }}>
                <button type="button" className="btn btn-secondary" onClick={() => setShowProfileShare(true)}><AppIcon name="QrCode" size={16}/> 主页二维码 / 网址</button>
                {user && <button className="btn btn-secondary" onClick={() => setForwarding(true)}><AppIcon name="Share2" size={16}/> 转发该主页</button>}
              </div>
            </div>
          )}
        </div>

        {!isMe && (
          <div className="detail-card" style={{ marginBottom: 16 }}>
            {(() => {
              const visible = PRIVATE_FIELDS.filter((f) => profile[f.key]);
              return visible.length > 0 ? (
                <>
                  <h3 style={{ fontSize: 15, marginBottom: 10 }}>联系方式</h3>
                  <div className="profile-fields">
                    {visible.map((f) => (
                      <div className="profile-field" key={f.key}>
                        <label>{f.label}</label>
                        <div style={{ fontSize: 14, wordBreak: 'break-word' }}>{profile[f.key]}</div>
                      </div>
                    ))}
                  </div>
                </>
              ) : <p className="anon-hint">该用户未公开资料</p>;
            })()}
          </div>
        )}

        {isMe && (
          <div className="detail-card" style={{ marginBottom: 16 }}>
            <h3 style={{ fontSize: 15, marginBottom: 10 }}>我的功能</h3>
            <div className="profile-quick-links">
              <button className="btn btn-secondary" onClick={() => navigate('/notifications')}><AppIcon name="Bell" size={16}/> 通知{quickCounts.notifications > 0 && <span className="unread-dot">{quickCounts.notifications > 99 ? '99+' : quickCounts.notifications}</span>}</button>
              <button className="btn btn-secondary" onClick={() => navigate('/friends')}><AppIcon name="Users" size={16}/> 好友 / 亲密关系{quickCounts.friends > 0 && <span className="unread-dot">{quickCounts.friends > 99 ? '99+' : quickCounts.friends}</span>}</button>
              <button className="btn btn-secondary" onClick={() => navigate('/nearby')}><AppIcon name="MapPin" size={16}/> 附近的人</button>
              <button className="btn btn-secondary" onClick={() => navigate('/favorites')}><AppIcon name="Star" size={16}/> 收藏</button>
              <button className="btn btn-secondary" onClick={() => navigate('/apply')}><AppIcon name="Mail" size={16}/> 申请</button>
              <button className="btn btn-secondary" onClick={() => navigate('/settings')}><AppIcon name="Settings" size={16}/> 设置与隐私</button>
              {(user.role === 'admin' || user.role === 'super') && (
                <button className="btn btn-secondary" onClick={() => navigate('/admin')}><AppIcon name="ShieldCheck" size={16}/> 管理</button>
              )}
              
            </div>
          </div>
        )}

        {isMe && (
          <div className="detail-card coin-card" style={{ marginBottom: 16 }}>
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12, flexWrap: 'wrap' }}>
              <div>
                <div style={{ fontSize: 15, fontWeight: 600 }}><AppIcon name="Coins" size={17}/> 我的鹏币：{coins ?? 0}</div>
                <div className="anon-hint" style={{ marginTop: 4 }}>可向其他同学转账，也可在群聊中发红包</div>
                <div className="bound-email-row">
                  <span>提现绑定邮箱：<b>{boundEmail || '未绑定'}</b></span>
                  {!emailShared && <button type="button" onClick={() => navigate('/withdraw')}>{boundEmail ? '修改' : '去绑定'}</button>}
                  <span className="bound-email-note">{emailShared ? '与账号邮箱共用' : '与编辑资料中的公开邮箱相互独立'}</span>
                </div>
              </div>
              <div style={{ display: 'flex', gap: 8 }}>
                <button className="btn btn-primary" onClick={() => setShowTransfer(true)}>转账</button>
                <button className="btn btn-secondary" onClick={() => navigate('/wallet')}>资金记录</button>
                <button className="btn btn-secondary" onClick={() => navigate('/messages')}>去群聊发红包</button>
              </div>
            </div>
          </div>
        )}

        <div className="profile-interaction-tabs" role="tablist" aria-label="主页内容栏目">
          <button type="button" className={profileTab === 'posts' ? 'active' : ''} onClick={() => setProfileTab('posts')}><AppIcon name="FileText" size={15}/> 帖子</button>
          {isMe && <button type="button" className={profileTab === 'album' ? 'active' : ''} onClick={() => setProfileTab('album')}><AppIcon name="Image" size={15}/> 拍摄相册</button>}
          {(isMe || profile.show_liked_posts) && <button type="button" className={profileTab === 'liked' ? 'active' : ''} onClick={() => setProfileTab('liked')}><AppIcon name="Heart" size={15}/> 点赞</button>}
          {(isMe || profile.show_favorited_posts) && <button type="button" className={profileTab === 'favorited' ? 'active' : ''} onClick={() => setProfileTab('favorited')}><AppIcon name="Star" size={15}/> 收藏</button>}
          {(isMe || profile.show_commented_posts) && <button type="button" className={profileTab === 'commented' ? 'active' : ''} onClick={() => setProfileTab('commented')}><AppIcon name="MessageCircle" size={15}/> 评论</button>}
        </div>
        {profileTab === 'album' ? (
          <section className="profile-tab-content">
            <h3 style={{ marginBottom: 8 }}>本机拍摄相册</h3>
            <p className="muted" style={{ fontSize: 12, marginBottom: 12 }}>勾选“展示在主页”会将照片上传到公开相册，任何人都能查看；取消勾选只会从主页隐藏。本机相册仍独立保留。</p>
            {cameraPhotosLoading ? <div className="loading">正在读取相册…</div> : cameraPhotos.length === 0 ? <div className="empty">还没有通过校园相机拍摄的照片</div> : <div style={{ display: 'grid', gridTemplateColumns: 'repeat(2,minmax(0,1fr))', gap: 10 }}>
              {cameraPhotos.map((photo, index) => <article key={photo.id} style={{ minWidth: 0, border: '1px solid var(--line)', borderRadius: 12, overflow: 'hidden', background: 'var(--paper)' }}>
                {cameraPhotoUrls[photo.id] && <div style={{ width: '100%' }}><MediaView media={[{ type: photo.type || (/\.(mp4|m4v|mov|webm)$/i.test(photo.name || '') ? 'video' : 'image'), url: cameraPhotoUrls[photo.id], name: photo.name }]} previewMedia={cameraPhotos.filter(item => cameraPhotoUrls[item.id]).map(item => ({ type: item.type || (/\.(mp4|m4v|mov|webm)$/i.test(item.name || '') ? 'video' : 'image'), url: cameraPhotoUrls[item.id], name: item.name }))} previewStartIndex={cameraPhotos.filter(item => cameraPhotoUrls[item.id]).findIndex(item => item.id === photo.id)} /></div>}
                <div style={{ padding: 9 }}><div style={{ fontSize: 11, color: 'var(--muted)', marginBottom: 8 }}>{new Date(photo.createdAt).toLocaleString()}</div>
                  <label style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 12, marginBottom: 8 }}><input type="checkbox" checked={!!photo.showOnProfile} disabled={cameraPhotoUploading.has(photo.id)} onChange={() => toggleCameraPhotoOnProfile(photo)} /> {cameraPhotoUploading.has(photo.id) ? '正在上传服务器…' : '展示在主页'}</label>
                  <span className="muted" style={{ fontSize: 11 }}>{photo.showOnProfile ? '已上传并公开展示' : '仅保存在本机'}</span>
                  {photo.publicUrl && <a className="btn btn-secondary btn-block" style={{ marginTop: 7 }} href={photo.publicUrl} target="_blank" rel="noopener noreferrer">打开图片原始 URL</a>}
                  <button type="button" className="btn btn-secondary btn-block" style={{ marginTop: 7 }} onClick={() => removeCameraPhoto(photo)}>删除本地照片</button>
                </div>
              </article>)}
            </div>}
          </section>
        ) : profileTab === 'posts' ? (
          <>
            {publicCameraPhotos.length > 0 && <section style={{ marginBottom: 18 }}><h3 style={{ marginBottom: 10 }}>相册精选</h3><div className="profile-camera-public-grid">{publicCameraPhotos.map((photo, index) => <article key={photo.id} className="profile-camera-public-item"><MediaView media={[{ type: photo.type || (/\.(mp4|m4v|mov|webm)$/i.test(photo.original_name || '') ? 'video' : 'image'), url: photo.url, name: photo.original_name }]} previewMedia={publicCameraPhotos.map(item => ({ type: item.type || (/\.(mp4|m4v|mov|webm)$/i.test(item.original_name || '') ? 'video' : 'image'), url: item.url, name: item.original_name }))} previewStartIndex={index} /><a className="btn btn-secondary btn-block" href={photo.url} target="_blank" rel="noopener noreferrer">打开图片原始 URL</a></article>)}</div></section>}
            <h3 style={{ marginBottom: 12 }}>{isMe ? '我的帖子' : 'TA 的帖子'}</h3>
            {posts.length === 0 ? (
              <div className="empty"><div className="empty-icon"><AppIcon name="Inbox" size={28}/></div><div>暂无帖子</div></div>
            ) : posts.map((p) => (
              <div key={p.id}>
                {isMe && <div className="my-post-status">
                  <span className={`status-pill status-${p.status}`}>{STATUS_TEXT[p.status] || p.status}</span>
                  {p.status === 'rejected' && p.review_note && <span className="muted">驳回理由：{p.review_note}</span>}
                </div>}
                <PostCard post={p} />
              </div>
            ))}
          </>
        ) : (
          <div className="profile-tab-content">
            {interactionsLoading ? <div className="loading">正在加载互动记录…</div> : (() => {
              const list = profileTab === 'liked' ? interactions.liked : profileTab === 'favorited' ? interactions.favorited : interactions.commented;
              const visible = profileTab === 'liked' ? (isMe || profile.show_liked_posts) : profileTab === 'favorited' ? (isMe || profile.show_favorited_posts) : (isMe || profile.show_commented_posts);
              return list.length === 0 ? <div className="empty" style={{ padding: 24 }}>{visible ? '暂无记录' : '该用户未公开此项互动记录'}</div> : list.map((p) => <PostCard key={p.id} post={p} />);
            })()}
          </div>
        )}
      </div>

      {cameraPhotoPreview && cameraPhotoUrls[cameraPhotoPreview] && <Portal><div className="image-modal" role="dialog" aria-modal="true" aria-label="本机照片预览" onClick={() => setCameraPhotoPreview(null)}><div className="image-modal-stage" onClick={(e) => e.stopPropagation()}><img className="image-swap" src={cameraPhotoUrls[cameraPhotoPreview]} alt="本机照片预览" /></div><button type="button" className="image-modal-close" onClick={() => setCameraPhotoPreview(null)} aria-label="关闭预览">×</button></div></Portal>}
      {showProfileShare && (
        <Portal><div className="modal-overlay" onClick={() => setShowProfileShare(false)}>
          <div className="modal-card" onClick={(e) => e.stopPropagation()}>
            <div className="modal-title">分享个人主页</div>
            <div className="modal-sub">扫描二维码即可打开该用户的校园墙主页</div>
            <div ref={profileQrRef} style={{ position: 'relative', display: 'flex', justifyContent: 'center', padding: 16, background: '#fff', borderRadius: 12 }}>
              <QRCodeCanvas value={profileUrl} size={240} level="H" includeMargin imageSettings={profileAvatarQrSrc ? { src: profileAvatarQrSrc, width: 72, height: 72, excavate: true } : undefined} />

            </div>
            <div style={{ margin: '10px 0', padding: 10, borderRadius: 8, background: 'var(--bg-secondary)', fontSize: 12, wordBreak: 'break-all' }}>{profileUrl}</div>
            <button type="button" className="btn btn-primary btn-block" onClick={copyProfileUrl}>复制主页网址</button>
            <button type="button" className="btn btn-secondary btn-block" style={{ marginTop: 8 }} onClick={saveProfileQr}>保存主页二维码</button>
            <button type="button" className="btn btn-secondary btn-block" style={{ marginTop: 8 }} onClick={() => setShowProfileShare(false)}>关闭</button>
          </div>
        </div></Portal>
      )}
      {profileQrImage && (
        <Portal><div className="modal-overlay" onClick={() => setProfileQrImage('')}>
          <div className="modal-card" onClick={(e) => e.stopPropagation()}>
            <div className="modal-title">保存主页二维码</div>
            <div className="modal-sub">二维码已生成，可直接下载 PNG 保存到手机</div>
            <img src={profileQrImage} alt="个人主页二维码" style={{ display: 'block', width: '100%', maxWidth: 320, margin: '0 auto', background: '#fff', userSelect: 'auto', WebkitTouchCallout: 'default' }} />
            <button type="button" className="btn btn-primary btn-block" style={{ marginTop: 12 }} onClick={downloadProfileQr}><AppIcon name="Download" size={16}/> 下载二维码 PNG</button>
            <button type="button" className="btn btn-secondary btn-block" style={{ marginTop: 8 }} onClick={() => setProfileQrImage('')}>完成</button>
          </div>
        </div></Portal>
      )}
      {forwarding && <ForwardModal share={{ type: 'profile', id: profile.uid }} onClose={() => setForwarding(false)} />}

      {followModal && (
        <Portal><div className="modal-overlay" onClick={() => setFollowModal(null)}>
          <div className="modal-card" onClick={(e) => e.stopPropagation()}>
            <div className="modal-title">{followModal === 'followers' ? '粉丝' : '关注'}</div>
            <div className="follow-list">
              {(followModal === 'followers' ? followStats.followers : followStats.following).map((u) => (
                <button key={u.uid} type="button" className="follow-item"
                  onClick={() => { setFollowModal(null); navigate(`/profile/${u.uid}`); }}>
                  <span className="follow-avatar">{u.avatar ? <img src={u.avatar} alt="" /> : (u.nickname || '?')[0]}</span>
                  <span className="follow-name">{u.nickname}<small>@{u.username}</small></span>
                  {u.custom_tag && <span style={{ color: u.tag_color || 'var(--primary)', fontSize: 12 }}>{u.custom_tag}</span>}
                </button>
              ))}
              {(followModal === 'followers' ? followStats.followers : followStats.following).length === 0 && (
                <div className="muted" style={{ textAlign: 'center', padding: 16 }}>暂无</div>
              )}
            </div>
          </div>
        </div></Portal>
      )}

      {showTransfer && (
        <Portal><div className="modal-overlay" onClick={() => setShowTransfer(false)}>
          <div className="modal-card" onClick={(e) => e.stopPropagation()}>
            <div className="modal-title"><AppIcon name="Coins" size={17}/> 鹏币转账</div>
            <div className="modal-sub">当前余额：{coins ?? 0} 鹏币</div>
            <form onSubmit={transfer}>
              <div className="form-group">
                <label className="form-label">收款用户 ID</label>
                <input className="form-input" value={transferTo} onChange={(e) => setTransferTo(e.target.value)} placeholder="在对方主页点击 ID 可复制" />
              </div>
              <div className="form-group">
                <label className="form-label">转账数量</label>
                <input className="form-input" type="number" min="1" value={transferAmount} onChange={(e) => setTransferAmount(e.target.value)} />
              </div>
              <div className="form-group">
                <label className="form-label">备注（可选）</label>
                <input className="form-input" value={transferNote} onChange={(e) => setTransferNote(e.target.value)} maxLength={60} />
              </div>
              <div className="form-group">
                <label className="form-label">支付密码</label>
                <input className="form-input" type="password" inputMode="numeric" maxLength={6} value={transferPwd} onChange={(e) => setTransferPwd(e.target.value.replace(/\D/g, ''))} placeholder="6 位数字，可在钱包设置" />
              </div>
              <p className="legal-notice" style={{ textAlign: 'left' }}>
                鹏币不可提现，转错账号或产生纠纷由双方协商解决。确认转账即同意
                <button type="button" className="link-btn" onClick={() => setShowAgreement(true)}>《用户协议与免责声明》</button>
              </p>
              <div style={{ display: 'flex', gap: 8 }}>
                <button type="button" className="btn btn-secondary" style={{ flex: 1 }} onClick={() => setShowTransfer(false)}>取消</button>
                <button type="submit" className="btn btn-primary" style={{ flex: 1 }}>确认转账</button>
              </div>
            </form>
          </div>
        </div></Portal>
      )}

      <AgreementModal open={showAgreement} onClose={() => setShowAgreement(false)} />
    </div>
  );
}
