// 身份证交叉校验：解析 18 位身份证并与用户填写的 出生日期 / 性别 / 后四位 / 所在地区 相互印证。
// 所有「与身份证对不上」的情况统一返回泛化错误，不透露具体是哪一项不符，避免被逐项试探。
const { regionOfCode } = require('./region');

const GENERIC_ERROR = '身份证信息有误，请核对后重新填写';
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

// 交叉校验：所在地区（6 位代码）/ 出生日期 / 性别 / 后四位 均需与身份证完全一致才通过。
// 任一项不符统一返回泛化错误，不指明具体差异。
function crossCheckIdentity({ region_code, birth_date, gender, id_card_last4, id_card }) {
  const parsed = parseIdCard(id_card);
  if (!parsed) return { ok: false, error: GENERIC_ERROR };
  const birth = normalizeBirthDate(birth_date);
  if (!birth || birth !== parsed.birthDate) return { ok: false, error: GENERIC_ERROR };
  const g = String(gender || '').trim();
  if (g !== parsed.gender) return { ok: false, error: GENERIC_ERROR };
  const l4 = normalizeId(id_card_last4);
  if (!/^[\dX]{4}$/.test(l4) || l4 !== parsed.last4) return { ok: false, error: GENERIC_ERROR };
  const rc = String(region_code || '').trim();
  // 地区精确比对：用户选择的区县级 6 位代码必须等于身份证前 6 位
  if (rc !== parsed.id.slice(0, 6)) return { ok: false, error: GENERIC_ERROR };
  if (!parsed.region || !regionOfCode(rc)) return { ok: false, error: GENERIC_ERROR };
  return { ok: true, parsed };
}

module.exports = { parseIdCard, crossCheckIdentity, normalizeBirthDate };
