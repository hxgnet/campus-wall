import { useState } from 'react';
import RegionSelect from './RegionSelect.jsx';

// 与后端 identity.js 一致的身份证校验码（ISO 7064 MOD 11-2），仅用于本地预校验。
const WEIGHTS = [7, 9, 10, 5, 8, 4, 2, 1, 6, 3, 7, 9, 10, 5, 8, 4, 2];
const CHECK_CODES = ['1', '0', 'X', '9', '8', '7', '6', '5', '4', '3', '2'];
// 所有「与身份证对不上」的情况统一返回这一句，不透露具体是哪一项不符，避免被逐项试探。
const GENERIC_ERROR = '身份证信息有误，请核对后重新填写';

function idChecksum(id17) {
  let sum = 0;
  for (let i = 0; i < 17; i++) sum += Number(id17[i]) * WEIGHTS[i];
  return CHECK_CODES[sum % 11];
}

// 本地预校验：缺失项给填写提示，任何与身份证不一致的情况统一返回泛化错误。
function preValidate({ region_code, birth_date, gender, id_card_last4, id_card }) {
  if (!region_code || !birth_date || !gender || !id_card_last4 || !id_card) {
    return '请完整填写所有信息';
  }
  const id = String(id_card).trim().toUpperCase();
  if (!/^\d{17}[\dX]$/.test(id)) return GENERIC_ERROR;
  if (idChecksum(id.slice(0, 17)) !== id[17]) return GENERIC_ERROR;
  const birth = String(birth_date).replace(/-/g, '');
  if (!/^\d{8}$/.test(birth) || birth !== id.slice(6, 14)) return GENERIC_ERROR;
  const idGender = Number(id[16]) % 2 === 1 ? '男' : '女';
  if (gender !== idGender) return GENERIC_ERROR;
  const l4 = String(id_card_last4).trim().toUpperCase();
  if (!/^[\dX]{4}$/.test(l4) || l4 !== id.slice(14)) return GENERIC_ERROR;
  if (String(region_code) !== id.slice(0, 6)) return GENERIC_ERROR;
  return null;
}

// 可复用的实名表单：省市区（联动选择）/ 出生日期 / 性别 / 身份证后四位 / 完整身份证。
// 选择完成后回传 region_code（6 位）与 hometown（展示用「省/市/区县」）。
export default function IdentityForm({ onSubmit, loading, submitText = '提交验证' }) {
  const [region, setRegion] = useState(null); // { code, name }
  const [birth_date, setBirthDate] = useState('');
  const [gender, setGender] = useState('');
  const [id_card_last4, setLast4] = useState('');
  const [id_card, setIdCard] = useState('');

  const submit = async (e) => {
    e.preventDefault();
    const err = preValidate({
      region_code: region ? region.code : '',
      birth_date, gender, id_card_last4, id_card,
    });
    if (err) { alert(err); return; }
    await onSubmit({
      region_code: region.code,
      hometown: region.name,
      birth_date,
      gender,
      id_card_last4: id_card_last4.trim().toUpperCase(),
      id_card: id_card.trim().toUpperCase(),
    });
  };

  return (
    <form onSubmit={submit}>
      <div className="form-group">
        <label style={{ fontSize: 13, color: 'var(--text-light)', display: 'block', marginBottom: 6 }}>老家地址（省 / 市 / 区）</label>
        <RegionSelect onChange={setRegion} />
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
