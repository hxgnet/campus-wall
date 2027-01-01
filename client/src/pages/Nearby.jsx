import { AppIcon } from '../components/IconPicker.jsx';
import { useCallback, useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { api } from '../api.js';
import { useAuth } from '../AuthContext.jsx';
import { AppIcon } from '../components/IconPicker.jsx';
import { appAlert, appConfirm } from '../components/AppDialog.jsx';

function requestLocation() {
  return new Promise((resolve, reject) => {
    if (!navigator.geolocation) {
      reject(new Error('当前设备或 WebView 不支持定位，请检查系统定位权限'));
      return;
    }
    navigator.geolocation.getCurrentPosition(
      (position) => resolve({
        latitude: position.coords.latitude,
        longitude: position.coords.longitude,
      }),
      (error) => {
        const message = error.code === 1 ? '你拒绝了定位权限，请在手机系统设置中允许校园墙获取位置'
          : error.code === 2 ? '暂时无法获取位置，请检查手机定位服务'
          : '定位超时，请稍后重试';
        reject(new Error(message));
      },
      { enableHighAccuracy: true, timeout: 20000, maximumAge: 0 }
    );
  });
}

export default function Nearby() {
  const navigate = useNavigate();
  const { user } = useAuth();
  const [enabled, setEnabled] = useState(false);
  const [hasLocation, setHasLocation] = useState(false);
  const [users, setUsers] = useState([]);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);

  const refresh = useCallback(async () => {
    setLoading(true);
    try {
      const result = await api.getNearbyUsers();
      setEnabled(!!result.enabled);
      setHasLocation(!!result.has_location);
      setUsers(result.users || []);
    } catch (error) {
      appAlert(error.message || '附近的人加载失败');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { refresh(); }, [refresh]);

  const captureAndSave = async () => {
    const point = await requestLocation();
    await api.saveMyLocation(point.latitude, point.longitude);
    setHasLocation(true);
  };

  const enableNearby = async () => {
    const ok = await appConfirm(
      '开启后，校园墙会在你主动获取位置时保存经纬度记录，并用于计算附近用户的大致距离。其他用户只会看到约数距离，不会看到你的具体经纬度。不会在后台持续追踪。',
      { title: '开启附近的人', okText: '同意并获取一次位置' }
    );
    if (!ok) return;
    setBusy(true);
    try {
      await captureAndSave();
      await api.setNearbyVisibility(true);
      setEnabled(true);
      await refresh();
    } catch (error) {
      appAlert(error.message || '开启附近的人失败');
    } finally {
      setBusy(false);
    }
  };

  const updateLocation = async () => {
    setBusy(true);
    try {
      await captureAndSave();
      await refresh();
      appAlert('位置已更新并追加保存到你的定位记录列表');
    } catch (error) {
      appAlert(error.message || '位置更新失败');
    } finally {
      setBusy(false);
    }
  };

  const disableNearby = async () => {
    const ok = await appConfirm('关闭后，你将不会出现在其他人的附近列表中。已保存的定位历史仍保留在账号资料中。', {
      title: '关闭附近的人', okText: '关闭展示', danger: true,
    });
    if (!ok) return;
    setBusy(true);
    try {
      await api.setNearbyVisibility(false);
      setEnabled(false);
      setUsers([]);
    } catch (error) {
      appAlert(error.message || '设置失败');
    } finally {
      setBusy(false);
    }
  };

  if (!user) return <div className="page"><div className="container"><div className="empty">请先登录后使用附近的人</div><button className="btn btn-primary" onClick={() => navigate('/login')}>去登录</button></div></div>;

  return (
    <div className="page nearby-page">
      <div className="container nearby-container">
        <button type="button" className="back-btn" onClick={() => navigate(-1)}>← 返回</button>
        <header className="section-page-heading"><span className="page-eyebrow">DISCOVER · NEARBY</span><h1 className="page-title">附近的人</h1><p>仅展示距离，不向其他用户公开你的具体经纬度。</p></header>
        <div className="detail-card" style={{ marginBottom: 14 }}>
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12 }}>
            <div>
              <strong>附近可见状态</strong>
              <div className="anon-hint" style={{ textAlign: 'left', marginTop: 4 }}>
                {enabled ? '已开启：其他已开启此功能的用户可看到你' : '未开启：你不会出现在其他人的附近列表'}
              </div>
            </div>
            <span style={{ color: enabled ? 'var(--success)' : 'var(--text-light)', fontWeight: 700 }}>{enabled ? '已开启' : '已关闭'}</span>
          </div>
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginTop: 14 }}>
            {!enabled ? (
              <button type="button" className="btn btn-primary" disabled={busy} onClick={enableNearby}>{busy ? '处理中…' : '开启并获取位置'}</button>
            ) : (
              <>
                <button type="button" className="btn btn-primary" disabled={busy} onClick={updateLocation}>{busy ? '处理中…' : <><AppIcon name="MapPin" size={15}/> 手动更新位置</>}</button>
                <button type="button" className="btn btn-secondary" disabled={busy} onClick={disableNearby}>关闭附近展示</button>
              </>
            )}
          </div>
          <p className="anon-hint" style={{ textAlign: 'left', marginTop: 12 }}>
            {hasLocation ? '已保存位置。每次你主动点击更新，才会新增一条经纬度记录；不会自动或后台持续定位。' : '尚未保存位置。首次开启时需要你主动点击按钮并授权定位；授权后只获取本次位置。'}
            <br />每次成功获取的位置都会上传并追加到账号的定位历史列表；精确经纬度仅供本人账号资料及超管查看，其他用户只看到按米计算的距离，不会看到你的具体经纬度。附近列表最多显示 50 公里内的用户。
          </p>
        </div>

        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', margin: '18px 0 10px' }}>
          <h2 style={{ fontSize: 17 }}>附近用户</h2>
          <button type="button" className="btn btn-secondary" style={{ padding: '6px 10px', fontSize: 12 }} onClick={refresh}>刷新列表</button>
        </div>
        {loading ? <div className="loading">正在查找附近的人…</div> :
          !enabled ? <div className="empty">开启附近的人后即可查看附近用户</div> :
          users.length === 0 ? <div className="empty">暂时没有附近用户，邀请同学开启后即可互相发现</div> :
          users.map((item) => (
            <button key={item.uid} type="button" onClick={() => navigate('/profile/' + item.uid)}
              className="detail-card" style={{ width: '100%', border: '1px solid var(--border)', display: 'flex', alignItems: 'center', gap: 12, textAlign: 'left', marginBottom: 10, cursor: 'pointer', color: 'var(--text)' }}>
              <span className="post-avatar" style={{ width: 46, height: 46, fontSize: 20 }}>
                {item.avatar ? <img src={item.avatar} alt="" /> : (item.nickname || '?').slice(0, 1)}
              </span>
              <span style={{ minWidth: 0, flex: 1 }}>
                <strong style={{ display: 'block' }}>{item.nickname || item.username}</strong>
                <span className="anon-hint" style={{ display: 'block', textAlign: 'left' }}>{item.bio || '这位同学还没有填写签名'}</span>
              </span>
              <span style={{ color: 'var(--primary)', fontWeight: 700, whiteSpace: 'nowrap' }}>{Number(item.distance_m || 0).toLocaleString('zh-CN') + ' 米'}</span>
            </button>
          ))
        }
      </div>
    </div>
  );
}
