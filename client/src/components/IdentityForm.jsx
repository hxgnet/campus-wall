import { useState } from 'react';

// 身份证号校验码（ISO 7064 MOD 11-2），与后端 identity.js 保持一致；
// 这里只做「本地可推导」的预校验，地区码与老家地址的匹配只能服务端判定，提交后由服务端返回错误。
const WEIGHTS = [7, 9, 10, 5, 8, 4, 2, 1, 6, 3, 7, 9, 10, 5, 8, 4, 2];
const CHECK_CODES = ['1', '0', 'X', '9', '8', '7', '6', '5', '4', '3', '2'];

function idChecksum(id17) {
  let sum = 0;
  for (let i = 0; i < 17; i++) sum += Number(id17[i]) * WEIGHTS[i];
  return CHECK_CODES[sum % 11];
}

function preValidate({ hometown, birth_date, gender, id_card_last4, id_card }) {
  const id = String(id_card || '').trim().toUpperCase();
  if (!/^\d{17}[\dX]$/.test(id)) return '身份证号格式不正确（需 18 位）';
  if (idChecksum(id.slice(0, 17)) !== id[17]) return '身份证校验码错误，请仔细核对';
  const birth = String(birth_date || '').replace(/-/g, '');
  if (!/^\d{8}$/.test(birth)) return '请选择出生日期';
  if (birth !== id.slice(6, 14)) return '出生日期与身份证不一致';
  if (gender !== '男' && gender !== '女') return '请选择性别';
  const idGender = Number(id[16]) % 2 === 1 ? '男' : '女';
  if (gender !== idGender) return '性别与身份证不一致';
  const l4 = String(id_card_last4 || '').trim().toUpperCase();
  if (!/^[\dX]{4}$/.test(l4)) return '身份证后四位格式不正确';
  if (l4 !== id.slice(14)) return '身份证后四位与完整身份证不一致';
  if (!String(hometown || '').trim()) return '请填写老家地址';
  return null;
}

// 可复用的实名表单：老家地址 / 出生日期 / 性别 / 身份证后四位 / 完整身份证。
// 本地预校验通过后调用 onSubmit(payload)；地区匹配等服务端校验的错误由调用方 alert 展示。
export default function IdentityForm({ onSubmit, loading, submitText = '提交验证' }) {
  const [hometown, setHometown] = useState('');
  const [birth_date, setBirthDate] = useState('');
  const [gender, setGender] = useState('');
  const [id_card_last4, setLast4] = useState('');
  const [id_card, setIdCard] = useState('');

  const submit = async (e) => {
    e.preventDefault();
    const err = preValidate({ hometown, birth_date, gender, id_card_last4, id_card });
    if (err) { alert(err); return; }
    await onSubmit({
      hometown: hometown.trim(),
      birth_date,
      gender,
      id_card_last4: id_card_last4.trim().toUpperCase(),
      id_card: id_card.trim().toUpperCase(),
    });
  };

  return (
    <form onSubmit={submit}>
      <div className="form-group">
        <input
          className="form-input"
          placeholder="老家地址（如：福建省石狮市湖滨街道，需到区/县）"
          value={hometown}
          onChange={(e) => setHometown(e.target.value)}
        />
      </div>
      <div className="form-group">
        <input
          className="form-input"
          type="date"
          value={birth_date}
          onChange={(e) => setBirthDate(e.target.value)}
        />
      </div>
      <div className="form-group" style={{ display: 'flex', gap: 12 }}>
        <label className="anon-toggle" style={{ flex: 1, justifyContent: 'center' }}>
          <input type="radio" name="id_gender" checked={gender === '男'} onChange={() => setGender('男')} /> 男
        </label>
        <label className="anon-toggle" style={{ flex: 1, justifyContent: 'center' }}>
          <input type="radio" name="id_gender" checked={gender === '女'} onChange={() => setGender('女')} /> 女
        </label>
      </div>
      <div className="form-group">
        <input
          className="form-input"
          placeholder="身份证后四位"
          maxLength={4}
          value={id_card_last4}
          onChange={(e) => setLast4(e.target.value.toUpperCase())}
        />
      </div>
      <div className="form-group">
        <input
          className="form-input"
          placeholder="完整身份证号（18 位）"
          maxLength={18}
          value={id_card}
          onChange={(e) => setIdCard(e.target.value.toUpperCase())}
        />
      </div>
      <button className="btn btn-primary btn-block" disabled={loading} type="submit">
        {loading ? '验证中...' : submitText}
      </button>
    </form>
  );
}
