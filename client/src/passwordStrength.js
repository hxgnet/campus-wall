// 与 Supabase Auth 强密码策略对齐：需同时包含 小写字母 + 大写字母 + 数字 + 特殊字符。
// 服务端以 Supabase 的实际校验为准；这里仅做前端预校验与提示，减少用户填弱密码被反复拒绝。
export const PASSWORD_HINT = '密码需同时包含大小写字母、数字和特殊字符';

export function isStrongPassword(pwd) {
  return /^(?=.*[a-z])(?=.*[A-Z])(?=.*\d)(?=.*[^A-Za-z0-9])/.test(String(pwd || ''));
}
// 注册密码规则：至少 8 个字符，不限制字符种类。
export function isValidRegistrationPassword(pwd) {
  return Array.from(String(pwd ?? '')).length >= 8;
}
