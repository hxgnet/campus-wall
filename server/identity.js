// 身份证交叉校验：解析 18 位身份证并与用户填写的 出生日期 / 性别 / 后四位 / 老家地址 相互印证。
const { regionOfCode, hometownMatches } = require('./region');

const WEIGHTS = [7, 9, 10, 5, 8, 4, 2, 1, 6, 3, 7, 9, 10, 5, 8, 4, 2];
const CHECK_CODES = ['1', '0', 'X', '9', '8', '7', '6', '5', '4', '3', '2'];

function normalizeId(id) {
  return String(id || '').trim().toUpperCase();
}

function validIdFormat(id) {
  return /^\d{17}[\dX]$/.test(id);
}

function idChecksum(id17) {
  let sum = 0;
  for (let i = 0; i < 17; i++) sum += Number(id17[i]) * WEIGHTS[i];
  return CHECK_CODES[sum % 11];
}

// 解析身份证，校验格式 + 校验码 + 出生日期合法性，返回结构化信息；非法返回 null
function parseIdCard(rawId) {
  const id = normalizeId(rawId);
  if (!validIdFormat(id)) return null;
  if (idChecksum(id.slice(0, 17)) !== id[17]) return null;
  const birth = id.slice(6, 14); // YYYYMMDD
  const y = Number(birth.slice(0, 4));
  const mo = Number(birth.slice(4, 6));
  const d = Number(birth.slice(6, 8));
  const dt = new Date(Date.UTC(y, mo - 1, d));
  if (isNaN(dt.getTime()) || dt.getUTCFullYear() !== y || dt.getUTCMonth() !== mo - 1 || dt.getUTCDate() !== d) {
    return null;
  }
  const gender = Number(id[16]) % 2 === 1 ? '男' : '女';
  const last4 = id.slice(14);
  const region = regionOfCode(id.slice(0, 6));
  return { birthDate: birth, gender, last4, region, id };
}

// 把用户填的出生日期统一成 YYYYMMDD（兼容 2000-01-02 / 2000/1/2 / 2000年1月2日 / 20000102）
function normalizeBirthDate(s) {
  const t = String(s || '').trim();
  if (!t) return null;
  const m = t.match(/^(\d{4})[-/.年](\d{1,2})[-/.月](\d{1,2})/);
  if (m) {
    const [, y, mo, d] = m;
    return `${y}${mo.padStart(2, '0')}${d.padStart(2, '0')}`;
  }
  return /^\d{8}$/.test(t) ? t : null;
}

// 交叉校验：所有项相互印证才通过
function crossCheckIdentity({ hometown, birth_date, gender, id_card_last4, id_card }) {
  const parsed = parseIdCard(id_card);
  if (!parsed) return { ok: false, error: '身份证号不正确（格式或校验码错误）' };
  const birth = normalizeBirthDate(birth_date);
  if (!birth) return { ok: false, error: '出生日期格式不正确' };
  if (birth !== parsed.birthDate) return { ok: false, error: '出生日期与身份证不一致' };
  const g = String(gender || '').trim();
  if (g !== '男' && g !== '女') return { ok: false, error: '请选择性别' };
  if (g !== parsed.gender) return { ok: false, error: '性别与身份证不一致' };
  const l4 = normalizeId(id_card_last4);
  if (!/^[\dX]{4}$/.test(l4)) return { ok: false, error: '身份证后四位格式不正确' };
  if (l4 !== parsed.last4) return { ok: false, error: '身份证后四位与完整身份证不一致' };
  if (!parsed.region) return { ok: false, error: '身份证地区码无法识别' };
  if (!hometownMatches(hometown, parsed.region)) {
    return { ok: false, error: `老家地址与身份证地区不符（身份证归属：${parsed.region.full}）` };
  }
  return { ok: true, parsed };
}

module.exports = { parseIdCard, crossCheckIdentity, normalizeBirthDate };
