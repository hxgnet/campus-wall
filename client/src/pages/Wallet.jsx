import { useEffect, useRef, useState } from 'react';
import { QRCodeSVG } from 'qrcode.react';
import { useNavigate } from 'react-router-dom';
import { api } from '../api.js';
import { useAuth } from '../AuthContext.jsx';
import Portal from '../components/Portal.jsx';
import AgreementModal from '../components/AgreementModal.jsx';
import { appPrompt, appConfirm } from '../components/AppDialog.jsx';

const TYPE_LABEL = {
  admin_grant: '超管发放',
  admin_deduct: '超管收回',
  reclaim: '系统回收',
  transfer_in: '转账收入',
  transfer_out: '转账支出',
  withdraw: '提现',
  withdraw_refund: '提现退回',
  referral_reward: '邀请奖励',
  checkin_reward: '签到奖励',
  checkin_makeup: '补签支出',
};

export default function Wallet() {
  const navigate = useNavigate();
  const { user } = useAuth();
  const uid = user?.uid || '';
  const [data, setData] = useState(() => { try { return JSON.parse(localStorage.getItem('campus-wall:wallet:' + uid) || 'null') || { coins: 0, logs: [], sent: [], received: [] }; } catch { return { coins: 0, logs: [], sent: [], received: [] }; } });
  useEffect(() => { try { localStorage.setItem('campus-wall:wallet:' + uid, JSON.stringify(data)); } catch {} }, [data, uid]);
  const [referrals, setReferrals] = useState({ invited: [], total: 0, hasUsed: false });
  const [inviteCode, setInviteCode] = useState('');
  const [inviteBusy, setInviteBusy] = useState(false);
  const [showReward, setShowReward] = useState(false);
  const [weekly, setWeekly] = useState(null);
  const [weeklyBusy, setWeeklyBusy] = useState(false);
  const [showReceiveQr, setShowReceiveQr] = useState(false);
  const [showScanner, setShowScanner] = useState(false);
  const [payeeProfile, setPayeeProfile] = useState(null);
  const receiveQrRef = useRef(null);
  const [receiveQrImage, setReceiveQrImage] = useState('');
  const [qrFormat, setQrFormat] = useState('png');
  const [avatarQrSrc, setAvatarQrSrc] = useState('');
  const [showTransfer, setShowTransfer] = useState(false);
  const [transferTo, setTransferTo] = useState('');
  const [transferAmount, setTransferAmount] = useState('');
  const [transferNote, setTransferNote] = useState('');
  const [transferPwd, setTransferPwd] = useState('');
  const [transferBusy, setTransferBusy] = useState(false);
  const [payeeLoading, setPayeeLoading] = useState(false);
  const videoRef = useRef(null);
  const streamRef = useRef(null);
  const scanFrameRef = useRef(null);
  const [showAgreement, setShowAgreement] = useState(false);
  // 支付密码
  const [paySet, setPaySet] = useState(null);
  const [showPay, setShowPay] = useState(false);
  const [payOld, setPayOld] = useState('');
  const [payNew, setPayNew] = useState('');
  const [payConfirm, setPayConfirm] = useState('');
  const [payBusy, setPayBusy] = useState(false);

  useEffect(() => {
    api.getPayPasswordStatus().then((r) => setPaySet(!!r.set)).catch(() => setPaySet(false));
    api.getWeeklyCheckin().then(setWeekly).catch(() => {});
  }, []);

  // 将头像预先转为 data URL，确保二维码导出为 PNG/JPG 时不会因跨域图片污染画布。
  useEffect(() => {
    let alive = true;
    setAvatarQrSrc('');
    if (!user?.avatar) return undefined;
    fetch(user.avatar, { mode: 'cors', credentials: 'same-origin' })
      .then((response) => { if (!response.ok) throw new Error('头像读取失败'); return response.blob(); })
      .then((blob) => new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(reader.result);
        reader.onerror = reject;
        reader.readAsDataURL(blob);
      }))
      .then((dataUrl) => { if (alive) setAvatarQrSrc(String(dataUrl)); })
      .catch(() => { if (alive) setAvatarQrSrc(''); });
    return () => { alive = false; };
  }, [user?.avatar]);

  const acceptPaymentQr = (rawValue) => {
    const raw = String(rawValue || '').trim();
    let targetUid = '';
    const legacy = raw.match(/^PENG_BI_RECEIVE:([A-Za-z0-9_-]{3,64})$/);
    if (legacy) targetUid = legacy[1];
    else {
      try {
        const parsed = new URL(raw, window.location.origin);
        const allowedHosts = [window.location.host, 'psxyq.pages.dev'];
        if (allowedHosts.includes(parsed.host) && (parsed.pathname === '/pay' || parsed.pathname === '/pay/')) {
          targetUid = parsed.searchParams.get('to') || '';
        }
      } catch {}
    }
    if (!/^[A-Za-z0-9_-]{3,64}$/.test(targetUid)) {
      alert('这不是有效的鹏币收款码，请使用校园墙钱包生成的收款码。');
      return false;
    }
    setTransferTo(targetUid);
    setPayeeProfile(null);
    api.getUser(targetUid).then(setPayeeProfile).catch(() => {});
    setShowScanner(false);
    setShowTransfer(true);
    return true;
  };

  // 外部扫码器打开 /pay?to=UID 后，登录用户自动进入付款确认。
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const targetUid = params.get('to');
    if (!targetUid) return;
    if (!uid) {
      sessionStorage.setItem('campus-wall:pending-payment-uid', targetUid);
      navigate('/login?redirect=' + encodeURIComponent(window.location.pathname + window.location.search), { replace: true });
      return;
    }
    if (targetUid !== uid) {
      acceptPaymentQr(window.location.href);
      const amount = params.get('amount') || '';
      const note = params.get('note') || '';
      if (/^\\d{1,6}$/.test(amount) && Number(amount) > 0) setTransferAmount(amount);
      if (note) setTransferNote(note.slice(0, 60));
    } else alert('这是你自己的收款码，无需向自己付款。');
    window.history.replaceState({}, '', '/wallet');
  }, [uid]);

  // 仅解码校园墙内部 PENG_BI_RECEIVE 收款码；实际转账仍由服务端校验支付密码和余额。
  useEffect(() => {
    if (!showScanner) return undefined;
    let stopped = false;
    let detector;
    const stop = () => {
      stopped = true;
      if (scanFrameRef.current) cancelAnimationFrame(scanFrameRef.current);
      if (streamRef.current) streamRef.current.getTracks().forEach((track) => track.stop());
      streamRef.current = null;
    };
    const start = async () => {
      try {
        if (!('BarcodeDetector' in window)) throw new Error('当前浏览器暂不支持摄像头二维码识别，请使用最新版 Chrome。');
        if (!navigator.mediaDevices?.getUserMedia) throw new Error('无法调用摄像头，请确认使用 HTTPS 并允许摄像头权限。');
        detector = new window.BarcodeDetector({ formats: ['qr_code'] });
        streamRef.current = await navigator.mediaDevices.getUserMedia({ video: { facingMode: { ideal: 'environment' } }, audio: false });
        if (stopped) return;
        const video = videoRef.current;
        if (!video) return;
        video.srcObject = streamRef.current;
        await video.play();
        const scan = async () => {
          if (stopped || !videoRef.current) return;
          try {
            const codes = await detector.detect(videoRef.current);
            if (codes.length) {
              const raw = String(codes[0].rawValue || '').trim();
              stop();
              acceptPaymentQr(raw);
              return;
            }
          } catch (e) { /* 等待下一帧继续识别 */ }
          if (!stopped) scanFrameRef.current = requestAnimationFrame(scan);
        };
        scan();
      } catch (e) {
        stop();
        setShowScanner(false);
        alert(e.message || '无法启动二维码扫描，请检查摄像头权限。');
      }
    };
    start();
    return stop;
  }, [showScanner]);

  const decodeQrImage = async (file) => {
    if (!file) return;
    try {
      if (!('BarcodeDetector' in window)) throw new Error('当前 WebView 不支持图片二维码识别，请更新 WebView 或使用最新版 Chrome。');
      const detector = new window.BarcodeDetector({ formats: ['qr_code'] });
      const bitmap = await createImageBitmap(file);
      try {
        const codes = await detector.detect(bitmap);
        const raw = String(codes?.[0]?.rawValue || '').trim();
        if (!acceptPaymentQr(raw)) throw new Error('未识别到有效的校园墙鹏币收款码');
      } finally { bitmap.close?.(); }
    } catch (e) { alert(e.message || '图片解码失败'); }
  };

  const PAYMENT_CORNER_MARK = 'data:image/jpeg;base64,/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAA4KCw0LCQ4NDA0QDw4RFiQXFhQUFiwgIRokNC43NjMuMjI6QVNGOj1OPjIySGJJTlZYXV5dOEVmbWVabFNbXVn/2wBDAQ8QEBYTFioXFypZOzI7WVlZWVlZWVlZWVlZWVlZWVlZWVlZWVlZWVlZWVlZWVlZWVlZWVlZWVlZWVlZWVlZWVlZWVlZWVn/wAARCAEAAQADASIAAhEBAxEB/8QAHAABAQACAwEBAAAAAAAAAAAAAAcFBgMECAIB/8QASBAAAQMCAgUEDA0CBwEBAAAAAQACAwQFBhESITFBUQcTYbIUIiM2UnFygZGhscEVJDI1QkNUVWJzdJPRF/AWM1NkouHxgtL/xAAUAQEAAAAAAAAAAAAAAAAAAAAA/8QAFBEBAAAAAAAAAAAAAAAAAAAAAP/aAAwDAQACEQMRAD8AmyIiAiIgIiICIiAiIgIiICIiAiIgIiICIiAiIgIiICIiAiIgIiICIiAiIgIiICIiAiIgIiICIiAiIgIqnhPA1sls0FZcojUTVDA8NLiGsadmzfksJjPBBtTDXWwPkox/mRk5ui6elvsQaOiIgIiICIiAiIgIiICIiAiIgIiICIiAiIgIiICIiAiIgIiICIiCpcn2K4p6aGz1rgyeMaMDydUg3N8Y9a39zQ5pa4AgjIg715vaS1wc0kEHMEblVsD4zFxay23OQCsAyjlP1vQfxe1Bg8cYMNuc+5WyMmjJzliH1XSPw+xaIvSLmhzS1wBBGRB3qU44wYbc59ytkZNGTnLEPqukfh9iDREREBERAREQEREBERAREQEREBERAREQEREBERAREQEREBfcUUk0gjiY6R52NaMyfMtuwngeovLWVdaXU1CdbdXby+LgOlVK12egtEIjoaWOEb3AZud4ztKCOUuDL/AFTQ5lukY075SGeonNdk4CxHFk9tK0uGsaMzcx61aUQapha8XJrWW7EFLNBVDVHO9vay9Bds0vatqc0OaWuAIIyIO9Ms9q/UEox3g5ttDrlbWEUpPdYh9WTvH4fYtEXo+WNk0T45Wh8bwWuaRmCDuUWxphl9guGnCC6gnOcTvAPgn+9iDWUREBERAX6WkAEg5HYclnMGUFPcsT0dPVgOhJc4sOx2QJA9StdTbqOro3Us9NE+AjR0C0ZAdHBB53RZvFNglw/dX07s3U783QyeE3h4xvWEQEREBERAREQEREBERAREQEREBbhgLDAvVaausZnQ07tbTskd4Pi4rUY2OkkbGwZucQ0AbyVf7FbI7PZ6aijA7mztz4TjrJ9KDINaGtDWgAAZADctRxPjmksr3UtK0VdY3U4A9pGek8egL6x9iN1ltraelfo1lVmGuG1jd7vHuH/SjZJcSSSSdZJQbBX40v1c8k1z4GnYyDtAPRr9a6UeIr1E7SZdazPpmcfasWiDebLyj3Cle1lzY2sh2F7QGyD0aiqZarrR3ekbU0MzZYztG9p4EbivPSqPJN83XH81vsQUFdO6W6nu1vlo6tmlFIMulp3EdIXzeqqShs1bVQ5c5DC6RuezMDNcVgvVPfbZHWU5yJ1SRk62O3goInfrNUWK5yUdSM8tcbwNT27iFjFdsVYfhxBbHQuyZUx5uhk8E8D0FQ+rpZqKqlpqmMxzRO0XNO4oOFERBsOBO/G3eU7qFXFQ7AnfjbvKd1CrigxGJbHDf7U+lkybKO2ik8B38cVC62kmoauWlqWGOaJxa5p3FeigQdhB3alpHKJhoXCiNzpGfGqdvdGgf5jB7x7EElREQEREBERAREQEREBERAREQEREBERAREQEREBERAREQEREBbhgLDAvVaausZnQ07tbTskd4Pi4rUY2OkkbGwZucQ0AbyVf7FbI7PZ6aijA7mztz4TjrJ9KDINaGtDWgAAZADctRxPjmksr3UtK0VdY3U4A9pGek8egL6x9iN1ltraelfo1lVmGuG1jd7vHuH/SjZJcSSSSdZJQbBX40v1c8k1z4GnYyDtAPRr9a6UeIr1E7SZdazPpmcfasWiDebLyj3Cle1lzY2sh2F7QGyD0aiqZarrR3ekbU0MzZYztG9p4EbivPSqPJN83XH81vsQUFdO6W6nu1vlo6tmlFIMulp3EdIXzeqqShs1bVQ5c5DC6RuezMDNcVgvVPfbZHWU5yJ1SRk62O3goInfrNUWK5yUdSM8tcbwNT27iFjFdsVYfhxBbHQuyZUx5uhk8E8D0FQ+rpZqKqlpqmMxzRO0XNO4oOFERBsOBO/G3eU7qFXFQ7AnfjbvKd1CrigxGJbHDf7U+lkybKO2ik8B38cVC62kmoauWlqWGOaJxa5p3FeigQdhB3alpHKJhoXCiNzpGfGqdvdGgf5jB7x7EElREQEREBERAREQEREBERAREQEREBERAREQEREBERAREQEREBULA2C+yDHc7rH3H5UMDh8v8Thw4DeutyeYYiukrrlWtD6aB+jHGdj3jXmegalWNQHABA1AcAFMsdY057nLXaZe5/JmnaflcWtPDiUx1jTnuctdpl7n8madp+Vxa08OJU7QEREBERAREQEREBERAREQEREBERAREQEREBERAREQEREBERBu2CMYwWKmloq6OR0Dn84x8YzLSRrBHDUubFmPjcqZ1FaWyQwP1SSu1OcOAG4LQ0QEREBERAREQEREBERAREQEREBERAREQEREBERAREQEREBERAREQEREBERAREQEREBERAREQEREBERAREQEREBERAREQf//Z';
  const saveReceiveQr = () => {
    try {
      const svg = receiveQrRef.current?.querySelector?.('svg');
      if (!svg) { alert('收款码还未准备好，请稍后重试'); return; }
      const source = new XMLSerializer().serializeToString(svg);
      const svgBlob = new Blob([source], { type: 'image/svg+xml;charset=utf-8' });
      const objectUrl = URL.createObjectURL(svgBlob);
      const image = new Image();
      image.onload = () => {
        try {
          // 720×720 位图：二维码本体占 660px，右下角保留独立标识区，不遮挡定位点和编码模块。
          const canvas = document.createElement('canvas');
          canvas.width = 720;
          canvas.height = 720;
          const context = canvas.getContext('2d');
          if (!context) throw new Error('无法生成图片');
          context.fillStyle = '#ffffff';
          context.fillRect(0, 0, canvas.width, canvas.height);
          context.drawImage(image, 0, 0, 660, 660);
          const mark = new Image();
          mark.onload = () => {
            context.drawImage(mark, 666, 666, 46, 46);
            const mime = qrFormat === 'jpg' ? 'image/jpeg' : 'image/png';
            setReceiveQrImage(canvas.toDataURL(mime, 0.94));
          };
          mark.onerror = () => {
            const mime = qrFormat === 'jpg' ? 'image/jpeg' : 'image/png';
            setReceiveQrImage(canvas.toDataURL(mime, 0.94));
          };
          mark.src = PAYMENT_CORNER_MARK;
        } catch (error) {
          alert(error.message || '收款码图片生成失败');
        } finally { URL.revokeObjectURL(objectUrl); }
      };
      image.onerror = () => { URL.revokeObjectURL(objectUrl); alert('收款码图片生成失败，请重试'); };
      image.src = objectUrl;
    } catch (error) {
      alert(error.message || '无法生成收款码图片');
    }
  };

  const exportQrImage = async () => {
    if (!receiveQrImage) { alert('请先生成收款码图片'); return; }
    const extension = qrFormat === 'jpg' ? 'jpg' : 'png';
    const mime = qrFormat === 'jpg' ? 'image/jpeg' : 'image/png';
    try {
      const response = await fetch(receiveQrImage);
      if (!response.ok) throw new Error('收款码图片读取失败');
      const blob = await response.blob();
      const file = new File([blob], `鹏墙-我的收款码.${extension}`, { type: mime });
      if (navigator.share && (!navigator.canShare || navigator.canShare({ files: [file] }))) {
        await navigator.share({ files: [file], title: '鹏墙-我的收款码', text: '我的鹏墙收款码' });
        return;
      }
      const objectUrl = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = objectUrl;
      link.download = `鹏墙-我的收款码.${extension}`;
      link.style.position = 'fixed';
      link.style.left = '-10000px';
      document.body.appendChild(link);
      link.click();
      link.remove();
      setTimeout(() => URL.revokeObjectURL(objectUrl), 60000);
      alert('已尝试保存位图图片。如未保存，请在系统分享面板选择“保存到相册/文件”。');
    } catch (error) {
      if (error?.name === 'AbortError') return;
      alert('保存收款码失败：' + (error.message || '请检查 APK 的文件分享/下载权限'));
    }
  };

  const createTransferLink = async () => {
    const target = transferTo.trim();
    const amountText = transferAmount.trim();
    const amount = amountText ? Number(amountText) : null;
    if (!/^[A-Za-z0-9_-]{3,64}$/.test(target)) { alert('请先填写正确的收款用户 ID'); return; }
    if (amountText && (!Number.isInteger(amount) || amount <= 0 || amount > 100000)) { alert('请填写有效的转账数量'); return; }
    const link = new URL('/pay', window.location.origin);
    link.searchParams.set('to', target);
    if (amount != null) link.searchParams.set('amount', String(amount));
    if (transferNote.trim()) link.searchParams.set('note', transferNote.trim().slice(0, 60));
    const url = link.toString();
    const shareText = amount == null
      ? '请通过鹏墙向该账号付款，打开链接后填写金额并确认。'
      : `请通过鹏墙向该账号支付 ${amount} 鹏币，打开链接后核对信息并确认。`;
    try {
      if (navigator.share) {
        await navigator.share({ title: '鹏墙鹏币付款', text: shareText, url });
        return;
      }
    } catch (error) {
      if (error?.name === 'AbortError') return;
    }
    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(url);
      } else {
        const input = document.createElement('textarea');
        input.value = url;
        input.style.position = 'fixed';
        input.style.opacity = '0';
        document.body.appendChild(input);
        input.focus();
        input.select();
        const copied = document.execCommand('copy');
        input.remove();
        if (!copied) throw new Error('复制功能不可用');
      }
      alert('付款链接已复制，可以粘贴发送给对方。');
    } catch {
      await appPrompt('请复制下面的付款链接', url);
    }
  };

  const submitTransfer = async (e) => {
    e.preventDefault();
    const target = transferTo.trim();
    if (!/^[A-Za-z0-9_-]{3,64}$/.test(target)) { alert('请先扫描或输入正确的收款用户 ID'); return; }
    if (target === uid) { alert('不能向自己转账'); return; }
    const amount = Number(transferAmount);
    if (!Number.isInteger(amount) || amount <= 0 || amount > 100000) { alert('请输入 1–100000 之间的整数鹏币数量'); return; }
    if (!/^\d{6}$/.test(transferPwd)) { alert('请输入 6 位支付密码'); return; }
    const fee = Math.max(1, Math.ceil(amount * 0.01));
    const totalDebit = amount + fee;
    if (Number(data.coins || 0) < totalDebit) { alert(`余额不足：转账需 ${amount} 鹏币，手续费 ${fee} 鹏币，共需 ${totalDebit} 鹏币。`); return; }
    let recipient = payeeProfile;
    if (!recipient || recipient.uid !== target) {
      setPayeeLoading(true);
      try { recipient = await api.getUser(target); setPayeeProfile(recipient); }
      catch (error) { alert('找不到该收款用户，请检查 UID：' + (error.message || '')); setPayeeLoading(false); return; }
      setPayeeLoading(false);
    }
    const recipientName = recipient?.nickname || recipient?.username || target;
    if (!await appConfirm(`确认向 ${recipientName}（${target}）转账 ${amount} 鹏币？\n手续费：${fee} 鹏币\n实际扣款：${totalDebit} 鹏币\n收款方将收到：${amount} 鹏币`)) return;
    setTransferBusy(true);
    try {
      const result = await api.transferCoins(target, amount, transferNote.trim(), transferPwd);
      const fresh = await api.getCoins();
      setData(fresh);
      setWeekly((w) => w ? { ...w, coins: fresh.coins } : w);
      setShowTransfer(false);
      setTransferAmount('');
      setTransferNote('');
      setTransferPwd('');
      alert(`鹏币转账成功。转账 ${result.amount ?? amount}，手续费 ${result.fee ?? fee}，共扣除 ${result.total_debit ?? totalDebit} 鹏币。`);
    } catch (e) { alert(e.message); }
    finally { setTransferBusy(false); }
  };

  const submitInviteCode = async () => {
    const code = inviteCode.trim();
    if (!code) { alert('请输入邀请人的 UID'); return; }
    if (inviteBusy || referrals.hasUsed) return;
    setInviteBusy(true);
    try {
      await api.claimReferral(code);
      setInviteCode('');
      const [nextReferrals, nextCoins] = await Promise.all([api.getReferrals(), api.getCoins()]);
      setReferrals(nextReferrals);
      setData(nextCoins);
      alert('邀请码绑定成功！邀请双方获得的鹏币已到账。');
    } catch (e) {
      alert(e.message || '邀请码绑定失败');
      api.getReferrals().then(setReferrals).catch(() => {});
    } finally { setInviteBusy(false); }
  };

  const copyUid = async () => {
    if (!uid) return;
    try {
      await navigator.clipboard.writeText(uid);
      alert('UID 已复制，赞赏时请粘贴到留言中');
    } catch {
      await appPrompt('请复制你的 UID，赞赏时填写到留言中', uid);
    }
  };

  const submitPay = async (e) => {
    e.preventDefault();
    if (!/^\d{6}$/.test(payNew)) { alert('支付密码需为 6 位数字'); return; }
    if (payNew !== payConfirm) { alert('两次输入的支付密码不一致'); return; }
    setPayBusy(true);
    try {
      await api.setPayPassword(payNew, paySet ? payOld : '');
      setPaySet(true);
      setShowPay(false);
      setPayOld('');
      setPayNew('');
      setPayConfirm('');
      alert(paySet ? '支付密码已修改' : '支付密码已设置');
    } catch (err) {
      alert(err.message);
    } finally {
      setPayBusy(false);
    }
  };

  useEffect(() => {
    let alive = true;
    // 接口冷启动可能较慢，超时后先展示空钱包，避免页面一直停在加载中
    const timer = setTimeout(() => {
      if (alive) setData((d) => d || { coins: 0, logs: [], sent: [], received: [] });
    }, 12000);
    api.getReferrals().then((r) => { if (alive) setReferrals(r); }).catch(() => {});
    api.getCoins()
      .then((d) => { if (alive) setData(d); })
      .catch(() => { if (alive) setData({ coins: 0, logs: [], sent: [], received: [] }); })
      .finally(() => clearTimeout(timer));
    return () => { alive = false; clearTimeout(timer); };
  }, []);

  const doWeeklyCheckin = async () => {
    setWeeklyBusy(true);
    try { setWeekly(await api.weeklyCheckin()); api.getCoins().then(setData).catch(() => {}); alert('签到成功，鹏币已到账'); }
    catch (e) { alert(e.message); api.getWeeklyCheckin().then(setWeekly).catch(() => {}); }
    finally { setWeeklyBusy(false); }
  };
  const doWeeklyMakeup = async () => {
    const pwd = await appPrompt('补签需要消耗15鹏币，请输入6位支付密码', '');
    if (pwd === null) return;
    setWeeklyBusy(true);
    try { setWeekly(await api.makeupWeeklyCheckin(pwd)); alert('补签成功，已扣除15鹏币'); api.getCoins().then(setData).catch(() => {}); }
    catch (e) { alert(e.message); api.getWeeklyCheckin().then(setWeekly).catch(() => {}); }
    finally { setWeeklyBusy(false); }
  };

  let history = data.logs || [];
  if (!history.length) {
    history = [
      ...(data.sent || []).map((t) => ({
        id: `s-${t.id}`, delta: -t.amount, type: 'transfer_out', reason: t.note,
        peer_nickname: t.peer_nickname, created_at: t.created_at,
      })),
      ...(data.received || []).map((t) => ({
        id: `r-${t.id}`, delta: t.amount, type: 'transfer_in', reason: t.note,
        peer_nickname: t.peer_nickname, created_at: t.created_at,
      })),
    ].sort((a, b) => String(b.created_at).localeCompare(String(a.created_at)));
  }

  return (
    <div className="page">
      <div className="container">
        <div className="wallet-hero">
          <div className="wallet-label">我的鹏币</div>
          <div className="wallet-amount">🪙 {data.coins ?? 0}</div>
          <div className="wallet-sub">鹏币可用于群聊红包、同学转账与购买表情包，可通过下方赞赏码充值</div>
          <button type="button" className="btn btn-secondary wallet-withdraw-entry" onClick={() => navigate('/withdraw')}>
            提现鹏币（200 鹏币 = 1 元）→
          </button>
        </div>

        {weekly && (
          <div className="detail-card weekly-checkin-card" style={{ marginBottom: 16 }}>
            <div className="weekly-checkin-head">
              <strong>📅 每周顺序签到</strong><span className="post-time">本周 {weekly.weekKey} 起 · 周一重置</span>
            </div>
            <p className="anon-hint weekly-checkin-desc">本周首次签到从第1次开始，不按星期几计算；后续每天依次推进。第1～5次每次奖励10鹏币，第6～7次每次奖励20鹏币。漏签必须依次补签，每次消耗15鹏币。</p>
            <div className="weekly-checkin-days">
              {['1','2','3','4','5','6','7'].map((day, i) => { const rec = (weekly.records || []).find((x) => Number(x.day_index) === i + 1); const isToday = weekly.currentIndex === i + 1; const state = rec ? (rec.kind === 'makeup' ? 'makeup' : 'done') : isToday ? 'today' : 'pending'; return <div key={day} className={`weekly-checkin-day ${state}`}><div>第{day}次</div><strong>{rec ? '✓' : i < 5 ? '+10' : '+20'}</strong><div className="weekly-checkin-day-state">{rec ? (rec.kind === 'makeup' ? '补签' : '已签') : '未完成'}</div></div>; })}
            </div>
            <div className="anon-hint" style={{ textAlign: 'left', marginBottom: 10 }}>当前鹏币：{weekly.coins} · {weekly.canMakeup ? '下一步需补签 ' + weekly.nextDate : weekly.canCheckin ? '今天可签到第' + weekly.nextMissing + '次' : '本周已完成或需先补签'}</div>
            {weekly.canCheckin && <button className="btn btn-primary btn-block" disabled={weeklyBusy} onClick={doWeeklyCheckin}>{weeklyBusy ? '处理中...' : '立即签到'}</button>}
            {weekly.canMakeup && <button className="btn btn-secondary btn-block" disabled={weeklyBusy} onClick={doWeeklyMakeup}>{weeklyBusy ? '处理中...' : '补签 ' + weekly.nextDate + '（消耗15鹏币）'}</button>}
          </div>
        )}
        <div className="detail-card" style={{ marginBottom: 16 }}>
          <strong>🎁 邀请新人赚鹏币</strong>
          <p className="anon-hint">分享你的 UID 邀请新用户。新用户登录后可在钱包填写你的 UID；绑定成功后，邀请双方各自随机获得 10–100 鹏币。每个账号只能填写一次，绑定后不可更改。</p>
          <div className="uid-copy-row"><span>我的邀请码：<strong>{uid || '登录后查看'}</strong></span><button type="button" disabled={!uid} onClick={copyUid}>复制邀请码</button></div>
          <div className="anon-hint">已邀请 {referrals.total || 0} 人</div>
          <div style={{ marginTop: 14, paddingTop: 14, borderTop: '1px solid var(--border)' }}>
            <strong>填写他人的邀请码</strong>
            {referrals.hasUsed ? (
              <p className="anon-hint" style={{ marginTop: 8 }}>你已经使用过邀请码，不能再次填写。</p>
            ) : (
              <>
                <input className="form-input" style={{ marginTop: 10 }} placeholder="输入邀请人的 UID" value={inviteCode} onChange={(e) => setInviteCode(e.target.value)} autoComplete="off" />
                <button type="button" className="btn btn-primary btn-block" style={{ marginTop: 10 }} disabled={inviteBusy || !inviteCode.trim()} onClick={submitInviteCode}>{inviteBusy ? '正在绑定…' : '确认使用邀请码'}</button>
              </>
            )}
          </div>
          {(referrals.invited || []).slice(0, 10).map((r) => <div key={r.invited_uid} className="wallet-row-sub">{r.nickname || '新用户'} · 邀请双方分别获得 {r.referrer_reward}/{r.invited_reward} 鹏币 · {r.created_at}</div>)}
        </div>

        <div className="detail-card" style={{ marginBottom: 16 }}>
          <strong>💳 鹏币收付款</strong>
          <p className="anon-hint" style={{ textAlign: 'left', margin: '8px 0 12px' }}>使用校园墙内部收款码转账，不支持微信、支付宝等第三方付款码。</p>
          <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap' }}>
            <button type="button" className="btn btn-primary" onClick={() => setShowReceiveQr(true)} disabled={!uid}>我的收款码</button>
            <button type="button" className="btn btn-secondary" onClick={() => setShowScanner(true)}>扫一扫付款</button>
            <button type="button" className="btn btn-secondary" onClick={() => { setTransferTo(''); setTransferAmount(''); setTransferNote(''); setTransferPwd(''); setPayeeProfile(null); setShowTransfer(true); }}>链接转账</button>
          </div>
        </div>
        <div className="wallet-recharge">
          <div className="wallet-recharge-head">
            <div>
              <strong>充值鹏币</strong>
              <div className="wallet-pay-status">扫码赞赏后由管理员核对发放</div>
            </div>
            <span className="recharge-ratio">1 元 = 100 鹏币</span>
          </div>
          <div className="wallet-recharge-body">
            <button type="button" className="reward-qr-btn" onClick={() => setShowReward(true)}>
              <img src="/reward-qr.png" alt="鹏币充值赞赏码" />
              <span>点击放大</span>
            </button>
            <div className="wallet-recharge-tips">
              <p>1. <strong>仅支持微信支付</strong>，扫码赞赏对应金额。</p>
              <p>2. <strong>赞赏留言必须填写你的 UID</strong>，否则无法发放鹏币。</p>
              <div className="uid-copy-row">
                <span>
                  我的 UID：
                  <button type="button" className="uid-link" onClick={() => navigate(`/profile/${uid}`)} disabled={!uid}>{uid || '未登录'}</button>
                </span>
                <button type="button" onClick={copyUid} disabled={!uid}>复制</button>
              </div>
              <p>3. 兑换比例 <strong>100 鹏币 = 1 元</strong>，例如赞赏 5 元发放 500 鹏币。</p>
              <p>4. 鹏币将在 <strong>4 个工作日内</strong>发放，可在下方资金记录查看。</p>
              <p className="legal-notice" style={{ textAlign: 'left' }}>
                赞赏前请阅读
                <button type="button" className="link-btn" onClick={() => setShowAgreement(true)}>《用户协议与免责声明》</button>
                ，赞赏行为视为同意相关条款；鹏币不可提现。
              </p>
              <div className="recharge-help">
                <span>忘记填写 UID？</span>
                <a href="https://work.weixin.qq.com/ca/cawcde6393385f3cec" target="_blank" rel="noopener noreferrer">联系微信客服</a>
                <button type="button" onClick={() => navigate('/profile/hx_Gnet')}>查看 UID：hx_Gnet 主页</button>
              </div>
            </div>
          </div>
        </div>

        <div className="wallet-pay-card">
          <div>
            <strong>支付密码</strong>
            <div className="wallet-pay-status">
              {paySet == null ? '检测中...' : paySet ? '已设置 · 转账 / 红包 / 购买时校验' : '未设置 · 支出前请先设置 6 位数字密码'}
            </div>
          </div>
          <button className="btn btn-secondary" onClick={() => setShowPay(true)} disabled={paySet == null}>
            {paySet ? '修改' : '设置'}
          </button>
        </div>

        <h2 className="section-title">资金记录</h2>
        {history.length === 0 && <div className="empty">暂无资金记录</div>}
        <div className="wallet-list">
          {history.map((h) => (
            <div className="wallet-row" key={h.id}>
              <div className="wallet-row-main">
                <div className="wallet-row-title">
                  {TYPE_LABEL[h.type] || h.type}
                  {h.peer_nickname ? ` · ${h.peer_nickname}` : ''}
                </div>
                <div className="wallet-row-sub">
                  {h.reason || '无备注'}
                  {h.admin_name ? ` · 操作人 ${h.admin_name}` : ''}
                </div>
                <div className="wallet-row-time">{h.created_at}</div>
              </div>
              <div className={`wallet-row-delta ${h.delta > 0 ? 'plus' : 'minus'}`}>
                {h.delta > 0 ? '+' : ''}{h.delta}
                <div className="wallet-row-balance">余额 {h.balance_after ?? '-'}</div>
              </div>
            </div>
          ))}
        </div>

        <button className="btn btn-secondary" style={{ marginTop: 16 }} onClick={() => navigate(-1)}>返回</button>
      </div>

      <AgreementModal open={showAgreement} onClose={() => setShowAgreement(false)} />

      {showReceiveQr && (
        <Portal><div className="modal-overlay" onClick={() => setShowReceiveQr(false)}>
          <div className="modal-card" onClick={(e) => e.stopPropagation()}>
            <div className="modal-title">我的鹏币收款码</div>
            <div className="modal-sub">校园墙内置扫一扫可直接付款；使用手机相机等外部扫码会打开校园墙付款页面</div>
            <div style={{ display: 'flex', justifyContent: 'center', padding: 16, background: '#fff', borderRadius: 12 }}>
              <div style={{ position: 'relative', width: 260, height: 260, background: '#fff' }}>
                <div ref={receiveQrRef}>
                  <QRCodeSVG value={`${window.location.origin}/pay?to=${encodeURIComponent(uid)}`} size={220} level="H" includeMargin imageSettings={user?.avatar ? { src: avatarQrSrc || user.avatar, width: 52, height: 52, excavate: true } : undefined} />
                </div>
                <img src={PAYMENT_CORNER_MARK} alt="" style={{ position: 'absolute', width: 34, height: 34, right: 0, bottom: 0, objectFit: 'cover', borderRadius: 4 }} />
              </div>
            </div>
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 10, margin: '10px 0' }}>{user?.avatar ? <img src={user.avatar} alt="" style={{ width: 42, height: 42, borderRadius: '50%', objectFit: 'cover' }} /> : <div className="avatar">{(user?.nickname || '我')[0]}</div>}<div><strong>{user?.nickname || '校园墙用户'}</strong><div className="anon-hint" style={{ margin: 0 }}>收款账户 · {uid}</div></div></div>
            <div style={{ display: 'flex', gap: 8, marginTop: 10 }}>
              <button type="button" className={qrFormat === 'png' ? 'btn btn-primary' : 'btn btn-secondary'} style={{ flex: 1 }} onClick={() => setQrFormat('png')}>PNG</button>
              <button type="button" className={qrFormat === 'jpg' ? 'btn btn-primary' : 'btn btn-secondary'} style={{ flex: 1 }} onClick={() => setQrFormat('jpg')}>JPG</button>
            </div>
            <button className="btn btn-primary btn-block" style={{ marginTop: 8 }} onClick={saveReceiveQr}>生成 {qrFormat.toUpperCase()} 收款码图片</button>
            <button className="btn btn-secondary btn-block" style={{ marginTop: 8 }} onClick={() => setShowReceiveQr(false)}>关闭</button>
          </div>
        </div></Portal>
      )}
      {receiveQrImage && (
        <Portal><div className="modal-overlay" onClick={() => setReceiveQrImage('')}>
          <div className="modal-card" onClick={(e) => e.stopPropagation()}>
            <div className="modal-title">保存收款码图片</div>
            <div className="modal-sub">当前格式：{qrFormat.toUpperCase()} 位图图片。二维码中间为你的头像，右下角带有上传的标识图。</div>
            <img src={receiveQrImage} alt="我的鹏币收款码" style={{ display: 'block', width: '100%', maxWidth: 320, height: 'auto', margin: '0 auto', background: '#fff' }} />
            <div style={{ display: 'flex', gap: 8, marginTop: 12 }}>
              <button type="button" className="btn btn-secondary" style={{ flex: 1 }} onClick={() => { setQrFormat('png'); }}>PNG</button>
              <button type="button" className="btn btn-secondary" style={{ flex: 1 }} onClick={() => { setQrFormat('jpg'); }}>JPG</button>
            </div>
            <button type="button" className="btn btn-primary btn-block" style={{ marginTop: 8 }} onClick={exportQrImage}>⬇ 保存 {qrFormat.toUpperCase()} 到手机 / 分享图片</button>
            <button type="button" className="btn btn-secondary btn-block" style={{ marginTop: 8 }} onClick={() => setReceiveQrImage('')}>完成</button>
          </div>
        </div></Portal>
      )}
      {showScanner && (
        <Portal><div className="modal-overlay" onClick={() => setShowScanner(false)}>
          <div className="modal-card" onClick={(e) => e.stopPropagation()}>
            <div className="modal-title">扫一扫付款</div>
            <div className="modal-sub">将校园墙鹏币收款码放入取景框，也可以上传二维码图片解码</div>
            <video ref={videoRef} muted playsInline style={{ width: '100%', maxHeight: 360, background: '#111', borderRadius: 12, objectFit: 'cover' }} />
            <label className="btn btn-secondary btn-block" style={{ display: 'block', textAlign: 'center', marginTop: 10 }}>从手机相册上传二维码图片<input type="file" accept="image/*" style={{ display: 'none' }} onChange={(e) => { decodeQrImage(e.target.files?.[0]); e.target.value = ''; }} /></label>
            <button className="btn btn-secondary btn-block" style={{ marginTop: 12 }} onClick={() => setShowScanner(false)}>取消扫描</button>
          </div>
        </div></Portal>
      )}
      {showTransfer && (
        <Portal><div className="modal-overlay" onClick={() => !transferBusy && setShowTransfer(false)}>
          <div className="modal-card" onClick={(e) => e.stopPropagation()}>
            <div className="modal-title">🪙 鹏币付款</div>
            <form onSubmit={submitTransfer}>
              {payeeLoading && <p className="anon-hint">正在核对收款账户…</p>}
              {payeeProfile && <div style={{ display: 'flex', alignItems: 'center', gap: 10, padding: 10, borderRadius: 12, background: 'var(--bg-secondary)', marginBottom: 12 }}>{payeeProfile.avatar ? <img src={payeeProfile.avatar} alt="" style={{ width: 44, height: 44, borderRadius: '50%', objectFit: 'cover' }} /> : <div className="avatar">{(payeeProfile.nickname || '同学')[0]}</div>}<div><strong>{payeeProfile.nickname || '校园墙用户'}</strong><div className="anon-hint" style={{ margin: 0 }}>收款方 · {transferTo}</div></div></div>}
              <div className="form-group"><label className="form-label">收款用户 ID</label><input className="form-input" value={transferTo} onChange={(e) => { setTransferTo(e.target.value); setPayeeProfile(null); if (e.target.value.trim().length >= 3) api.getUser(e.target.value.trim()).then(setPayeeProfile).catch(() => {}); }} placeholder="扫描收款码自动填写" /></div>
              <div className="form-group"><label className="form-label">付款数量</label><input className="form-input" type="number" min="1" max="100000" value={transferAmount} onChange={(e) => setTransferAmount(e.target.value)} placeholder="输入鹏币数量" /></div>
              <div className="form-group"><label className="form-label">备注（选填）</label><input className="form-input" value={transferNote} onChange={(e) => setTransferNote(e.target.value)} maxLength={60} /></div>
              <div className="form-group"><label className="form-label">支付密码</label><input className="form-input" type="password" inputMode="numeric" maxLength={6} value={transferPwd} onChange={(e) => setTransferPwd(e.target.value.replace(/\D/g, ''))} placeholder="6位数字" /></div>
              <button type="button" className="btn btn-secondary btn-block" style={{ marginBottom: 12 }} onClick={createTransferLink}>🔗 分享 / 复制付款链接（金额可留空）</button>
              <p className="anon-hint">链接只会预填收款人、金额和备注；打开后仍需登录并输入支付密码确认，不会自动扣款。手续费 1%（不足 1 鹏币按 1 鹏币收取），由付款方额外承担；收款方收到完整金额。预计手续费：{transferAmount && Number(transferAmount) > 0 ? Math.max(1, Math.ceil(Number(transferAmount) * 0.01)) : 0} 鹏币；预计总扣款：{transferAmount && Number(transferAmount) > 0 ? Number(transferAmount) + Math.max(1, Math.ceil(Number(transferAmount) * 0.01)) : 0} 鹏币。当前余额：{data.coins} 鹏币</p>
              <div style={{ display: 'flex', gap: 8 }}>
                <button type="button" className="btn btn-secondary" style={{ flex: 1 }} onClick={() => setShowTransfer(false)} disabled={transferBusy}>取消</button>
                <button type="submit" className="btn btn-primary" style={{ flex: 1 }} disabled={transferBusy}>{transferBusy ? '付款中...' : '确认付款'}</button>
              </div>
            </form>
          </div>
        </div></Portal>
      )}


      {showReward && (
        <Portal>
          <div className="modal-overlay" onClick={() => setShowReward(false)}>
            <div className="modal-card qr-modal" onClick={(e) => e.stopPropagation()}>
              <div className="modal-title">充值鹏币</div>
              <div className="modal-sub">仅支持微信 · 1 元 = 100 鹏币 · 赞赏留言请填写 UID</div>
              <img src="/reward-qr.png" alt="鹏币充值赞赏码" className="qr-modal-img" />
              <div className="qr-modal-tip">我的 UID：<b>{uid || '未登录'}</b></div>
              <div className="qr-modal-tip small">忘记填写 UID：到「校园介绍」找客服，或搜索 UID hx_Gnet 发信息；鹏币将在 4 个工作日内发放。</div>
              <div style={{ display: 'flex', gap: 8 }}>
                <button type="button" className="btn btn-secondary" style={{ flex: 1 }} onClick={copyUid} disabled={!uid}>复制 UID</button>
                <button type="button" className="btn btn-primary" style={{ flex: 1 }} onClick={() => setShowReward(false)}>关闭</button>
              </div>
            </div>
          </div>
        </Portal>
      )}

      {showPay && (
        <Portal><div className="modal-overlay" onClick={() => setShowPay(false)}>
          <div className="modal-card" onClick={(e) => e.stopPropagation()}>
            <div className="modal-title">{paySet ? '修改支付密码' : '设置支付密码'}</div>
            <div className="modal-sub">支付密码为 6 位数字，用于转账、发红包和购买付费表情包</div>
            <form onSubmit={submitPay}>
              {paySet && (
                <div className="form-group">
                  <label className="form-label">原支付密码</label>
                  <input className="form-input" type="password" inputMode="numeric" maxLength={6} value={payOld} onChange={(e) => setPayOld(e.target.value.replace(/\D/g, ''))} placeholder="输入原支付密码" />
                </div>
              )}
              <div className="form-group">
                <label className="form-label">新支付密码</label>
                <input className="form-input" type="password" inputMode="numeric" maxLength={6} value={payNew} onChange={(e) => setPayNew(e.target.value.replace(/\D/g, ''))} placeholder="6 位数字" />
              </div>
              <div className="form-group">
                <label className="form-label">确认新密码</label>
                <input className="form-input" type="password" inputMode="numeric" maxLength={6} value={payConfirm} onChange={(e) => setPayConfirm(e.target.value.replace(/\D/g, ''))} placeholder="再次输入" />
              </div>
              <div style={{ display: 'flex', gap: 8 }}>
                <button type="button" className="btn btn-secondary" style={{ flex: 1 }} onClick={() => setShowPay(false)} disabled={payBusy}>取消</button>
                <button type="submit" className="btn btn-primary" style={{ flex: 1 }} disabled={payBusy}>{payBusy ? '保存中...' : '确认'}</button>
              </div>
            </form>
          </div>
        </div></Portal>
      )}
    </div>
  );
}
