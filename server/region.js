// 身份证前 6 位地区码 -> 省/市/区县 名称映射（由 china-division 生成，2978 条）
// 仅用于「老家地址」与身份证地区码的交叉校验，不依赖外部接口，Worker 启动时一次性加载。
const REGION = require('./region-data.json');

function regionOfCode(code6) {
  const key = String(code6 || '').slice(0, 6);
  const full = REGION[key];
  if (!full) return null;
  const parts = full.split('/');
  return { province: parts[0] || '', city: parts[1] || '', district: parts[2] || '', full };
}

// 去掉常见行政后缀，取词干做宽松包含匹配
function stem(name) {
  return String(name || '')
    .replace(/(省|市|区|县|自治区|特别行政区|地区|盟|自治州|旗)$/, '')
    .trim();
}

// 判断用户填写的「老家地址」是否与身份证地区码指向同一地区。
// 规则：老家地址需包含身份证的「区县」或「城市」词干（直辖市 city 多为「市辖区」，此时靠区县匹配）。
// 仅省份匹配不算通过，避免过于宽松。
function hometownMatches(hometown, region) {
  if (!region) return false;
  const ht = String(hometown || '').replace(/\s+/g, '');
  if (!ht) return false;
  const candidates = [region.district, region.city].filter(Boolean);
  for (const name of candidates) {
    const s = stem(name);
    if (s && ht.includes(s)) return true;
    if (name && ht.includes(name)) return true;
  }
  return false;
}

module.exports = { regionOfCode, hometownMatches, stem };
