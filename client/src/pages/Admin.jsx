import { useState, useEffect, useRef } from 'react';
import { api } from '../api.js';
import { useAuth } from '../AuthContext.jsx';
import MediaView from '../components/MediaView.jsx';
import Portal from '../components/Portal.jsx';
import WithdrawVoucher from '../components/WithdrawVoucher.jsx';
import { appConfirm, appPrompt } from '../components/AppDialog.jsx';
import { copyToClipboard } from '../clipboard.js';

const ADMIN_CACHE_PREFIX = 'campus_admin_cache_v1:';
const ADMIN_CACHE_MAX_AGE = 24 * 60 * 60 * 1000;
function readAdminCache(key) {
  try {
    const raw = localStorage.getItem(ADMIN_CACHE_PREFIX + key);
    if (!raw) return null;
    const item = JSON.parse(raw);
    if (!item || Date.now() - item.savedAt > ADMIN_CACHE_MAX_AGE) {
      localStorage.removeItem(ADMIN_CACHE_PREFIX + key);
      return null;
    }
    return item.value;
  } catch { return null; }
}
function writeAdminCache(key, value) {
  try {
    localStorage.setItem(ADMIN_CACHE_PREFIX + key, JSON.stringify({ savedAt: Date.now(), value }));
  } catch {}
}
async function loadAdminCached(key, setter, loader) {
  const cached = readAdminCache(key);
  if (cached !== null) setter(cached);
  const fresh = await loader();
  setter(fresh);
  writeAdminCache(key, fresh);
  return fresh;
}
function clearAdminCache() {
  try {
    Object.keys(localStorage).filter((key) => key.startsWith(ADMIN_CACHE_PREFIX)).forEach((key) => localStorage.removeItem(key));
  } catch {}
}

function parseMessageMedia(value) {
  if (!value) return [];
  if (Array.isArray(value)) return value;
  if (typeof value === 'object') return [value];
  try {
    const parsed = JSON.parse(value);
    return Array.isArray(parsed) ? parsed : parsed && typeof parsed === 'object' ? [parsed] : [];
  } catch {
    return /^https?:\/\//.test(String(value)) ? [{ type: 'image', url: String(value) }] : [];
  }
}

const PROFILE_HISTORY_LABELS = {
  username:'用户名', nickname:'昵称', avatar:'头像', bio:'个性签名', real_name:'真实姓名',
  class_name:'班级', address:'住址', email:'邮箱', wechat:'微信', qq:'QQ', phone:'手机号',
  profile_gender:'性别', douyin_id:'抖音号', kuaishou_id:'快手号', bilibili_id:'哔哩哔哩号',
  xiaohongshu_id:'小红书号', weibo_id:'微博号', department:'学部', grade:'入学年份',
  profile_public:'主页公开', show_real_name:'公开真实姓名', show_class_name:'公开班级',
  show_address:'公开住址', show_email:'公开邮箱', show_wechat:'公开微信', show_qq:'公开QQ',
  show_phone:'公开手机号', show_uid:'公开UID'
};

export default function Admin() {
  const { user, login: loginUser } = useAuth();
  const [loggedIn, setLoggedIn] = useState(() => sessionStorage.getItem('admin_disabled') !== '1' && (user?.role === 'admin' || user?.role === 'super'));
  const [role, setRole] = useState(sessionStorage.getItem('admin_role') || user?.role || '');
  const isSuper = role === 'super';
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');

  useEffect(() => {
    if (!user) { setLoggedIn(false); return; }
    if (user.role === 'admin' || user.role === 'super') {
      setLoggedIn(sessionStorage.getItem('admin_disabled') !== '1');
    } else {
      setLoggedIn(false);
    }
  }, [user]);
  const [posts, setPosts] = useState([]);
  const [filter, setFilter] = useState('pending');
  const [loading, setLoading] = useState(false);
  const [modalImg, setModalImg] = useState(null);
  const [tab, setTab] = useState('posts');
  const [stats, setStats] = useState(null);
  const [reports, setReports] = useState([]);
  const [users, setUsers] = useState([]);
  const [userSearch, setUserSearch] = useState('');
  const [identities, setIdentities] = useState([]);
  const [idRevealed, setIdRevealed] = useState({}); // 按 uid 记录是否展开明文身份证
  const [bans, setBans] = useState([]);
  const [alerts, setAlerts] = useState([]);
  const [detail, setDetail] = useState(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [coinStats, setCoinStats] = useState(null);
  const [coinForm, setCoinForm] = useState({ uid: '', amount: '', reason: '' });
  const [coinBusy, setCoinBusy] = useState(false);
  const [userDetail, setUserDetail] = useState(null);
  const [userDetailTab, setUserDetailTab] = useState('overview');
  const [userDetailLoading, setUserDetailLoading] = useState(false);
  const userDetailRequestRef = useRef(0);
  const [userProfileHistory, setUserProfileHistory] = useState([]);
  const [profileHistoryLoading, setProfileHistoryLoading] = useState(false);
  const [notifyContent, setNotifyContent] = useState('');
  const [announcementTitle, setAnnouncementTitle] = useState('');
  const [announcements, setAnnouncements] = useState([]);
  const [notifyAll, setNotifyAll] = useState(true);
  const [notifyUids, setNotifyUids] = useState('');
  const [notifyResult, setNotifyResult] = useState('');
  const [notifySending, setNotifySending] = useState(false);
  const [msgTarget, setMsgTarget] = useState(null);
  const [msgConvs, setMsgConvs] = useState([]);
  const [msgPeer, setMsgPeer] = useState(null);
  const [msgList, setMsgList] = useState([]);
  const [msgLoading, setMsgLoading] = useState(false);
  // 超管私信查看：按用户 -> 会话对象 -> 消息内容逐级查看
  const [chatUsers, setChatUsers] = useState([]);
  const [chatUserSearch, setChatUserSearch] = useState('');
  const [chatSelectedUid, setChatSelectedUid] = useState('');
  const [chatPeers, setChatPeers] = useState([]);
  const [chatPeerUid, setChatPeerUid] = useState('');
  const [chatPeerMessages, setChatPeerMessages] = useState([]);
  const [chatPeerLoading, setChatPeerLoading] = useState(false);
  // 超管活动发布
  const [activityForm, setActivityForm] = useState({ title: '', startAt: '', location: '', description: '', signupRequired: true, signupDeadline: '', signupRequirementsText: '' });
  const [activityBusy, setActivityBusy] = useState(false);
  const [activityImage, setActivityImage] = useState('');
  const [activityPosts, setActivityPosts] = useState([]);
  const [activitySignups, setActivitySignups] = useState(null);
  const [activitySignupsTitle, setActivitySignupsTitle] = useState('');
  // 申请处理
  const [applications, setApplications] = useState([]);
  const [appFilter, setAppFilter] = useState('pending');
  const [appLoading, setAppLoading] = useState(false);
  const [editingApp, setEditingApp] = useState(null); // 当前正在编辑资料的申请
  const [editForm, setEditForm] = useState({});
  const [editGrade, setEditGrade] = useState('');
  const [editTag, setEditTag] = useState('');
  const [editSaving, setEditSaving] = useState(false);
  const [appNote, setAppNote] = useState('');

  // 举报状态筛选
  const [reportStatus, setReportStatus] = useState('pending');
  // 板块管理
  const [categories, setCategories] = useState([]);
  const [catForm, setCatForm] = useState({ name: '', icon: '📝', sort_order: 0, is_activity: false });
  // 操作记录
  const [logs, setLogs] = useState([]);
  // 注销审批
  const [deletionRequests, setDeletionRequests] = useState([]);
  const [delFilter, setDelFilter] = useState('pending');
  // 帖子访问数据
  const [analytics, setAnalytics] = useState(null);
  const [analyticsLoading, setAnalyticsLoading] = useState(false);
  // 超管修改 UID / 用户名 / 标签
  const [userEdit, setUserEdit] = useState({ uid: null, newUid: '', username: '', custom_tag: '', tag_color: '', reason: '' });
  // 超级通知
  const [notifyImage, setNotifyImage] = useState('');
  const [notifyBadge, setNotifyBadge] = useState('');
  const [notifyBadgeColor, setNotifyBadgeColor] = useState('#ff3b30');
  // 表情包库审核
  const [stickerPacks, setStickerPacks] = useState([]);
  const [stickerFilter, setStickerFilter] = useState('pending');
  const [stickerLoading, setStickerLoading] = useState(false);
  // 鹏币提现审核
  const [withdrawals, setWithdrawals] = useState([]);
  const [voucher, setVoucher] = useState(null);
  const [withdrawFilter, setWithdrawFilter] = useState('pending');
  // 群聊管理
  const [adminGroups, setAdminGroups] = useState([]);
  const [groupSearch, setGroupSearch] = useState('');
  const [groupDetail, setGroupDetail] = useState(null);
  const [groupDetailLoading, setGroupDetailLoading] = useState(false);
  const [groupSaving, setGroupSaving] = useState(false);
  const [groupEdit, setGroupEdit] = useState({ name: '', uid: '', avatar: '', joinApproval: false, ownerUid: '' });
  const [groupAvatarBusy, setGroupAvatarBusy] = useState(false);
  const [userAvatarBusy, setUserAvatarBusy] = useState(false);
  const load = async () => {
    if (tab === 'posts') {
      setLoading(true);
      try {
        await loadAdminCached(`posts:${filter}:${role}`, setPosts, async () => (await api.getAdminPosts(filter)).posts);
      } catch (e) {
        alert(e.message);
        api.adminLogout();
        setLoggedIn(false);
      } finally { setLoading(false); }
    } else if (tab === 'reports') {
      try { setReports(await api.getReports(reportStatus)); } catch (e) { alert(e.message); }
    } else if (tab === 'categories') {
      try { await loadAdminCached(`categories:${role}`, setCategories, () => api.getAdminCategories()); } catch (e) { alert(e.message); }
    } else if (tab === 'logs') {
      try { setLogs(await api.getAdminLogs()); } catch (e) { alert(e.message); }
    } else if (tab === 'deletion') {
      try { setDeletionRequests(await api.getDeletionRequests(delFilter)); } catch (e) { alert(e.message); }
    } else if (tab === 'users') {
      try { setUsers(await api.getUsers()); } catch (e) { alert(e.message); }
    } else if (tab === 'alerts') {
      try { setAlerts(await api.adminAlerts()); } catch (e) { alert(e.message); }
    } else if (tab === 'bans') {
      try { setBans(await api.adminBans()); } catch (e) { alert(e.message); }
    } else if (tab === 'identity') {
      try { setIdentities(await api.getIdentityList()); } catch (e) { alert(e.message); }
    } else if (tab === 'coins') {
      try { setCoinStats(await api.getAdminCoinStats()); } catch (e) { alert(e.message); }
    } else if (tab === 'applications') {
      setAppLoading(true);
      try { setApplications(await api.getAdminApplications(appFilter)); } catch (e) { alert(e.message); }
      finally { setAppLoading(false); }
    } else if (tab === 'stickers') {
      setStickerLoading(true);
      try { setStickerPacks(await api.adminGetStickerPacks(stickerFilter)); } catch (e) { alert(e.message); }
      finally { setStickerLoading(false); }
    } else if (tab === 'withdrawals') {
      try { setWithdrawals(await api.adminGetWithdrawals(withdrawFilter)); } catch (e) { alert(e.message); }
    } else if (tab === 'groups') {
      try { setAdminGroups(await api.adminGetGroups(groupSearch)); } catch (e) { alert(e.message); }
    } else if (tab === 'chatlogs') {
      try { setChatUsers(await api.getUsers()); } catch (e) { alert(e.message); }
    } else if (tab === 'notify') {
      try {
        await loadAdminCached(`announcements:${role}`, setAnnouncements, () => api.getAdminAnnouncements());
      } catch (e) { alert(e.message); }
    } else if (tab === 'activity') {
      try {
        await Promise.all([
          loadAdminCached(`categories:${role}`, setCategories, () => api.getAdminCategories()),
          loadAdminCached(`activity-posts:${role}`, setActivityPosts, async () => ((await api.getAdminPosts('all')).posts || []).filter((p) => p.category === '活动').slice(0, 20)),
        ]);
      } catch (e) { alert(e.message); }
    }
  };

  useEffect(() => {
    if (!loggedIn) return;
    api.adminWhoami().then((r) => {
      setRole(r.role);
      sessionStorage.setItem('admin_role', r.role);
    }).catch(() => {
      api.adminLogout();
      setLoggedIn(false);
    });
  }, [loggedIn]);

  useEffect(() => {
    if (loggedIn) {
      load();
      loadAdminCached(`stats:${role}`, setStats, () => api.getAdminStats()).catch(() => {});
    }
  }, [loggedIn, filter, tab, appFilter, reportStatus, delFilter, stickerFilter, withdrawFilter]);

  const login = async (e) => {
    e.preventDefault();
    try {
      await loginUser(email.trim(), password);
      const r = await api.adminWhoami();
      api.adminLogin();
      setRole(r.role);
      sessionStorage.setItem('admin_role', r.role);
      setTab('posts');
      setLoggedIn(true);
      setPassword('');
    } catch (err) {
      api.adminLogout();
      setLoggedIn(false);
      alert(err?.message || '邮箱/密码错误，或该账号没有管理员权限');
    }
  };

  const logout = () => { api.adminLogout(); clearAdminCache(); setLoggedIn(false); setEmail(''); setPassword(''); setRole(''); setTab('posts'); };

  useEffect(() => {
    if (loggedIn) api.getAdminCategories().then(setCategories).catch(() => {});
  }, [loggedIn]);

  // 审核时由管理员设置帖子板块
  const changePostCategory = async (post, category) => {
    if (!category || category === post.category) return;
    try {
      await api.setPostCategory(post.id, category);
      setDetail((d) => d ? { ...d, post: { ...d.post, category } } : d);
      setPosts((prev) => prev.map((p) => p.id === post.id ? { ...p, category } : p));
    } catch (e) { alert(e.message); }
  };

  const updateStatus = async (id, status) => {
    const input = status === 'rejected'
      ? await appPrompt('请填写驳回理由（用户会在通知与「我的帖子」中看到）', '')
      : await appPrompt('可填写审核备注（留空则不带理由，选填）', '');
    if (input === null) return;
    const note = input.trim();
    if (status === 'rejected' && !note) { alert('驳回必须填写处理理由'); return; }
    try {
      await api.updatePostStatus(id, status, note);
      setPosts((prev) => prev.filter((p) => p.id !== id));
      setDetail((d) => (d && d.post.id === id ? { ...d, post: { ...d.post, status, review_note: note || d.post.review_note } } : d));
    } catch (e) { alert(e.message); }
  };

  // 设置 / 取消热门帖（管理员与超管均可用）
  const toggleHot = async (post) => {
    try {
      const next = !post.is_hot;
      await api.setPostHot(post.id, next);
      setPosts((prev) => prev.map((p) => (p.id === post.id ? { ...p, is_hot: next } : p)));
      setDetail((d) => (d && d.post.id === post.id ? { ...d, post: { ...d.post, is_hot: next } } : d));
    } catch (e) { alert(e.message); }
  };

  // 超管置顶 / 取消置顶（多个置顶帖会在首页轮播位循环播放）
  const togglePin = async (post) => {
    try {
      const next = !post.is_pinned;
      await api.setPostPin(post.id, next);
      setPosts((prev) => prev.map((p) => (p.id === post.id ? { ...p, is_pinned: next } : p)));
      setDetail((d) => (d && d.post.id === post.id ? { ...d, post: { ...d.post, is_pinned: next } } : d));
    } catch (e) { alert(e.message); }
  };

  // 超管发放 / 收回鹏币
  const adjustCoins = async (uid, rawAmount, reason, sign = 1) => {
    const amount = Number(rawAmount);
    if (!uid) { alert('请输入用户 UID'); return; }
    if (!Number.isInteger(amount) || amount <= 0) { alert('请输入正整数数量'); return; }
    if (!reason.trim()) { alert('必须填写理由'); return; }
    setCoinBusy(true);
    try {
      const r = await api.adminAdjustCoins(uid.trim(), sign * amount, reason.trim());
      alert(`操作成功，${sign > 0 ? '发放' : '收回'} ${Math.abs(r.delta)} 鹏币，当前余额 ${r.coins}`);
      setCoinForm({ uid: '', amount: '', reason: '' });
      if (tab === 'coins') setCoinStats(await api.getAdminCoinStats());
      if (userDetail && userDetail.user.uid === uid.trim()) await openUserDetail(uid.trim());
    } catch (e) { alert(e.message); }
    finally { setCoinBusy(false); }
  };
  const deleteCommentAdmin = async (cid) => {
    if (!await appConfirm('确定删除该评论吗？')) return;
    try {
      await api.adminDeleteComment(cid);
      setDetail((d) => (d ? {
        ...d,
        comments: (d.comments || []).filter((c) => c.id !== cid && c.parent_id !== cid),
        stats: { ...d.stats, comments: Math.max(0, d.stats.comments - 1) },
      } : d));
    } catch (e) { alert(e.message); }
  };

  // 超管在用户详情中删除该用户的任意评论
  const deleteUserComment = async (cid) => {
    if (!await appConfirm('确定删除该评论吗？')) return;
    try {
      await api.adminDeleteComment(cid);
      setUserDetail((d) => (d ? { ...d, comments: (d.comments || []).filter((c) => c.id !== cid) } : d));
    } catch (e) { alert(e.message); }
  };

  const openDetail = async (id) => {
    setDetailLoading(true);
    try {
      const data = await api.getPostAdmin(id);
      setDetail(data);
    } catch (e) { alert(e.message); }
    finally { setDetailLoading(false); }
  };

  const forceDelete = async (id) => {
    const input = await appPrompt('请填写删除理由（用户会在通知中看到）', '违反社区规范');
    if (input === null) return;
    const reason = input.trim() || '违反社区规范';
    const rawPenalty = await appPrompt('设置本次删除扣除的信誉分（0-100，输入 0 表示不扣分）', '10');
    if (rawPenalty === null) return;
    const penaltyPoints = Number(rawPenalty);
    if (!Number.isInteger(penaltyPoints) || penaltyPoints < 0 || penaltyPoints > 100) { alert('信誉分扣除数量必须是 0-100 的整数'); return; }
    if (!await appConfirm(`确定强制删除该帖子？本次将扣除作者 ${penaltyPoints} 点信誉分。此操作不可恢复。`)) return;
    try {
      await api.adminDeletePost(id, reason, penaltyPoints);
      setDetail(null);
      await load();
      api.getAdminStats().then(setStats).catch(() => {});
    } catch (e) { alert(e.message); }
  };

  const delUser = async (id) => {
    const reason = await appPrompt('删除该用户需要填写理由（不可恢复）');
    if (reason === null) return;
    if (!reason.trim()) { alert('必须填写删除理由'); return; }
    if (!await appConfirm('确定删除该用户？此操作不可恢复。')) return;
    try { await api.deleteUser(id, reason.trim()); setUsers((prev) => prev.filter((u) => u.uid !== id)); }
    catch (e) { alert(e.message); }
  };

  const setUserRole = async (id, role) => {
    const input = await appPrompt(`请输入将用户身份调整为「${role}」的理由`);
    if (input === null) return;
    const reason = input.trim();
    if (!reason) { alert('必须填写理由'); return; }
    try {
      await api.updateUserRole(id, role, reason);
      setUsers((prev) => prev.map((u) => u.uid === id ? { ...u, role } : u));
    }
    catch (e) { alert(e.message); }
  };

  const banUser = async (uid) => {
    const input = await appPrompt('请输入封禁原因', '违反社区规范');
    if (input === null) return;
    const reason = input.trim() || '违反社区规范';
    try {
      await api.adminBanUser(uid, reason);
      await load();
    } catch (e) { alert(e.message); }
  };

  const unbanUser = async (uid) => {
    const input = await appPrompt('请输入解封理由');
    if (input === null) return;
    const reason = input.trim();
    if (!reason) { alert('必须填写解封理由'); return; }
    try {
      await api.adminUnbanUser(uid, reason);
      await load();
    } catch (e) { alert(e.message); }
  };

  const copyText = async (text) => {
    const copied = await copyToClipboard(text);
    alert(copied ? '已复制到剪贴板' : '复制失败，请检查应用的剪贴板权限后重试。');
  };

  // 超管一键复制用户全部信息
  const copyUserInfo = (d) => {
    const u = d.user;
    const text = [
      `UID：${u.uid}`,
      `用户名：@${u.username}`,
      `昵称：${u.nickname || '—'}`,
      `登录密码：${d.user.password_configured ? '已设置（不可查看原文）' : '未设置'}`,
      `支付密码：${d.user.pay_password_configured ? '已设置（不可查看原文）' : '未设置'}`,
      `提现绑定邮箱：${u.bound_email || '未绑定'}`,
      `角色：${u.role === 'super' ? '超级管理员' : u.role === 'admin' ? '管理员' : '普通用户'}`,
      `信誉分：${u.reputation ?? '—'}`,
      `封禁状态：${u.banned ? `已封禁（${u.banned_reason || '无原因'}）` : '正常'}`,
      `注册时间：${u.created_at || '—'}`,
      `真实姓名：${u.real_name || '—'}`,
      `班级：${u.class_name || '—'}`,
      `定位反查地址：${u.location_address || '暂无定位或反查失败'}`,
      `邮箱：${u.email || '—'}`,
      `微信：${u.wechat || '—'}`,
      `QQ：${u.qq || '—'}`,
      `手机号：${u.phone || '—'}`,
      `个性签名：${u.bio || '—'}`,
      `入学年份：${u.grade != null ? `${u.grade}级` : '—'}`,
      `身份标签：${u.tag === 'graduate' ? '毕业生' : u.tag === 'student' ? '在校生' : '—'}`,
      `经纬度：${u.latitude ?? '—'}, ${u.longitude ?? '—'}`,
      `定位历史：${(u.location_history || []).map((p) => `${p.captured_at || '时间未知'} ${p.address || '地址未记录'} 纬度${p.latitude} 经度${p.longitude}`).join('；') || '暂无'}`,
      `帖子数：${d.posts.length}`,
    ].join('\n');
    copyText(text);
  };
  const openUserDetail = async (uid) => {
    // 每次打开都先清空上一个用户，避免旧详情闪现；请求序号阻止快速切换时旧请求覆盖新用户。
    const requestId = ++userDetailRequestRef.current;
    setUserDetailTab('overview');
    setUserDetail(null);
    setUserProfileHistory([]);
    setUserEdit({});
    setProfileHistoryLoading(true);
    setUserDetailLoading(true);
    try {
      const d = await api.getUserDetail(uid);
      if (requestId !== userDetailRequestRef.current) return;
      setUserDetail(d);
      setUserEdit({
        uid: d.user.uid,
        newUid: d.user.uid || '',
        username: d.user.username || '',
        custom_tag: d.user.custom_tag || '',
        tag_color: d.user.tag_color || '#ff3b30',
        department: d.user.department || '',
        grade: d.user.grade != null ? String(d.user.grade) : '',
        nickname: d.user.nickname || '',
        avatar: d.user.avatar || '',
        real_name: d.user.real_name || '',
        class_name: d.user.class_name || '',
        email: d.user.email || '',
        wechat: d.user.wechat || '',
        qq: d.user.qq || '',
        phone: d.user.phone || '',
        bio: d.user.bio || '',
        editReason: '',
        coinAmount: '',
        coinReason: '',
      });
      setUserDetailLoading(false);

      // 资料历史不阻塞主详情显示，避免超管详情长时间卡在旧弹窗或加载层。
      api.getUserProfileHistory(uid)
        .then((history) => {
          if (requestId === userDetailRequestRef.current) setUserProfileHistory(history || []);
        })
        .catch((historyError) => {
          if (requestId === userDetailRequestRef.current) {
            setUserProfileHistory([]);
            alert(`资料历史加载失败：${historyError.message}`);
          }
        })
        .finally(() => {
          if (requestId === userDetailRequestRef.current) setProfileHistoryLoading(false);
        });
    } catch (e) {
      if (requestId === userDetailRequestRef.current) {
        setUserDetail(null);
        setProfileHistoryLoading(false);
        alert(e.message);
      }
    } finally {
      if (requestId === userDetailRequestRef.current) setUserDetailLoading(false);
    }
  };
  const closeUserDetail = () => {
    userDetailRequestRef.current += 1;
    setUserDetail(null);
    setUserDetailLoading(false);
    setProfileHistoryLoading(false);
  };

  const restoreReputation = async (uid, current) => {
    const input = await appPrompt('请输入要恢复的信誉分（满分 100）', '100');
    if (input === null) return;
    const reason = await appPrompt('请输入修改信誉分的理由');
    if (reason === null) return;
    if (!reason.trim()) { alert('必须填写理由'); return; }
    const value = Number(input);
    if (!Number.isFinite(value)) { alert('请输入有效数字'); return; }
    try {
      const r = await api.restoreReputation(uid, value, reason.trim());
      alert(`已恢复该用户信誉分为 ${r.reputation}${r.unbanned ? '，并已自动解封' : ''}`);
      await load();
      if (userDetail && userDetail.user.uid === uid) await openUserDetail(uid);
    } catch (e) { alert(e.message); }
  };

  const resetUserCredential = async (type) => {
    const isLogin = type === 'login';
    const label = isLogin ? '登录密码' : '支付密码';
    const value = await appPrompt(isLogin ? '请输入新的登录密码（8–128 位）' : '请输入新的支付密码（6 位数字）');
    if (value === null) return;
    if (isLogin ? (value.length < 8 || value.length > 128) : !/^\d{6}$/.test(value)) {
      alert(isLogin ? '登录密码长度需为 8–128 位' : '支付密码必须为 6 位数字');
      return;
    }
    const reason = await appPrompt(`请输入重置${label}的原因`);
    if (reason === null) return;
    if (!reason.trim()) { alert('必须填写操作原因'); return; }
    if (!confirm(`确定重置该用户的${label}吗？旧密码将立即失效。`)) return;
    try {
      const result = await api.adminResetCredential(userDetail.user.uid, type, value, reason.trim());
      alert(result.message || `${label}已重置`);
      await openUserDetail(userDetail.user.uid);
    } catch (e) { alert(e.message); }
  };

  const openMessages = async (u) => {
    setMsgTarget(u);
    setMsgPeer(null);
    setMsgList([]);
    setMsgConvs([]);
    try { setMsgConvs(await api.adminConversations(u.uid)); }
    catch (e) { alert(e.message); }
  };

  const openPeer = async (peerUid) => {
    if (!msgTarget) return;
    setMsgPeer(peerUid);
    setMsgLoading(true);
    try { setMsgList(await api.adminMessages(msgTarget.uid, peerUid)); }
    catch (e) { alert(e.message); }
    finally { setMsgLoading(false); }
  };

  const openGroupDetail = async (g) => {
    setGroupDetailLoading(true);
    setGroupDetail(null);
    try {
      const data = await api.adminGetGroup(g.id);
      setGroupDetail(data);
      setGroupEdit({
        name: data.group.name || '',
        uid: data.group.uid || '',
        avatar: data.group.avatar || '',
        joinApproval: !!data.group.join_approval,
        ownerUid: data.group.owner_uid || '',
      });
    } catch (e) { alert(e.message); }
    finally { setGroupDetailLoading(false); }
  };

  const saveGroup = async () => {
    if (!groupDetail) return;
    setGroupSaving(true);
    try {
      await api.adminUpdateGroup(groupDetail.group.id, {
        name: groupEdit.name.trim(),
        uid: groupEdit.uid.trim(),
        avatar: groupEdit.avatar.trim(),
        joinApproval: !!groupEdit.joinApproval,
        ownerUid: groupEdit.ownerUid.trim(),
      });
      alert('群聊信息已更新');
      const data = await api.adminGetGroup(groupDetail.group.id);
      setGroupDetail(data);
      setGroupEdit({
        name: data.group.name || '',
        uid: data.group.uid || '',
        avatar: data.group.avatar || '',
        joinApproval: !!data.group.join_approval,
        ownerUid: data.group.owner_uid || '',
      });
      setAdminGroups(await api.adminGetGroups(groupSearch));
    } catch (e) { alert(e.message); }
    finally { setGroupSaving(false); }
  };

  const uploadGroupAvatar = async (file) => {
    if (!file) return;
    setGroupAvatarBusy(true);
    try {
      const up = await api.uploadMedia([file]);
      const item = up.files?.[0];
      if (!item) throw new Error('上传失败');
      setGroupEdit((prev) => ({ ...prev, avatar: item.url }));
    } catch (e) { alert(e.message); }
    finally { setGroupAvatarBusy(false); }
  };

  const uploadUserAvatar = async (file) => {
    if (!file) return;
    setUserAvatarBusy(true);
    try {
      const up = await api.uploadMedia([file]);
      const item = up.files?.[0];
      if (!item) throw new Error('上传失败');
      setUserEdit((prev) => ({ ...prev, avatar: item.url }));
    } catch (e) { alert(e.message); }
    finally { setUserAvatarBusy(false); }
  };

  const selectChatUser = async (uid) => {
    setChatSelectedUid(uid);
    setChatPeerUid('');
    setChatPeerMessages([]);
    setChatPeers([]);
    if (!uid) return;
    try { setChatPeers(await api.adminConversations(uid)); }
    catch (err) { alert(err.message); }
  };

  const selectChatPeer = async (peerUid) => {
    setChatPeerUid(peerUid);
    setChatPeerMessages([]);
    if (!peerUid || !chatSelectedUid) return;
    setChatPeerLoading(true);
    try { setChatPeerMessages(await api.adminMessages(chatSelectedUid, peerUid)); }
    catch (err) { alert(err.message); }
    finally { setChatPeerLoading(false); }
  };

  const uploadActivityImage = async (file) => { if (!file) return; setActivityBusy(true); try { const up = await api.uploadAdminImage(file); setActivityImage(up.url); } catch (err) { alert(err.message); } finally { setActivityBusy(false); } };

  const publishActivity = async (e) => {
    e.preventDefault();
    if (!activityForm.title.trim()) { alert('请填写活动标题'); return; }
    if (!activityForm.description.trim()) { alert('请填写活动介绍'); return; }
    if (activityForm.signupRequired && !activityForm.signupDeadline) { alert('开启报名后，请设置报名截止时间'); return; }
    setActivityBusy(true);
    try {
      const signupRequirements = activityForm.signupRequirementsText.split(/[，,\n]/).map(v => v.trim()).filter(Boolean);
      const result = await api.createAdminActivity({ ...activityForm, signupRequirements, image: activityImage || null });
      alert('活动已发布，活动编号：' + result.id);
      setActivityForm({ title: '', startAt: '', location: '', description: '', signupRequired: true, signupDeadline: '', signupRequirementsText: '' });
      setActivityImage('');
      const data = await api.getAdminPosts('all');
      setActivityPosts((data.posts || []).filter((p) => p.category === '活动').slice(0, 20));
    } catch (err) { alert(err.message); }
    finally { setActivityBusy(false); }
  };

  const markAlertsRead = async () => {
    try {
      await api.adminReadAlerts();
      setAlerts((prev) => prev.map((a) => ({ ...a, read: true })));
    } catch (e) { alert(e.message); }
  };

  const sendNotify = async (e) => {
    e.preventDefault();
    if (!announcementTitle.trim() || !notifyContent.trim()) { alert('请填写公告标题和内容'); return; }
    setNotifySending(true);
    try {
      await api.createAnnouncement({ title: announcementTitle.trim(), content: notifyContent.trim(), image: notifyImage || null });
      setNotifyResult('公告已发布，首页将循环展示，并在用户首次看到时弹窗一次。');
      setAnnouncementTitle('');
      setNotifyContent('');
      setNotifyImage('');
      setAnnouncements(await api.getAdminAnnouncements());
    } catch (err) { alert(err.message); }
    finally { setNotifySending(false); }
  };
  const handleReport = async (id, status) => {
    const labels = { resolved: '已处理', valid: '举报有效', invalid: '举报无效', ignored: '已忽略' };
    const input = await appPrompt(`请填写处理理由（${labels[status] || status}，举报人可见；忽略可留空）`, '');
    if (input === null) return;
    const note = input.trim();
    if (status !== 'ignored' && !note) { alert('请填写处理理由'); return; }
    try {
      await api.updateReport(id, status, note);
      setReports((prev) => prev.filter((r) => r.id !== id));
    } catch (e) { alert(e.message); }
  };

  // ---------- 板块管理 ----------
  const addCategory = async (e) => {
    e.preventDefault();
    if (!catForm.name.trim()) { alert('请输入板块名称'); return; }
    try {
      await api.createCategory(catForm);
      setCatForm({ name: '', icon: '📝', sort_order: 0, is_activity: false });
      await load();
    } catch (err) { alert(err.message); }
  };

  const renameCategory = async (c) => {
    const name = await appPrompt('新的板块名称', c.name);
    if (name === null) return;
    const icon = await appPrompt('板块图标（emoji）', c.icon);
    if (icon === null) return;
    try {
      await api.updateCategory(c.id, { name: name.trim(), icon: icon.trim() || '📝' });
      await load();
    } catch (err) { alert(err.message); }
  };

  const moveCategory = async (c, dir) => {
    const idx = categories.findIndex((x) => x.id === c.id);
    const swapIdx = idx + dir;
    if (idx < 0 || swapIdx < 0 || swapIdx >= categories.length) return;
    const next = [...categories];
    [next[idx], next[swapIdx]] = [next[swapIdx], next[idx]];
    try {
      await Promise.all(next.map((cat, i) => api.updateCategory(cat.id, { sort_order: (i + 1) * 10 })));
      setCategories(await api.getAdminCategories());
    } catch (e) { alert(e.message); }
  };

  const removeCategory = async (c) => {
    if (!await appConfirm(`确定删除板块「${c.name}」？该板块下 ${c.post_count} 篇帖子将迁移到其他板块，此操作不可恢复。`)) return;
    try {
      const r = await api.deleteCategory(c.id);
      alert(`板块已删除，帖子已迁移至「${r.moved_to}」`);
      await load();
    } catch (err) { alert(err.message); }
  };

  // ---------- 注销审批 ----------
  const handleDeletion = async (r, status) => {
    const input = await appPrompt(
      status === 'approved'
        ? '确认同意注销？该用户账号及关联数据将被永久删除。可填写备注（仅记录在操作日志）'
        : '请填写驳回理由（用户会在通知中看到）',
      ''
    );
    if (input === null) return;
    const note = input.trim();
    if (status === 'rejected' && !note) { alert('驳回必须填写理由'); return; }
    if (status === 'approved' && !await appConfirm(`确定永久删除用户 @${r.username} 的账号？`)) return;
    try {
      await api.updateDeletionRequest(r.id, status, note);
      alert(status === 'approved' ? '已同意注销并删除账号' : '已驳回注销申请');
      await load();
    } catch (e) { alert(e.message); }
  };

  // ---------- 帖子访问数据 ----------
  const openAnalytics = async (id) => {
    setAnalyticsLoading(true);
    try { setAnalytics(await api.getPostAnalytics(id)); }
    catch (e) { alert(e.message); }
    finally { setAnalyticsLoading(false); }
  };

  // ---------- 超管 UID / 用户名 / 标签 ----------
  const saveUid = async () => {
    if (!userDetail) return;
    const oldUid = userDetail.user.uid;
    const newUid = String(userEdit.newUid || '').trim();
    if (!/^[A-Za-z0-9]{6,20}$/.test(newUid)) { alert('新 UID 需为 6-20 位字母或数字'); return; }
    if (newUid === oldUid) { alert('新 UID 与当前 UID 相同'); return; }
    const reason = await appPrompt('请输入修改 UID 的理由');
    if (reason === null) return;
    if (!reason.trim()) { alert('必须填写理由'); return; }
    if (!await appConfirm(`确定将 UID ${oldUid} 修改为 ${newUid}？旧 UID 将不能再次使用。`)) return;
    try {
      const r = await api.updateUid(oldUid, newUid, reason.trim());
      await load();
      await openUserDetail(r.uid);
      alert('UID 已修改，相关数据已同步，用户已收到通知');
    } catch (e) { alert(e.message); }
  };

  const saveUsername = async () => {
    if (!userDetail) return;
    const reason = await appPrompt('请输入修改用户名的理由');
    if (reason === null) return;
    if (!reason.trim()) { alert('必须填写理由'); return; }
    if (!await appConfirm('确定修改该用户的用户名？用户会收到系统通知。')) return;
    try {
      const r = await api.updateUsername(userDetail.user.uid, userEdit.username.trim(), reason.trim());
      setUserDetail((d) => ({ ...d, user: { ...d.user, username: r.username } }));
      alert('用户名已修改，用户已收到通知');
      await load();
    } catch (e) { alert(e.message); }
  };

  const saveUserTags = async () => {
    if (!userDetail) return;
    const reason = await appPrompt('请输入修改标签的理由');
    if (reason === null) return;
    if (!reason.trim()) { alert('必须填写理由'); return; }
    try {
      const r = await api.updateUserTags(userDetail.user.uid, userEdit.custom_tag, userEdit.tag_color, reason.trim());
      setUserDetail((d) => ({ ...d, user: { ...d.user, custom_tag: r.custom_tag, tag_color: r.tag_color } }));
      await load();
      alert('标签已更新，用户已收到通知');
    } catch (e) { alert(e.message); }
  };

  // 超管编辑用户个人资料（必须填写理由，用户会收到通知）
  const saveAdminProfile = async () => {
    if (!userDetail) return;
    const reason = await appPrompt('请输入修改该用户个人资料的理由');
    if (reason === null) return;
    if (!reason.trim()) { alert('必须填写理由'); return; }
    try {
      await api.adminUpdateUserProfile(userDetail.user.uid, {
        nickname: userEdit.nickname,
        avatar: userEdit.avatar || '',
        real_name: userEdit.real_name,
        class_name: userEdit.class_name,
        email: userEdit.email,
        wechat: userEdit.wechat,
        qq: userEdit.qq,
        phone: userEdit.phone,
        bio: userEdit.bio,
        reason: reason.trim(),
      });
      await openUserDetail(userDetail.user.uid);
      await load();
      alert('个人资料已保存，用户已收到通知');
    } catch (e) { alert(e.message); }
  };

  // 超管确认学部与入学年份（小学部满 6 年、初中部满 3 年自动获得毕业生称号）
  const saveUserGrade = async () => {
    if (!userDetail) return;
    if (!userEdit.department) { alert('请先选择学部'); return; }
    if (!userEdit.grade) { alert('请输入入学年份'); return; }
    const reason = await appPrompt('请填写确认学部与入学年份的理由');
    if (reason === null) return;
    if (!reason.trim()) { alert('必须填写理由'); return; }
    try {
      await api.adminUpdateUserProfile(userDetail.user.uid, {
        department: userEdit.department,
        grade: Number(userEdit.grade),
        reason: reason.trim(),
      });
      await openUserDetail(userDetail.user.uid);
      await load();
      alert('学部与入学年份已确认，毕业生称号将按规则自动判定');
    } catch (e) { alert(e.message); }
  };

  // ---------- 超级通知图片 ----------
  const onNotifyImage = async (e) => {
    const file = e.target.files[0];
    if (!file) return;
    try {
      const r = await api.uploadAdminImage(file);
      setNotifyImage(r.url);
    } catch (err) { alert(err.message); }
  };

  // 打开申请者资料编辑
  const openEditApplicant = (app) => {
    setEditingApp(app);
    setEditForm({
      nickname: app.nickname || '',
      real_name: app.real_name || '',
      class_name: app.class_name || '',
      email: app.email || '',
      wechat: app.wechat || '',
      qq: app.qq || '',
      phone: app.phone || '',
      bio: app.bio || '',
    });
    setEditGrade(app.grade != null ? String(app.grade) : '');
    setEditTag(app.tag || '');
    setAppNote(app.admin_note || '');
  };

  const saveApplicantProfile = async () => {
    if (!editingApp) return;
    const reason = await appPrompt('请输入修改申请人资料的理由');
    if (reason === null) return;
    if (!reason.trim()) { alert('必须填写理由'); return; }
    setEditSaving(true);
    try {
      const payload = { ...editForm, reason: reason.trim() };
      if (editGrade.trim() !== '') payload.grade = Number(editGrade);
      else payload.grade = null;
      if (editTag) payload.tag = editTag;
      await api.adminUpdateUserProfile(editingApp.uid, payload);
      alert('资料已更新');
      // 刷新列表
      const list = await api.getAdminApplications(appFilter);
      setApplications(list);
      const updated = list.find((a) => a.id === editingApp.id);
      if (updated) setEditingApp(updated);
    } catch (e) { alert(e.message); }
    finally { setEditSaving(false); }
  };

  const processApplication = async (app, status) => {
    try {
      await api.updateApplication(app.id, { status, admin_note: appNote });
      alert(status === 'approved' ? '已通过申请' : '已驳回申请');
      setEditingApp(null);
      load();
    } catch (e) { alert(e.message); }
  };

  // 表情包库审核：通过后上架可被下载，拒绝需填写理由（用户会收到通知）
  const reviewWithdrawal = async (row, status) => {
    const label = status === 'paid' ? '打款备注（可选，如微信转账单号）' : '拒绝理由（用户可见，可选）';
    const input = await appPrompt(label, '');
    if (input === null) return;
    try {
      await api.adminUpdateWithdrawal(row.id, status, input.trim());
      alert(status === 'paid' ? '已标记为已打款' : '已拒绝并退回鹏币');
      setWithdrawals(await api.adminGetWithdrawals(withdrawFilter));
    } catch (e) { alert(e.message); }
  };

  const reviewStickerPack = async (pack, status) => {
    let note = '';
    if (status === 'rejected') {
      const input = await appPrompt(`请填写拒绝理由（用户可见）`, '');
      if (input === null) return;
      note = input.trim();
      if (!note) { alert('拒绝时需要填写理由'); return; }
    } else {
      const input = await appPrompt('审核备注（可选，用户可见）', '');
      if (input === null) return;
      note = input.trim();
    }
    try {
      await api.adminReviewStickerPack(pack.id, status, note);
      alert(status === 'approved' ? '已通过并上架' : '已拒绝');
      setStickerPacks(await api.adminGetStickerPacks(stickerFilter));
    } catch (e) { alert(e.message); }
  };

  const userQuery = userSearch.trim().toLowerCase();
  const filteredUsers = userQuery
    ? users.filter((u) =>
        (u.username || '').toLowerCase().includes(userQuery) ||
        (u.nickname || '').toLowerCase().includes(userQuery) ||
        (u.uid || '').toLowerCase().includes(userQuery))
    : users;

  if (!loggedIn) {
    return (
      <div className="page">
        <div className="container" style={{ maxWidth: 380, marginTop: 60 }}>
          <div className="detail-card">
            <h2 style={{ textAlign: 'center', marginBottom: 20 }}>🔐 管理员登录</h2>
            <form onSubmit={login}>
              <div className="form-group">
                <input type="email" className="form-input" placeholder="管理员邮箱" value={email} onChange={(e) => setEmail(e.target.value)} autoComplete="username" required autoFocus />
              </div>
              <div className="form-group">
                <input type="password" className="form-input" placeholder="该邮箱的登录密码" value={password} onChange={(e) => setPassword(e.target.value)} autoComplete="current-password" required />
              </div>
              <button type="submit" className="btn btn-primary btn-block">验证并登录</button>
            </form>
            <p style={{ fontSize: 12, color: 'var(--text-light)', textAlign: 'center', marginTop: 16 }}>管理员邮箱需通过 Supabase 验证；授权成功后自动进入管理后台。</p>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="page admin-page">
      <div className="container admin-container">
        <div className="admin-dashboard-head">
          <div><span className="page-eyebrow">CAMPUS WALL · CONTROL CENTER</span><h1 className="page-title" style={{ margin: 0 }}>管理后台{isSuper ? ' · 超级管理员' : ''}</h1><p>审核内容、处理反馈并维护校园社区。</p></div>
          <button className="btn btn-secondary admin-logout" onClick={logout}>退出登录</button>
        </div>

        {isSuper && stats && (
          <div className="admin-stat-cards">
            <div className="stat-card"><div className="stat-num">{stats.totalPosts}</div><div className="stat-label">总帖子</div></div>
            <div className="stat-card"><div className="stat-num" style={{ color: 'var(--warning)' }}>{stats.pendingPosts}</div><div className="stat-label">待审核</div></div>
            <div className="stat-card"><div className="stat-num" style={{ color: 'var(--success)' }}>{stats.approvedPosts}</div><div className="stat-label">已通过</div></div>
            <div className="stat-card"><div className="stat-num">{stats.totalUsers}</div><div className="stat-label">用户数</div></div>
            <div className="stat-card"><div className="stat-num">{stats.totalComments}</div><div className="stat-label">评论数</div></div>
            <div className="stat-card"><div className="stat-num" style={{ color: 'var(--danger)' }}>{stats.pendingReports}</div><div className="stat-label">待处理举报</div></div>
          </div>
        )}

        <div className="admin-module-picker">
          <label htmlFor="admin-module-select">管理模块</label>
          <select id="admin-module-select" value={tab} onChange={(event) => setTab(event.target.value)}>
            <option value="posts">📝 帖子审核</option>
            <option value="reports">🚩 举报处理</option>
            <option value="stickers">🧩 表情包审核</option>
            {isSuper && <>
              <option value="applications">📨 申请处理</option>
              <option value="deletion">🗑️ 注销审批</option>
              <option value="users">👥 用户管理</option>
              <option value="groups">💬 群聊管理</option>
              <option value="chatlogs">🔎 私信查看</option>
              <option value="identity">🪪 实名信息</option>
              <option value="coins">🪙 鹏币管理</option>
              <option value="withdrawals">💸 提现审核</option>
              <option value="activity">🎉 活动发布</option>
              <option value="categories">🗂️ 板块管理</option>
              <option value="alerts">🛡️ 安全告警</option>
              <option value="bans">⛔ 封禁名单</option>
              <option value="notify">📢 公告发布</option>
              <option value="logs">📜 操作记录</option>
            </>}
          </select>
          <span className="admin-module-hint">当前仅显示所选模块的内容，切换模块即可查看其他管理功能。</span>
        </div>

import { useState, useEffect, useRef } from 'react';
import { api } from '../api.js';
import { useAuth } from '../AuthContext.jsx';
import MediaView from '../components/MediaView.jsx';
import Portal from '../components/Portal.jsx';
import WithdrawVoucher from '../components/WithdrawVoucher.jsx';
import { appConfirm, appPrompt } from '../components/AppDialog.jsx';
import { copyToClipboard } from '../clipboard.js';

const ADMIN_CACHE_PREFIX = 'campus_admin_cache_v1:';
const ADMIN_CACHE_MAX_AGE = 24 * 60 * 60 * 1000;
function readAdminCache(key) {
  try {
    const raw = localStorage.getItem(ADMIN_CACHE_PREFIX + key);
    if (!raw) return null;
    const item = JSON.parse(raw);
    if (!item || Date.now() - item.savedAt > ADMIN_CACHE_MAX_AGE) {
      localStorage.removeItem(ADMIN_CACHE_PREFIX + key);
      return null;
    }
    return item.value;
  } catch { return null; }
}
function writeAdminCache(key, value) {
  try {
    localStorage.setItem(ADMIN_CACHE_PREFIX + key, JSON.stringify({ savedAt: Date.now(), value }));
  } catch {}
}
async function loadAdminCached(key, setter, loader) {
  const cached = readAdminCache(key);
  if (cached !== null) setter(cached);
  const fresh = await loader();
  setter(fresh);
  writeAdminCache(key, fresh);
  return fresh;
}
function clearAdminCache() {
  try {
    Object.keys(localStorage).filter((key) => key.startsWith(ADMIN_CACHE_PREFIX)).forEach((key) => localStorage.removeItem(key));
  } catch {}
}

function parseMessageMedia(value) {
  if (!value) return [];
  if (Array.isArray(value)) return value;
  if (typeof value === 'object') return [value];
  try {
    const parsed = JSON.parse(value);
    return Array.isArray(parsed) ? parsed : parsed && typeof parsed === 'object' ? [parsed] : [];
  } catch {
    return /^https?:\/\//.test(String(value)) ? [{ type: 'image', url: String(value) }] : [];
  }
}

const PROFILE_HISTORY_LABELS = {
  username:'用户名', nickname:'昵称', avatar:'头像', bio:'个性签名', real_name:'真实姓名',
  class_name:'班级', address:'住址', email:'邮箱', wechat:'微信', qq:'QQ', phone:'手机号',
  profile_gender:'性别', douyin_id:'抖音号', kuaishou_id:'快手号', bilibili_id:'哔哩哔哩号',
  xiaohongshu_id:'小红书号', weibo_id:'微博号', department:'学部', grade:'入学年份',
  profile_public:'主页公开', show_real_name:'公开真实姓名', show_class_name:'公开班级',
  show_address:'公开住址', show_email:'公开邮箱', show_wechat:'公开微信', show_qq:'公开QQ',
  show_phone:'公开手机号', show_uid:'公开UID'
};

export default function Admin() {
  const { user, login: loginUser } = useAuth();
  const [loggedIn, setLoggedIn] = useState(() => sessionStorage.getItem('admin_disabled') !== '1' && (user?.role === 'admin' || user?.role === 'super'));
  const [role, setRole] = useState(sessionStorage.getItem('admin_role') || user?.role || '');
  const isSuper = role === 'super';
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');

  useEffect(() => {
    if (!user) { setLoggedIn(false); return; }
    if (user.role === 'admin' || user.role === 'super') {
      setLoggedIn(sessionStorage.getItem('admin_disabled') !== '1');
    } else {
      setLoggedIn(false);
    }
  }, [user]);
  const [posts, setPosts] = useState([]);
  const [filter, setFilter] = useState('pending');
  const [loading, setLoading] = useState(false);
  const [modalImg, setModalImg] = useState(null);
  const [tab, setTab] = useState('posts');
  const [stats, setStats] = useState(null);
  const [reports, setReports] = useState([]);
  const [users, setUsers] = useState([]);
  const [userSearch, setUserSearch] = useState('');
  const [identities, setIdentities] = useState([]);
  const [idRevealed, setIdRevealed] = useState({}); // 按 uid 记录是否展开明文身份证
  const [bans, setBans] = useState([]);
  const [alerts, setAlerts] = useState([]);
  const [detail, setDetail] = useState(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [coinStats, setCoinStats] = useState(null);
  const [coinForm, setCoinForm] = useState({ uid: '', amount: '', reason: '' });
  const [coinBusy, setCoinBusy] = useState(false);
  const [userDetail, setUserDetail] = useState(null);
  const [userDetailTab, setUserDetailTab] = useState('overview');
  const [userDetailLoading, setUserDetailLoading] = useState(false);
  const userDetailRequestRef = useRef(0);
  const [userProfileHistory, setUserProfileHistory] = useState([]);
  const [profileHistoryLoading, setProfileHistoryLoading] = useState(false);
  const [notifyContent, setNotifyContent] = useState('');
  const [announcementTitle, setAnnouncementTitle] = useState('');
  const [announcements, setAnnouncements] = useState([]);
  const [notifyAll, setNotifyAll] = useState(true);
  const [notifyUids, setNotifyUids] = useState('');
  const [notifyResult, setNotifyResult] = useState('');
  const [notifySending, setNotifySending] = useState(false);
  const [msgTarget, setMsgTarget] = useState(null);
  const [msgConvs, setMsgConvs] = useState([]);
  const [msgPeer, setMsgPeer] = useState(null);
  const [msgList, setMsgList] = useState([]);
  const [msgLoading, setMsgLoading] = useState(false);
  // 超管私信查看：按用户 -> 会话对象 -> 消息内容逐级查看
  const [chatUsers, setChatUsers] = useState([]);
  const [chatUserSearch, setChatUserSearch] = useState('');
  const [chatSelectedUid, setChatSelectedUid] = useState('');
  const [chatPeers, setChatPeers] = useState([]);
  const [chatPeerUid, setChatPeerUid] = useState('');
  const [chatPeerMessages, setChatPeerMessages] = useState([]);
  const [chatPeerLoading, setChatPeerLoading] = useState(false);
  // 超管活动发布
  const [activityForm, setActivityForm] = useState({ title: '', startAt: '', location: '', description: '', signupRequired: true, signupDeadline: '', signupRequirementsText: '' });
  const [activityBusy, setActivityBusy] = useState(false);
  const [activityImage, setActivityImage] = useState('');
  const [activityPosts, setActivityPosts] = useState([]);
  const [activitySignups, setActivitySignups] = useState(null);
  const [activitySignupsTitle, setActivitySignupsTitle] = useState('');
  // 申请处理
  const [applications, setApplications] = useState([]);
  const [appFilter, setAppFilter] = useState('pending');
  const [appLoading, setAppLoading] = useState(false);
  const [editingApp, setEditingApp] = useState(null); // 当前正在编辑资料的申请
  const [editForm, setEditForm] = useState({});
  const [editGrade, setEditGrade] = useState('');
  const [editTag, setEditTag] = useState('');
  const [editSaving, setEditSaving] = useState(false);
  const [appNote, setAppNote] = useState('');

  // 举报状态筛选
  const [reportStatus, setReportStatus] = useState('pending');
  // 板块管理
  const [categories, setCategories] = useState([]);
  const [catForm, setCatForm] = useState({ name: '', icon: '📝', sort_order: 0, is_activity: false });
  // 操作记录
  const [logs, setLogs] = useState([]);
  // 注销审批
  const [deletionRequests, setDeletionRequests] = useState([]);
  const [delFilter, setDelFilter] = useState('pending');
  // 帖子访问数据
  const [analytics, setAnalytics] = useState(null);
  const [analyticsLoading, setAnalyticsLoading] = useState(false);
  // 超管修改 UID / 用户名 / 标签
  const [userEdit, setUserEdit] = useState({ uid: null, newUid: '', username: '', custom_tag: '', tag_color: '', reason: '' });
  // 超级通知
  const [notifyImage, setNotifyImage] = useState('');
  const [notifyBadge, setNotifyBadge] = useState('');
  const [notifyBadgeColor, setNotifyBadgeColor] = useState('#ff3b30');
  // 表情包库审核
  const [stickerPacks, setStickerPacks] = useState([]);
  const [stickerFilter, setStickerFilter] = useState('pending');
  const [stickerLoading, setStickerLoading] = useState(false);
  // 鹏币提现审核
  const [withdrawals, setWithdrawals] = useState([]);
  const [voucher, setVoucher] = useState(null);
  const [withdrawFilter, setWithdrawFilter] = useState('pending');
  // 群聊管理
  const [adminGroups, setAdminGroups] = useState([]);
  const [groupSearch, setGroupSearch] = useState('');
  const [groupDetail, setGroupDetail] = useState(null);
  const [groupDetailLoading, setGroupDetailLoading] = useState(false);
  const [groupSaving, setGroupSaving] = useState(false);
  const [groupEdit, setGroupEdit] = useState({ name: '', uid: '', avatar: '', joinApproval: false, ownerUid: '' });
  const [groupAvatarBusy, setGroupAvatarBusy] = useState(false);
  const [userAvatarBusy, setUserAvatarBusy] = useState(false);
  const load = async () => {
    if (tab === 'posts') {
      setLoading(true);
      try {
        await loadAdminCached(`posts:${filter}:${role}`, setPosts, async () => (await api.getAdminPosts(filter)).posts);
      } catch (e) {
        alert(e.message);
        api.adminLogout();
        setLoggedIn(false);
      } finally { setLoading(false); }
    } else if (tab === 'reports') {
      try { setReports(await api.getReports(reportStatus)); } catch (e) { alert(e.message); }
    } else if (tab === 'categories') {
      try { await loadAdminCached(`categories:${role}`, setCategories, () => api.getAdminCategories()); } catch (e) { alert(e.message); }
    } else if (tab === 'logs') {
      try { setLogs(await api.getAdminLogs()); } catch (e) { alert(e.message); }
    } else if (tab === 'deletion') {
      try { setDeletionRequests(await api.getDeletionRequests(delFilter)); } catch (e) { alert(e.message); }
    } else if (tab === 'users') {
      try { setUsers(await api.getUsers()); } catch (e) { alert(e.message); }
    } else if (tab === 'alerts') {
      try { setAlerts(await api.adminAlerts()); } catch (e) { alert(e.message); }
    } else if (tab === 'bans') {
      try { setBans(await api.adminBans()); } catch (e) { alert(e.message); }
    } else if (tab === 'identity') {
      try { setIdentities(await api.getIdentityList()); } catch (e) { alert(e.message); }
    } else if (tab === 'coins') {
      try { setCoinStats(await api.getAdminCoinStats()); } catch (e) { alert(e.message); }
    } else if (tab === 'applications') {
      setAppLoading(true);
      try { setApplications(await api.getAdminApplications(appFilter)); } catch (e) { alert(e.message); }
      finally { setAppLoading(false); }
    } else if (tab === 'stickers') {
      setStickerLoading(true);
      try { setStickerPacks(await api.adminGetStickerPacks(stickerFilter)); } catch (e) { alert(e.message); }
      finally { setStickerLoading(false); }
    } else if (tab === 'withdrawals') {
      try { setWithdrawals(await api.adminGetWithdrawals(withdrawFilter)); } catch (e) { alert(e.message); }
    } else if (tab === 'groups') {
      try { setAdminGroups(await api.adminGetGroups(groupSearch)); } catch (e) { alert(e.message); }
    } else if (tab === 'chatlogs') {
      try { setChatUsers(await api.getUsers()); } catch (e) { alert(e.message); }
    } else if (tab === 'notify') {
      try {
        await loadAdminCached(`announcements:${role}`, setAnnouncements, () => api.getAdminAnnouncements());
      } catch (e) { alert(e.message); }
    } else if (tab === 'activity') {
      try {
        await Promise.all([
          loadAdminCached(`categories:${role}`, setCategories, () => api.getAdminCategories()),
          loadAdminCached(`activity-posts:${role}`, setActivityPosts, async () => ((await api.getAdminPosts('all')).posts || []).filter((p) => p.category === '活动').slice(0, 20)),
        ]);
      } catch (e) { alert(e.message); }
    }
  };

  useEffect(() => {
    if (!loggedIn) return;
    api.adminWhoami().then((r) => {
      setRole(r.role);
      sessionStorage.setItem('admin_role', r.role);
    }).catch(() => {
      api.adminLogout();
      setLoggedIn(false);
    });
  }, [loggedIn]);

  useEffect(() => {
    if (loggedIn) {
      load();
      loadAdminCached(`stats:${role}`, setStats, () => api.getAdminStats()).catch(() => {});
    }
  }, [loggedIn, filter, tab, appFilter, reportStatus, delFilter, stickerFilter, withdrawFilter]);

  const login = async (e) => {
    e.preventDefault();
    try {
      await loginUser(email.trim(), password);
      const r = await api.adminWhoami();
      api.adminLogin();
      setRole(r.role);
      sessionStorage.setItem('admin_role', r.role);
      setTab('posts');
      setLoggedIn(true);
      setPassword('');
    } catch (err) {
      api.adminLogout();
      setLoggedIn(false);
      alert(err?.message || '邮箱/密码错误，或该账号没有管理员权限');
    }
  };

  const logout = () => { api.adminLogout(); clearAdminCache(); setLoggedIn(false); setEmail(''); setPassword(''); setRole(''); setTab('posts'); };

  useEffect(() => {
    if (loggedIn) api.getAdminCategories().then(setCategories).catch(() => {});
  }, [loggedIn]);

  // 审核时由管理员设置帖子板块
  const changePostCategory = async (post, category) => {
    if (!category || category === post.category) return;
    try {
      await api.setPostCategory(post.id, category);
      setDetail((d) => d ? { ...d, post: { ...d.post, category } } : d);
      setPosts((prev) => prev.map((p) => p.id === post.id ? { ...p, category } : p));
    } catch (e) { alert(e.message); }
  };

  const updateStatus = async (id, status) => {
    const input = status === 'rejected'
      ? await appPrompt('请填写驳回理由（用户会在通知与「我的帖子」中看到）', '')
      : await appPrompt('可填写审核备注（留空则不带理由，选填）', '');
    if (input === null) return;
    const note = input.trim();
    if (status === 'rejected' && !note) { alert('驳回必须填写处理理由'); return; }
    try {
      await api.updatePostStatus(id, status, note);
      setPosts((prev) => prev.filter((p) => p.id !== id));
      setDetail((d) => (d && d.post.id === id ? { ...d, post: { ...d.post, status, review_note: note || d.post.review_note } } : d));
    } catch (e) { alert(e.message); }
  };

  // 设置 / 取消热门帖（管理员与超管均可用）
  const toggleHot = async (post) => {
    try {
      const next = !post.is_hot;
      await api.setPostHot(post.id, next);
      setPosts((prev) => prev.map((p) => (p.id === post.id ? { ...p, is_hot: next } : p)));
      setDetail((d) => (d && d.post.id === post.id ? { ...d, post: { ...d.post, is_hot: next } } : d));
    } catch (e) { alert(e.message); }
  };

  // 超管置顶 / 取消置顶（多个置顶帖会在首页轮播位循环播放）
  const togglePin = async (post) => {
    try {
      const next = !post.is_pinned;
      await api.setPostPin(post.id, next);
      setPosts((prev) => prev.map((p) => (p.id === post.id ? { ...p, is_pinned: next } : p)));
      setDetail((d) => (d && d.post.id === post.id ? { ...d, post: { ...d.post, is_pinned: next } } : d));
    } catch (e) { alert(e.message); }
  };

  // 超管发放 / 收回鹏币
  const adjustCoins = async (uid, rawAmount, reason, sign = 1) => {
    const amount = Number(rawAmount);
    if (!uid) { alert('请输入用户 UID'); return; }
    if (!Number.isInteger(amount) || amount <= 0) { alert('请输入正整数数量'); return; }
    if (!reason.trim()) { alert('必须填写理由'); return; }
    setCoinBusy(true);
    try {
      const r = await api.adminAdjustCoins(uid.trim(), sign * amount, reason.trim());
      alert(`操作成功，${sign > 0 ? '发放' : '收回'} ${Math.abs(r.delta)} 鹏币，当前余额 ${r.coins}`);
      setCoinForm({ uid: '', amount: '', reason: '' });
      if (tab === 'coins') setCoinStats(await api.getAdminCoinStats());
      if (userDetail && userDetail.user.uid === uid.trim()) await openUserDetail(uid.trim());
    } catch (e) { alert(e.message); }
    finally { setCoinBusy(false); }
  };
  const deleteCommentAdmin = async (cid) => {
    if (!await appConfirm('确定删除该评论吗？')) return;
    try {
      await api.adminDeleteComment(cid);
      setDetail((d) => (d ? {
        ...d,
        comments: (d.comments || []).filter((c) => c.id !== cid && c.parent_id !== cid),
        stats: { ...d.stats, comments: Math.max(0, d.stats.comments - 1) },
      } : d));
    } catch (e) { alert(e.message); }
  };

  // 超管在用户详情中删除该用户的任意评论
  const deleteUserComment = async (cid) => {
    if (!await appConfirm('确定删除该评论吗？')) return;
    try {
      await api.adminDeleteComment(cid);
      setUserDetail((d) => (d ? { ...d, comments: (d.comments || []).filter((c) => c.id !== cid) } : d));
    } catch (e) { alert(e.message); }
  };

  const openDetail = async (id) => {
    setDetailLoading(true);
    try {
      const data = await api.getPostAdmin(id);
      setDetail(data);
    } catch (e) { alert(e.message); }
    finally { setDetailLoading(false); }
  };

  const forceDelete = async (id) => {
    const input = await appPrompt('请填写删除理由（用户会在通知中看到）', '违反社区规范');
    if (input === null) return;
    const reason = input.trim() || '违反社区规范';
    const rawPenalty = await appPrompt('设置本次删除扣除的信誉分（0-100，输入 0 表示不扣分）', '10');
    if (rawPenalty === null) return;
    const penaltyPoints = Number(rawPenalty);
    if (!Number.isInteger(penaltyPoints) || penaltyPoints < 0 || penaltyPoints > 100) { alert('信誉分扣除数量必须是 0-100 的整数'); return; }
    if (!await appConfirm(`确定强制删除该帖子？本次将扣除作者 ${penaltyPoints} 点信誉分。此操作不可恢复。`)) return;
    try {
      await api.adminDeletePost(id, reason, penaltyPoints);
      setDetail(null);
      await load();
      api.getAdminStats().then(setStats).catch(() => {});
    } catch (e) { alert(e.message); }
  };

  const delUser = async (id) => {
    const reason = await appPrompt('删除该用户需要填写理由（不可恢复）');
    if (reason === null) return;
    if (!reason.trim()) { alert('必须填写删除理由'); return; }
    if (!await appConfirm('确定删除该用户？此操作不可恢复。')) return;
    try { await api.deleteUser(id, reason.trim()); setUsers((prev) => prev.filter((u) => u.uid !== id)); }
    catch (e) { alert(e.message); }
  };

  const setUserRole = async (id, role) => {
    const input = await appPrompt(`请输入将用户身份调整为「${role}」的理由`);
    if (input === null) return;
    const reason = input.trim();
    if (!reason) { alert('必须填写理由'); return; }
    try {
      await api.updateUserRole(id, role, reason);
      setUsers((prev) => prev.map((u) => u.uid === id ? { ...u, role } : u));
    }
    catch (e) { alert(e.message); }
  };

  const banUser = async (uid) => {
    const input = await appPrompt('请输入封禁原因', '违反社区规范');
    if (input === null) return;
    const reason = input.trim() || '违反社区规范';
    try {
      await api.adminBanUser(uid, reason);
      await load();
    } catch (e) { alert(e.message); }
  };

  const unbanUser = async (uid) => {
    const input = await appPrompt('请输入解封理由');
    if (input === null) return;
    const reason = input.trim();
    if (!reason) { alert('必须填写解封理由'); return; }
    try {
      await api.adminUnbanUser(uid, reason);
      await load();
    } catch (e) { alert(e.message); }
  };

  const copyText = async (text) => {
    const copied = await copyToClipboard(text);
    alert(copied ? '已复制到剪贴板' : '复制失败，请检查应用的剪贴板权限后重试。');
  };

  // 超管一键复制用户全部信息
  const copyUserInfo = (d) => {
    const u = d.user;
    const text = [
      `UID：${u.uid}`,
      `用户名：@${u.username}`,
      `昵称：${u.nickname || '—'}`,
      `登录密码：${d.user.password_configured ? '已设置（不可查看原文）' : '未设置'}`,
      `支付密码：${d.user.pay_password_configured ? '已设置（不可查看原文）' : '未设置'}`,
      `提现绑定邮箱：${u.bound_email || '未绑定'}`,
      `角色：${u.role === 'super' ? '超级管理员' : u.role === 'admin' ? '管理员' : '普通用户'}`,
      `信誉分：${u.reputation ?? '—'}`,
      `封禁状态：${u.banned ? `已封禁（${u.banned_reason || '无原因'}）` : '正常'}`,
      `注册时间：${u.created_at || '—'}`,
      `真实姓名：${u.real_name || '—'}`,
      `班级：${u.class_name || '—'}`,
      `定位反查地址：${u.location_address || '暂无定位或反查失败'}`,
      `邮箱：${u.email || '—'}`,
      `微信：${u.wechat || '—'}`,
      `QQ：${u.qq || '—'}`,
      `手机号：${u.phone || '—'}`,
      `个性签名：${u.bio || '—'}`,
      `入学年份：${u.grade != null ? `${u.grade}级` : '—'}`,
      `身份标签：${u.tag === 'graduate' ? '毕业生' : u.tag === 'student' ? '在校生' : '—'}`,
      `经纬度：${u.latitude ?? '—'}, ${u.longitude ?? '—'}`,
      `定位历史：${(u.location_history || []).map((p) => `${p.captured_at || '时间未知'} ${p.address || '地址未记录'} 纬度${p.latitude} 经度${p.longitude}`).join('；') || '暂无'}`,
      `帖子数：${d.posts.length}`,
    ].join('\n');
    copyText(text);
  };
  const openUserDetail = async (uid) => {
    // 每次打开都先清空上一个用户，避免旧详情闪现；请求序号阻止快速切换时旧请求覆盖新用户。
    const requestId = ++userDetailRequestRef.current;
    setUserDetailTab('overview');
    setUserDetail(null);
    setUserProfileHistory([]);
    setUserEdit({});
    setProfileHistoryLoading(true);
    setUserDetailLoading(true);
    try {
      const d = await api.getUserDetail(uid);
      if (requestId !== userDetailRequestRef.current) return;
      setUserDetail(d);
      setUserEdit({
        uid: d.user.uid,
        newUid: d.user.uid || '',
        username: d.user.username || '',
        custom_tag: d.user.custom_tag || '',
        tag_color: d.user.tag_color || '#ff3b30',
        department: d.user.department || '',
        grade: d.user.grade != null ? String(d.user.grade) : '',
        nickname: d.user.nickname || '',
        avatar: d.user.avatar || '',
        real_name: d.user.real_name || '',
        class_name: d.user.class_name || '',
        email: d.user.email || '',
        wechat: d.user.wechat || '',
        qq: d.user.qq || '',
        phone: d.user.phone || '',
        bio: d.user.bio || '',
        editReason: '',
        coinAmount: '',
        coinReason: '',
      });
      setUserDetailLoading(false);

      // 资料历史不阻塞主详情显示，避免超管详情长时间卡在旧弹窗或加载层。
      api.getUserProfileHistory(uid)
        .then((history) => {
          if (requestId === userDetailRequestRef.current) setUserProfileHistory(history || []);
        })
        .catch((historyError) => {
          if (requestId === userDetailRequestRef.current) {
            setUserProfileHistory([]);
            alert(`资料历史加载失败：${historyError.message}`);
          }
        })
        .finally(() => {
          if (requestId === userDetailRequestRef.current) setProfileHistoryLoading(false);
        });
    } catch (e) {
      if (requestId === userDetailRequestRef.current) {
        setUserDetail(null);
        setProfileHistoryLoading(false);
        alert(e.message);
      }
    } finally {
      if (requestId === userDetailRequestRef.current) setUserDetailLoading(false);
    }
  };
  const closeUserDetail = () => {
    userDetailRequestRef.current += 1;
    setUserDetail(null);
    setUserDetailLoading(false);
    setProfileHistoryLoading(false);
  };

  const restoreReputation = async (uid, current) => {
    const input = await appPrompt('请输入要恢复的信誉分（满分 100）', '100');
    if (input === null) return;
    const reason = await appPrompt('请输入修改信誉分的理由');
    if (reason === null) return;
    if (!reason.trim()) { alert('必须填写理由'); return; }
    const value = Number(input);
    if (!Number.isFinite(value)) { alert('请输入有效数字'); return; }
    try {
      const r = await api.restoreReputation(uid, value, reason.trim());
      alert(`已恢复该用户信誉分为 ${r.reputation}${r.unbanned ? '，并已自动解封' : ''}`);
      await load();
      if (userDetail && userDetail.user.uid === uid) await openUserDetail(uid);
    } catch (e) { alert(e.message); }
  };

  const resetUserCredential = async (type) => {
    const isLogin = type === 'login';
    const label = isLogin ? '登录密码' : '支付密码';
    const value = await appPrompt(isLogin ? '请输入新的登录密码（8–128 位）' : '请输入新的支付密码（6 位数字）');
    if (value === null) return;
    if (isLogin ? (value.length < 8 || value.length > 128) : !/^\d{6}$/.test(value)) {
      alert(isLogin ? '登录密码长度需为 8–128 位' : '支付密码必须为 6 位数字');
      return;
    }
    const reason = await appPrompt(`请输入重置${label}的原因`);
    if (reason === null) return;
    if (!reason.trim()) { alert('必须填写操作原因'); return; }
    if (!confirm(`确定重置该用户的${label}吗？旧密码将立即失效。`)) return;
    try {
      const result = await api.adminResetCredential(userDetail.user.uid, type, value, reason.trim());
      alert(result.message || `${label}已重置`);
      await openUserDetail(userDetail.user.uid);
    } catch (e) { alert(e.message); }
  };

  const openMessages = async (u) => {
    setMsgTarget(u);
    setMsgPeer(null);
    setMsgList([]);
    setMsgConvs([]);
    try { setMsgConvs(await api.adminConversations(u.uid)); }
    catch (e) { alert(e.message); }
  };

  const openPeer = async (peerUid) => {
    if (!msgTarget) return;
    setMsgPeer(peerUid);
    setMsgLoading(true);
    try { setMsgList(await api.adminMessages(msgTarget.uid, peerUid)); }
    catch (e) { alert(e.message); }
    finally { setMsgLoading(false); }
  };

  const openGroupDetail = async (g) => {
    setGroupDetailLoading(true);
    setGroupDetail(null);
    try {
      const data = await api.adminGetGroup(g.id);
      setGroupDetail(data);
      setGroupEdit({
        name: data.group.name || '',
        uid: data.group.uid || '',
        avatar: data.group.avatar || '',
        joinApproval: !!data.group.join_approval,
        ownerUid: data.group.owner_uid || '',
      });
    } catch (e) { alert(e.message); }
    finally { setGroupDetailLoading(false); }
  };

  const saveGroup = async () => {
    if (!groupDetail) return;
    setGroupSaving(true);
    try {
      await api.adminUpdateGroup(groupDetail.group.id, {
        name: groupEdit.name.trim(),
        uid: groupEdit.uid.trim(),
        avatar: groupEdit.avatar.trim(),
        joinApproval: !!groupEdit.joinApproval,
        ownerUid: groupEdit.ownerUid.trim(),
      });
      alert('群聊信息已更新');
      const data = await api.adminGetGroup(groupDetail.group.id);
      setGroupDetail(data);
      setGroupEdit({
        name: data.group.name || '',
        uid: data.group.uid || '',
        avatar: data.group.avatar || '',
        joinApproval: !!data.group.join_approval,
        ownerUid: data.group.owner_uid || '',
      });
      setAdminGroups(await api.adminGetGroups(groupSearch));
    } catch (e) { alert(e.message); }
    finally { setGroupSaving(false); }
  };

  const uploadGroupAvatar = async (file) => {
    if (!file) return;
    setGroupAvatarBusy(true);
    try {
      const up = await api.uploadMedia([file]);
      const item = up.files?.[0];
      if (!item) throw new Error('上传失败');
      setGroupEdit((prev) => ({ ...prev, avatar: item.url }));
    } catch (e) { alert(e.message); }
    finally { setGroupAvatarBusy(false); }
  };

  const uploadUserAvatar = async (file) => {
    if (!file) return;
    setUserAvatarBusy(true);
    try {
      const up = await api.uploadMedia([file]);
      const item = up.files?.[0];
      if (!item) throw new Error('上传失败');
      setUserEdit((prev) => ({ ...prev, avatar: item.url }));
    } catch (e) { alert(e.message); }
    finally { setUserAvatarBusy(false); }
  };

  const selectChatUser = async (uid) => {
    setChatSelectedUid(uid);
    setChatPeerUid('');
    setChatPeerMessages([]);
    setChatPeers([]);
    if (!uid) return;
    try { setChatPeers(await api.adminConversations(uid)); }
    catch (err) { alert(err.message); }
  };

  const selectChatPeer = async (peerUid) => {
    setChatPeerUid(peerUid);
    setChatPeerMessages([]);
    if (!peerUid || !chatSelectedUid) return;
    setChatPeerLoading(true);
    try { setChatPeerMessages(await api.adminMessages(chatSelectedUid, peerUid)); }
    catch (err) { alert(err.message); }
    finally { setChatPeerLoading(false); }
  };

  const uploadActivityImage = async (file) => { if (!file) return; setActivityBusy(true); try { const up = await api.uploadAdminImage(file); setActivityImage(up.url); } catch (err) { alert(err.message); } finally { setActivityBusy(false); } };

  const publishActivity = async (e) => {
    e.preventDefault();
    if (!activityForm.title.trim()) { alert('请填写活动标题'); return; }
    if (!activityForm.description.trim()) { alert('请填写活动介绍'); return; }
    if (activityForm.signupRequired && !activityForm.signupDeadline) { alert('开启报名后，请设置报名截止时间'); return; }
    setActivityBusy(true);
    try {
      const signupRequirements = activityForm.signupRequirementsText.split(/[，,\n]/).map(v => v.trim()).filter(Boolean);
      const result = await api.createAdminActivity({ ...activityForm, signupRequirements, image: activityImage || null });
      alert('活动已发布，活动编号：' + result.id);
      setActivityForm({ title: '', startAt: '', location: '', description: '', signupRequired: true, signupDeadline: '', signupRequirementsText: '' });
      setActivityImage('');
      const data = await api.getAdminPosts('all');
      setActivityPosts((data.posts || []).filter((p) => p.category === '活动').slice(0, 20));
    } catch (err) { alert(err.message); }
    finally { setActivityBusy(false); }
  };

  const markAlertsRead = async () => {
    try {
      await api.adminReadAlerts();
      setAlerts((prev) => prev.map((a) => ({ ...a, read: true })));
    } catch (e) { alert(e.message); }
  };

  const sendNotify = async (e) => {
    e.preventDefault();
    if (!announcementTitle.trim() || !notifyContent.trim()) { alert('请填写公告标题和内容'); return; }
    setNotifySending(true);
    try {
      await api.createAnnouncement({ title: announcementTitle.trim(), content: notifyContent.trim(), image: notifyImage || null });
      setNotifyResult('公告已发布，首页将循环展示，并在用户首次看到时弹窗一次。');
      setAnnouncementTitle('');
      setNotifyContent('');
      setNotifyImage('');
      setAnnouncements(await api.getAdminAnnouncements());
    } catch (err) { alert(err.message); }
    finally { setNotifySending(false); }
  };
  const handleReport = async (id, status) => {
    const labels = { resolved: '已处理', valid: '举报有效', invalid: '举报无效', ignored: '已忽略' };
    const input = await appPrompt(`请填写处理理由（${labels[status] || status}，举报人可见；忽略可留空）`, '');
    if (input === null) return;
    const note = input.trim();
    if (status !== 'ignored' && !note) { alert('请填写处理理由'); return; }
    try {
      await api.updateReport(id, status, note);
      setReports((prev) => prev.filter((r) => r.id !== id));
    } catch (e) { alert(e.message); }
  };

  // ---------- 板块管理 ----------
  const addCategory = async (e) => {
    e.preventDefault();
    if (!catForm.name.trim()) { alert('请输入板块名称'); return; }
    try {
      await api.createCategory(catForm);
      setCatForm({ name: '', icon: '📝', sort_order: 0, is_activity: false });
      await load();
    } catch (err) { alert(err.message); }
  };

  const renameCategory = async (c) => {
    const name = await appPrompt('新的板块名称', c.name);
    if (name === null) return;
    const icon = await appPrompt('板块图标（emoji）', c.icon);
    if (icon === null) return;
    try {
      await api.updateCategory(c.id, { name: name.trim(), icon: icon.trim() || '📝' });
      await load();
    } catch (err) { alert(err.message); }
  };

  const moveCategory = async (c, dir) => {
    const idx = categories.findIndex((x) => x.id === c.id);
    const swapIdx = idx + dir;
    if (idx < 0 || swapIdx < 0 || swapIdx >= categories.length) return;
    const next = [...categories];
    [next[idx], next[swapIdx]] = [next[swapIdx], next[idx]];
    try {
      await Promise.all(next.map((cat, i) => api.updateCategory(cat.id, { sort_order: (i + 1) * 10 })));
      setCategories(await api.getAdminCategories());
    } catch (e) { alert(e.message); }
  };

  const removeCategory = async (c) => {
    if (!await appConfirm(`确定删除板块「${c.name}」？该板块下 ${c.post_count} 篇帖子将迁移到其他板块，此操作不可恢复。`)) return;
    try {
      const r = await api.deleteCategory(c.id);
      alert(`板块已删除，帖子已迁移至「${r.moved_to}」`);
      await load();
    } catch (err) { alert(err.message); }
  };

  // ---------- 注销审批 ----------
  const handleDeletion = async (r, status) => {
    const input = await appPrompt(
      status === 'approved'
        ? '确认同意注销？该用户账号及关联数据将被永久删除。可填写备注（仅记录在操作日志）'
        : '请填写驳回理由（用户会在通知中看到）',
      ''
    );
    if (input === null) return;
    const note = input.trim();
    if (status === 'rejected' && !note) { alert('驳回必须填写理由'); return; }
    if (status === 'approved' && !await appConfirm(`确定永久删除用户 @${r.username} 的账号？`)) return;
    try {
      await api.updateDeletionRequest(r.id, status, note);
      alert(status === 'approved' ? '已同意注销并删除账号' : '已驳回注销申请');
      await load();
    } catch (e) { alert(e.message); }
  };

  // ---------- 帖子访问数据 ----------
  const openAnalytics = async (id) => {
    setAnalyticsLoading(true);
    try { setAnalytics(await api.getPostAnalytics(id)); }
    catch (e) { alert(e.message); }
    finally { setAnalyticsLoading(false); }
  };

  // ---------- 超管 UID / 用户名 / 标签 ----------
  const saveUid = async () => {
    if (!userDetail) return;
    const oldUid = userDetail.user.uid;
    const newUid = String(userEdit.newUid || '').trim();
    if (!/^[A-Za-z0-9]{6,20}$/.test(newUid)) { alert('新 UID 需为 6-20 位字母或数字'); return; }
    if (newUid === oldUid) { alert('新 UID 与当前 UID 相同'); return; }
    const reason = await appPrompt('请输入修改 UID 的理由');
    if (reason === null) return;
    if (!reason.trim()) { alert('必须填写理由'); return; }
    if (!await appConfirm(`确定将 UID ${oldUid} 修改为 ${newUid}？旧 UID 将不能再次使用。`)) return;
    try {
      const r = await api.updateUid(oldUid, newUid, reason.trim());
      await load();
      await openUserDetail(r.uid);
      alert('UID 已修改，相关数据已同步，用户已收到通知');
    } catch (e) { alert(e.message); }
  };

  const saveUsername = async () => {
    if (!userDetail) return;
    const reason = await appPrompt('请输入修改用户名的理由');
    if (reason === null) return;
    if (!reason.trim()) { alert('必须填写理由'); return; }
    if (!await appConfirm('确定修改该用户的用户名？用户会收到系统通知。')) return;
    try {
      const r = await api.updateUsername(userDetail.user.uid, userEdit.username.trim(), reason.trim());
      setUserDetail((d) => ({ ...d, user: { ...d.user, username: r.username } }));
      alert('用户名已修改，用户已收到通知');
      await load();
    } catch (e) { alert(e.message); }
  };

  const saveUserTags = async () => {
    if (!userDetail) return;
    const reason = await appPrompt('请输入修改标签的理由');
    if (reason === null) return;
    if (!reason.trim()) { alert('必须填写理由'); return; }
    try {
      const r = await api.updateUserTags(userDetail.user.uid, userEdit.custom_tag, userEdit.tag_color, reason.trim());
      setUserDetail((d) => ({ ...d, user: { ...d.user, custom_tag: r.custom_tag, tag_color: r.tag_color } }));
      await load();
      alert('标签已更新，用户已收到通知');
    } catch (e) { alert(e.message); }
  };

  // 超管编辑用户个人资料（必须填写理由，用户会收到通知）
  const saveAdminProfile = async () => {
    if (!userDetail) return;
    const reason = await appPrompt('请输入修改该用户个人资料的理由');
    if (reason === null) return;
    if (!reason.trim()) { alert('必须填写理由'); return; }
    try {
      await api.adminUpdateUserProfile(userDetail.user.uid, {
        nickname: userEdit.nickname,
        avatar: userEdit.avatar || '',
        real_name: userEdit.real_name,
        class_name: userEdit.class_name,
        email: userEdit.email,
        wechat: userEdit.wechat,
        qq: userEdit.qq,
        phone: userEdit.phone,
        bio: userEdit.bio,
        reason: reason.trim(),
      });
      await openUserDetail(userDetail.user.uid);
      await load();
      alert('个人资料已保存，用户已收到通知');
    } catch (e) { alert(e.message); }
  };

  // 超管确认学部与入学年份（小学部满 6 年、初中部满 3 年自动获得毕业生称号）
  const saveUserGrade = async () => {
    if (!userDetail) return;
    if (!userEdit.department) { alert('请先选择学部'); return; }
    if (!userEdit.grade) { alert('请输入入学年份'); return; }
    const reason = await appPrompt('请填写确认学部与入学年份的理由');
    if (reason === null) return;
    if (!reason.trim()) { alert('必须填写理由'); return; }
    try {
      await api.adminUpdateUserProfile(userDetail.user.uid, {
        department: userEdit.department,
        grade: Number(userEdit.grade),
        reason: reason.trim(),
      });
      await openUserDetail(userDetail.user.uid);
      await load();
      alert('学部与入学年份已确认，毕业生称号将按规则自动判定');
    } catch (e) { alert(e.message); }
  };

  // ---------- 超级通知图片 ----------
  const onNotifyImage = async (e) => {
    const file = e.target.files[0];
    if (!file) return;
    try {
      const r = await api.uploadAdminImage(file);
      setNotifyImage(r.url);
    } catch (err) { alert(err.message); }
  };

  // 打开申请者资料编辑
  const openEditApplicant = (app) => {
    setEditingApp(app);
    setEditForm({
      nickname: app.nickname || '',
      real_name: app.real_name || '',
      class_name: app.class_name || '',
      email: app.email || '',
      wechat: app.wechat || '',
      qq: app.qq || '',
      phone: app.phone || '',
      bio: app.bio || '',
    });
    setEditGrade(app.grade != null ? String(app.grade) : '');
    setEditTag(app.tag || '');
    setAppNote(app.admin_note || '');
  };

  const saveApplicantProfile = async () => {
    if (!editingApp) return;
    const reason = await appPrompt('请输入修改申请人资料的理由');
    if (reason === null) return;
    if (!reason.trim()) { alert('必须填写理由'); return; }
    setEditSaving(true);
    try {
      const payload = { ...editForm, reason: reason.trim() };
      if (editGrade.trim() !== '') payload.grade = Number(editGrade);
      else payload.grade = null;
      if (editTag) payload.tag = editTag;
      await api.adminUpdateUserProfile(editingApp.uid, payload);
      alert('资料已更新');
      // 刷新列表
      const list = await api.getAdminApplications(appFilter);
      setApplications(list);
      const updated = list.find((a) => a.id === editingApp.id);
      if (updated) setEditingApp(updated);
    } catch (e) { alert(e.message); }
    finally { setEditSaving(false); }
  };

  const processApplication = async (app, status) => {
    try {
      await api.updateApplication(app.id, { status, admin_note: appNote });
      alert(status === 'approved' ? '已通过申请' : '已驳回申请');
      setEditingApp(null);
      load();
    } catch (e) { alert(e.message); }
  };

  // 表情包库审核：通过后上架可被下载，拒绝需填写理由（用户会收到通知）
  const reviewWithdrawal = async (row, status) => {
    const label = status === 'paid' ? '打款备注（可选，如微信转账单号）' : '拒绝理由（用户可见，可选）';
    const input = await appPrompt(label, '');
    if (input === null) return;
    try {
      await api.adminUpdateWithdrawal(row.id, status, input.trim());
      alert(status === 'paid' ? '已标记为已打款' : '已拒绝并退回鹏币');
      setWithdrawals(await api.adminGetWithdrawals(withdrawFilter));
    } catch (e) { alert(e.message); }
  };

  const reviewStickerPack = async (pack, status) => {
    let note = '';
    if (status === 'rejected') {
      const input = await appPrompt(`请填写拒绝理由（用户可见）`, '');
      if (input === null) return;
      note = input.trim();
      if (!note) { alert('拒绝时需要填写理由'); return; }
    } else {
      const input = await appPrompt('审核备注（可选，用户可见）', '');
      if (input === null) return;
      note = input.trim();
    }
    try {
      await api.adminReviewStickerPack(pack.id, status, note);
      alert(status === 'approved' ? '已通过并上架' : '已拒绝');
      setStickerPacks(await api.adminGetStickerPacks(stickerFilter));
    } catch (e) { alert(e.message); }
  };

  const userQuery = userSearch.trim().toLowerCase();
  const filteredUsers = userQuery
    ? users.filter((u) =>
        (u.username || '').toLowerCase().includes(userQuery) ||
        (u.nickname || '').toLowerCase().includes(userQuery) ||
        (u.uid || '').toLowerCase().includes(userQuery))
    : users;

  if (!loggedIn) {
    return (
      <div className="page">
        <div className="container" style={{ maxWidth: 380, marginTop: 60 }}>
          <div className="detail-card">
            <h2 style={{ textAlign: 'center', marginBottom: 20 }}>🔐 管理员登录</h2>
            <form onSubmit={login}>
              <div className="form-group">
                <input type="email" className="form-input" placeholder="管理员邮箱" value={email} onChange={(e) => setEmail(e.target.value)} autoComplete="username" required autoFocus />
              </div>
              <div className="form-group">
                <input type="password" className="form-input" placeholder="该邮箱的登录密码" value={password} onChange={(e) => setPassword(e.target.value)} autoComplete="current-password" required />
              </div>
              <button type="submit" className="btn btn-primary btn-block">验证并登录</button>
            </form>
            <p style={{ fontSize: 12, color: 'var(--text-light)', textAlign: 'center', marginTop: 16 }}>管理员邮箱需通过 Supabase 验证；授权成功后自动进入管理后台。</p>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="page admin-page">
      <div className="container admin-container">
        <div className="admin-dashboard-head">
          <div><span className="page-eyebrow">CAMPUS WALL · CONTROL CENTER</span><h1 className="page-title" style={{ margin: 0 }}>管理后台{isSuper ? ' · 超级管理员' : ''}</h1><p>审核内容、处理反馈并维护校园社区。</p></div>
          <button className="btn btn-secondary admin-logout" onClick={logout}>退出登录</button>
        </div>

        {isSuper && stats && (
          <div className="admin-stat-cards">
            <div className="stat-card"><div className="stat-num">{stats.totalPosts}</div><div className="stat-label">总帖子</div></div>
            <div className="stat-card"><div className="stat-num" style={{ color: 'var(--warning)' }}>{stats.pendingPosts}</div><div className="stat-label">待审核</div></div>
            <div className="stat-card"><div className="stat-num" style={{ color: 'var(--success)' }}>{stats.approvedPosts}</div><div className="stat-label">已通过</div></div>
            <div className="stat-card"><div className="stat-num">{stats.totalUsers}</div><div className="stat-label">用户数</div></div>
            <div className="stat-card"><div className="stat-num">{stats.totalComments}</div><div className="stat-label">评论数</div></div>
            <div className="stat-card"><div className="stat-num" style={{ color: 'var(--danger)' }}>{stats.pendingReports}</div><div className="stat-label">待处理举报</div></div>
          </div>
        )}

        <div className="cat-tabs" style={{ paddingTop: 0 }}>
          {[
            { k: 'posts', l: '📝 帖子审核' },
            { k: 'reports', l: '🚩 举报处理' },
            { k: 'stickers', l: '🧩 表情包审核' },
            ...(isSuper ? [
              { k: 'applications', l: '📨 申请处理' },
              { k: 'deletion', l: '🗑️ 注销审批' },
              { k: 'users', l: '👥 用户管理' },
              { k: 'groups', l: '💬 群聊管理' },
              { k: 'chatlogs', l: '🔎 私信查看' },
              { k: 'identity', l: '🪪 实名信息' },
              { k: 'coins', l: '🪙 鹏币管理' },
              { k: 'withdrawals', l: '💸 提现审核' },
              { k: 'activity', l: '🎉 活动发布' },
              { k: 'categories', l: '🗂️ 板块管理' },
              { k: 'alerts', l: '🛡️ 安全告警' },
              { k: 'bans', l: '⛔ 封禁名单' },
              { k: 'notify', l: '📢 公告发布' },
              { k: 'logs', l: '📜 操作记录' },
            ] : []),
          ].map((t) => (
            <button key={t.k} className={`cat-tab ${tab === t.k ? 'active' : ''}`} onClick={() => setTab(t.k)}>{t.l}</button>
          ))}
        </div>

        {tab === 'posts' && (
          <>
            <div className="cat-tabs" style={{ paddingTop: 0 }}>
              {[{ k: 'pending', l: '⏳ 待复核（已公开）' }, { k: 'approved', l: '✅ 已复核' }, { k: 'rejected', l: '❌ 已拒绝' }, { k: 'all', l: '📋 全部' }].map((t) => (
                <button key={t.k} className={`cat-tab ${filter === t.k ? 'active' : ''}`} onClick={() => setFilter(t.k)}>{t.l}</button>
              ))}
            </div>
            {loading ? <div className="loading">加载中...</div> :
              posts.length === 0 ? (
                <div className="empty"><div className="empty-icon">📭</div><div>暂无帖子</div></div>
              ) : posts.map((p) => (
                <div className="admin-post" key={p.id}>
                  <div className="admin-post-head">
                    <span className={`post-cat cat-${p.category}`}>{p.category}</span>
                    {p.is_anonymous && <span className="anon-badge">匿名</span>}
                    <span className={`status-badge status-${p.admin_reviewed ? p.status : 'pending'}`}>{p.status === 'rejected' ? '已拒绝' : p.admin_reviewed ? '已复核' : '待复核 · 已公开'}</span>
                    {p.is_hot && <span className="status-badge status-approved">🔥 热门</span>}
                    {p.is_pinned && <span className="status-badge status-approved">📌 置顶</span>}
                    <span className="post-time">{p.created_at}</span>
                  </div>
                  <div style={{ fontSize: 12, color: 'var(--text-light)', marginBottom: 6 }}>@{p.nickname} · ❤️ {p.likes} · 👁️ {p.views}</div>
                  <div className="post-content">{p.content}</div>
                  {p.tags && p.tags.length > 0 && <div>{p.tags.map((t, i) => <span key={i} className="tag-chip">#{t}</span>)}</div>}
                  <MediaView media={p.media} images={p.images} small />
                  {p.review_note && (
                    <div style={{ marginTop: 8, fontSize: 12, color: 'var(--text-light)' }}>
                      <strong>处理理由：</strong>{p.review_note}
                    </div>
                  )}
                  <div className="admin-actions">
                    <button className="btn-secondary" onClick={() => openDetail(p.id)} disabled={detailLoading}>详情</button>
                    {p.status === 'approved' && (
                      <button className={p.is_hot ? 'btn-warning' : 'btn-secondary'} onClick={() => toggleHot(p)}>
                        {p.is_hot ? '取消热门' : '🔥 设为热门'}
                      </button>
                    )}
                    {p.status === 'approved' && isSuper && (
                      <button className={p.is_pinned ? 'btn-warning' : 'btn-secondary'} onClick={() => togglePin(p)}>
                        {p.is_pinned ? '取消置顶' : '📌 置顶'}
                      </button>
                    )}
                    <button className="btn-success" onClick={() => updateStatus(p.id, 'approved')}>通过</button>
                    <button className="btn-warning" onClick={() => updateStatus(p.id, 'rejected')}>拒绝</button>
                    <button className="btn-secondary" onClick={() => updateStatus(p.id, 'pending')}>重审</button>
                    {isSuper && <button className="btn-danger" onClick={() => forceDelete(p.id)}>强制删除</button>}
                  </div>
                </div>
              ))
            }
          </>
        )}

        {tab === 'stickers' && (
          <>
            <div className="cat-tabs" style={{ paddingTop: 0 }}>
              {[
                { k: 'pending', l: '⏳ 待复核（已上架）' },
                { k: 'approved', l: '✅ 已复核' },
                { k: 'rejected', l: '❌ 已拒绝' },
                { k: 'all', l: '📋 全部' },
              ].map((t) => (
                <button key={t.k} className={`cat-tab ${stickerFilter === t.k ? 'active' : ''}`} onClick={() => setStickerFilter(t.k)}>{t.l}</button>
              ))}
            </div>
            {stickerLoading ? <div className="loading">加载中...</div> :
              stickerPacks.length === 0 ? (
                <div className="empty"><div className="empty-icon">🧩</div><div>暂无表情包投稿</div></div>
              ) : stickerPacks.map((p) => (
                <div className="admin-post" key={p.id}>
                  <div className="admin-post-head">
                    <span style={{ fontWeight: 600 }}>{p.name}</span>
                    <span className={`status-badge status-${p.admin_reviewed ? p.status : 'pending'}`}>
                      {p.status === 'rejected' ? '已拒绝' : p.admin_reviewed ? '已复核 · 已上架' : '待复核 · 已上架'}
                    </span>
                    <span className="status-badge status-approved">🪙 {p.price > 0 ? p.price : '免费'}</span>
                    <span className="post-time">{p.created_at}</span>
                  </div>
                  <div className="post-time" style={{ marginBottom: 6 }}>
                    投稿人：{p.nickname} (@{p.username}) · UID: {p.uid} · {p.items.length} 张 · 已下载 {p.downloads}
                  </div>
                  <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', marginBottom: 8 }}>
                    {p.items.map((url, i) => (
                      <img
                        key={i}
                        src={url}
                        alt=""
                        style={{ width: 54, height: 54, objectFit: 'contain', borderRadius: 8, background: 'var(--bg)', cursor: 'pointer' }}
                        onClick={() => setModalImg(url)}
                      />
                    ))}
                  </div>
                  {p.review_note && (
                    <div style={{ marginBottom: 8, fontSize: 12, color: 'var(--text-light)' }}>
                      <strong>审核备注：</strong>{p.review_note}
                    </div>
                  )}
                  <div className="admin-actions">
                    <button className="btn-success" onClick={() => reviewStickerPack(p, 'approved')}>通过并上架</button>
                    <button className="btn-warning" onClick={() => reviewStickerPack(p, 'rejected')}>拒绝</button>
                    {p.admin_reviewed && p.status !== 'rejected' && (
                      <button className="btn-secondary" onClick={() => reviewStickerPack(p, 'pending')}>重新标记待复核</button>
                    )}
                  </div>
                </div>
              ))
            }
          </>
        )}

        {tab === 'reports' && (
          <>
            <div className="cat-tabs" style={{ paddingTop: 0 }}>
              {[
                { k: 'pending', l: '⏳ 待处理' },
                { k: 'resolved', l: '✅ 已处理' },
                { k: 'valid', l: '✔️ 有效' },
                { k: 'invalid', l: '✖️ 无效' },
                { k: 'ignored', l: '🙈 已忽略' },
                { k: 'all', l: '📋 全部' },
              ].map((t) => (
                <button key={t.k} className={`cat-tab ${reportStatus === t.k ? 'active' : ''}`} onClick={() => setReportStatus(t.k)}>{t.l}</button>
              ))}
            </div>
            {reports.length === 0 ? (
              <div className="empty"><div className="empty-icon">🚩</div><div>暂无举报</div></div>
            ) : reports.map((r) => (
              <div className="admin-post" key={r.id}>
                <div className="admin-post-head">
                  <span className={`status-badge status-${r.status}`}>
                    {{ pending: '待处理', resolved: '已处理', valid: '有效', invalid: '无效', ignored: '已忽略' }[r.status] || r.status}
                  </span>
                  <span className="post-time">{r.created_at}</span>
                </div>
                <div style={{ fontSize: 13, marginBottom: 8 }}>
                  <strong>举报原因：</strong>{r.reason}
                </div>
                {(r.reporter_nickname || r.reporter_username) && (
                  <div style={{ fontSize: 13, marginBottom: 8 }}>
                    <strong>举报人：</strong>{r.reporter_nickname || '—'}{r.reporter_username ? ` (@${r.reporter_username})` : ''}
                  </div>
                )}
                {r.reported_uid && (
                  <div style={{ fontSize: 13, marginBottom: 8 }}>
                    <strong>被举报用户 UID：</strong>{r.reported_uid}
                  </div>
                )}
                {r.post_content && (
                  <div style={{ fontSize: 13, color: 'var(--text-light)', background: 'var(--bg)', padding: 8, borderRadius: 8, marginBottom: 6 }}>
                    <strong>[{r.post_category}]</strong> {r.post_content}
                  </div>
                )}
                {r.comment_content && (
                  <div style={{ fontSize: 13, color: 'var(--text-light)', background: 'var(--bg)', padding: 8, borderRadius: 8, marginBottom: 6 }}>
                    <strong>被举报评论：</strong> {r.comment_content}
                  </div>
                )}
                {r.handled_at && (
                  <div style={{ fontSize: 12, color: 'var(--text-light)', background: 'var(--bg)', padding: 8, borderRadius: 8, marginBottom: 8 }}>
                    <div><strong>处理人：</strong>{r.handled_by || '—'}</div>
                    <div><strong>处理时间：</strong>{r.handled_at}</div>
                    <div><strong>处理理由：</strong>{r.handle_note || '—'}</div>
                  </div>
                )}
                {r.status === 'pending' && (
                  <div className="admin-actions">
                    <button className="btn-success" onClick={() => handleReport(r.id, 'resolved')}>标记已处理</button>
                    <button className="btn-success" onClick={() => handleReport(r.id, 'valid')}>判定有效</button>
                    <button className="btn-secondary" onClick={() => handleReport(r.id, 'invalid')}>判定无效</button>
                    <button className="btn-secondary" onClick={() => handleReport(r.id, 'ignored')}>忽略</button>
                    {r.post_id && isSuper && (
                      <button
                        className="btn-danger"
                        onClick={async () => {
                          const reason = await appPrompt('请填写删除理由（作者可见）', '举报核实违规');
                          if (reason === null) return;
                          const rawPenalty = await appPrompt('设置本次删除扣除的信誉分（0-100，输入 0 表示不扣分）', '10');
                          if (rawPenalty === null) return;
                          const penaltyPoints = Number(rawPenalty);
                          if (!Number.isInteger(penaltyPoints) || penaltyPoints < 0 || penaltyPoints > 100) { alert('信誉分扣除数量必须是 0-100 的整数'); return; }
                          if (!(await appConfirm(`确定删除该帖子？本次将扣除作者 ${penaltyPoints} 点信誉分。`))) return;
                          api.adminDeletePost(r.post_id, reason.trim() || '举报核实违规', penaltyPoints)
                            .then(() => handleReport(r.id, 'resolved'))
                            .catch((e) => alert(e.message));
                        }}
                      >删除帖子</button>
                    )}
                  </div>
                )}
              </div>
            ))}
          </>
        )}

        {isSuper && tab === 'applications' && (
          <>
            <div className="cat-tabs" style={{ paddingTop: 0 }}>
              {[{ k: 'pending', l: '⏳ 待处理' }, { k: 'approved', l: '✅ 已通过' }, { k: 'rejected', l: '❌ 已驳回' }, { k: 'all', l: '📋 全部' }].map((t) => (
                <button key={t.k} className={`cat-tab ${appFilter === t.k ? 'active' : ''}`} onClick={() => setAppFilter(t.k)}>{t.l}</button>
              ))}
            </div>
            {appLoading ? <div className="loading">加载中...</div> :
              applications.length === 0 ? (
                <div className="empty"><div className="empty-icon">📨</div><div>暂无申请</div></div>
              ) : applications.map((a) => (
                <div className="admin-post" key={a.id}>
                  <div className="admin-post-head">
                    <span style={{ fontWeight: 600 }}>{a.nickname} <span style={{ color: 'var(--text-light)', fontWeight: 400 }}>(@{a.username})</span></span>
                    <span className={`status-badge status-${a.status}`}>{a.status === 'pending' ? '待处理' : a.status === 'approved' ? '已通过' : '已驳回'}</span>
                    <span className="post-time">{a.created_at}</span>
                  </div>
                  <div className="post-time" style={{ marginBottom: 6 }}>
                    UID: {a.uid}
                    {a.real_name && ` · 姓名：${a.real_name}`}
                    {a.class_name && ` · 班级：${a.class_name}`}
                    {a.grade != null && ` · ${a.grade}级`}
                    {a.tag && ` · ${a.tag === 'graduate' ? '🎓 毕业生' : '📚 在校生'}`}
                  </div>
                  <div className="post-content" style={{ whiteSpace: 'pre-wrap' }}>{a.content}</div>
                  {a.images && a.images.length > 0 && (
                    <div className="post-images" style={{ marginTop: 8 }}>
                      {a.images.map((img, i) => (<img key={i} src={img} alt="" style={{ cursor: 'pointer' }} onClick={() => setModalImg(img)} />))}
                    </div>
                  )}
                  {a.admin_note && (
                    <div style={{ marginTop: 8, fontSize: 13, color: 'var(--text-light)' }}><strong>管理员备注：</strong>{a.admin_note}</div>
                  )}
                  <div className="admin-actions">
                    <button className="btn-primary" onClick={() => openEditApplicant(a)}>处理申请</button>
                  </div>
                </div>
              ))
            }
          </>
        )}

        {isSuper && tab === 'deletion' && (
          <>
            <div className="cat-tabs" style={{ paddingTop: 0 }}>
              {[
                { k: 'pending', l: '⏳ 待审批' },
                { k: 'approved', l: '✅ 已通过' },
                { k: 'rejected', l: '❌ 已驳回' },
                { k: 'all', l: '📋 全部' },
              ].map((t) => (
                <button key={t.k} className={`cat-tab ${delFilter === t.k ? 'active' : ''}`} onClick={() => setDelFilter(t.k)}>{t.l}</button>
              ))}
            </div>
            {deletionRequests.length === 0 ? (
              <div className="empty"><div className="empty-icon">🗑️</div><div>暂无注销申请</div></div>
            ) : deletionRequests.map((r) => (
              <div className="admin-post" key={r.id}>
                <div className="admin-post-head">
                  <span style={{ fontWeight: 600 }}>{r.nickname} <span style={{ color: 'var(--text-light)', fontWeight: 400 }}>(@{r.username})</span></span>
                  <span className={`status-badge status-${r.status}`}>
                    {{ pending: '待审批', approved: '已通过', rejected: '已驳回' }[r.status] || r.status}
                  </span>
                  <span className="post-time">{r.created_at}</span>
                </div>
                <div className="post-time" style={{ marginBottom: 6 }}>
                  UID: {r.uid}
                  {r.real_name && ` · 姓名：${r.real_name}`}
                  {r.class_name && ` · 班级：${r.class_name}`}
                  {r.grade != null && ` · ${r.grade}级`}
                  {r.reputation != null && ` · 信誉分：${r.reputation}`}
                  {r.banned && ' · 已封禁'}
                </div>
                {r.note && <div style={{ fontSize: 13, marginBottom: 6 }}><strong>用户说明：</strong>{r.note}</div>}
                {r.images && r.images.length > 0 && (
                  <div className="post-images" style={{ marginTop: 8 }}>
                    {r.images.map((img, i) => (<img key={i} src={img} alt="智学网卷子" style={{ cursor: 'pointer' }} onClick={() => setModalImg(img)} />))}
                  </div>
                )}
                {r.admin_note && (
                  <div style={{ marginTop: 8, fontSize: 13, color: 'var(--text-light)' }}><strong>管理员备注：</strong>{r.admin_note}</div>
                )}
                {r.status === 'pending' && (
                  <div className="admin-actions">
                    <button className="btn-success" onClick={() => handleDeletion(r, 'approved')}>同意注销</button>
                    <button className="btn-warning" onClick={() => handleDeletion(r, 'rejected')}>驳回申请</button>
                  </div>
                )}
              </div>
            ))}
          </>
        )}

        {isSuper && tab === 'activity' && (
          <>
            <form className="admin-post" onSubmit={publishActivity}>
              <h3 style={{ fontSize: 16, marginBottom: 8 }}>🎉 发布校园活动</h3>
              <p className="muted" style={{ marginBottom: 12 }}>发布后会直接出现在用户端「近期活动」页面，并以已审核状态展示。</p>
              <div className="form-group">
                <label className="form-label">活动标题</label>
                <input className="form-input" maxLength={100} placeholder="例如：校园迎新志愿者招募" value={activityForm.title} onChange={(e) => setActivityForm({ ...activityForm, title: e.target.value })} />
              </div>
              <div className="form-group">
                <label className="form-label">活动时间</label>
                <input className="form-input" type="datetime-local" value={activityForm.startAt} onChange={(e) => setActivityForm({ ...activityForm, startAt: e.target.value })} />
              </div>
              <div className="form-group">
                <label className="form-label">活动地点</label>
                <input className="form-input" maxLength={120} placeholder="填写活动地点（可选）" value={activityForm.location} onChange={(e) => setActivityForm({ ...activityForm, location: e.target.value })} />
              </div>
              <div className="form-group">
                <label className="form-label">活动封面图（可选）</label>
                <input className="form-input" type="file" accept="image/*" onChange={(e) => uploadActivityImage(e.target.files?.[0])} />
                {activityImage && <div style={{ marginTop: 8 }}><img src={activityImage} alt="活动封面预览" style={{ width: '100%', maxHeight: 220, objectFit: 'cover', borderRadius: 10 }} /><button type="button" className="btn btn-secondary" style={{ marginTop: 6 }} onClick={() => setActivityImage('')}>移除封面</button></div>}
              </div>
              <div className="form-group">
                <label className="form-label">活动介绍 / 参与方式</label>
                <textarea className="form-textarea" rows={6} maxLength={2600} placeholder="详细介绍活动内容、参与条件、注意事项等" value={activityForm.description} onChange={(e) => setActivityForm({ ...activityForm, description: e.target.value })} />
              </div>
              <label className="anon-toggle" style={{ marginBottom: 12 }}>
                <input type="checkbox" checked={activityForm.signupRequired} onChange={(e) => setActivityForm({ ...activityForm, signupRequired: e.target.checked })} />
                <span>开启在线报名</span>
              </label>
              {activityForm.signupRequired && (
                <>
                  <div className="form-group"><label className="form-label">报名截止时间</label><input className="form-input" type="datetime-local" value={activityForm.signupDeadline} onChange={(e) => setActivityForm({ ...activityForm, signupDeadline: e.target.value })} /></div>
                  <div className="form-group"><label className="form-label">报名必须上传的材料（每行一项，可选）</label><textarea className="form-textarea" rows={3} placeholder="例如：学生证照片\n报名申请表\n家长同意书" value={activityForm.signupRequirementsText} onChange={e=>setActivityForm({...activityForm,signupRequirementsText:e.target.value})}/></div>
                </>
              )}
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10, flexWrap: 'wrap' }}>
                <span className="post-time">发布板块：🎉 活动 · {categories.some((c) => c.name === '活动' && c.is_activity) ? '已启用' : '请先在板块管理中启用活动板块'}</span>
                <button type="submit" className="btn btn-primary" disabled={activityBusy || !categories.some((c) => c.name === '活动' && c.is_activity)}>{activityBusy ? '发布中...' : '立即发布活动'}</button>
              </div>
            </form>
            <div className="admin-post">
              <h3 style={{ fontSize: 15, marginBottom: 10 }}>最近发布的活动</h3>
              {activityPosts.length === 0 ? <div className="empty"><div className="empty-icon">🎉</div><div>还没有活动帖子</div></div> : activityPosts.map((p) => (
                <div key={p.id} style={{ padding: '9px 0', borderBottom: '1px solid var(--border)' }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8, flexWrap: 'wrap' }}>
                    <strong>{String(p.content || '').split('\n')[0] || '活动'}</strong>
                    <span className={'status-badge status-' + (p.status === 'approved' ? 'approved' : p.status === 'rejected' ? 'rejected' : 'pending')}>{p.status === 'approved' ? '已发布' : p.status === 'rejected' ? '已拒绝' : '待审核'}</span>
                  </div>
                  <div className="post-time">编号 #{p.id} · {p.created_at} · 报名{p.activity_signup_required ? '已开启' : '未开启'}</div>
                  {p.activity_signup_required && <button type="button" className="btn btn-secondary" style={{marginTop:6}} onClick={async()=>{try{setActivitySignups(await api.getActivitySignups(p.id));setActivitySignupsTitle(String(p.content||'活动').split('\n')[0]);}catch(e){alert(e.message);}}}>查看报名材料</button>}
                </div>
              ))}
            </div>
          </>
        )}
        {isSuper && tab === 'categories' && (
          <>
            <form className="admin-post" onSubmit={addCategory}>
              <h3 style={{ fontSize: 15, marginBottom: 10 }}>➕ 新增板块</h3>
              <div style={{ display: 'grid', gridTemplateColumns: '1fr 90px 90px', gap: 10 }}>
                <input className="form-input" placeholder="板块名称（1-12 字）" value={catForm.name} onChange={(e) => setCatForm({ ...catForm, name: e.target.value })} />
                <input className="form-input" placeholder="图标" value={catForm.icon} onChange={(e) => setCatForm({ ...catForm, icon: e.target.value })} />
                <input className="form-input" type="number" placeholder="排序" value={catForm.sort_order} onChange={(e) => setCatForm({ ...catForm, sort_order: Number(e.target.value) })} />
              </div>
              <label className="anon-toggle" style={{ marginTop: 10 }}>
                <input type="checkbox" checked={catForm.is_activity} onChange={(e) => setCatForm({ ...catForm, is_activity: e.target.checked })} />
                <span>该板块为「活动」板块（支持报名与活动标签互动）</span>
              </label>
              <button type="submit" className="btn btn-primary" style={{ marginTop: 10 }}>添加板块</button>
            </form>

            {categories.length === 0 ? (
              <div className="empty"><div className="empty-icon">🗂️</div><div>暂无板块</div></div>
            ) : categories.map((c) => (
              <div className="admin-post" key={c.id}>
                <div className="admin-post-head">
                  <span style={{ fontWeight: 600, fontSize: 16 }}>{c.icon} {c.name}</span>
                  {c.is_activity && <span className="status-badge status-approved">活动板块</span>}
                  <span className="post-time">排序 {c.sort_order} · {c.post_count} 篇帖子</span>
                </div>
                <div className="admin-actions">
                  <button className="btn-secondary" disabled={categories.findIndex((x) => x.id === c.id) === 0} onClick={() => moveCategory(c, -1)}>↑ 上移</button>
                  <button className="btn-secondary" disabled={categories.findIndex((x) => x.id === c.id) === categories.length - 1} onClick={() => moveCategory(c, 1)}>↓ 下移</button>
                  <button className="btn-secondary" onClick={() => renameCategory(c)}>重命名 / 改图标</button>
                  <button className="btn-danger" onClick={() => removeCategory(c)}>删除板块</button>
                </div>
              </div>
            ))}
          </>
        )}

        {isSuper && tab === 'logs' && (
          <>
            {logs.length === 0 ? (
              <div className="empty"><div className="empty-icon">📜</div><div>暂无操作记录</div></div>
            ) : logs.map((l) => (
              <div className="admin-post" key={l.id}>
                <div className="admin-post-head">
                  <span style={{ fontWeight: 600 }}>{l.action}</span>
                  <span className="post-time">{l.created_at} · {l.admin_role === 'super' ? '超级管理员' : '管理员'}{l.admin_name ? ` · ${l.admin_name}` : ''}</span>
                </div>
                <div className="post-time" style={{ marginBottom: 4 }}>
                  对象：{l.target_type || '—'} {l.target_id ? `#${l.target_id}` : ''}
                </div>
                {l.reason && <div style={{ fontSize: 13 }}><strong>理由 / 备注：</strong>{l.reason}</div>}
                {l.detail && <div style={{ fontSize: 12, color: 'var(--text-light)', marginTop: 4 }}>{l.detail}</div>}
              </div>
            ))}
          </>
        )}

        {tab === 'chatlogs' && isSuper && (
          <div className="admin-post">
            <h3 style={{ fontSize: 16, marginBottom: 8 }}>🔎 用户私信记录</h3>
            <p className="muted" style={{ marginBottom: 10 }}>先选择一个用户，再查看 TA 聊过的对象；选择聊天对象后展示双方完整私信。此处只读查看，不会将消息标记为已读。</p>
            <input className="form-input" style={{ marginBottom: 8 }} placeholder="搜索用户昵称 / 用户名 / UID" value={chatUserSearch} onChange={(e) => setChatUserSearch(e.target.value)} />
            <select className="form-input" value={chatSelectedUid} onChange={(e) => selectChatUser(e.target.value)}>
              <option value="">请选择要查看的用户</option>
              {chatUsers.filter((u) => {
                const q = chatUserSearch.trim().toLowerCase();
                return !q || [u.nickname, u.username, u.uid].some((v) => String(v || '').toLowerCase().includes(q));
              }).map((u) => <option key={u.uid} value={u.uid}>{u.nickname || '未设置昵称'} · @{u.username || '—'} · UID {u.uid}</option>)}
            </select>
            {chatSelectedUid && (
              <div className="admin-detail-section" style={{ marginTop: 14 }}>
                <h4>与该用户聊过的人（{chatPeers.length}）</h4>
                {chatPeers.length === 0 ? (
                  <div className="empty"><div className="empty-icon">💬</div><div>该用户暂无私信会话</div></div>
                ) : (
                  <div style={{ display: 'flex', flexDirection: 'column', gap: 7 }}>
                    {chatPeers.map((peer) => (
                      <button key={peer.uid} type="button" className="admin-post"
                        style={{ width: '100%', textAlign: 'left', cursor: 'pointer', border: '1px solid var(--border)', background: chatPeerUid === peer.uid ? 'var(--primary-light)' : 'var(--card)' }}
                        onClick={() => selectChatPeer(peer.uid)}>
                        <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8 }}><strong>{peer.nickname || peer.uid}</strong><span className="post-time">{peer.unread ? '未读 ' + peer.unread : ''}</span></div>
                        <div className="post-time">UID：{peer.uid} · 最近消息：{peer.last_time || '—'}</div>
                        <div style={{ fontSize: 13, color: 'var(--text-light)', overflowWrap: 'anywhere' }}>{peer.last_content || '（媒体消息）'}</div>
                      </button>
                    ))}
                  </div>
                )}
              </div>
            )}
            {chatPeerUid && (
              <div className="admin-detail-section" style={{ marginTop: 14 }}>
                <h4>完整聊天记录 · {chatSelectedUid} ↔ {chatPeerUid}</h4>
                {chatPeerLoading ? <div className="loading">正在加载聊天记录...</div> : chatPeerMessages.length === 0 ? (
                  <div className="empty"><div className="empty-icon">📭</div><div>没有找到聊天内容</div></div>
                ) : (
                  <div style={{ maxHeight: 520, overflowY: 'auto', display: 'flex', flexDirection: 'column', gap: 7 }}>
                    {chatPeerMessages.map((m) => {
                      const recalledText = m.original_content || (m.original_media ? '[图片 / 视频 / 语音 / 文件]' : '');
                      const messageText = m.recalled ? (recalledText || '（已撤回的空消息）') : (m.content || (m.media ? '[图片 / 视频 / 语音 / 文件]' : '[非文本消息]'));
                      const isSelectedUser = m.from_uid === chatSelectedUid;
                      return (
                        <div key={m.id} style={{ alignSelf: isSelectedUser ? 'flex-start' : 'flex-end', maxWidth: '92%', background: isSelectedUser ? 'var(--bg)' : 'var(--primary-light)', border: '1px solid var(--border)', padding: '8px 10px', borderRadius: 10, fontSize: 13, overflowWrap: 'anywhere' }}>
                          <div style={{ fontSize: 11, color: 'var(--text-light)', marginBottom: 4 }}>{isSelectedUser ? '所选用户' : '聊天对象'} · {m.from_uid} → {m.to_uid} · {m.created_at}{m.recalled ? ' · 已撤回' : ''}</div>
                          <div style={m.recalled ? { color: 'var(--danger)' } : undefined}>{m.recalled ? '撤回前内容：' + messageText : messageText}</div>
                          <MediaView media={parseMessageMedia(m.recalled ? m.original_media : m.media)} small />
                          {m.recalled && m.recalled_at && <div className="post-time">撤回时间：{m.recalled_at}</div>}
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            )}
          </div>
        )}
        {tab === 'groups' && isSuper && (
          <>
            <div style={{ display: 'flex', gap: 8, marginBottom: 14 }}>
              <input
                className="form-input"
                style={{ flex: 1 }}
                placeholder="搜索群名称 / 群 UID / 群主 UID"
                value={groupSearch}
                onChange={(e) => setGroupSearch(e.target.value)}
                onKeyDown={(e) => { if (e.key === 'Enter') load(); }}
              />
              <button className="btn btn-primary" onClick={load}>搜索</button>
            </div>
            {adminGroups.length === 0 ? (
              <div className="empty"><div className="empty-icon">💬</div><div>暂无群聊</div></div>
            ) : adminGroups.map((g) => (
              <div key={g.id} className="admin-post" style={{ marginBottom: 8 }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                  <span className="avatar" style={{ width: 40, height: 40 }}>
                    {g.avatar ? <img src={g.avatar} alt="" /> : '👥'}
                  </span>
                  <div style={{ flex: 1, minWidth: 0 }}>
                    <div style={{ fontWeight: 600 }}>{g.name}{g.is_all ? '（全体成员群）' : ''}</div>
                    <div style={{ fontSize: 12, color: 'var(--text-light)' }}>
                      UID {g.uid || '—'} · 群主 {g.owner_nickname || g.owner_uid || '—'} · {g.member_count} 人 · {g.message_count} 条消息{g.join_approval ? ' · 需验证' : ''}
                    </div>
                  </div>
                  <button className="btn btn-secondary" onClick={() => openGroupDetail(g)}>查看/编辑</button>
                </div>
              </div>
            ))}
          </>
        )}

        {tab === 'users' && isSuper && (
          <>
            <div className="form-group">
              <input className="form-input" placeholder="搜索昵称 / 用户名 / UID" value={userSearch} onChange={(e) => setUserSearch(e.target.value)} />
            </div>
            {filteredUsers.length === 0 ? (
              <div className="empty"><div className="empty-icon">👥</div><div>暂无用户</div></div>
            ) : filteredUsers.map((u) => (
              <div className="admin-post" key={u.uid}>
                <div className="admin-post-head" style={{ cursor: 'pointer' }} onClick={() => openUserDetail(u.uid)} title="点击查看该用户全部信息">
                  <span style={{ fontWeight: 600 }}>{u.nickname} <span style={{ color: 'var(--text-light)', fontWeight: 400 }}>(@{u.username})</span></span>
                  <span className={`status-badge ${u.role === 'super' ? 'status-rejected' : u.role === 'admin' ? 'status-approved' : 'status-pending'}`}>{u.role === 'super' ? '超级管理员' : u.role === 'admin' ? '管理员' : '普通用户'}</span>
                  {u.banned && <span className="status-badge status-rejected">已封禁</span>}
                  <span className="post-time">{u.created_at}</span>
                  <span style={{ fontSize: 12, color: 'var(--primary)' }}>查看详情 →</span>
                </div>
                <div className="post-time" style={{ marginBottom: 4 }}>UID: {u.uid} · 信誉分：{u.reputation != null ? u.reputation : '—'} · 🪙 鹏币：{u.coins ?? 0}</div>
                {(u.department || u.grade != null || u.tag) && (
                  <div className="post-time" style={{ marginBottom: 4 }}>
                    {u.department === 'primary' ? '小学部' : u.department === 'middle' ? '初中部' : ''}
                    {u.department && u.grade != null && ' · '}
                    {u.grade != null && `${u.grade}级`}
                    {u.grade != null && u.tag && ' · '}
                    {u.tag === 'graduate' ? '🎓 毕业生' : u.tag === 'student' ? '📚 在校生' : ''}
                    {u.grade_set_by_admin && ' · 年级已由管理员设置'}
                  </div>
                )}
                {isSuper && (u.latitude != null || u.longitude != null) && (
                  <div className="post-time" style={{ marginBottom: 4, color: 'var(--warning)' }}>📍 经纬度：{u.latitude}, {u.longitude}</div>
                )}
                {(u.real_name || u.class_name || u.address || u.email || u.wechat || u.qq || u.phone || u.bio) && (
                  <div className="post-time" style={{ marginBottom: 4, fontSize: 12, lineHeight: 1.7 }}>
                    {u.real_name && <div>真实姓名：{u.real_name}</div>}
                    {u.class_name && <div>班级：{u.class_name}</div>}
                    {u.email && <div>邮箱：{u.email}</div>}
                    {u.wechat && <div>微信：{u.wechat}</div>}
                    {u.qq && <div>QQ：{u.qq}</div>}
                    {u.phone && <div>手机号：{u.phone}</div>}
                    {u.bio && <div>签名：{u.bio}</div>}
                  </div>
                )}
                {u.banned && u.banned_reason && (
                  <div className="post-time" style={{ marginBottom: 4, color: 'var(--danger)' }}>封禁原因：{u.banned_reason} · {u.banned_at || ''}</div>
                )}
                <div className="admin-actions">
                  {u.banned ? (
                    <button className="btn-success" onClick={() => unbanUser(u.uid)}>解封</button>
                  ) : (
                    <button className="btn-danger" onClick={() => banUser(u.uid)}>封禁</button>
                  )}
                  <button className="btn-success" onClick={() => restoreReputation(u.uid, u.reputation)}>恢复信誉分</button>
                  {u.role === 'super' ? (
                    <button className="btn-secondary" onClick={() => setUserRole(u.uid, 'user')}>取消超管</button>
                  ) : (
                    <button className="btn-secondary" onClick={() => setUserRole(u.uid, 'super')}>设为超管</button>
                  )}
                  {u.role === 'admin' ? (
                    <button className="btn-secondary" onClick={() => setUserRole(u.uid, 'user')}>取消管理员</button>
                  ) : (
                    <button className="btn-success" onClick={() => setUserRole(u.uid, 'admin')}>设为管理员</button>
                  )}
                  <button className="btn-secondary" onClick={() => openMessages(u)}>查看私信</button>
                  <button className="btn-danger" onClick={() => delUser(u.uid)}>删除用户</button>
                </div>
              </div>
            ))}
          </>
        )}

        {tab === 'identity' && isSuper && (
          <>
            <div style={{ fontSize: 12, color: 'var(--text-light)', marginBottom: 10 }}>
              共 {identities.length} 名已实名用户 · 身份证号默认脱敏，点击「显示完整」查看明文
            </div>
            {identities.length === 0 ? (
              <div className="empty"><div className="empty-icon">🪪</div><div>暂无实名用户</div></div>
            ) : identities.map((u) => {
              const masked = u.id_card ? `${u.id_card.slice(0, 6)}********${u.id_card.slice(14)}` : '';
              const shown = idRevealed[u.uid] ? u.id_card : masked;
              return (
                <div className="admin-post" key={u.uid}>
                  <div className="admin-post-head">
                    <span style={{ fontWeight: 600 }}>{u.nickname} <span style={{ color: 'var(--text-light)', fontWeight: 400 }}>(@{u.username})</span></span>
                    {u.banned && <span className="status-badge status-rejected">已封禁</span>}
                    <span className="post-time">实名于 {u.id_verified_at || '—'}</span>
                  </div>
                  <div className="post-time" style={{ fontSize: 12, lineHeight: 1.8 }}>
                    {u.hometown && <div>🏠 老家地址：{u.hometown}</div>}
                    {u.birth_date && <div>🎂 出生日期：{u.birth_date}</div>}
                    {u.gender && <div>⚧ 性别：{u.gender}</div>}
                    {u.id_card_last4 && <div>🔢 身份证后四位：{u.id_card_last4}</div>}
                    <div>
                      🆔 身份证号：<span style={{ fontFamily: 'monospace' }}>{shown || '—'}</span>
                      {u.id_card && (
                        <button className="link-btn" style={{ marginLeft: 8, fontSize: 12 }} onClick={() => setIdRevealed((r) => ({ ...r, [u.uid]: !r[u.uid] }))}>
                          {idRevealed[u.uid] ? '隐藏' : '显示完整'}
                        </button>
                      )}
                    </div>
                  </div>
                </div>
              );
            })}
          </>
        )}

        {tab === 'coins' && isSuper && (
          <>
            {coinStats ? (
              <div className="detail-card" style={{ marginBottom: 12 }}>
                <h3 style={{ fontSize: 15, marginBottom: 10 }}>🪙 全服务器鹏币资金状况</h3>
                <div className="admin-detail-grid">
                  <div className="admin-detail-item"><span className="admin-detail-label">流通总余额</span><span style={{ fontWeight: 700 }}>{coinStats.total_balance}</span></div>
                  <div className="admin-detail-item"><span className="admin-detail-label">持有用户</span><span>{coinStats.holders} / {coinStats.total_users}</span></div>
                  <div className="admin-detail-item"><span className="admin-detail-label">累计发放</span><span style={{ color: 'var(--success)' }}>+{coinStats.total_in}</span></div>
                  <div className="admin-detail-item"><span className="admin-detail-label">累计收回</span><span style={{ color: 'var(--danger)' }}>-{coinStats.total_out}</span></div>
                  <div className="admin-detail-item"><span className="admin-detail-label">商品税收 / 转账手续费</span><span style={{ color: 'var(--success)' }}>{Number(coinStats.marketplace_tax_coins ?? 0).toLocaleString()} 鹏币</span></div>
                  <div className="admin-detail-item"><span className="admin-detail-label">已完成提现手续费</span><span style={{ color: 'var(--success)' }}>¥{Number(coinStats.withdrawal_fee_cny ?? 0).toFixed(2)}</span></div>
                </div>
              </div>
            ) : <div className="loading">加载中...</div>}

            <div className="detail-card" style={{ marginBottom: 12 }}>
              <h3 style={{ fontSize: 15, marginBottom: 10 }}>发放 / 收回鹏币（需填写理由）</h3>
              <div className="form-group">
                <input className="form-input" placeholder="用户 UID" value={coinForm.uid} onChange={(e) => setCoinForm({ ...coinForm, uid: e.target.value })} />
              </div>
              <div className="form-group">
                <input className="form-input" type="number" min="1" placeholder="数量（正整数，不设上限）" value={coinForm.amount} onChange={(e) => setCoinForm({ ...coinForm, amount: e.target.value })} />
              </div>
              <div className="form-group">
                <textarea className="form-input" rows="2" placeholder="必填：本次发放 / 收回的理由" value={coinForm.reason} onChange={(e) => setCoinForm({ ...coinForm, reason: e.target.value })} />
              </div>
              <div className="admin-actions">
                <button className="btn-success" disabled={coinBusy} onClick={() => adjustCoins(coinForm.uid, coinForm.amount, coinForm.reason, 1)}>发放</button>
                <button className="btn-danger" disabled={coinBusy} onClick={() => adjustCoins(coinForm.uid, coinForm.amount, coinForm.reason, -1)}>收回</button>
              </div>
            </div>

            {coinStats && coinStats.top.length > 0 && (
              <div className="detail-card" style={{ marginBottom: 12 }}>
                <h3 style={{ fontSize: 15, marginBottom: 8 }}>余额排行</h3>
                {coinStats.top.map((u, i) => (
                  <div key={u.uid} style={{ display: 'flex', justifyContent: 'space-between', padding: '6px 0', borderBottom: '1px solid var(--border)', fontSize: 13 }}>
                    <span>{i + 1}. {u.nickname} <span style={{ color: 'var(--text-light)' }}>@{u.username}</span></span>
                    <span style={{ fontWeight: 700, color: 'var(--primary)' }}>{u.coins}</span>
                  </div>
                ))}
              </div>
            )}

            {coinStats && (
              <div className="detail-card">
                <h3 style={{ fontSize: 15, marginBottom: 8 }}>全服资金流水</h3>
                {coinStats.logs.length === 0 && <p style={{ color: 'var(--text-light)', fontSize: 13 }}>暂无流水</p>}
                {coinStats.logs.map((l) => (
                  <div key={l.id} style={{ padding: '8px 0', borderBottom: '1px solid var(--border)', fontSize: 13 }}>
                    <div style={{ display: 'flex', justifyContent: 'space-between', gap: 10 }}>
                      <span>{l.nickname || l.username || l.user_uid} · {l.type}{l.admin_name ? ` · ${l.admin_name}` : ''}</span>
                      <span style={{ fontWeight: 700, color: l.delta > 0 ? 'var(--success)' : 'var(--danger)' }}>{l.delta > 0 ? '+' : ''}{l.delta}</span>
                    </div>
                    <div style={{ color: 'var(--text-light)', fontSize: 12 }}>{l.reason} · 余额 {l.balance_after} · {l.created_at}</div>
                  </div>
                ))}
              </div>
            )}
          </>
        )}

        {tab === 'alerts' && isSuper && (
          <>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 10 }}>
              <h3 style={{ fontSize: 15, margin: 0 }}>🛡️ 安全告警</h3>
              <button className="btn btn-secondary" style={{ fontSize: 12, padding: '5px 12px' }} onClick={markAlertsRead}>全部标为已读</button>
            </div>
            {alerts.length === 0 ? (
              <div className="empty"><div className="empty-icon">🛡️</div><div>暂无安全告警</div></div>
            ) : alerts.map((a) => (
              <div className="admin-post" key={a.id}>
                <div className="admin-post-head">
                  <span className={`status-badge ${a.read ? 'status-approved' : 'status-pending'}`}>{a.read ? '已读' : '未读'}</span>
                  <span className="post-time">{a.created_at}</span>
                </div>
                <div className="post-content" style={{ fontSize: 14 }}>{a.content}</div>
              </div>
            ))}
          </>
        )}

        {tab === 'bans' && isSuper && (
          bans.length === 0 ? (
            <div className="empty"><div className="empty-icon">⛔</div><div>封禁名单为空</div></div>
          ) : bans.map((u) => (
            <div className="admin-post" key={u.uid}>
              <div className="admin-post-head">
                <span style={{ fontWeight: 600 }}>{u.nickname} <span style={{ color: 'var(--text-light)', fontWeight: 400 }}>(@{u.username})</span></span>
                <span className="status-badge status-rejected">已封禁</span>
                <span className="post-time">{u.banned_at || ''}</span>
              </div>
              <div className="post-time" style={{ marginBottom: 4 }}>UID: {u.uid} · 信誉分：{u.reputation != null ? u.reputation : '—'}</div>
              <div style={{ fontSize: 13, marginBottom: 8 }}><strong>封禁原因：</strong>{u.banned_reason || '—'}</div>
              <div className="admin-actions">
                <button className="btn-success" onClick={() => unbanUser(u.uid)}>解封</button>
                <button className="btn-secondary" onClick={() => openMessages(u)}>查看私信</button>
              </div>
            </div>
          ))
        )}

        {tab === 'withdrawals' && isSuper && (
          <>
            <div className="cat-tabs" style={{ paddingTop: 0 }}>
              {[
                { k: 'pending', l: '⏳ 待打款' },
                { k: 'paid', l: '✅ 已打款' },
                { k: 'rejected', l: '❌ 已拒绝' },
                { k: 'all', l: '📋 全部' },
              ].map((t) => (
                <button key={t.k} className={`cat-tab ${withdrawFilter === t.k ? 'active' : ''}`} onClick={() => setWithdrawFilter(t.k)}>{t.l}</button>
              ))}
            </div>
            {withdrawals.length === 0 ? (
              <div className="empty"><div className="empty-icon">💸</div><div>暂无提现申请</div></div>
            ) : withdrawals.map((w) => (
              <div className="admin-post" key={w.id}>
                <div className="admin-post-head">
                  <span style={{ fontWeight: 600 }}>{w.coins} 鹏币 · ¥{w.amount_cny}</span>
                  <span className={`status-badge status-${w.status === 'paid' ? 'approved' : w.status === 'rejected' ? 'rejected' : 'pending'}`}>
                    {w.status === 'paid' ? '已打款' : w.status === 'rejected' ? '已拒绝' : '待打款'}
                  </span>
                  <span className="post-time">{w.created_at}</span>
                </div>
                <div className="post-time">用户：{w.nickname} (@{w.username}) · UID: {w.uid}</div>
                <div className="post-time">单号：{w.order_no} · 防伪码：{w.verify_code}</div>
                <div className="post-time">收款微信：{w.account}{w.real_name ? ` · ${w.real_name}` : ''}</div>
                {w.note && <div className="anon-hint">备注：{w.note}</div>}
                <div className="admin-actions" style={{ marginTop: 8 }}>
                  <button className="btn-secondary" onClick={() => setVoucher(w)}>查看提现凭证</button>
                  {w.status === 'pending' && (
                    <>
                      <button className="btn-success" onClick={() => reviewWithdrawal(w, 'paid')}>确认已打款</button>
                      <button className="btn-danger" onClick={() => reviewWithdrawal(w, 'rejected')}>拒绝并退回</button>
                    </>
                  )}
                </div>
              </div>
            ))}
          </>
        )}

        {isSuper && tab === 'notify' && (
          <>
          <form className="admin-post" onSubmit={sendNotify}>
            <h3 style={{ fontSize: 15, marginBottom: 10 }}>📢 发布首页公告</h3>
            <div className="form-group"><input className="form-input" maxLength={100} placeholder="公告标题" value={announcementTitle} onChange={(e) => setAnnouncementTitle(e.target.value)} /></div>
            <div className="form-group">
              <textarea className="form-textarea" placeholder="输入公告内容，将在首页循环展示..." value={notifyContent} onChange={(e) => setNotifyContent(e.target.value)} />
            </div>
            <div className="form-group">
              <label style={{ fontSize: 12, color: 'var(--text-light)', display: 'block', marginBottom: 4 }}>公告图片（可选）</label>
              <input type="file" accept="image/*" onChange={onNotifyImage} />
              {notifyImage && (
                <div style={{ marginTop: 8, position: 'relative', display: 'inline-block' }}>
                  <img src={notifyImage} alt="" style={{ maxWidth: 180, borderRadius: 8 }} />
                  <button type="button" className="btn-secondary" style={{ marginLeft: 8, padding: '4px 10px', fontSize: 12 }} onClick={() => setNotifyImage('')}>移除</button>
                </div>
              )}
            </div>
            <button type="submit" className="btn btn-primary" disabled={notifySending}>{notifySending ? '发布中...' : '发布公告'}</button>
            {notifyResult && <p className="anon-hint" style={{ color: 'var(--success)' }}>{notifyResult}</p>}
          </form>
          <div className="admin-post"><h3>历史公告</h3>{announcements.map(item => <div key={item.id} style={{padding:'10px 0',borderBottom:'1px solid var(--border)'}}><strong>{item.title}</strong><p>{item.content}</p><small>{item.active ? '展示中' : '已停用'} · {item.created_at}</small><div className="admin-actions"><button className="btn-secondary" onClick={async()=>{await api.toggleAnnouncement(item.id,!item.active);setAnnouncements(await api.getAdminAnnouncements());}}>{item.active?'停用':'重新启用'}</button><button className="btn-danger" onClick={async()=>{if(await appConfirm('确定删除该公告？')){await api.deleteAnnouncement(item.id);setAnnouncements(await api.getAdminAnnouncements());}}}>删除</button></div></div>)}</div>
          </>
        )}
      </div>
      {modalImg && <div className="image-modal" onClick={() => setModalImg(null)}><img src={modalImg} alt="" /></div>}

      {activitySignups && <Portal><div className="modal-overlay" onClick={()=>setActivitySignups(null)}><div className="modal-box" style={{maxHeight:'85vh',overflowY:'auto'}} onClick={e=>e.stopPropagation()}><div className="admin-detail-head"><h3>{activitySignupsTitle} · 报名材料</h3><button className="btn btn-secondary" onClick={()=>setActivitySignups(null)}>关闭</button></div>{activitySignups.length===0?<p>暂无报名用户</p>:activitySignups.map(row=><div key={row.id} style={{padding:'10px 0',borderBottom:'1px solid var(--border)'}}><strong>{row.nickname||row.username||row.uid}（{row.uid}）</strong><div className="post-time">{row.created_at}</div>{(row.files||[]).map((file,i)=><div key={i}><a href={file.url} target="_blank" rel="noreferrer">{file.name||'报名材料 '+(i+1)}</a></div>)}</div>)}</div></div></Portal>}
      {voucher && (
        <Portal><div className="modal-overlay" onClick={() => setVoucher(null)}>
          <div className="modal-box" style={{ maxHeight: '86vh', overflowY: 'auto' }} onClick={(e) => e.stopPropagation()}>
            <div className="admin-detail-head">
              <h3>提现凭证</h3>
              <button className="btn btn-secondary" onClick={() => setVoucher(null)}>关闭</button>
            </div>
            <WithdrawVoucher data={voucher} uid={voucher.uid} emailFallback={voucher.bound_email} />
          </div>
        </div></Portal>
      )}

      {detail && (
        <Portal><div className="modal-overlay" onClick={() => setDetail(null)}>
          <div className="modal-box admin-detail-box" role="dialog" aria-modal="true" onClick={(e) => e.stopPropagation()}>
            <div className="admin-detail-head">
              <h3>帖子详情 #{detail.post.id}</h3>
              <button className="btn btn-secondary" onClick={() => setDetail(null)}>关闭</button>
            </div>

            <div className="admin-detail-section">
              <h4>帖子信息</h4>
              <div className="admin-detail-grid">
                <div className="admin-detail-item">
                  <span className="admin-detail-label">分类</span>
                  <select className="form-input" style={{ padding: '3px 6px', fontSize: 13 }} value={detail.post.category}
                    onChange={(e) => changePostCategory(detail.post, e.target.value)}>
                    {categories.map((c) => <option key={c.id} value={c.name}>{c.icon} {c.name}</option>)}
                    {!categories.some((c) => c.name === detail.post.category) && <option value={detail.post.category}>{detail.post.category}</option>}
                  </select>
                </div>
                <div className="admin-detail-item"><span className="admin-detail-label">状态</span><span>{detail.post.status}</span></div>
                <div className="admin-detail-item"><span className="admin-detail-label">热门帖</span><span>{detail.post.is_hot ? '🔥 是' : '否'}</span></div>
                <div className="admin-detail-item"><span className="admin-detail-label">置顶帖</span><span>{detail.post.is_pinned ? '📌 是' : '否'}</span></div>
                <div className="admin-detail-item"><span className="admin-detail-label">匿名发布</span><span>{detail.is_anonymous ? '是' : '否'}</span></div>
                <div className="admin-detail-item"><span className="admin-detail-label">评论 / 点赞</span><span>{detail.stats.comments} / {detail.stats.likes}</span></div>
                <div className="admin-detail-item"><span className="admin-detail-label">发布时间</span><span>{detail.post.created_at}</span></div>
              </div>
              <div className="admin-detail-content">{detail.post.content}</div>
              {(detail.post.media || []).length > 0 && <MediaView media={detail.post.media} images={detail.post.images} />}
              {detail.post.quote_post_id && (
                <div style={{ marginTop: 10, fontSize: 13, color: 'var(--text-light)', background: 'var(--bg)', padding: 8, borderRadius: 8 }}>
                  <strong>引用帖子 #{detail.post.quote_post_id}</strong>
                  {detail.post.quote_content ? `：${detail.post.quote_content}` : ''}
                </div>
              )}
              {detail.post.review_note && (
                <div style={{ marginTop: 10, fontSize: 13, color: 'var(--warning)' }}>
                  <strong>最近处理理由：</strong>{detail.post.review_note}
                </div>
              )}
              {detail.post.activity_signup_required && (
                <div style={{ marginTop: 8, fontSize: 13, color: 'var(--text-light)' }}>
                  <strong>活动报名：</strong>需要报名{detail.post.activity_signup_deadline ? ` · 截止 ${detail.post.activity_signup_deadline}` : ''}
                </div>
              )}
            </div>

            <div className="admin-detail-section">
              <h4>发布者信息</h4>
              {detail.author ? (
                <div className="admin-detail-grid">
                  <div className="admin-detail-item"><span className="admin-detail-label">用户名</span><span>@{detail.author.username}</span></div>
                  <div className="admin-detail-item"><span className="admin-detail-label">昵称</span><span>{detail.author.nickname || '—'}</span></div>
                  <div className="admin-detail-item"><span className="admin-detail-label">真实姓名</span><span>{detail.author.real_name || '—'}</span></div>
                  <div className="admin-detail-item"><span className="admin-detail-label">班级</span><span>{detail.author.class_name || '—'}</span></div>
                  <div className="admin-detail-item"><span className="admin-detail-label">邮箱</span><span>{detail.author.email || '—'}</span></div>
                  <div className="admin-detail-item"><span className="admin-detail-label">微信</span><span>{detail.author.wechat || '—'}</span></div>
                  <div className="admin-detail-item"><span className="admin-detail-label">QQ</span><span>{detail.author.qq || '—'}</span></div>
                  <div className="admin-detail-item"><span className="admin-detail-label">手机号</span><span>{detail.author.phone || '—'}</span></div>
                  <div className="admin-detail-item"><span className="admin-detail-label">注册时间</span><span>{detail.author.created_at}</span></div>
                </div>
              ) : (
                <p style={{ color: 'var(--text-light)', fontSize: 13 }}>发布者账号已注销或不存在</p>
              )}
            </div>

            <div className="admin-detail-section">
              <h4>网络信息</h4>
              <div className="admin-detail-grid">
                <div className="admin-detail-item"><span className="admin-detail-label">IP</span><span>{detail.client_ip || '—'}</span></div>
                <div className="admin-detail-item admin-detail-wide"><span className="admin-detail-label">UA</span><span className="admin-detail-ua">{detail.user_agent || '—'}</span></div>
              </div>
            </div>

            <div className="admin-detail-section">
              <h4>评论管理（{detail.comments ? detail.comments.length : 0}）</h4>
              {detail.comments && detail.comments.length > 0 ? detail.comments.map((c) => (
                <div key={c.id} style={{ display: 'flex', alignItems: 'center', gap: 10, padding: '8px 0', borderBottom: '1px solid var(--border)' }}>
                  <div style={{ flex: 1, minWidth: 0 }}>
                    <div style={{ fontSize: 12, color: 'var(--text-light)' }}>
                      {c.parent_id ? '↳ 回复 ' : ''}@{c.nickname} · {c.created_at}
                    </div>
                    <div style={{ fontSize: 13, wordBreak: 'break-word' }}>{c.content}</div>
                  </div>
                  <button className="btn-danger" style={{ padding: '4px 10px', fontSize: 12 }} onClick={() => deleteCommentAdmin(c.id)}>删除</button>
                </div>
              )) : (
                <p style={{ color: 'var(--text-light)', fontSize: 13 }}>暂无评论</p>
              )}
            </div>

            <div className="admin-user-actions">
              {isSuper && <button className="btn btn-primary" onClick={() => openAnalytics(detail.post.id)}>👁 访问数据</button>}
              {detail.post.status === 'approved' && (
                <button className={detail.post.is_hot ? 'btn btn-warning' : 'btn btn-success'} onClick={() => toggleHot(detail.post)}>
                  {detail.post.is_hot ? '取消热门' : '🔥 设为热门'}
                </button>
              )}
              {isSuper && detail.post.status === 'approved' && (
                <button className={detail.post.is_pinned ? 'btn btn-warning' : 'btn btn-success'} onClick={() => togglePin(detail.post)}>
                  {detail.post.is_pinned ? '取消置顶' : '📌 设为置顶'}
                </button>
              )}
              {isSuper && <button className="btn btn-danger" onClick={() => forceDelete(detail.post.id)}>强制删除</button>}
              <button className="btn btn-secondary" onClick={() => setDetail(null)}>关闭</button>
            </div>
          </div>
        </div></Portal>
      )}

      {analyticsLoading && (
        <Portal><div className="modal-overlay"><div className="modal-box admin-detail-box"><div className="loading">加载访问数据...</div></div></div></Portal>
      )}

      {analytics && (
        <Portal><div className="modal-overlay" onClick={() => setAnalytics(null)}>
          <div className="modal-box admin-detail-box" onClick={(e) => e.stopPropagation()}>
            <div className="admin-detail-head">
              <h3>帖子 #{analytics.post.id} 访问数据</h3>
              <button className="btn btn-secondary" onClick={() => setAnalytics(null)}>关闭</button>
            </div>

            <div className="admin-detail-section">
              <h4>概览</h4>
              <div className="admin-detail-grid">
                <div className="admin-detail-item"><span className="admin-detail-label">浏览用户数</span><span>{analytics.summary.view_users}</span></div>
                <div className="admin-detail-item"><span className="admin-detail-label">总浏览次数</span><span>{analytics.summary.view_times}</span></div>
                <div className="admin-detail-item"><span className="admin-detail-label">点赞数</span><span>{analytics.summary.likes}</span></div>
                <div className="admin-detail-item"><span className="admin-detail-label">收藏数</span><span>{analytics.summary.favorites}</span></div>
                <div className="admin-detail-item"><span className="admin-detail-label">评论人数</span><span>{analytics.summary.commenters}</span></div>
              </div>
            </div>

            {[
              { key: 'viewers', title: '谁看过（按次数排序）', extra: (v) => `${v.view_count} 次 · ${v.last_viewed_at || ''}` },
              { key: 'likes', title: '谁点赞了', extra: (v) => v.created_at || '' },
              { key: 'favorites', title: '谁收藏了', extra: (v) => v.created_at || '' },
              { key: 'commenters', title: '谁评论了', extra: (v) => `${v.count} 条 · ${v.last_at || ''}` },
            ].map((group) => (
              <div className="admin-detail-section" key={group.key}>
                <h4>{group.title}（{(analytics[group.key] || []).length}）</h4>
                {(analytics[group.key] || []).length === 0 ? (
                  <p style={{ color: 'var(--text-light)', fontSize: 13 }}>暂无</p>
                ) : (
                  <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                    {analytics[group.key].map((v, i) => (
                      <div key={i} style={{ display: 'flex', justifyContent: 'space-between', gap: 10, fontSize: 13, borderBottom: '1px solid var(--border)', paddingBottom: 4 }}>
                        <span>{v.nickname || '已注销用户'}{v.username ? ` (@${v.username})` : ''}</span>
                        <span style={{ color: 'var(--text-light)' }}>{group.extra(v)}</span>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            ))}
          </div>
        </div></Portal>
      )}

      {userDetailLoading && (
        <Portal><div className="admin-user-overlay"><div className="admin-user-loading"><span className="admin-user-spinner"/><strong>正在读取用户资料</strong><small>正在同步账号信息与操作记录</small></div></div></Portal>
      )}

      {userDetail && (
        <Portal><div className="admin-user-overlay" onClick={closeUserDetail}>
          <div className="admin-user-dialog" data-active-tab={userDetailTab} onClick={(e) => e.stopPropagation()}>
            <header className="admin-user-header">
              <div><span className="admin-user-eyebrow">PENGSHAN · USER CONTROL</span><h3>用户管理中心</h3><p>查看资料、账号状态与用户活动；所有编辑操作继续使用原有服务端逻辑。</p></div>
              <button type="button" className="admin-user-close" onClick={closeUserDetail} aria-label="关闭用户管理">×</button>
            </header>
            <section className="admin-user-hero">
              <div className="admin-user-hero-avatar">
                {userDetail.user.avatar ? <img src={userDetail.user.avatar} alt="" /> : (userDetail.user.nickname || userDetail.user.username || '?').slice(0,1)}
              </div>
              <div className="admin-user-hero-main">
                <strong>{userDetail.user.nickname || '未设置昵称'}</strong>
                <span>@{userDetail.user.username || '—'} · UID {userDetail.user.uid}</span>
                <div className="admin-user-hero-tags">
                  <span>{userDetail.user.role === 'super' ? '超级管理员' : userDetail.user.role === 'admin' ? '管理员' : '普通用户'}</span>
                  <span>{userDetail.user.banned ? '已封禁' : '账号正常'}</span>
                  <span>信誉 {userDetail.user.reputation ?? '—'}</span>
                  <span>鹏币 {userDetail.user.coins ?? 0}</span>
                </div>
              </div>
            </section>
            <nav className="admin-user-tabs" aria-label="用户管理分区">
              <button type="button" className={userDetailTab==='overview'?'active':''} aria-pressed={userDetailTab==='overview'} onClick={()=>setUserDetailTab('overview')}>概览</button>
              <button type="button" className={userDetailTab==='edit'?'active':''} aria-pressed={userDetailTab==='edit'} onClick={()=>setUserDetailTab('edit')}>资料编辑</button>
              <button type="button" className={userDetailTab==='security'?'active':''} aria-pressed={userDetailTab==='security'} onClick={()=>setUserDetailTab('security')}>账号安全</button>
              <button type="button" className={userDetailTab==='activity'?'active':''} aria-pressed={userDetailTab==='activity'} onClick={()=>setUserDetailTab('activity')}>动态与关系</button>
            </nav>

            <details className="admin-detail-section admin-collapsible-section" data-panel="overview">
              <summary className="admin-detail-summary">账号信息</summary>
              <div className="admin-detail-section-content">
              
              <div className="admin-detail-grid">
                <div className="admin-detail-item"><span className="admin-detail-label">UID</span><span>{userDetail.user.uid}</span></div>
                <div className="admin-detail-item"><span className="admin-detail-label">用户名</span><span>@{userDetail.user.username}</span></div>
                <div className="admin-detail-item"><span className="admin-detail-label">昵称</span><span>{userDetail.user.nickname || '—'}</span></div>
                <div className="admin-detail-item"><span className="admin-detail-label">角色</span><span>{userDetail.user.role === 'super' ? '超级管理员' : userDetail.user.role === 'admin' ? '管理员' : '普通用户'}</span></div>
                <div className="admin-detail-item"><span className="admin-detail-label">信誉分</span><span>{userDetail.user.reputation != null ? userDetail.user.reputation : '—'}</span></div>
                <div className="admin-detail-item"><span className="admin-detail-label">注册时间</span><span>{userDetail.user.created_at || '—'}</span></div>
                <div className="admin-detail-item"><span className="admin-detail-label">协议同意时间</span><span>{userDetail.user.agreed_at || '—'}</span></div>
                <div className="admin-detail-item"><span className="admin-detail-label">ID 公开</span><span>{userDetail.user.show_uid ? '是' : '否'}</span></div>
                <div className="admin-detail-item"><span className="admin-detail-label">封禁状态</span><span>{userDetail.user.banned ? `已封禁（${userDetail.user.banned_reason || '无原因'} · ${userDetail.user.banned_at || ''}）` : '正常'}</span></div>
              </div>
            </div>
            </details>

            <details className="admin-detail-section admin-collapsible-section" data-panel="overview">
              <summary className="admin-detail-summary">详细地址与定位记录（仅超管可见）</summary>
              <div className="admin-detail-section-content">
              
              <div className="admin-detail-grid">
                <div className="admin-detail-item admin-detail-wide">
                  <span className="admin-detail-label">系统根据经纬度反查的详细地址（仅超管可见 · OpenStreetMap）</span>
                  <span className="admin-detail-content">{userDetail.user.location_address || '暂无定位地址，或地图反查暂不可用'}</span>
                </div>
                <div className="admin-detail-item">
                  <span className="admin-detail-label">最近一次定位经纬度</span>
                  <span className="admin-detail-content">{userDetail.user.latitude != null && userDetail.user.longitude != null ? `${userDetail.user.latitude}, ${userDetail.user.longitude}` : '暂无定位'}</span>
                </div>
                <div className="admin-detail-item">
                  <span className="admin-detail-label">附近的人功能</span>
                  <span>{userDetail.user.nearby_enabled ? '已开启' : '未开启'}</span>
                </div>
                <div className="admin-detail-item admin-detail-wide">
                  <span className="admin-detail-label">全部定位历史（按记录顺序）</span>
                  {(Array.isArray(userDetail.user.location_history) ? userDetail.user.location_history : []).length ? (
                    <div style={{display:'grid',gap:8,marginTop:8}}>
                      {userDetail.user.location_history.map((point,index)=>(
                        <div key={index} style={{padding:'9px 10px',borderRadius:10,background:'var(--canvas)',minWidth:0}}>
                          <div style={{fontSize:12,color:'var(--muted)'}}>第 {index+1} 次定位 · {point.captured_at || '时间未知'}</div>
                          {(point.address || (index === userDetail.user.location_history.length - 1 ? userDetail.user.location_address : '')) && <div className="admin-detail-content" style={{overflowWrap:'anywhere'}}>反查地址：{point.address || userDetail.user.location_address}</div>}
                          <div className="admin-detail-content" style={{overflowWrap:'anywhere'}}>纬度：{point.latitude ?? '—'}　经度：{point.longitude ?? '—'}</div>
                          {point.latitude != null && point.longitude != null && <a className="btn btn-secondary" style={{display:'inline-flex',marginTop:6,padding:'4px 10px',fontSize:12}} href={`https://www.google.com/maps?q=${encodeURIComponent(point.latitude+','+point.longitude)}`} target="_blank" rel="noreferrer">查看地图位置</a>}
                        </div>
                      ))}
                    </div>
                  ) : <span className="admin-detail-content">暂无历史定位记录</span>}
                </div>
              </div>
            </div>
            </details>

            <details className="admin-detail-section admin-collapsible-section" data-panel="edit">
              <summary className="admin-detail-summary">超管操作 · UID / 用户名 / 自定义标签</summary>
              <div className="admin-detail-section-content">
              
              <div className="admin-detail-grid" style={{ gridTemplateColumns: '1fr 1fr' }}>
                <div className="form-group" style={{ margin: '4px 0' }}>
                  <label style={{ fontSize: 12, color: 'var(--text-light)' }}>6-20 位字母或数字 UID</label>
                  <input
                    className="form-input"
                    style={{ fontSize: 13, fontFamily: 'monospace' }}
                    value={userEdit.newUid || ''}
                    maxLength={20}
                    autoComplete="off"
                    onChange={(e) => setUserEdit({ ...userEdit, newUid: e.target.value.replace(/[^A-Za-z0-9]/g, '').slice(0, 20) })}
                  />
                  <button className="btn btn-danger" style={{ marginTop: 6, padding: '4px 12px', fontSize: 12 }} onClick={saveUid}>保存 UID 并同步数据</button>
                </div>
                <div className="form-group" style={{ margin: '4px 0' }}>
                  <label style={{ fontSize: 12, color: 'var(--text-light)' }}>用户名</label>
                  <input className="form-input" style={{ fontSize: 13 }} value={userEdit.username} onChange={(e) => setUserEdit({ ...userEdit, username: e.target.value })} />
                  <button className="btn btn-primary" style={{ marginTop: 6, padding: '4px 12px', fontSize: 12 }} onClick={saveUsername}>保存用户名并发通知</button>
                </div>
                <div className="form-group" style={{ margin: '4px 0' }}>
                  <label style={{ fontSize: 12, color: 'var(--text-light)' }}>自定义标签（留空清除）</label>
                  <input className="form-input" style={{ fontSize: 13 }} value={userEdit.custom_tag} onChange={(e) => setUserEdit({ ...userEdit, custom_tag: e.target.value })} />
                  <div style={{ display: 'flex', gap: 8, alignItems: 'center', marginTop: 6 }}>
                    <input type="color" value={userEdit.tag_color || '#ff3b30'} onChange={(e) => setUserEdit({ ...userEdit, tag_color: e.target.value })} style={{ width: 40, height: 32, padding: 2 }} />
                    <span style={{ color: userEdit.tag_color || 'var(--primary)', fontSize: 13 }}>{userEdit.custom_tag || '标签预览'}</span>
                    <button className="btn btn-success" style={{ padding: '4px 12px', fontSize: 12 }} onClick={saveUserTags}>保存标签</button>
                  </div>
                </div>
              </div>
            </div>
            </details>

            <details className="admin-detail-section admin-collapsible-section" data-panel="security">
              <summary className="admin-detail-summary">账号安全状态</summary>
              <div className="admin-detail-section-content">
                <div className="admin-detail-grid">
                  <div className="admin-detail-item"><span className="admin-detail-label">登录密码</span><span>{userDetail.user.password_configured ? '已设置（仅验证，不可查看原文）' : '未设置'}</span></div>
                  <div className="admin-detail-item"><span className="admin-detail-label">支付密码</span><span>{userDetail.user.pay_password_configured ? '已设置（仅验证，不可查看原文）' : '未设置'}</span></div>
                </div>
                <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, marginTop: 10 }}>
                  <button className="btn btn-primary" onClick={() => resetUserCredential('login')}>重置登录密码</button>
                  <button className="btn btn-secondary" onClick={() => resetUserCredential('payment')}>重置支付密码</button>
                </div>
                <p className="muted" style={{ fontSize: 12 }}>重置后旧密码立即失效。系统只保存新的不可逆哈希，不向管理员返回任何密码明文；操作类型、UID、原因和时间写入服务端运行日志，不记录密码内容。</p>
              </div>
            </details>

            <details className="admin-detail-section admin-collapsible-section" data-panel="overview">
              <summary className="admin-detail-summary">个人资料</summary>
              <div className="admin-detail-section-content">
              
              <div className="admin-detail-grid">
                <div className="admin-detail-item"><span className="admin-detail-label">真实姓名</span><span>{userDetail.user.real_name || '—'}</span></div>
                <div className="admin-detail-item"><span className="admin-detail-label">班级</span><span>{userDetail.user.class_name || '—'}</span></div>
                <div className="admin-detail-item"><span className="admin-detail-label">邮箱</span><span>{userDetail.user.email || '—'}</span></div>
                <div className="admin-detail-item"><span className="admin-detail-label">提现绑定邮箱</span><span>{userDetail.user.bound_email || '未绑定'}</span></div>
                <div className="admin-detail-item"><span className="admin-detail-label">微信</span><span>{userDetail.user.wechat || '—'}</span></div>
                <div className="admin-detail-item"><span className="admin-detail-label">QQ</span><span>{userDetail.user.qq || '—'}</span></div>
                <div className="admin-detail-item"><span className="admin-detail-label">手机号</span><span>{userDetail.user.phone || '—'}</span></div>
                <div className="admin-detail-item"><span className="admin-detail-label">个性签名</span><span>{userDetail.user.bio || '—'}</span></div>
                <div className="admin-detail-item"><span className="admin-detail-label">学部</span><span>{userDetail.user.department === 'primary' ? '小学部' : userDetail.user.department === 'middle' ? '初中部' : '—'}</span></div>
                <div className="admin-detail-item"><span className="admin-detail-label">入学年份</span><span>{userDetail.user.grade != null ? `${userDetail.user.grade}级` : '—'}</span></div>
                <div className="admin-detail-item"><span className="admin-detail-label">身份标签</span><span>{userDetail.user.tag === 'graduate' ? '🎓 毕业生' : userDetail.user.tag === 'student' ? '📚 在校生' : '—'}{userDetail.user.grade_set_by_admin ? '（管理员确认）' : ''}</span></div>
              </div>
            </div>
            </details>

            <details className="admin-detail-section admin-collapsible-section" data-panel="activity">
              <summary className="admin-detail-summary">资料修改完整历史（修改前 / 修改后）</summary>
              <div className="admin-detail-section-content">
              
              {profileHistoryLoading ? <div className="loading">正在读取全部历史记录...</div> : userProfileHistory.length === 0 ? (
                <p className="muted">暂无历史记录</p>
              ) : (
                <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
                  {userProfileHistory.map((record) => {
                    const before = record.old_values || {};
                    const after = record.new_values || {};
                    const keys = [...new Set([...Object.keys(before), ...Object.keys(after)])].filter((key) => JSON.stringify(before[key]) !== JSON.stringify(after[key]));
                    return (
                      <div key={record.id} style={{ padding: 10, border: '1px solid var(--border)', borderRadius: 10, minWidth: 0 }}>
                        <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8, flexWrap: 'wrap', fontSize: 12 }}>
                          <strong>{record.action === 'baseline' ? '首次记录 / 当前资料基线' : record.actor_type === 'super' ? '超管修改' : '用户修改'}</strong>
                          <span className="post-time">{record.created_at || '—'}</span>
                        </div>
                        {record.reason && <div className="post-time" style={{ marginTop: 4 }}>原因：{record.reason}</div>}
                        {keys.length === 0 ? <div className="muted" style={{ marginTop: 6 }}>已记录当时填写内容</div> : (
                          <div style={{ marginTop: 8, display: 'grid', gap: 8 }}>
                            {keys.map((key) => (
                              <div key={key} style={{ minWidth: 0, fontSize: 12, overflowWrap: 'anywhere' }}>
                                <strong style={{ display: 'block', marginBottom: 4 }}>{PROFILE_HISTORY_LABELS[key] || key}</strong>
                                <div style={{ display: 'grid', gridTemplateColumns: 'minmax(0,1fr) minmax(0,1fr)', gap: 6, alignItems: 'stretch' }}>
                                  <div style={{ minWidth: 0, padding: '7px 8px', borderRadius: 8, background: 'var(--surface, rgba(120,130,150,.10))', overflowWrap: 'anywhere' }}>
                                    <span style={{ display: 'block', color: 'var(--text-light)', fontWeight: 600, marginBottom: 3 }}>修改前</span>
                                    {before[key] == null || before[key] === '' ? '（空）' : String(before[key])}
                                  </div>
                                  <div style={{ minWidth: 0, padding: '7px 8px', borderRadius: 8, background: 'var(--surface, rgba(120,130,150,.10))', overflowWrap: 'anywhere' }}>
                                    <span style={{ display: 'block', color: 'var(--text-light)', fontWeight: 600, marginBottom: 3 }}>修改后</span>
                                    {after[key] == null || after[key] === '' ? '（空）' : String(after[key])}
                                  </div>
                                </div>
                              </div>
                            ))}
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
            </details>

            <details className="admin-detail-section admin-collapsible-section" data-panel="edit">
              <summary className="admin-detail-summary">学部与毕业生确认</summary>
              <div className="admin-detail-section-content">
              
              <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
                <select className="form-input" style={{ width: 150 }} value={userEdit.department || ''} onChange={(e) => setUserEdit({ ...userEdit, department: e.target.value })}>
                  <option value="">未设置学部</option>
                  <option value="primary">小学部（满 6 年）</option>
                  <option value="middle">初中部（满 3 年）</option>
                </select>
                <input className="form-input" style={{ width: 140 }} type="number" placeholder="入学年份" value={userEdit.grade || ''} onChange={(e) => setUserEdit({ ...userEdit, grade: e.target.value })} />
                <button className="btn btn-success" onClick={saveUserGrade}>确认学部与年级</button>
              </div>
              <p style={{ marginTop: 6, fontSize: 12, color: 'var(--text-light)' }}>
                确认后系统按学部自动判定：小学部满 6 年、初中部满 3 年（过 9 月 1 日）授予「毕业生」。
              </p>
            </div>
            </details>

            <details className="admin-detail-section admin-collapsible-section" data-panel="edit">
              <summary className="admin-detail-summary">超管编辑个人资料（保存后通知用户）</summary>
              <div className="admin-detail-section-content">
              
              <div style={{ display: 'flex', alignItems: 'center', gap: 12, margin: '4px 0 10px' }}>
                <span className="avatar" style={{ width: 56, height: 56, fontSize: 20 }}>
                  {userEdit.avatar ? <img src={userEdit.avatar} alt="" /> : (userEdit.nickname || '?').slice(0, 1)}
                </span>
                <label className="btn btn-secondary" style={{ cursor: 'pointer', padding: '7px 12px', fontSize: 12 }}>
                  {userAvatarBusy ? '上传中...' : '上传用户头像'}
                  <input
                    type="file"
                    accept="image/*"
                    hidden
                    disabled={userAvatarBusy}
                    onChange={(e) => { uploadUserAvatar(e.target.files[0]); e.target.value = ''; }}
                  />
                </label>
                {userEdit.avatar && (
                  <button type="button" className="reply-link" onClick={() => setUserEdit({ ...userEdit, avatar: '' })}>移除</button>
                )}
              </div>
              <div className="admin-detail-grid" style={{ gridTemplateColumns: '1fr 1fr' }}>
                {[
                  ['nickname', '昵称'],
                  ['real_name', '真实姓名'],
                  ['class_name', '班级'],
                  ['phone', '手机号'],
                  ['email', '邮箱'],
                  ['wechat', '微信'],
                  ['qq', 'QQ'],
                  ['bio', '个性签名'],
                ].map(([key, label]) => (
                  <div className="form-group" style={{ margin: '4px 0' }} key={key}>
                    <label style={{ fontSize: 12, color: 'var(--text-light)' }}>{label}</label>
                    <input className="form-input" style={{ fontSize: 13 }} value={userEdit[key] || ''}
                      onChange={(e) => setUserEdit({ ...userEdit, [key]: e.target.value })} />
                  </div>
                ))}
              </div>
              <button className="btn btn-primary" style={{ marginTop: 6 }} onClick={saveAdminProfile}>保存个人信息并通知用户</button>
            </div>
            </details>

            <details className="admin-detail-section admin-collapsible-section" data-panel="activity">
              <summary className="admin-detail-summary">关注 / 粉丝</summary>
              <div className="admin-detail-section-content">
              
              <div style={{ display: 'flex', gap: 20, flexWrap: 'wrap', fontSize: 13, marginBottom: 8 }}>
                <span>关注 {userDetail.following?.length || 0} 人</span>
                <span>粉丝 {userDetail.followers?.length || 0} 人</span>
              </div>
              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10 }}>
                <div>
                  <div style={{ fontSize: 12, color: 'var(--text-light)', marginBottom: 4 }}>TA 关注的人</div>
                  {(userDetail.following || []).map((u) => (
                    <div key={`f-${u.uid}`} style={{ fontSize: 13, padding: '2px 0' }}>
                      {u.nickname} <span style={{ color: 'var(--text-light)' }}>@{u.username}</span>
                    </div>
                  ))}
                  {(userDetail.following || []).length === 0 && <div className="muted" style={{ fontSize: 12 }}>暂无</div>}
                </div>
                <div>
                  <div style={{ fontSize: 12, color: 'var(--text-light)', marginBottom: 4 }}>TA 的粉丝</div>
                  {(userDetail.followers || []).map((u) => (
                    <div key={`r-${u.uid}`} style={{ fontSize: 13, padding: '2px 0' }}>
                      {u.nickname} <span style={{ color: 'var(--text-light)' }}>@{u.username}</span>
                    </div>
                  ))}
                  {(userDetail.followers || []).length === 0 && <div className="muted" style={{ fontSize: 12 }}>暂无</div>}
                </div>
              </div>
            </div>
            </details>

            <details className="admin-detail-section admin-collapsible-section" data-panel="edit">
              <summary className="admin-detail-summary">鹏币操作（当前余额：{userDetail.user.coins ?? 0}）</summary>
              <div className="admin-detail-section-content">
              
              <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
                <input className="form-input" style={{ width: 150 }} type="number" min="1" placeholder="数量" value={userEdit.coinAmount || ''} onChange={(e) => setUserEdit({ ...userEdit, coinAmount: e.target.value })} />
                <input className="form-input" style={{ flex: 1, minWidth: 160 }} placeholder="必填理由" value={userEdit.coinReason || ''} onChange={(e) => setUserEdit({ ...userEdit, coinReason: e.target.value })} />
                <button className="btn btn-success" disabled={coinBusy} onClick={() => adjustCoins(userDetail.user.uid, userEdit.coinAmount, userEdit.coinReason, 1)}>发放</button>
                <button className="btn btn-danger" disabled={coinBusy} onClick={() => adjustCoins(userDetail.user.uid, userEdit.coinAmount, userEdit.coinReason, -1)}>收回</button>
              </div>
            </div>
            </details>

            <details className="admin-detail-section admin-collapsible-section" data-panel="activity">
              <summary className="admin-detail-summary">网络信息</summary>
              <div className="admin-detail-section-content">
              
              <div className="admin-detail-grid">
                <div className="admin-detail-item admin-detail-wide">
                  <span className="admin-detail-label">经纬度</span>
                  <span style={{ color: 'var(--warning)' }}>
                    {userDetail.user.latitude != null || userDetail.user.longitude != null
                      ? `${userDetail.user.latitude}, ${userDetail.user.longitude}`
                      : '—'}
                  </span>
                </div>
                <div className="admin-detail-item"><span className="admin-detail-label">附近的人展示</span><span>{userDetail.user.nearby_enabled ? '已开启' : '未开启'}</span></div>
                <div className="admin-detail-item admin-detail-wide">
                  <span className="admin-detail-label">定位历史列表（{(userDetail.user.location_history || []).length} 条）</span>
                  <div style={{ display: 'flex', flexDirection: 'column', gap: 5 }}>
                    {(userDetail.user.location_history || []).slice().reverse().map((point, index) => (
                      <span key={point.captured_at || index} style={{ fontSize: 12, color: 'var(--text-light)', wordBreak: 'break-all' }}>
                        {point.captured_at || '时间未知'} · 纬度 {point.latitude} · 经度 {point.longitude}
                      </span>
                    ))}
                    {!(userDetail.user.location_history || []).length && <span>暂无定位历史</span>}
                  </div>
                </div>
              </div>
            </div>
            </details>

            <details className="admin-detail-section admin-collapsible-section" data-panel="activity">
              <summary className="admin-detail-summary">历史帖子（{userDetail.posts.length}）</summary>
              <div className="admin-detail-section-content">
              
              {userDetail.posts.length === 0 ? (
                <p style={{ color: 'var(--text-light)', fontSize: 13 }}>该用户暂无帖子</p>
              ) : (
                <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                  {userDetail.posts.map((p) => (
                    <div key={p.id} style={{ border: '1px solid var(--border)', borderRadius: 8, padding: 10 }}>
                      <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap', fontSize: 12, color: 'var(--text-light)', marginBottom: 4 }}>
                        <span>#{p.id} · {p.category}</span>
                        <span className={`status-badge status-${p.status}`}>{p.status === 'pending' ? '待审核' : p.status === 'approved' ? '已通过' : '已驳回'}</span>
                        {p.is_anonymous && <span>匿名</span>}
                        <span>{p.created_at}</span>
                        <span>👍 {p.likes} · 👁 {p.views}</span>
                      </div>
                      <div style={{ fontSize: 13, whiteSpace: 'pre-wrap' }}>{p.content}</div>
                      {p.images && p.images.length > 0 && (
                        <div className="post-images" style={{ marginTop: 6 }}>
                          {p.images.map((img, i) => (<img key={i} src={img} alt="" style={{ width: 56, height: 56, objectFit: 'cover', marginRight: 4, cursor: 'pointer' }} onClick={() => setModalImg(img)} />))}
                        </div>
                      )}
                    </div>
                  ))}
                </div>
              )}
            </div>
            </details>

            <details className="admin-detail-section admin-collapsible-section" data-panel="activity">
              <summary className="admin-detail-summary">历史评论（{(userDetail.comments || []).length}）</summary>
              <div className="admin-detail-section-content">
              
              {(userDetail.comments || []).length === 0 ? (
                <p style={{ color: 'var(--text-light)', fontSize: 13 }}>该用户暂无评论</p>
              ) : (
                <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                  {userDetail.comments.map((c) => (
                    <div key={c.id} style={{ border: '1px solid var(--border)', borderRadius: 8, padding: 10 }}>
                      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, marginBottom: 4 }}>
                        <span style={{ fontSize: 12, color: 'var(--text-light)' }}>
                          #{c.id} · 帖子 #{c.post_id} · {c.created_at}{c.parent_id ? ' · 回复' : ''}
                        </span>
                        <button className="btn-danger" style={{ padding: '3px 10px', fontSize: 12 }} onClick={() => deleteUserComment(c.id)}>删除</button>
                      </div>
                      <div style={{ fontSize: 13, whiteSpace: 'pre-wrap' }}>{c.content}</div>
                      {c.post_content && (
                        <div style={{ fontSize: 12, color: 'var(--text-light)', marginTop: 4, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                          原帖：{c.post_content}
                        </div>
                      )}
                    </div>
                  ))}
                </div>
              )}
            </div>
            </details>

            <div className="admin-detail-actions">
              <button className="btn btn-primary" onClick={() => copyUserInfo(userDetail)}>📋 复制用户信息</button>
              <button className="btn btn-success" onClick={() => restoreReputation(userDetail.user.uid, userDetail.user.reputation)}>恢复信誉分</button>
              {userDetail.user.banned ? (
                <button className="btn btn-success" onClick={() => { unbanUser(userDetail.user.uid); }}>解封</button>
              ) : (
                <button className="btn btn-danger" onClick={() => { banUser(userDetail.user.uid); }}>封禁</button>
              )}
              <button className="btn btn-secondary" onClick={closeUserDetail}>关闭</button>
            </div>
          </div>
        </div></Portal>
      )}

      {editingApp && (
        <Portal><div className="modal-overlay" onClick={() => setEditingApp(null)}>
          <div className="modal-box admin-detail-box" onClick={(e) => e.stopPropagation()}>
            <div className="admin-detail-head">
              <h3>处理申请 · {editingApp.nickname} (@{editingApp.username})</h3>
              <button className="btn btn-secondary" onClick={() => setEditingApp(null)}>关闭</button>
            </div>

            <div className="admin-detail-section">
              <h4>申请内容</h4>
              <div className="admin-detail-content" style={{ whiteSpace: 'pre-wrap' }}>{editingApp.content}</div>
              {editingApp.images && editingApp.images.length > 0 && (
                <div className="post-images" style={{ marginTop: 8 }}>
                  {editingApp.images.map((img, i) => (<img key={i} src={img} alt="" style={{ cursor: 'pointer' }} onClick={() => setModalImg(img)} />))}
                </div>
              )}
            </div>

            <div className="admin-detail-section">
              <h4>申请者资料（可修改）</h4>
              <div className="admin-detail-grid" style={{ gridTemplateColumns: '1fr 1fr' }}>
                {[
                  { k: 'nickname', l: '昵称' },
                  { k: 'real_name', l: '真实姓名' },
                  { k: 'class_name', l: '班级' },
                  { k: 'email', l: '邮箱' },
                  { k: 'wechat', l: '微信' },
                  { k: 'qq', l: 'QQ' },
                  { k: 'phone', l: '手机号' },
                ].map((f) => (
                  <div className="form-group" key={f.k} style={{ margin: '4px 0' }}>
                    <label style={{ fontSize: 12, color: 'var(--text-light)' }}>{f.l}</label>
                    <input className="form-input" style={{ fontSize: 13 }} value={editForm[f.k] || ''} onChange={(e) => setEditForm((p) => ({ ...p, [f.k]: e.target.value }))} />
                  </div>
                ))}
                <div className="form-group" style={{ gridColumn: '1 / -1', margin: '4px 0' }}>
                  <label style={{ fontSize: 12, color: 'var(--text-light)' }}>个人简介</label>
                  <textarea className="form-textarea" style={{ fontSize: 13 }} rows={2} value={editForm.bio || ''} onChange={(e) => setEditForm((p) => ({ ...p, bio: e.target.value }))} />
                </div>
              </div>
            </div>

            <div className="admin-detail-section">
              <h4>年级与身份标签</h4>
              <div className="admin-detail-grid" style={{ gridTemplateColumns: '1fr 1fr' }}>
                <div className="form-group" style={{ margin: '4px 0' }}>
                  <label style={{ fontSize: 12, color: 'var(--text-light)' }}>入学年份（如 2022）</label>
                  <input className="form-input" style={{ fontSize: 13 }} type="number" value={editGrade} onChange={(e) => setEditGrade(e.target.value)} placeholder="留空则清除" />
                </div>
                <div className="form-group" style={{ margin: '4px 0' }}>
                  <label style={{ fontSize: 12, color: 'var(--text-light)' }}>身份标签（手动设置）</label>
                  <select className="form-input" style={{ fontSize: 13 }} value={editTag} onChange={(e) => setEditTag(e.target.value)}>
                    <option value="">（由年级自动判定）</option>
                    <option value="student">📚 在校生</option>
                    <option value="graduate">🎓 毕业生</option>
                  </select>
                </div>
              </div>
              <p style={{ fontSize: 12, color: 'var(--text-light)', margin: '6px 0 0' }}>
                {editingApp.grade_set_by_admin ? '✓ 年级由管理员设置，每年9月1日后若超过3年将自动标记为毕业生' : '年级尚未由管理员设置'}
              </p>
            </div>

            {isSuper && (editingApp.latitude != null || editingApp.longitude != null) && (
              <div className="admin-detail-section">
                <h4>📍 经纬度</h4>
                <div className="admin-detail-grid">
                  <div className="admin-detail-item"><span className="admin-detail-label">纬度</span><span>{editingApp.latitude}</span></div>
                  <div className="admin-detail-item"><span className="admin-detail-label">经度</span><span>{editingApp.longitude}</span></div>
                </div>
              </div>
            )}

            <div className="admin-detail-section">
              <h4>审核备注</h4>
              <textarea className="form-textarea" rows={2} placeholder="可填写处理意见（用户可见）" value={appNote} onChange={(e) => setAppNote(e.target.value)} />
            </div>

            <div className="admin-detail-actions">
              <button className="btn btn-primary" onClick={saveApplicantProfile} disabled={editSaving}>{editSaving ? '保存中...' : '保存资料修改'}</button>
              <button className="btn btn-success" onClick={() => processApplication(editingApp, 'approved')}>通过申请</button>
              <button className="btn btn-warning" onClick={() => processApplication(editingApp, 'rejected')}>驳回申请</button>
              <button className="btn btn-secondary" onClick={() => setEditingApp(null)}>关闭</button>
            </div>
          </div>
        </div></Portal>
      )}

      {groupDetail && (
        <Portal><div className="modal-overlay" onClick={() => setGroupDetail(null)}>
          <div className="modal-box admin-detail-box" onClick={(e) => e.stopPropagation()}>
            <div className="admin-detail-head">
              <h3>群聊详情 · {groupDetail.group.name}</h3>
              <button className="btn btn-secondary" onClick={() => setGroupDetail(null)}>关闭</button>
            </div>
            <div className="admin-detail-section">
              <h4>编辑群信息</h4>
              <div className="form-group">
                <label className="form-label">群名称</label>
                <input className="form-input" maxLength={30} value={groupEdit.name} onChange={(e) => setGroupEdit({ ...groupEdit, name: e.target.value })} />
              </div>
              <div className="form-group">
                <label className="form-label">群 UID（6-20 位字母或数字）</label>
                <input className="form-input" value={groupEdit.uid} onChange={(e) => setGroupEdit({ ...groupEdit, uid: e.target.value.replace(/[^A-Za-z0-9]/g, '').slice(0, 20) })} />
              </div>
              <div className="form-group">
                <label className="form-label">群头像</label>
                <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
                  <span className="avatar" style={{ width: 48, height: 48, fontSize: 18 }}>
                    {groupEdit.avatar ? <img src={groupEdit.avatar} alt="" /> : '👥'}
                  </span>
                  <label className="btn btn-secondary" style={{ cursor: 'pointer', padding: '7px 12px', fontSize: 12 }}>
                    {groupAvatarBusy ? '上传中...' : '上传群头像'}
                    <input
                      type="file"
                      accept="image/*"
                      hidden
                      disabled={groupAvatarBusy}
                      onChange={(e) => { uploadGroupAvatar(e.target.files[0]); e.target.value = ''; }}
                    />
                  </label>
                  {groupEdit.avatar && (
                    <button type="button" className="reply-link" onClick={() => setGroupEdit({ ...groupEdit, avatar: '' })}>移除</button>
                  )}
                </div>
              </div>
              <div className="form-group">
                <label className="form-label">群主 UID</label>
                <input className="form-input" value={groupEdit.ownerUid} onChange={(e) => setGroupEdit({ ...groupEdit, ownerUid: e.target.value.trim() })} />
              </div>
              <label style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 10, fontSize: 13 }}>
                <input type="checkbox" checked={groupEdit.joinApproval} onChange={(e) => setGroupEdit({ ...groupEdit, joinApproval: e.target.checked })} />
                开启入群验证
              </label>
              <button className="btn btn-primary" disabled={groupSaving} onClick={saveGroup}>{groupSaving ? '保存中...' : '保存修改'}</button>
            </div>
            <div className="admin-detail-section">
              <h4>成员（{groupDetail.members.length}）</h4>
              <div style={{ maxHeight: 180, overflowY: 'auto' }}>
                {groupDetail.members.map((m) => (
                  <div key={m.uid} style={{ display: 'flex', gap: 8, alignItems: 'center', padding: '5px 0', borderBottom: '1px solid var(--border)' }}>
                    <span style={{ flex: 1, fontSize: 13 }}>{m.nickname || m.username || m.uid}{m.role === 'owner' ? ' · 群主' : ''}</span>
                    <span style={{ fontSize: 12, color: 'var(--text-light)' }}>UID {m.uid}</span>
                  </div>
                ))}
              </div>
            </div>
            <div className="admin-detail-section">
              <h4>全部消息（{groupDetail.messages.length}）· 含撤回前内容</h4>
              <div style={{ maxHeight: 360, overflowY: 'auto', display: 'flex', flexDirection: 'column', gap: 6 }}>
                {groupDetail.messages.map((m) => {
                  const media = m.recalled ? m.original_media : m.media;
                  const text = m.recalled
                    ? (m.original_content || (media && media.length ? '[图片/视频/语音/文件]' : '[消息]'))
                    : (m.content || (media && media.length ? '[图片/视频/语音/文件]' : '[消息]'));
                  return (
                    <div key={m.id} style={{ background: 'var(--bg)', padding: '7px 9px', borderRadius: 8, fontSize: 13 }}>
                      <div style={{ fontSize: 11, color: 'var(--text-light)' }}>
                        {m.nickname || m.from_uid} · {m.created_at}
                        {m.recalled ? ` · 已撤回${m.recalled_at ? `（${m.recalled_at}）` : ''}` : ''}
                      </div>
                      <div style={m.recalled ? { color: 'var(--danger)' } : undefined}>
                        {m.recalled ? `撤回前：${text}` : text}
                      </div>
                    </div>
                  );
                })}
                {groupDetail.messages.length === 0 && <p className="muted">暂无消息</p>}
              </div>
            </div>
          </div>
        </div></Portal>
      )}

      {msgTarget && (
        <Portal><div className="modal-overlay" onClick={() => setMsgTarget(null)}>
          <div className="modal-box admin-detail-box" onClick={(e) => e.stopPropagation()}>
            <div className="admin-detail-head">
              <h3>私信查看 · {msgTarget.nickname} (@{msgTarget.username})</h3>
              <button className="btn btn-secondary" onClick={() => setMsgTarget(null)}>关闭</button>
            </div>
            <div className="admin-detail-section">
              <h4>会话列表</h4>
              {msgConvs.length === 0 ? (
                <p style={{ color: 'var(--text-light)', fontSize: 13 }}>暂无会话</p>
              ) : msgConvs.map((c) => (
                <button
                  key={c.uid}
                  className="admin-post"
                  style={{ width: '100%', textAlign: 'left', border: '1px solid var(--border)', background: msgPeer === c.uid ? 'var(--primary-light)' : 'var(--card)' }}
                  onClick={() => openPeer(c.uid)}
                >
                  <div style={{ fontWeight: 600, fontSize: 13 }}>{c.nickname || c.uid}</div>
                  <div style={{ fontSize: 12, color: 'var(--text-light)' }}>{c.last_content} · {c.last_time}</div>
                </button>
              ))}
            </div>
            {msgPeer && (
              <div className="admin-detail-section">
                <h4>完整会话</h4>
                {msgLoading ? (
                  <div className="loading">加载中...</div>
                ) : msgList.length === 0 ? (
                  <p style={{ color: 'var(--text-light)', fontSize: 13 }}>暂无消息</p>
                ) : (
                  <div style={{ maxHeight: 320, overflowY: 'auto', display: 'flex', flexDirection: 'column', gap: 6 }}>
                    {msgList.map((m) => (
                      <div
                        key={m.id}
                        style={{
                          alignSelf: m.from_uid === msgTarget.uid ? 'flex-start' : 'flex-end',
                          background: m.from_uid === msgTarget.uid ? 'var(--bg)' : 'var(--primary-light)',
                          padding: '8px 10px', borderRadius: 10, maxWidth: '82%', fontSize: 13,
                        }}
                      >
                        <div style={m.recalled ? { color: 'var(--danger)' } : undefined}>
                          {m.recalled
                            ? `已撤回（原内容：${m.original_content || (m.original_media ? '[图片/视频/语音/文件]' : '无')}）`
                            : (m.content || (m.media ? '[图片/视频/语音/文件]' : '无'))}
                        </div>
                        <div style={{ fontSize: 11, color: 'var(--text-light)' }}>{m.from_uid === msgTarget.uid ? '该用户' : '对方'} · {m.created_at}</div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}
          </div>
        </div></Portal>
      )}
    </div>
  );
}
